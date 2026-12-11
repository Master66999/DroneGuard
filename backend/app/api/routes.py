"""FastAPI REST & WebSocket endpoints for DroneGuard AI."""

from __future__ import annotations

import io
import json
import uuid
from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Optional

import pandas as pd
from fastapi import APIRouter, Depends, File, Header, HTTPException, Query, UploadFile, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse, StreamingResponse
from sqlalchemy import desc
from sqlalchemy.orm import Session, joinedload

from app.agent.security_agent import SecurityQueryAgent
from app.agent.semantic_search import semantic_search_frames
from app.alerts.rule_engine import check_and_handoff_low_battery, evaluate_event_rules, is_in_restricted_hours
from app.alerts.webhooks import dispatch_alert_webhooks, record_audit_log, send_webhook_payload
from app.api.monitoring import monitoring_manager
from app.core.config import FRAMES_DIR, REPORTS_DIR, VIDEOS_DIR, get_settings
from app.database.session import get_db
from app.database.supabase_sync import get_supabase_status, sync_to_supabase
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
from app.schemas.schemas import (
    AgentChatRequest,
    AgentChatResponse,
    AlertOut,
    AlertUpdateRequest,
    AuditLogOut,
    DetectionOut,
    DroneOut,
    EventOut,
    PatrolScheduleCreate,
    PatrolScheduleOut,
    SystemSettingsOut,
    SystemSettingsUpdate,
    TelemetryOut,
    TrackedEntityProfileOut,
    VideoFrameOut,
    VideoProcessRequest,
    VideoRecordOut,
)
from app.telemetry.osm_service import (
    osm_nearby_features,
    osm_reverse_geocode,
    osm_search_location,
)
from app.telemetry.simulator import (
    DEFAULT_ZONES,
    advance_patrol_telemetry,
    find_nearest_telemetry,
    generate_telemetry_for_location,
)
from app.vision.processor import VisionProcessor
from app.vision.reid import match_or_create_entity_profile


router = APIRouter()
_vision = VisionProcessor()
_agent = SecurityQueryAgent()


def _parse_range_start(range_key: str) -> datetime:
    now = datetime.now(timezone.utc)
    today_start = datetime(now.year, now.month, now.day, 0, 0, 0, tzinfo=timezone.utc)
    if range_key == "today":
        # Include late-night pre-midnight crossover (23:45 yesterday) if needed, or strict today
        return today_start - timedelta(hours=1)
    if range_key == "7d":
        return today_start - timedelta(days=7)
    return today_start - timedelta(days=30)


def _serialize_frame(frame: VideoFrame) -> VideoFrameOut:
    return VideoFrameOut(
        id=frame.id,
        video_id=frame.video_id,
        frame_number=frame.frame_number,
        timestamp=frame.timestamp,
        image_path=frame.image_path,
        image_url=f"/api/frames/{frame.id}/image",
        location=frame.location,
        description=frame.description,
        processing_status=frame.processing_status,
        telemetry_id=frame.telemetry_id,
        is_simulated=frame.is_simulated,
        detections=[DetectionOut.model_validate(d) for d in frame.detections],
        telemetry=TelemetryOut.model_validate(frame.telemetry) if frame.telemetry else None,
    )


def _serialize_event(ev: Event) -> EventOut:
    dets = [DetectionOut.model_validate(d) for d in ev.frame.detections] if ev.frame else []
    tel = TelemetryOut.model_validate(ev.frame.telemetry) if (ev.frame and ev.frame.telemetry) else None
    top_alert = ev.alerts[0] if ev.alerts else None
    return EventOut(
        id=ev.id,
        event_type=ev.event_type,
        description=ev.description,
        location=ev.location,
        timestamp=ev.timestamp,
        severity=ev.severity,
        frame_id=ev.frame_id,
        drone_id=ev.drone_id,
        is_simulated=ev.is_simulated,
        metadata_json=ev.metadata_json,
        detections=dets,
        frame_url=f"/api/frames/{ev.frame_id}/image" if ev.frame_id else None,
        frame_description=ev.frame.description if ev.frame else None,
        telemetry=tel,
        related_alert_id=top_alert.id if top_alert else None,
        related_alert_title=top_alert.title if top_alert else None,
    )


def _serialize_alert(a: Alert) -> AlertOut:
    ev = a.event
    return AlertOut(
        id=a.id,
        event_id=a.event_id,
        title=a.title,
        category=a.category,
        severity=a.severity,
        reason=a.reason,
        recommended_action=a.recommended_action,
        rule_name=a.rule_name,
        status=a.status,
        evidence_json=a.evidence_json,
        created_at=a.created_at,
        acknowledged_at=a.acknowledged_at,
        resolved_at=a.resolved_at,
        location=ev.location if ev else None,
        event_timestamp=ev.timestamp if ev else None,
        frame_id=ev.frame_id if ev else None,
        frame_url=f"/api/frames/{ev.frame_id}/image" if (ev and ev.frame_id) else None,
    )


