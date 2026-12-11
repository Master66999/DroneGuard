"""Supabase cloud connectivity, live count inspection, and sync bridge."""

from __future__ import annotations

from datetime import datetime, timezone
import time
from typing import Any
import httpx
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.models.models import (
    AgentConversation,
    Alert,
    AuditLog,
    Detection,
    Drone,
    Event,
    PatrolSchedule,
    SystemSettings,
    Telemetry,
    TrackedEntityProfile,
    VideoFrame,
    VideoRecord,
)

TRACKED_TABLES = [
    ("drones", Drone),
    ("telemetry", Telemetry),
    ("videos", VideoRecord),
    ("video_frames", VideoFrame),
    ("detections", Detection),
    ("events", Event),
    ("alerts", Alert),
    ("system_settings", SystemSettings),
    ("agent_conversations", AgentConversation),
    ("tracked_entity_profiles", TrackedEntityProfile),
    ("patrol_schedules", PatrolSchedule),
    ("audit_logs", AuditLog),
]


def _iso(val: Any) -> Any:
    if isinstance(val, datetime):
        if val.tzinfo is None:
            return val.replace(tzinfo=timezone.utc).isoformat()
        return val.isoformat()
    return val


def _parse_content_range_total(header_val: str | None) -> int | None:
    if not header_val or "/" not in header_val:
        return None
    tail = header_val.split("/")[-1].strip()
    if tail.isdigit():
        return int(tail)
    return None


def _supabase_headers(bearer_token: str | None = None) -> dict[str, str]:
    settings = get_settings()
    key = settings.supabase_publishable_key.strip()
    auth = bearer_token or settings.supabase_service_role_key.strip() or key
    headers = {
        "apikey": key,
        "Content-Type": "application/json",
    }
    # Modern sb_publishable_ keys are not JWTs; PostgREST accepts them via apikey alone,
    # while JWT tokens (service_role or Supabase user access_token) go in Authorization.
    if auth and auth.count(".") == 2:
        headers["Authorization"] = f"Bearer {auth}"
    return headers


_STATUS_CACHE: dict[str, Any] = {"ts": 0.0, "data": None}
_STATUS_TTL_SEC = 20.0


def get_supabase_status(db: Session, force_refresh: bool = False) -> dict[str, Any]:
    """Check Supabase PostgREST reachability and compare local SQLite vs cloud row counts."""
    settings = get_settings()
    url = settings.supabase_url.strip().rstrip("/")
    pub_key = settings.supabase_publishable_key.strip()
    has_service_role = bool(settings.supabase_service_role_key.strip())

    local_counts = {name: db.query(model).count() for name, model in TRACKED_TABLES}

    if (
        not force_refresh
        and _STATUS_CACHE["data"] is not None
        and (time.monotonic() - float(_STATUS_CACHE["ts"])) < _STATUS_TTL_SEC
    ):
        cached = dict(_STATUS_CACHE["data"])
        cached["local_counts"] = local_counts
        return cached

    if not url or not pub_key:
        return {
            "configured": False,
            "connected": False,
            "project_ref": settings.supabase_project_ref or None,
            "url": url or None,
            "write_mode": "unconfigured",
            "realtime_enabled": False,
            "latency_ms": None,
            "error": "SUPABASE_URL or SUPABASE_PUBLISHABLE_KEY is not configured.",
            "local_counts": local_counts,
            "cloud_counts": {},
            "checked_at": datetime.now(timezone.utc).isoformat(),
        }

    headers = _supabase_headers()
    headers["Prefer"] = "count=exact"
    headers["Range"] = "0-0"

    cloud_counts: dict[str, int] = {}
    t0 = time.perf_counter()
    error_msg: str | None = None
    connected = False

    try:
        from concurrent.futures import ThreadPoolExecutor

        def _fetch_count(table_name: str, client: httpx.Client) -> tuple[str, int | None, str | None]:
            resp = client.get(f"{url}/rest/v1/{table_name}?select=id", headers=headers)
            if resp.status_code in (200, 206):
                total = _parse_content_range_total(resp.headers.get("content-range"))
                return table_name, (total if total is not None else 0), None
            return table_name, None, f"HTTP {resp.status_code} querying '{table_name}'"

        with httpx.Client(timeout=4.0, trust_env=False) as client:
            with ThreadPoolExecutor(max_workers=6) as pool:
                results = list(pool.map(lambda pair: _fetch_count(pair[0], client), TRACKED_TABLES))
            for table_name, total, err in results:
                if err:
                    error_msg = error_msg or err
                elif total is not None:
                    connected = True
                    cloud_counts[table_name] = total
    except Exception as exc:
        error_msg = str(exc)

    latency_ms = round((time.perf_counter() - t0) * 1000, 1)

    result = {
        "configured": True,
        "connected": connected and error_msg is None,
        "project_ref": settings.supabase_project_ref or None,
        "url": url,
        "write_mode": "service_role" if has_service_role else "publishable_read_only",
        "realtime_enabled": True,
        "latency_ms": latency_ms,
        "error": error_msg,
        "local_counts": local_counts,
        "cloud_counts": cloud_counts,
        "checked_at": datetime.now(timezone.utc).isoformat(),
    }
    _STATUS_CACHE["ts"] = time.monotonic()
    _STATUS_CACHE["data"] = result
    return result


