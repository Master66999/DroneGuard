"""Security Reasoning Engine & Configurable Alert Generation Engine."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any, Optional

from sqlalchemy.orm import Session

from app.alerts.webhooks import record_audit_log
from app.models.models import Alert, Detection, Drone, Event, SystemSettings, VideoFrame


def point_in_polygon(lat: float, lon: float, polygon: list[list[float]]) -> bool:
    """Ray-casting point-in-polygon check for custom Leaflet geofences."""
    if len(polygon) < 3:
        return False
    inside = False
    j = len(polygon) - 1
    for i in range(len(polygon)):
        yi, xi = polygon[i][0], polygon[i][1]
        yj, xj = polygon[j][0], polygon[j][1]
        intersect = ((yi > lat) != (yj > lat)) and (
            lon < (xj - xi) * (lat - yi) / ((yj - yi) or 1e-12) + xi
        )
        if intersect:
            inside = not inside
        j = i
    return inside


def check_and_handoff_low_battery(
    db: Session,
    drone: Drone,
    settings_row: SystemSettings,
) -> Optional[Drone]:
    """If primary drone battery drops below threshold, automatically hand off patrol to standby unit."""
    if drone.battery_level > settings_row.battery_warning_threshold:
        return None
    standby = (
        db.query(Drone)
        .filter(Drone.id != drone.id, Drone.battery_level >= 50.0, Drone.status != "offline")
        .order_by(Drone.battery_level.desc())
        .first()
    )
    if not standby:
        return None

    drone.status = "returning"
    drone.role = "standby"
    drone.speed = 0.0
    standby.role = "primary"
    standby.status = "patrolling"
    standby.current_location = drone.current_location
    standby.latitude = drone.latitude
    standby.longitude = drone.longitude
    standby.altitude = 36.0
    standby.speed = 5.4

    record_audit_log(
        db,
        actor="Fleet Autonomy",
        action="low_battery_handoff",
        target_type="drone",
        target_id=str(standby.id),
        details={
            "returning_drone": drone.drone_name,
            "returning_battery": drone.battery_level,
            "promoted_drone": standby.drone_name,
            "promoted_battery": standby.battery_level,
        },
    )
    db.flush()
    return standby


def _parse_hhmm(value: str) -> tuple[int, int]:
    parts = value.strip().split(":")
    return int(parts[0]), int(parts[1])


def is_in_restricted_hours(ts: datetime, start_hhmm: str, end_hhmm: str) -> bool:
    """Return True if timestamp local/UTC hour:minute falls within configured restricted hours."""
    sh, sm = _parse_hhmm(start_hhmm)
    eh, em = _parse_hhmm(end_hhmm)
    cur = ts.hour * 60 + ts.minute
    start_m = sh * 60 + sm
    end_m = eh * 60 + em
    if start_m <= end_m:
        return start_m <= cur <= end_m
    # Overnight window (e.g. 22:00 to 05:00)
    return cur >= start_m or cur <= end_m


def _zone_is_restricted(location: str, zones_json: list[dict[str, Any]]) -> bool:
    for z in zones_json:
        if z.get("name", "").lower() == location.lower():
            return bool(z.get("restricted", False))
    return False


def _alert_exists(
    db: Session,
    rule_name: str,
    tracking_id: Optional[str] = None,
    location: Optional[str] = None,
    since_ts: Optional[datetime] = None,
) -> bool:
    """Avoid creating duplicate alerts for the same ongoing incident window at a location."""
    q = db.query(Alert).filter(Alert.rule_name == rule_name, Alert.status != "resolved")
    if since_ts is not None:
        q = q.filter(Alert.created_at >= since_ts)
    for alert in q.all():
        ev = alert.evidence_json or {}
        same_loc = (location is None) or (ev.get("location") == location)
        if tracking_id:
            if ev.get("tracking_id") == tracking_id and same_loc:
                return True
        elif location and ev.get("location") == location:
            return True
    return False


def _prioritize_detections(detections: list[Detection]) -> list[Detection]:
    """Order detections with persons first, then vehicles, then other objects."""
    priority = {"person": 0, "truck": 1, "car": 2, "bus": 3, "motorcycle": 4, "bicycle": 5}
    return sorted(detections, key=lambda d: (priority.get(d.object_type, 10), -d.confidence))


def evaluate_event_rules(
    db: Session,
    event: Event,
    frame: Optional[VideoFrame],
    detections: list[Detection],
    settings_row: SystemSettings,
    drone: Optional[Drone] = None,
) -> list[Alert]:
    """Evaluate all 5 configurable security rules against a newly recorded event + history."""
    created_alerts: list[Alert] = []
    ts = event.timestamp
    if ts.tzinfo is None:
        ts = ts.replace(tzinfo=timezone.utc)

    zones = settings_row.zones_json or []
    restricted_zone = _zone_is_restricted(event.location, zones)
    unusual_hour = is_in_restricted_hours(
        ts, settings_row.restricted_hours_start, settings_row.restricted_hours_end
    )

    # RULE 1: LOITERING — same tracked person in zone >= loitering_threshold_sec
    person_dets = [d for d in detections if d.object_type == "person" and d.tracking_id]
    for det in person_dets:
        history = (
            db.query(VideoFrame)
            .join(Detection, Detection.frame_id == VideoFrame.id)
            .filter(
                Detection.tracking_id == det.tracking_id,
                VideoFrame.location == event.location,
                VideoFrame.timestamp <= ts,
            )
            .order_by(VideoFrame.timestamp.asc())
            .all()
        )
        if len(history) >= 2:
            first_ts = history[0].timestamp
            if first_ts.tzinfo is None:
                first_ts = first_ts.replace(tzinfo=timezone.utc)
            dwell_sec = (ts - first_ts).total_seconds()
            if dwell_sec >= settings_row.loitering_threshold_sec:
                if not _alert_exists(db, "rule_loitering", tracking_id=det.tracking_id):
                    sev = "critical" if (restricted_zone or unusual_hour) else "high"
                    frame_refs = [f.id for f in history]
                    alert = Alert(
                        event_id=event.id,
                        title=f"Possible Loitering Detected near {event.location}",
                        category="Loitering",
                        severity=sev,
                        reason=(
                            f"Tracked subject {det.tracking_id} remained within {event.location} for "
                            f"{int(dwell_sec)}s across {len(history)} frames, exceeding the configured "
                            f"{settings_row.loitering_threshold_sec}s loitering threshold."
                        ),
                        recommended_action=(
                            "Dispatch perimeter guard to verify identity, inspect live optical zoom, "
                            "and issue audio deterrence warning if unauthorized."
                        ),
                        rule_name="rule_loitering",
                        status="open",
                        evidence_json={
                            "tracking_id": det.tracking_id,
                            "location": event.location,
                            "dwell_seconds": int(dwell_sec),
                            "threshold_seconds": settings_row.loitering_threshold_sec,
                            "frame_ids": frame_refs,
                            "restricted_zone": restricted_zone,
                            "unusual_hours": unusual_hour,
                            "confidence": det.confidence,
                        },
                        created_at=ts,
                    )
                    db.add(alert)
                    event.severity = sev
                    created_alerts.append(alert)

    # RULE 2: RESTRICTED ZONE ENTRY — evaluate persons & vehicles individually per zone window
    if restricted_zone and detections:
        recent_cutoff = ts - timedelta(minutes=15)
        for det in _prioritize_detections(detections):
            tid = det.tracking_id or f"OBJ-{det.id}"
            if not _alert_exists(
                db,
                "rule_restricted_zone",
                tracking_id=tid,
                location=event.location,
                since_ts=recent_cutoff,
            ):
                if det.object_type == "person":
                    sev = "critical" if unusual_hour else "high"
                else:
                    sev = "high" if unusual_hour else "medium"
                alert = Alert(
                    event_id=event.id,
                    title=f"Restricted Zone Entry ({det.object_type.capitalize()}): {event.location}",
                    category="Restricted-zone entry",
                    severity=sev,
                    reason=(
                        f"{det.object_type.capitalize()} ({tid}, conf {det.confidence:.2f}) entered "
                        f"configured restricted zone '{event.location}'."
                    ),
                    recommended_action=(
                        "Verify access authorization logs for this zone and keep drone locked on subject."
                    ),
                    rule_name="rule_restricted_zone",
                    status="open",
                    evidence_json={
                        "tracking_id": tid,
                        "object_type": det.object_type,
                        "location": event.location,
                        "frame_ids": [frame.id] if frame else [],
                        "confidence": det.confidence,
                    },
                    created_at=ts,
                )
                db.add(alert)
                if event.severity == "low" or (sev in ("high", "critical") and event.severity == "medium"):
                    event.severity = sev
                created_alerts.append(alert)

    # RULE 3: UNUSUAL HOURS
    if unusual_hour and detections:
        recent_cutoff = ts - timedelta(minutes=15)
        for det in _prioritize_detections(detections):
            tid = det.tracking_id or f"OBJ-{det.id}"
            if not _alert_exists(
                db,
                "rule_unusual_hours",
                tracking_id=tid,
                location=event.location,
                since_ts=recent_cutoff,
            ):
                alert = Alert(
                    event_id=event.id,
                    title=f"After-Hours Activity at {event.location}",
                    category="Unusual activity",
                    severity="high",
                    reason=(
                        f"{det.object_type.capitalize()} ({tid}) detected at {ts.strftime('%H:%M')} "
                        f"within configured restricted hours "
                        f"({settings_row.restricted_hours_start}–{settings_row.restricted_hours_end})."
                    ),
                    recommended_action=(
                        "Cross-check night shift roster and initiate continuous tracking until subject exits."
                    ),
                    rule_name="rule_unusual_hours",
                    status="open",
                    evidence_json={
                        "tracking_id": tid,
                        "object_type": det.object_type,
                        "location": event.location,
                        "restricted_window": f"{settings_row.restricted_hours_start}-{settings_row.restricted_hours_end}",
                        "frame_ids": [frame.id] if frame else [],
                    },
                    created_at=ts,
                )
                db.add(alert)
                if event.severity in ("low", "medium"):
                    event.severity = "high"
                created_alerts.append(alert)

    # RULE 4: REPEATED VEHICLE DETECTION (only with tracking evidence)
    vehicle_dets = [d for d in detections if d.object_type in ("truck", "car", "bus") and d.tracking_id]
    for vdet in vehicle_dets:
        appearances = (
            db.query(VideoFrame)
            .join(Detection, Detection.frame_id == VideoFrame.id)
            .filter(
                Detection.tracking_id == vdet.tracking_id,
                VideoFrame.timestamp <= ts,
            )
            .order_by(VideoFrame.timestamp.asc())
            .all()
        )
        # Count distinct zone transitions or appearances >= threshold separated in time
        if len(appearances) >= settings_row.repeated_vehicle_threshold:
            distinct_locs = []
            for f in appearances:
                if not distinct_locs or distinct_locs[-1] != f.location:
                    distinct_locs.append(f.location)
            if len(distinct_locs) >= settings_row.repeated_vehicle_threshold or len(appearances) >= (
                settings_row.repeated_vehicle_threshold + 1
            ):
                if not _alert_exists(db, "rule_repeated_vehicle", tracking_id=vdet.tracking_id):
                    alert = Alert(
                        event_id=event.id,
                        title=f"Repeated Vehicle Tracking: {vdet.tracking_id}",
                        category="Unexpected vehicle activity",
                        severity="medium",
                        reason=(
                            f"Tracked {vdet.object_type} {vdet.tracking_id} appeared in {len(appearances)} "
                            f"indexed frames across {', '.join(distinct_locs)}."
                        ),
                        recommended_action=(
                            "Confirm delivery manifest or dispatch gate verification for repeat vehicle movement."
                        ),
                        rule_name="rule_repeated_vehicle",
                        status="open",
                        evidence_json={
                            "tracking_id": vdet.tracking_id,
                            "object_type": vdet.object_type,
                            "appearances": len(appearances),
                            "locations": distinct_locs,
                            "frame_ids": [f.id for f in appearances],
                        },
                        created_at=ts,
                    )
                    db.add(alert)
                    created_alerts.append(alert)

    # RULE 5: DRONE BATTERY WARNING + AUTOMATIC STANDBY HANDOFF
    if drone is not None and drone.battery_level <= settings_row.battery_warning_threshold:
        if not _alert_exists(
            db,
            "rule_drone_battery",
            location=drone.drone_name,
            since_ts=ts - timedelta(minutes=30),
        ):
            sev = "critical" if drone.battery_level <= 15 else "high"
            alert = Alert(
                event_id=event.id,
                title=f"Low Drone Battery Warning ({drone.battery_level:.0f}%)",
                category="Drone operational anomaly",
                severity=sev,
                reason=(
                    f"{drone.drone_name} battery dropped to {drone.battery_level:.1f}%, below the "
                    f"configured {settings_row.battery_warning_threshold}% safety threshold."
                ),
                recommended_action=(
                    "Initiate Return-to-Home (RTH) docking sequence and switch standby unit to patrol."
                ),
                rule_name="rule_drone_battery",
                status="open",
                evidence_json={
                    "drone_id": drone.id,
                    "drone_name": drone.drone_name,
                    "location": drone.drone_name,
                    "battery_level": drone.battery_level,
                    "threshold": settings_row.battery_warning_threshold,
                },
                created_at=ts,
            )
            db.add(alert)
            created_alerts.append(alert)
            check_and_handoff_low_battery(db, drone, settings_row)

    # RULE 6: CUSTOM POLYGON GEOFENCE BREACH
    geofences = settings_row.geofences_json or []
    if drone is not None and geofences:
        for gf in geofences:
            if not gf.get("restricted", True):
                continue
            pts = gf.get("points") or []
            if len(pts) >= 3 and point_in_polygon(drone.latitude, drone.longitude, pts):
                gf_name = gf.get("name", "Custom Geofence")
                if not _alert_exists(db, "rule_custom_geofence", location=gf_name, since_ts=ts - timedelta(minutes=10)):
                    alert = Alert(
                        event_id=event.id,
                        title=f"Custom Geofence Intrusion: {gf_name}",
                        category="Restricted-zone entry",
                        severity="high",
                        reason=(
                            f"Active telemetry ({drone.latitude:.5f}, {drone.longitude:.5f}) entered "
                            f"operator-drawn restricted polygon '{gf_name}'."
                        ),
                        recommended_action="Hold drone over polygon boundary and inspect optical feed.",
                        rule_name="rule_custom_geofence",
                        status="open",
                        evidence_json={"geofence_id": gf.get("id"), "location": gf_name},
                        created_at=ts,
                    )
                    db.add(alert)
                    created_alerts.append(alert)

    db.flush()
    return created_alerts