# ---------------------------------------------------------------------------
# 1. Dashboard Overview
# ---------------------------------------------------------------------------
@router.get("/api/dashboard/summary", summary="Get dynamic property security overview KPIs, telemetry, and charts")
def get_dashboard_summary(
    range: str = Query("today", pattern="^(today|7d|30d)$"),
    zone: Optional[str] = Query(None),
    db: Session = Depends(get_db),
):
    since = _parse_range_start(range)
    events_q = (
        db.query(Event)
        .options(joinedload(Event.frame).joinedload(VideoFrame.detections), joinedload(Event.alerts))
        .filter(Event.timestamp >= since)
    )
    if zone:
        events_q = events_q.filter(Event.location.ilike(f"%{zone}%"))
    events = events_q.order_by(desc(Event.timestamp)).all()

    alerts_q = db.query(Alert).options(joinedload(Alert.event)).order_by(desc(Alert.created_at))
    all_alerts = alerts_q.all()
    if zone:
        alerts = [a for a in all_alerts if a.event and zone.lower() in (a.event.location or "").lower()]
    else:
        alerts = all_alerts

    active_alerts = [a for a in alerts if a.status in ("open", "acknowledged")]
    drone = db.query(Drone).first()
    settings_row = db.query(SystemSettings).first()

    recent_telemetry = []
    if drone:
        recent_telemetry = list(
            reversed(
                db.query(Telemetry)
                .filter(Telemetry.drone_id == drone.id)
                .order_by(desc(Telemetry.timestamp))
                .limit(35)
                .all()
            )
        )

    people_count = 0
    vehicle_count = 0
    other_objects_count = 0
    live_events_count = 0
    simulated_events_count = 0
    object_dist: Counter[str] = Counter()
    event_type_dist: Counter[str] = Counter()
    severity_dist: Counter[str] = Counter({"critical": 0, "high": 0, "medium": 0, "low": 0})
    timeline_buckets: dict[str, dict[str, Any]] = {}

    latest_detections: list[dict[str, Any]] = []
    for ev in events:
        if ev.is_simulated:
            simulated_events_count += 1
        else:
            live_events_count += 1
        event_type_dist[ev.event_type] += 1
        severity_dist[ev.severity] += 1

        sort_key = ev.timestamp.strftime("%Y-%m-%d %H:00") if range == "today" else ev.timestamp.strftime("%Y-%m-%d")
        bucket_label = ev.timestamp.strftime("%H:00") if range == "today" else ev.timestamp.strftime("%b %d")
        if sort_key not in timeline_buckets:
            timeline_buckets[sort_key] = {
                "sort_key": sort_key,
                "label": bucket_label,
                "events": 0,
                "alerts": 0,
                "people": 0,
                "vehicles": 0,
            }
        timeline_buckets[sort_key]["events"] += 1

        if ev.frame:
            for d in ev.frame.detections:
                object_dist[d.object_type] += 1
                if d.object_type == "person":
                    people_count += 1
                    timeline_buckets[sort_key]["people"] += 1
                elif d.object_type in ("truck", "car", "bus", "motorcycle", "bicycle"):
                    vehicle_count += 1
                    timeline_buckets[sort_key]["vehicles"] += 1
                else:
                    other_objects_count += 1
                if len(latest_detections) < 12:
                    latest_detections.append(
                        {
                            "id": d.id,
                            "object_type": d.object_type,
                            "confidence": d.confidence,
                            "tracking_id": d.tracking_id,
                            "location": ev.location,
                            "timestamp": ev.timestamp.isoformat(),
                            "frame_id": ev.frame_id,
                            "color": (d.bounding_box or {}).get("color", "neutral"),
                            "is_simulated": ev.is_simulated,
                        }
                    )

    for a in alerts:
        ts = a.created_at.replace(tzinfo=timezone.utc) if a.created_at.tzinfo is None else a.created_at
        if ts >= since:
            skey = ts.strftime("%Y-%m-%d %H:00") if range == "today" else ts.strftime("%Y-%m-%d")
            blabel = ts.strftime("%H:00") if range == "today" else ts.strftime("%b %d")
            if skey not in timeline_buckets:
                timeline_buckets[skey] = {
                    "sort_key": skey,
                    "label": blabel,
                    "events": 0,
                    "alerts": 0,
                    "people": 0,
                    "vehicles": 0,
                }
            timeline_buckets[skey]["alerts"] += 1

    timeline = [
        {k: v for k, v in item.items() if k != "sort_key"}
        for item in sorted(timeline_buckets.values(), key=lambda x: x["sort_key"])
    ]

    return {
        "range": range,
        "zone": zone,
        "is_demo_data": live_events_count == 0,
        "live_events_count": live_events_count,
        "simulated_events_count": simulated_events_count,
        "monitoring_status": monitoring_manager.status,
        "property_name": settings_row.property_name if settings_row else "Apex Industrial Warehouse",
        "zones": settings_row.zones_json if settings_row else [],
        "kpis": {
            "total_events": len(events),
            "people_detected": people_count,
            "vehicles_detected": vehicle_count,
            "other_objects_detected": other_objects_count,
            "active_alerts": len(active_alerts),
            "drone_status": drone.status if drone else "offline",
            "drone_battery": drone.battery_level if drone else 0.0,
        },
        "drone": DroneOut.model_validate(drone) if drone else None,
        "recent_telemetry": [TelemetryOut.model_validate(t) for t in recent_telemetry],
        "timeline": timeline,
        "event_distribution": [{"name": k.replace("_", " "), "value": v} for k, v in event_type_dist.items()],
        "object_distribution": [{"name": k, "value": v} for k, v in object_dist.most_common()],
        "risk_distribution": [{"name": k.capitalize(), "value": v, "key": k} for k, v in severity_dist.items()],
        "recent_incidents": [_serialize_alert(a) for a in alerts[:6]],
        "recent_events": [_serialize_event(e) for e in events[:8]],
        "latest_detections": latest_detections,
    }


# ---------------------------------------------------------------------------
# 2. Event Explorer
# ---------------------------------------------------------------------------
@router.get("/api/events", response_model=list[EventOut], summary="Search historical indexed drone events")
def list_events(
    object_type: Optional[str] = None,
    location: Optional[str] = None,
    event_type: Optional[str] = None,
    severity: Optional[str] = None,
    q: Optional[str] = None,
    start_time: Optional[str] = None,
    end_time: Optional[str] = None,
    limit: int = Query(100, ge=1, le=500),
    db: Session = Depends(get_db),
):
    query = (
        db.query(Event)
        .options(
            joinedload(Event.frame).joinedload(VideoFrame.detections),
            joinedload(Event.frame).joinedload(VideoFrame.telemetry),
            joinedload(Event.alerts),
        )
        .order_by(desc(Event.timestamp))
    )

    if location:
        query = query.filter(Event.location.ilike(f"%{location}%"))
    if event_type:
        query = query.filter(Event.event_type.ilike(f"%{event_type}%"))
    if severity:
        query = query.filter(Event.severity == severity.lower())
    if q:
        query = query.filter(
            (Event.description.ilike(f"%{q}%"))
            | (Event.location.ilike(f"%{q}%"))
            | (Event.event_type.ilike(f"%{q}%"))
        )
    if start_time:
        try:
            st = datetime.fromisoformat(start_time.replace("Z", "+00:00"))
            query = query.filter(Event.timestamp >= st)
        except ValueError:
            pass
    if end_time:
        try:
            et = datetime.fromisoformat(end_time.replace("Z", "+00:00"))
            query = query.filter(Event.timestamp <= et)
        except ValueError:
            pass

    rows = query.limit(limit).all()

    if object_type:
        ot = object_type.lower().strip()
        filtered = []
        for ev in rows:
            dets = ev.frame.detections if ev.frame else []
            if ot == "vehicle":
                if any(d.object_type in ("truck", "car", "bus") for d in dets) or any(
                    w in ev.description.lower() for w in ("truck", "car", "vehicle")
                ):
                    filtered.append(ev)
            elif any(d.object_type.lower() == ot for d in dets) or ot in ev.description.lower():
                filtered.append(ev)
        rows = filtered

    return [_serialize_event(ev) for ev in rows]


@router.get("/api/events/semantic-search", summary="Semantic TF-IDF search over indexed video frames and events")
def semantic_search_endpoint(
    q: str = Query(..., min_length=2),
    limit: int = Query(12, ge=1, le=50),
    db: Session = Depends(get_db),
):
    return {"query": q, "results": semantic_search_frames(db, query=q, limit=limit)}


@router.get("/api/events/{event_id}", response_model=EventOut, summary="Get full detail for a specific event")
def get_event(event_id: int, db: Session = Depends(get_db)):
    ev = (
        db.query(Event)
        .options(
            joinedload(Event.frame).joinedload(VideoFrame.detections),
            joinedload(Event.frame).joinedload(VideoFrame.telemetry),
            joinedload(Event.alerts),
        )
        .filter(Event.id == event_id)
        .first()
    )
    if not ev:
        raise HTTPException(status_code=404, detail="Event not found")
    return _serialize_event(ev)