def _serialize_row(model_name: str, obj: Any) -> dict[str, Any]:
    if model_name == "drones":
        return {
            "id": obj.id,
            "drone_name": obj.drone_name,
            "role": obj.role,
            "status": obj.status,
            "battery_level": obj.battery_level,
            "current_location": obj.current_location,
            "altitude": obj.altitude,
            "speed": obj.speed,
            "heading": obj.heading,
            "latitude": obj.latitude,
            "longitude": obj.longitude,
            "created_at": _iso(obj.created_at),
        }
    if model_name == "telemetry":
        return {
            "id": obj.id,
            "drone_id": obj.drone_id,
            "timestamp": _iso(obj.timestamp),
            "latitude": obj.latitude,
            "longitude": obj.longitude,
            "altitude": obj.altitude,
            "speed": obj.speed,
            "heading": obj.heading,
            "battery_level": obj.battery_level,
            "flight_status": obj.flight_status,
            "location": obj.location,
        }
    if model_name == "videos":
        return {
            "id": obj.id,
            "filename": obj.filename,
            "title": obj.title,
            "video_path": obj.video_path,
            "duration_sec": obj.duration_sec,
            "fps": obj.fps,
            "total_frames": obj.total_frames,
            "status": obj.status,
            "summary": obj.summary,
            "detector_backend": obj.detector_backend,
            "is_simulated": obj.is_simulated,
            "created_at": _iso(obj.created_at),
        }
    if model_name == "video_frames":
        return {
            "id": obj.id,
            "video_id": obj.video_id,
            "frame_number": obj.frame_number,
            "timestamp": _iso(obj.timestamp),
            "image_path": obj.image_path,
            "location": obj.location,
            "description": obj.description,
            "processing_status": obj.processing_status,
            "telemetry_id": obj.telemetry_id,
            "is_simulated": obj.is_simulated,
        }
    if model_name == "detections":
        return {
            "id": obj.id,
            "frame_id": obj.frame_id,
            "object_type": obj.object_type,
            "confidence": obj.confidence,
            "tracking_id": obj.tracking_id,
            "bounding_box": obj.bounding_box,
        }
    if model_name == "events":
        return {
            "id": obj.id,
            "event_type": obj.event_type,
            "description": obj.description,
            "location": obj.location,
            "timestamp": _iso(obj.timestamp),
            "severity": obj.severity,
            "frame_id": obj.frame_id,
            "drone_id": obj.drone_id,
            "is_simulated": obj.is_simulated,
            "metadata_json": obj.metadata_json,
        }
    if model_name == "alerts":
        return {
            "id": obj.id,
            "event_id": obj.event_id,
            "title": obj.title,
            "category": obj.category,
            "severity": obj.severity,
            "reason": obj.reason,
            "recommended_action": obj.recommended_action,
            "rule_name": obj.rule_name,
            "status": obj.status,
            "evidence_json": obj.evidence_json,
            "created_at": _iso(obj.created_at),
            "acknowledged_at": _iso(obj.acknowledged_at),
            "resolved_at": _iso(obj.resolved_at),
        }
    if model_name == "system_settings":
        return {
            "id": obj.id,
            "property_name": obj.property_name,
            "property_address": obj.property_address,
            "zones_json": obj.zones_json,
            "loitering_threshold_sec": obj.loitering_threshold_sec,
            "battery_warning_threshold": obj.battery_warning_threshold,
            "confidence_threshold": obj.confidence_threshold,
            "restricted_hours_start": obj.restricted_hours_start,
            "restricted_hours_end": obj.restricted_hours_end,
            "repeated_vehicle_threshold": obj.repeated_vehicle_threshold,
            "notifications_json": obj.notifications_json,
            "agent_config_json": obj.agent_config_json,
            "geofences_json": obj.geofences_json,
            "webhooks_json": obj.webhooks_json,
            "updated_at": _iso(obj.updated_at),
        }
    if model_name == "agent_conversations":
        return {
            "id": obj.id,
            "conversation_id": obj.conversation_id,
            "user_message": obj.user_message,
            "agent_response": obj.agent_response,
            "references_json": obj.references_json,
            "timestamp": _iso(obj.timestamp),
        }
    if model_name == "tracked_entity_profiles":
        return {
            "id": obj.id,
            "entity_code": obj.entity_code,
            "object_type": obj.object_type,
            "plate_number": obj.plate_number,
            "color_label": obj.color_label,
            "visual_signature_json": obj.visual_signature_json,
            "visit_count": obj.visit_count,
            "first_seen": _iso(obj.first_seen),
            "last_seen": _iso(obj.last_seen),
            "last_location": obj.last_location,
            "last_frame_id": obj.last_frame_id,
        }
    if model_name == "patrol_schedules":
        return {
            "id": obj.id,
            "name": obj.name,
            "zone_name": obj.zone_name,
            "interval_minutes": obj.interval_minutes,
            "active_hours_start": obj.active_hours_start,
            "active_hours_end": obj.active_hours_end,
            "enabled": obj.enabled,
            "last_run_at": _iso(obj.last_run_at),
            "created_at": _iso(obj.created_at),
        }
    if model_name == "audit_logs":
        return {
            "id": obj.id,
            "actor": obj.actor,
            "action": obj.action,
            "target_type": obj.target_type,
            "target_id": obj.target_id,
            "details_json": obj.details_json,
            "timestamp": _iso(obj.timestamp),
        }
    return {}