# ---------------------------------------------------------------------------
# 3. Security Alerts
# ---------------------------------------------------------------------------
@router.get("/api/alerts", response_model=list[AlertOut], summary="List rule-generated security alerts")
def list_alerts(
    severity: Optional[str] = None,
    category: Optional[str] = None,
    status: Optional[str] = None,
    range: Optional[str] = None,
    db: Session = Depends(get_db),
):
    q = (
        db.query(Alert)
        .options(joinedload(Alert.event))
        .order_by(desc(Alert.created_at))
    )
    if severity:
        q = q.filter(Alert.severity == severity.lower())
    if category:
        q = q.filter(Alert.category.ilike(f"%{category}%"))
    if status:
        q = q.filter(Alert.status == status.lower())
    if range in ("today", "7d", "30d"):
        q = q.filter(Alert.created_at >= _parse_range_start(range))
    return [_serialize_alert(a) for a in q.all()]


@router.patch("/api/alerts/{alert_id}", response_model=AlertOut, summary="Acknowledge, resolve, or reopen an alert")
def update_alert(alert_id: int, payload: AlertUpdateRequest, db: Session = Depends(get_db)):
    alert = db.query(Alert).options(joinedload(Alert.event)).filter(Alert.id == alert_id).first()
    if not alert:
        raise HTTPException(status_code=404, detail="Alert not found")
    now = datetime.now(timezone.utc)
    alert.status = payload.status
    if payload.status == "acknowledged" and alert.acknowledged_at is None:
        alert.acknowledged_at = now
    elif payload.status == "resolved":
        if alert.acknowledged_at is None:
            alert.acknowledged_at = now
        alert.resolved_at = now
    elif payload.status == "open":
        alert.resolved_at = None
    record_audit_log(
        db,
        actor="Security Ops Lead",
        action=f"alert_{payload.status}",
        target_type="alert",
        target_id=str(alert.id),
        details={"title": alert.title, "severity": alert.severity},
    )
    db.commit()
    db.refresh(alert)
    return _serialize_alert(alert)


# ---------------------------------------------------------------------------
# 4. Drone Telemetry & Live Monitoring Controls
# ---------------------------------------------------------------------------
@router.get("/api/telemetry", summary="Get drone status and timestamped telemetry samples")
def get_telemetry(
    limit: int = Query(100, ge=1, le=500),
    drone_id: Optional[int] = None,
    db: Session = Depends(get_db),
):
    drone = (
        db.query(Drone).filter(Drone.id == drone_id).first()
        if drone_id
        else db.query(Drone).order_by(Drone.role.asc(), Drone.id.asc()).first()
    )
    fleet = db.query(Drone).order_by(Drone.role.asc(), Drone.id.asc()).all()
    q = db.query(Telemetry).order_by(desc(Telemetry.timestamp))
    if drone:
        q = q.filter(Telemetry.drone_id == drone.id)
    samples = list(reversed(q.limit(limit).all()))
    settings_row = db.query(SystemSettings).first()
    return {
        "drone": DroneOut.model_validate(drone) if drone else None,
        "fleet": [DroneOut.model_validate(d) for d in fleet],
        "zones": settings_row.zones_json if settings_row else [],
        "geofences": settings_row.geofences_json if settings_row else [],
        "telemetry": [TelemetryOut.model_validate(t) for t in samples],
        "monitoring_status": monitoring_manager.status,
    }


@router.get("/api/monitoring/status", summary="Get simulated live monitoring state")
def get_monitoring_status(db: Session = Depends(get_db)):
    drone = db.query(Drone).first()
    return {
        "status": monitoring_manager.status,
        "playback_speed": monitoring_manager.playback_speed,
        "is_simulated": True,
        "drone": DroneOut.model_validate(drone) if drone else None,
    }


@router.post("/api/monitoring/start", summary="Start simulated live drone monitoring")
async def start_monitoring(speed: float = Query(1.0, ge=0.5, le=4.0)):
    res = monitoring_manager.start(speed=speed)
    await monitoring_manager.broadcast({"type": "status", **res})
    return res


@router.post("/api/monitoring/pause", summary="Pause simulated live drone monitoring")
async def pause_monitoring():
    res = monitoring_manager.pause()
    await monitoring_manager.broadcast({"type": "status", **res})
    return res


@router.post("/api/monitoring/stop", summary="Stop simulated live drone monitoring")
async def stop_monitoring():
    res = monitoring_manager.stop()
    await monitoring_manager.broadcast({"type": "status", **res})
    return res


@router.post("/api/monitoring/ingest-frame", summary="Run live YOLOv8n full-object detection on an incoming camera frame")
async def ingest_live_frame(
    file: UploadFile = File(...),
    location: str = Query("Main Gate"),
    conf: Optional[float] = Query(None, ge=0.10, le=0.90),
    save_snapshot: bool = Query(True),
):
    content = await file.read()
    if not content:
        raise HTTPException(status_code=400, detail="Empty camera frame")
    try:
        payload = monitoring_manager.process_live_frame_sync(
            image_bytes=content,
            location=location,
            persist_record=save_snapshot,
            conf_override=conf,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    await monitoring_manager.broadcast(payload)
    return payload


@router.post("/api/monitoring/stream/start", summary="Connect live RTSP/HTTP/USB camera stream via OpenCV")
async def start_live_camera_stream(
    stream_url: str = Query(..., min_length=1),
    location: str = Query("Main Gate"),
):
    try:
        res = monitoring_manager.start_stream(stream_url=stream_url, location=location)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    await monitoring_manager.broadcast({"type": "status", **res})
    return res


@router.post("/api/telemetry/simulate-step", summary="Advance or dispatch drone along simulated flight route")
async def simulate_telemetry_step(
    target_zone: Optional[str] = Query(None),
    db: Session = Depends(get_db),
):
    drone = db.query(Drone).first()
    settings_row = db.query(SystemSettings).first()
    if not drone or not settings_row:
        raise HTTPException(status_code=500, detail="Drone or system settings not initialized")

    monitoring_manager.step_index += 1
    if target_zone:
        now = datetime.now(timezone.utc)
        tel_data = generate_telemetry_for_location(
            location_name=target_zone,
            timestamp=now,
            battery_level=max(12.0, drone.battery_level - 0.35),
            speed=6.4,
            flight_status="en-route",
            step_idx=monitoring_manager.step_index,
            zones=settings_row.zones_json,
        )
        tel = Telemetry(drone_id=drone.id, **tel_data)
        db.add(tel)
        drone.latitude = tel.latitude
        drone.longitude = tel.longitude
        drone.altitude = tel.altitude
        drone.speed = tel.speed
        drone.heading = tel.heading
        drone.battery_level = tel.battery_level
        drone.current_location = tel.location
        drone.status = "patrolling"
        db.flush()
    else:
        tel = advance_patrol_telemetry(db, drone, monitoring_manager.step_index, zones=settings_row.zones_json)

    ev = Event(
        event_type="telemetry_dispatch" if target_zone else "patrol_waypoint",
        description=f"Drone {drone.drone_name} positioned at {tel.location} (alt {tel.altitude:.1f}m, battery {tel.battery_level:.1f}%).",
        location=tel.location,
        timestamp=tel.timestamp,
        severity="low",
        drone_id=drone.id,
        is_simulated=True,
        metadata_json={"telemetry_id": tel.id, "target_zone": target_zone},
    )
    db.add(ev)
    db.flush()
    evaluate_event_rules(db=db, event=ev, frame=None, detections=[], settings_row=settings_row, drone=drone)
    db.commit()
    db.refresh(drone)
    db.refresh(tel)

    payload = {
        "drone": DroneOut.model_validate(drone).model_dump(mode="json"),
        "telemetry": TelemetryOut.model_validate(tel).model_dump(mode="json"),
    }
    await monitoring_manager.broadcast(
        {
            "type": "telemetry_tick",
            "status": monitoring_manager.status,
            "is_simulated": True,
            "timestamp": tel.timestamp.isoformat(),
            "drone": payload["drone"],
        }
    )
    return payload


@router.post("/api/telemetry/return-home", summary="Command drone to return to Main Gate home dock")
async def return_drone_home(db: Session = Depends(get_db)):
    monitoring_manager.stop()
    drone = db.query(Drone).first()
    if not drone:
        raise HTTPException(status_code=404, detail="Drone not found")

    now = datetime.now(timezone.utc)
    tel_data = generate_telemetry_for_location(
        location_name="Main Gate",
        timestamp=now,
        battery_level=drone.battery_level,
        speed=0.0,
        flight_status="returning",
        step_idx=0,
    )
    tel = Telemetry(drone_id=drone.id, **tel_data)
    db.add(tel)
    drone.latitude = tel.latitude
    drone.longitude = tel.longitude
    drone.altitude = 12.0
    drone.speed = 0.0
    drone.heading = 0.0
    drone.current_location = "Main Gate"
    drone.status = "standby"
    db.commit()
    db.refresh(drone)
    db.refresh(tel)
    return {
        "drone": DroneOut.model_validate(drone),
        "telemetry": TelemetryOut.model_validate(tel),
    }


@router.post("/api/telemetry/recharge", summary="Recharge docked drone battery to 98%")
def recharge_drone(db: Session = Depends(get_db)):
    drone = db.query(Drone).first()
    if not drone:
        raise HTTPException(status_code=404, detail="Drone not found")
    now = datetime.now(timezone.utc)
    drone.battery_level = 98.0
    drone.status = "standby"
    drone.speed = 0.0
    tel = Telemetry(
        drone_id=drone.id,
        timestamp=now,
        latitude=drone.latitude,
        longitude=drone.longitude,
        altitude=drone.altitude,
        speed=0.0,
        heading=drone.heading,
        battery_level=98.0,
        flight_status="docked",
        location=drone.current_location,
    )
    db.add(tel)
    db.commit()
    db.refresh(drone)
    return {"drone": DroneOut.model_validate(drone), "telemetry": TelemetryOut.model_validate(tel)}


@router.get("/api/osm/search", summary="Search real-world locations using OpenStreetMap Nominatim API")
async def search_osm(q: str = Query(..., min_length=2), limit: int = Query(5, ge=1, le=10)):
    return await osm_search_location(query=q, limit=limit)


@router.get("/api/osm/reverse", summary="Reverse-geocode GPS coordinates using OpenStreetMap Nominatim API")
async def reverse_osm(lat: float, lon: float):
    return await osm_reverse_geocode(lat=lat, lon=lon)


@router.get("/api/osm/nearby", summary="Fetch nearby perimeter features from OpenStreetMap Overpass API")
async def nearby_osm(lat: float, lon: float, radius: int = Query(250, ge=50, le=1000)):
    return await osm_nearby_features(lat=lat, lon=lon, radius_m=radius)


@router.post("/api/telemetry/relocate", summary="Relocate monitoring zones and drone to an OpenStreetMap coordinate")
async def relocate_to_osm(
    lat: float,
    lon: float,
    label: str = Query("Selected OSM Site"),
    db: Session = Depends(get_db),
):
    drone = db.query(Drone).first()
    settings_row = db.query(SystemSettings).first()
    if not drone or not settings_row:
        raise HTTPException(status_code=500, detail="System not initialized")

    offsets = [
        (0.00035, -0.00095),
        (0.00065, 0.00085),
        (-0.00045, 0.00145),
        (-0.00085, -0.00025),
    ]
    base_zones = settings_row.zones_json or DEFAULT_ZONES
    new_zones = []
    for idx, z in enumerate(base_zones):
        dlat, dlon = offsets[idx % len(offsets)]
        new_zones.append({**z, "latitude": round(lat + dlat, 6), "longitude": round(lon + dlon, 6)})

    settings_row.zones_json = new_zones
    settings_row.property_address = label[:240]

    now = datetime.now(timezone.utc)
    main_z = new_zones[0]
    drone.latitude = main_z["latitude"]
    drone.longitude = main_z["longitude"]
    drone.current_location = main_z["name"]
    drone.status = "standby"
    drone.speed = 0.0

    tel = Telemetry(
        drone_id=drone.id,
        timestamp=now,
        latitude=drone.latitude,
        longitude=drone.longitude,
        altitude=drone.altitude,
        speed=0.0,
        heading=drone.heading,
        battery_level=drone.battery_level,
        flight_status="relocated",
        location=main_z["name"],
    )
    db.add(tel)
    db.commit()
    db.refresh(drone)
    db.refresh(tel)
    return {
        "drone": DroneOut.model_validate(drone),
        "zones": new_zones,
        "telemetry": TelemetryOut.model_validate(tel),
        "address": label,
    }


@router.websocket("/ws/monitoring")
async def ws_monitoring(websocket: WebSocket):
    await monitoring_manager.connect(websocket)
    try:
        while True:
            msg = await websocket.receive_text()
            if msg == "ping":
                await websocket.send_json({"type": "pong"})
    except WebSocketDisconnect:
        monitoring_manager.disconnect(websocket)


# ---------------------------------------------------------------------------
# 5. Video Intelligence (Upload, OpenCV Extraction, YOLOv8/Tracker Processing)
# ---------------------------------------------------------------------------
@router.get("/api/videos", response_model=list[VideoRecordOut], summary="List uploaded and sample videos")
def list_videos(
    include_live: bool = Query(False),
    db: Session = Depends(get_db),
):
    q = db.query(VideoRecord)
    if not include_live:
        q = q.filter(VideoRecord.id != "live-camera-stream")
    return q.order_by(desc(VideoRecord.created_at)).all()


@router.delete("/api/videos/{video_id}", summary="Delete an uploaded video and its extracted frames")
def delete_video(video_id: str, db: Session = Depends(get_db)):
    if video_id.startswith("demo-") or video_id == "live-camera-stream":
        raise HTTPException(status_code=400, detail="Built-in demonstration and system streams cannot be deleted")
    vid = db.query(VideoRecord).filter(VideoRecord.id == video_id).first()
    if not vid:
        raise HTTPException(status_code=404, detail="Video not found")
    db.delete(vid)
    db.commit()
    return {"deleted": True, "id": video_id}


@router.get("/api/videos/{video_id}/stream", summary="Serve video file for playback")
def stream_video(video_id: str, db: Session = Depends(get_db)):
    vid = db.query(VideoRecord).filter(VideoRecord.id == video_id).first()
    if not vid or not Path(vid.video_path).exists():
        raise HTTPException(status_code=404, detail="Video not found")
    return FileResponse(vid.video_path, media_type="video/mp4", filename=vid.filename)


@router.post("/api/video/upload", response_model=VideoRecordOut, summary="Upload a recorded drone video file")
async def upload_video(
    file: UploadFile = File(...),
    title: Optional[str] = None,
    db: Session = Depends(get_db),
):
    uploads_dir = VIDEOS_DIR / "uploads"
    uploads_dir.mkdir(parents=True, exist_ok=True)
    video_id = f"vid-{uuid.uuid4().hex[:8]}"
    ext = Path(file.filename or "upload.mp4").suffix or ".mp4"
    dest = uploads_dir / f"{video_id}{ext}"

    content = await file.read()
    if not content:
        raise HTTPException(status_code=400, detail="Uploaded file is empty")
    dest.write_bytes(content)

    record = VideoRecord(
        id=video_id,
        filename=file.filename or dest.name,
        title=title or f"Uploaded Feed: {file.filename or dest.name}",
        video_path=str(dest),
        status="uploaded",
        detector_backend="pending",
        is_simulated=False,
    )
    db.add(record)
    db.commit()
    db.refresh(record)
    return record


@router.post("/api/video/process", summary="Extract frames with OpenCV, detect/track objects, and evaluate rules")
async def process_video(payload: VideoProcessRequest, db: Session = Depends(get_db)):
    vid = db.query(VideoRecord).filter(VideoRecord.id == payload.video_id).first()
    if not vid:
        raise HTTPException(status_code=404, detail="Video record not found")
    if vid.id == "live-camera-stream":
        raise HTTPException(
            status_code=400,
            detail="Live camera stream frames are already indexed continuously; choose a recorded video file.",
        )
    video_path = Path(vid.video_path)
    if not video_path.exists():
        raise HTTPException(status_code=404, detail="Video file missing on disk")

    settings_row = db.query(SystemSettings).first()
    drone = db.query(Drone).first()
    if not settings_row or not drone:
        raise HTTPException(status_code=500, detail="System settings or drone not initialized")

    location = payload.location or "Main Gate"
    conf = payload.confidence_threshold or settings_row.confidence_threshold
    interval = payload.interval_sec or get_settings().frame_extraction_interval_sec

    start_ts = datetime.now(timezone.utc)
    if payload.simulate_restricted_hour:
        start_ts = start_ts.replace(hour=23, minute=55, second=0, microsecond=0)

    restricted_hours = is_in_restricted_hours(
        start_ts, settings_row.restricted_hours_start, settings_row.restricted_hours_end
    )

    vid.status = "processing"
    db.flush()

    # Clear prior frames, events & alerts for this uploaded video if re-processing
    if not vid.id.startswith("demo-"):
        old_frame_ids = [r[0] for r in db.query(VideoFrame.id).filter(VideoFrame.video_id == vid.id).all()]
        if old_frame_ids:
            old_events = db.query(Event).filter(Event.frame_id.in_(old_frame_ids)).all()
            for old_ev in old_events:
                db.delete(old_ev)
        db.query(VideoFrame).filter(VideoFrame.video_id == vid.id).delete()
        db.flush()

    result = _vision.extract_and_analyze(
        video_path=video_path,
        video_id=f"{vid.id}-run-{uuid.uuid4().hex[:4]}" if vid.id.startswith("demo-") else vid.id,
        start_time=start_ts,
        location=location,
        interval_sec=interval,
        conf_thresh=conf,
        restricted_hours=restricted_hours,
    )

    vid.fps = result["fps"]
    vid.duration_sec = result["duration_sec"]
    vid.total_frames = result["total_frames"]
    vid.detector_backend = result["detector_backend"]
    vid.summary = result["summary"]
    vid.status = "processed"

    created_frames: list[VideoFrame] = []
    created_events: list[Event] = []
    created_alerts: list[Alert] = []

    for idx, fr in enumerate(result["frames"]):
        tel = find_nearest_telemetry(db, drone.id, fr["timestamp"])
        if tel is None:
            tel_data = generate_telemetry_for_location(
                location_name=location,
                timestamp=fr["timestamp"],
                battery_level=drone.battery_level,
                step_idx=idx,
            )
            tel = Telemetry(drone_id=drone.id, **tel_data)
            db.add(tel)
            db.flush()

        frame_row = VideoFrame(
            video_id=vid.id,
            frame_number=fr["frame_number"],
            timestamp=fr["timestamp"],
            image_path=fr["image_path"],
            location=location,
            description=fr["description"],
            processing_status="processed",
            telemetry_id=tel.id,
            is_simulated=vid.is_simulated,
        )
        db.add(frame_row)
        db.flush()

        det_rows: list[Detection] = []
        for d in fr["detections"]:
            d_row = Detection(
                frame_id=frame_row.id,
                object_type=d.object_type,
                confidence=d.confidence,
                tracking_id=d.tracking_id,
                bounding_box=d.to_bbox_dict(),
            )
            db.add(d_row)
            det_rows.append(d_row)
            if d.object_type in ("person", "truck", "car", "bus"):
                match_or_create_entity_profile(
                    db=db,
                    object_type=d.object_type,
                    color_label=d.color_label,
                    crop=None,
                    bbox=d.to_bbox_dict(),
                    location=location,
                    timestamp=fr["timestamp"],
                    frame_id=frame_row.id,
                )
        db.flush()

        # Index event for every frame with detections (or milestone frames)
        if det_rows or idx == 0:
            ev_type = "object_detected" if det_rows else "perimeter_scan"
            if any(d.object_type in ("truck", "car") for d in det_rows):
                ev_type = "vehicle_activity"
            elif any(d.object_type == "person" for d in det_rows):
                ev_type = "person_detected"

            ev = Event(
                event_type=ev_type,
                description=fr["description"],
                location=location,
                timestamp=fr["timestamp"],
                severity="medium" if restricted_hours and det_rows else "low",
                frame_id=frame_row.id,
                drone_id=drone.id,
                is_simulated=vid.is_simulated,
                metadata_json={"video_id": vid.id, "detector": result["detector_backend"]},
            )
            db.add(ev)
            db.flush()

            alerts = evaluate_event_rules(
                db=db,
                event=ev,
                frame=frame_row,
                detections=det_rows,
                settings_row=settings_row,
                drone=drone,
            )
            for a in alerts:
                await dispatch_alert_webhooks(db, a, settings_row)
            created_events.append(ev)
            created_alerts.extend(alerts)

        created_frames.append(frame_row)

    db.commit()

    # Reload frames with detections for response
    loaded_frames = (
        db.query(VideoFrame)
        .options(joinedload(VideoFrame.detections), joinedload(VideoFrame.telemetry))
        .filter(VideoFrame.id.in_([f.id for f in created_frames]))
        .order_by(VideoFrame.frame_number.asc())
        .all()
    )
    return {
        "video": VideoRecordOut.model_validate(vid),
        "frames_processed": len(loaded_frames),
        "events_created": len(created_events),
        "alerts_generated": len(created_alerts),
        "alerts": [_serialize_alert(a) for a in created_alerts],
        "frames": [_serialize_frame(f) for f in loaded_frames],
    }


@router.get("/api/video/frames", response_model=list[VideoFrameOut], summary="List extracted video frames and detections")
def list_video_frames(
    video_id: Optional[str] = None,
    exclude_live: bool = Query(False),
    order: str = Query("desc", pattern="^(asc|desc)$"),
    limit: int = Query(100, ge=1, le=300),
    db: Session = Depends(get_db),
):
    q = db.query(VideoFrame).options(joinedload(VideoFrame.detections), joinedload(VideoFrame.telemetry))
    if video_id:
        q = q.filter(VideoFrame.video_id == video_id)
    elif exclude_live:
        q = q.filter(VideoFrame.video_id != "live-camera-stream")
    if order == "asc":
        q = q.order_by(VideoFrame.id.asc())
    else:
        q = q.order_by(desc(VideoFrame.timestamp), VideoFrame.frame_number.asc())
    return [_serialize_frame(f) for f in q.limit(limit).all()]


@router.get("/api/frames/{frame_id}", response_model=VideoFrameOut, summary="Inspect a single frame analysis")
def get_frame(frame_id: int, db: Session = Depends(get_db)):
    frame = (
        db.query(VideoFrame)
        .options(joinedload(VideoFrame.detections), joinedload(VideoFrame.telemetry))
        .filter(VideoFrame.id == frame_id)
        .first()
    )
    if not frame:
        raise HTTPException(status_code=404, detail="Frame not found")
    return _serialize_frame(frame)


@router.get("/api/frames/{frame_id}/image", summary="Fetch frame JPEG image")
def get_frame_image(frame_id: int, db: Session = Depends(get_db)):
    frame = db.query(VideoFrame).filter(VideoFrame.id == frame_id).first()
    if not frame:
        raise HTTPException(status_code=404, detail="Frame not found")
    img_file = FRAMES_DIR / frame.image_path
    if not img_file.exists():
        raise HTTPException(status_code=404, detail="Frame image file not found")
    return FileResponse(
        str(img_file),
        media_type="image/jpeg",
        headers={"Cache-Control": "public, max-age=86400"},
    )


# ---------------------------------------------------------------------------
# 6. AI Security Agent
# ---------------------------------------------------------------------------
@router.post("/api/agent/chat", response_model=AgentChatResponse, summary="Ask the AI Security Analyst a question")
async def chat_with_agent(payload: AgentChatRequest, db: Session = Depends(get_db)):
    res = await _agent.answer_question(
        db=db,
        question=payload.message,
        conversation_id=payload.conversation_id,
    )
    return AgentChatResponse(**res)


@router.get("/api/agent/history", summary="Retrieve conversation history for the AI Security Analyst")
def get_agent_history(
    conversation_id: Optional[str] = None,
    limit: int = Query(30, ge=1, le=100),
    db: Session = Depends(get_db),
):
    q = db.query(AgentConversation).order_by(AgentConversation.timestamp.asc())
    if conversation_id:
        q = q.filter(AgentConversation.conversation_id == conversation_id)
    rows = q.limit(limit).all()
    return [
        {
            "id": r.id,
            "conversation_id": r.conversation_id,
            "user_message": r.user_message,
            "agent_response": r.agent_response,
            "references": (r.references_json or {}).get("references", []),
            "intent": (r.references_json or {}).get("intent", "general"),
            "reasoning_steps": (r.references_json or {}).get("reasoning_steps", []),
            "timestamp": r.timestamp.isoformat(),
        }
        for r in rows
    ]


# ---------------------------------------------------------------------------
# 7. Reports & Analytics
# ---------------------------------------------------------------------------
@router.get("/api/analytics/summary", summary="Get aggregated analytics for Reports & Analytics")
def get_analytics_summary(
    range: str = Query("30d", pattern="^(today|7d|30d)$"),
    db: Session = Depends(get_db),
):
    since = _parse_range_start(range)
    events = (
        db.query(Event)
        .options(joinedload(Event.frame).joinedload(VideoFrame.detections))
        .filter(Event.timestamp >= since)
        .order_by(Event.timestamp.asc())
        .all()
    )
    alerts = db.query(Alert).filter(Alert.created_at >= since).all()

    daily_map: dict[str, dict[str, Any]] = defaultdict(
        lambda: {"date": "", "events": 0, "people": 0, "vehicles": 0, "incidents": 0}
    )
    location_counts: Counter[str] = Counter()
    object_counts: Counter[str] = Counter()
    alert_sev_counts: Counter[str] = Counter()
    alert_cat_counts: Counter[str] = Counter()

    for ev in events:
        dkey = ev.timestamp.strftime("%Y-%m-%d")
        daily_map[dkey]["date"] = dkey
        daily_map[dkey]["events"] += 1
        location_counts[ev.location] += 1
        if ev.frame:
            for d in ev.frame.detections:
                object_counts[d.object_type] += 1
                if d.object_type == "person":
                    daily_map[dkey]["people"] += 1
                elif d.object_type in ("truck", "car", "bus"):
                    daily_map[dkey]["vehicles"] += 1

    for a in alerts:
        dkey = a.created_at.strftime("%Y-%m-%d")
        daily_map[dkey]["date"] = dkey
        daily_map[dkey]["incidents"] += 1
        alert_sev_counts[a.severity] += 1
        alert_cat_counts[a.category] += 1

    daily_trends = sorted(daily_map.values(), key=lambda x: x["date"])

    return {
        "range": range,
        "total_events": len(events),
        "total_alerts": len(alerts),
        "total_detections": sum(object_counts.values()),
        "daily_trends": daily_trends,
        "object_distribution": [{"name": k, "value": v} for k, v in object_counts.most_common()],
        "alert_severity_distribution": [{"name": k.capitalize(), "value": v} for k, v in alert_sev_counts.items()],
        "alert_category_distribution": [{"name": k, "value": v} for k, v in alert_cat_counts.items()],
        "monitored_locations": [{"location": k, "count": v} for k, v in location_counts.most_common()],
    }


@router.get("/api/analytics/export", summary="Export historical events and detections as CSV")
def export_analytics_csv(
    range: str = Query("30d", pattern="^(today|7d|30d)$"),
    db: Session = Depends(get_db),
):
    since = _parse_range_start(range)
    events = (
        db.query(Event)
        .options(joinedload(Event.frame).joinedload(VideoFrame.detections), joinedload(Event.alerts))
        .filter(Event.timestamp >= since)
        .order_by(desc(Event.timestamp))
        .all()
    )
    rows = []
    for ev in events:
        dets = ev.frame.detections if ev.frame else []
        objs = ", ".join(f"{d.object_type}({d.tracking_id or 'N/A'})" for d in dets) or "None"
        rows.append(
            {
                "event_id": ev.id,
                "timestamp_utc": ev.timestamp.isoformat(),
                "event_type": ev.event_type,
                "severity": ev.severity,
                "location": ev.location,
                "detected_objects": objs,
                "description": ev.description,
                "frame_id": ev.frame_id,
                "related_alerts": ", ".join(a.title for a in ev.alerts) if ev.alerts else "",
                "is_simulated": ev.is_simulated,
            }
        )
    df = pd.DataFrame(rows)
    buf = io.StringIO()
    df.to_csv(buf, index=False)
    buf.seek(0)
    filename = f"droneguard_security_report_{range}.csv"
    return StreamingResponse(
        iter([buf.getvalue()]),
        media_type="text/csv",
        headers={"Content-Disposition": f"attachment; filename={filename}"},
    )


# ---------------------------------------------------------------------------
# 8. Settings & Automated Test Report
# ---------------------------------------------------------------------------
@router.get("/api/settings", response_model=SystemSettingsOut, summary="Get property, zone, and alert rule settings")
def get_system_settings(db: Session = Depends(get_db)):
    row = db.query(SystemSettings).first()
    if not row:
        raise HTTPException(status_code=404, detail="Settings not initialized")
    return row


@router.put("/api/settings", response_model=SystemSettingsOut, summary="Update monitoring zones, thresholds, and preferences")
def update_system_settings(payload: SystemSettingsUpdate, db: Session = Depends(get_db)):
    row = db.query(SystemSettings).first()
    if not row:
        raise HTTPException(status_code=404, detail="Settings not initialized")
    data = payload.model_dump(exclude_unset=True)
    for k, v in data.items():
        setattr(row, k, v)
    row.updated_at = datetime.now(timezone.utc)
    record_audit_log(
        db,
        actor="Security Ops Lead",
        action="settings_updated",
        target_type="system_settings",
        target_id="1",
        details={"updated_fields": list(data.keys())},
    )
    db.commit()
    db.refresh(row)
    return row


@router.get("/api/system/tests", summary="Get latest automated test suite report")
def get_test_report():
    report_path = REPORTS_DIR / "test_results.json"
    if report_path.exists():
        return json.loads(report_path.read_text(encoding="utf-8"))
    return {"status": "not_run_yet", "tests": [], "passed": 0, "total": 0}


# ---------------------------------------------------------------------------
# 9. Re-ID Entities, Multi-Drone Fleet, Schedules, Webhooks, Audit & MJPEG
# ---------------------------------------------------------------------------
@router.get("/api/entities", response_model=list[TrackedEntityProfileOut], summary="List visual Re-ID and plate profiles")
def list_entity_profiles(
    object_type: Optional[str] = None,
    db: Session = Depends(get_db),
):
    q = db.query(TrackedEntityProfile).order_by(desc(TrackedEntityProfile.last_seen))
    if object_type:
        q = q.filter(TrackedEntityProfile.object_type == object_type.lower())
    return q.limit(100).all()


@router.get("/api/drones", response_model=list[DroneOut], summary="List all registered drones in the fleet")
def list_drones(db: Session = Depends(get_db)):
    return db.query(Drone).order_by(Drone.role.asc(), Drone.id.asc()).all()


@router.post("/api/drones/{drone_id}/activate", response_model=DroneOut, summary="Set active primary patrol drone")
def activate_drone(drone_id: int, db: Session = Depends(get_db)):
    target = db.query(Drone).filter(Drone.id == drone_id).first()
    if not target:
        raise HTTPException(status_code=404, detail="Drone not found")
    for d in db.query(Drone).all():
        if d.id == target.id:
            d.role = "primary"
            d.status = "patrolling"
            d.altitude = max(32.0, d.altitude)
        else:
            d.role = "standby"
            if d.status == "patrolling":
                d.status = "standby"
                d.speed = 0.0
    record_audit_log(
        db,
        actor="Security Ops Lead",
        action="drone_activated",
        target_type="drone",
        target_id=str(target.id),
        details={"drone_name": target.drone_name},
    )
    db.commit()
    db.refresh(target)
    return target


@router.post("/api/drones/{drone_id}/dispatch", summary="Dispatch specific fleet drone to a target zone")
async def dispatch_specific_drone(
    drone_id: int,
    target_zone: str = Query("Main Gate"),
    db: Session = Depends(get_db),
):
    target = db.query(Drone).filter(Drone.id == drone_id).first()
    settings_row = db.query(SystemSettings).first()
    if not target or not settings_row:
        raise HTTPException(status_code=404, detail="Drone or settings not found")

    now = datetime.now(timezone.utc)
    tel_data = generate_telemetry_for_location(
        location_name=target_zone,
        timestamp=now,
        battery_level=max(12.0, target.battery_level - 0.3),
        speed=6.5,
        flight_status="patrolling",
        zones=settings_row.zones_json,
    )
    tel = Telemetry(drone_id=target.id, **tel_data)
    db.add(tel)
    target.latitude = tel.latitude
    target.longitude = tel.longitude
    target.altitude = tel.altitude
    target.speed = tel.speed
    target.heading = tel.heading
    target.battery_level = tel.battery_level
    target.current_location = tel.location
    target.status = "patrolling"

    ev = Event(
        event_type="fleet_dispatch",
        description=f"Dispatched {target.drone_name} to {target_zone}.",
        location=target_zone,
        timestamp=now,
        severity="low",
        drone_id=target.id,
        is_simulated=True,
    )
    db.add(ev)
    record_audit_log(
        db,
        actor="Security Ops Lead",
        action="fleet_dispatch",
        target_type="drone",
        target_id=str(target.id),
        details={"drone": target.drone_name, "zone": target_zone},
    )
    db.commit()
    db.refresh(target)
    return {"drone": DroneOut.model_validate(target), "telemetry": TelemetryOut.model_validate(tel)}


@router.post("/api/drones/{drone_id}/simulate-low-battery", summary="Test low-battery alert and automatic standby handoff")
def simulate_low_battery_handoff(drone_id: int, db: Session = Depends(get_db)):
    drone = db.query(Drone).filter(Drone.id == drone_id).first()
    settings_row = db.query(SystemSettings).first()
    if not drone or not settings_row:
        raise HTTPException(status_code=404, detail="Drone not found")

    now = datetime.now(timezone.utc)
    drone.battery_level = max(10.0, float(settings_row.battery_warning_threshold - 4))
    ev = Event(
        event_type="drone_battery_low",
        description=f"{drone.drone_name} battery dropped to {drone.battery_level:.1f}%.",
        location=drone.current_location,
        timestamp=now,
        severity="high",
        drone_id=drone.id,
        is_simulated=True,
    )
    db.add(ev)
    db.flush()
    alerts = evaluate_event_rules(db=db, event=ev, frame=None, detections=[], settings_row=settings_row, drone=drone)
    promoted = db.query(Drone).filter(Drone.role == "primary").first()
    db.commit()
    return {
        "low_battery_drone": DroneOut.model_validate(drone),
        "promoted_drone": DroneOut.model_validate(promoted) if promoted else None,
        "alerts_created": len(alerts),
    }


@router.get("/api/schedules", response_model=list[PatrolScheduleOut], summary="List scheduled patrol missions")
def list_schedules(db: Session = Depends(get_db)):
    return db.query(PatrolSchedule).order_by(PatrolSchedule.id.asc()).all()


@router.post("/api/schedules", response_model=PatrolScheduleOut, summary="Create a scheduled patrol mission")
def create_schedule(payload: PatrolScheduleCreate, db: Session = Depends(get_db)):
    row = PatrolSchedule(**payload.model_dump())
    db.add(row)
    record_audit_log(
        db,
        actor="Security Ops Lead",
        action="schedule_created",
        target_type="patrol_schedule",
        details=payload.model_dump(),
    )
    db.commit()
    db.refresh(row)
    return row


@router.patch("/api/schedules/{schedule_id}/toggle", response_model=PatrolScheduleOut, summary="Enable or pause a patrol schedule")
def toggle_schedule(schedule_id: int, db: Session = Depends(get_db)):
    row = db.query(PatrolSchedule).filter(PatrolSchedule.id == schedule_id).first()
    if not row:
        raise HTTPException(status_code=404, detail="Schedule not found")
    row.enabled = not row.enabled
    db.commit()
    db.refresh(row)
    return row


@router.post("/api/schedules/{schedule_id}/run", summary="Execute a scheduled patrol mission immediately")
def run_schedule_now(schedule_id: int, db: Session = Depends(get_db)):
    row = db.query(PatrolSchedule).filter(PatrolSchedule.id == schedule_id).first()
    drone = db.query(Drone).order_by(Drone.role.asc(), Drone.id.asc()).first()
    settings_row = db.query(SystemSettings).first()
    if not row or not drone or not settings_row:
        raise HTTPException(status_code=404, detail="Schedule or drone not found")

    now = datetime.now(timezone.utc)
    tel_data = generate_telemetry_for_location(
        location_name=row.zone_name,
        timestamp=now,
        battery_level=max(15.0, drone.battery_level - 0.5),
        speed=5.8,
        flight_status="patrolling",
        zones=settings_row.zones_json,
    )
    tel = Telemetry(drone_id=drone.id, **tel_data)
    db.add(tel)
    drone.latitude = tel.latitude
    drone.longitude = tel.longitude
    drone.current_location = tel.location
    drone.status = "patrolling"
    row.last_run_at = now

    ev = Event(
        event_type="scheduled_patrol",
        description=f"Executed scheduled mission '{row.name}' over {row.zone_name}.",
        location=row.zone_name,
        timestamp=now,
        severity="low",
        drone_id=drone.id,
        is_simulated=True,
    )
    db.add(ev)
    record_audit_log(
        db,
        actor="Patrol Scheduler",
        action="schedule_executed",
        target_type="patrol_schedule",
        target_id=str(row.id),
        details={"name": row.name, "zone": row.zone_name},
    )
    db.commit()
    return {"schedule": PatrolScheduleOut.model_validate(row), "telemetry": TelemetryOut.model_validate(tel)}


@router.delete("/api/schedules/{schedule_id}", summary="Delete a patrol schedule")
def delete_schedule(schedule_id: int, db: Session = Depends(get_db)):
    row = db.query(PatrolSchedule).filter(PatrolSchedule.id == schedule_id).first()
    if not row:
        raise HTTPException(status_code=404, detail="Schedule not found")
    db.delete(row)
    db.commit()
    return {"deleted": True, "id": schedule_id}


@router.get("/api/analytics/shift-briefing", summary="Generate AI executive shift briefing")
async def get_shift_briefing(range: str = Query("24h"), db: Session = Depends(get_db)):
    return await _agent.generate_shift_briefing(db, range_label=range)


@router.get("/api/audit-logs", response_model=list[AuditLogOut], summary="List operator and AI-agent audit logs")
def list_audit_logs(limit: int = Query(50, ge=1, le=200), db: Session = Depends(get_db)):
    return db.query(AuditLog).order_by(desc(AuditLog.timestamp)).limit(limit).all()


@router.post("/api/webhooks/test", summary="Test configured Slack/Discord/custom alert webhook")
async def test_webhook(db: Session = Depends(get_db)):
    row = db.query(SystemSettings).first()
    if not row:
        raise HTTPException(status_code=404, detail="Settings not initialized")
    cfg = row.webhooks_json or {}
    payload = {"text": "[DroneGuard AI] Webhook connectivity test succeeded."}
    results = []
    for key in ("slack_webhook_url", "discord_webhook_url", "custom_webhook_url"):
        url = cfg.get(key, "")
        if url:
            body = {"content": payload["text"]} if key == "discord_webhook_url" else payload
            ok, msg = await send_webhook_payload(url, body)
            results.append({"target": key, "ok": ok, "detail": msg})
    if not results:
        record_audit_log(
            db,
            actor="Security Ops Lead",
            action="webhook_test_dry_run",
            target_type="webhooks",
            details={"message": "No external webhook URL configured; verified local payload format."},
        )
        db.commit()
        return {"tested": 0, "status": "no_urls_configured", "results": []}
    record_audit_log(
        db,
        actor="Security Ops Lead",
        action="webhook_tested",
        target_type="webhooks",
        details={"results": results},
    )
    db.commit()
    return {"tested": len(results), "status": "completed", "results": results}


@router.get("/api/monitoring/mjpeg", summary="Low-latency multipart MJPEG live video stream")
async def stream_mjpeg():
    async def _gen():
        while True:
            jpg = monitoring_manager.latest_annotated_jpeg
            if jpg is None:
                # Serve fallback latest live/demo frame if camera not pushed yet
                latest_files = sorted((FRAMES_DIR / "live-camera-stream").glob("*.jpg"))
                if latest_files:
                    jpg = latest_files[-1].read_bytes()
            if jpg:
                yield (
                    b"--frame\r\n"
                    b"Content-Type: image/jpeg\r\n\r\n" + jpg + b"\r\n"
                )
            await asyncio.sleep(0.15)

    import asyncio
    return StreamingResponse(_gen(), media_type="multipart/x-mixed-replace; boundary=frame")


@router.get("/api/supabase/status", summary="Inspect Supabase Postgres connectivity and cloud vs local row counts")
def supabase_status(refresh: bool = Query(False), db: Session = Depends(get_db)):
    return get_supabase_status(db, force_refresh=refresh)


@router.post("/api/supabase/sync", summary="Synchronize local SQLite intelligence records to Supabase Postgres")
def supabase_sync(
    authorization: Optional[str] = Header(default=None),
    db: Session = Depends(get_db),
):
    token = None
    if authorization and authorization.lower().startswith("bearer "):
        token = authorization[7:].strip()
    return sync_to_supabase(db, auth_token=token)