def sync_to_supabase(db: Session, auth_token: str | None = None) -> dict[str, Any]:
    """Push local DroneGuard records to Supabase when service_role or operator JWT is available."""
    settings = get_settings()
    url = settings.supabase_url.strip().rstrip("/")
    service_key = settings.supabase_service_role_key.strip()

    if not url or not settings.supabase_publishable_key.strip():
        return {
            "synced": False,
            "mode": "unconfigured",
            "message": "Supabase URL or publishable key missing.",
            "synced_tables": {},
            "skipped_tables": [],
        }

    effective_token = service_key or (auth_token or "").strip()
    if not effective_token:
        status = get_supabase_status(db, force_refresh=True)
        return {
            "synced": False,
            "mode": "publishable_read_only",
            "message": (
                "Connected to Supabase in read-only mode. Sign in with Supabase Auth or add "
                "SUPABASE_SERVICE_ROLE_KEY in .env to push backend writes."
            ),
            "synced_tables": {},
            "skipped_tables": [name for name, _ in TRACKED_TABLES],
            "status": status,
        }

    headers = _supabase_headers(bearer_token=effective_token)
    headers["Prefer"] = "resolution=merge-duplicates,return=minimal"

    # Respect FK dependency order: videos/drones/settings -> telemetry -> video_frames -> detections/events -> alerts
    ordered_tables = [
        ("drones", Drone),
        ("system_settings", SystemSettings),
        ("videos", VideoRecord),
        ("telemetry", Telemetry),
        ("video_frames", VideoFrame),
        ("detections", Detection),
        ("events", Event),
        ("alerts", Alert),
        ("agent_conversations", AgentConversation),
        ("tracked_entity_profiles", TrackedEntityProfile),
        ("patrol_schedules", PatrolSchedule),
        ("audit_logs", AuditLog),
    ]

    synced_tables: dict[str, int] = {}
    skipped_tables: list[dict[str, str]] = []

    with httpx.Client(timeout=10.0, trust_env=False) as client:
        for table_name, model in ordered_tables:
            rows = db.query(model).all()
            if not rows:
                synced_tables[table_name] = 0
                continue
            payload = [_serialize_row(table_name, r) for r in rows]
            resp = client.post(
                f"{url}/rest/v1/{table_name}?on_conflict=id",
                headers=headers,
                json=payload,
            )
            if resp.status_code in (200, 201, 204):
                synced_tables[table_name] = len(payload)
            else:
                skipped_tables.append({"table": table_name, "detail": f"HTTP {resp.status_code}"})

    status = get_supabase_status(db, force_refresh=True)
    return {
        "synced": len(synced_tables) > 0,
        "mode": "service_role" if service_key else "operator_jwt",
        "message": f"Synchronized {sum(synced_tables.values())} rows across {len(synced_tables)} Supabase tables.",
        "synced_tables": synced_tables,
        "skipped_tables": skipped_tables,
        "status": status,
    }
