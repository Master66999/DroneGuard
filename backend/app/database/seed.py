"""Synthesize realistic aerial demo videos and seed the Industrial Warehouse scenario."""

from __future__ import annotations

import json
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import cv2
import numpy as np
from sqlalchemy.orm import Session

from app.alerts.rule_engine import evaluate_event_rules
from app.core.config import FRAMES_DIR, SAMPLE_EVENTS_DIR, VIDEOS_DIR, get_settings
from app.models.models import (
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
from app.telemetry.simulator import DEFAULT_ZONES, generate_telemetry_for_location


def _draw_warehouse_backdrop(
    width: int = 640,
    height: int = 360,
    night: bool = False,
    zone_label: str = "MAIN GATE",
) -> np.ndarray:
    """Render a realistic overhead drone surveillance view of the Industrial Warehouse yard."""
    if night:
        img = np.full((height, width, 3), (18, 25, 34), dtype=np.uint8)
        road_col = (28, 36, 48)
        line_col = (58, 86, 110)
        roof_col = (24, 32, 44)
    else:
        img = np.full((height, width, 3), (38, 44, 52), dtype=np.uint8)
        road_col = (55, 62, 72)
        line_col = (140, 165, 190)
        roof_col = (72, 82, 95)

    # Tarmac road & perimeter fence lines
    cv2.rectangle(img, (0, 125), (width, 285), road_col, -1)
    cv2.line(img, (0, 125), (width, 125), line_col, 2)
    cv2.line(img, (0, 285), (width, 285), line_col, 2)

    # Dashed lane divider
    for x in range(10, width, 45):
        cv2.line(img, (x, 205), (x + 22, 205), (120, 130, 140) if not night else (55, 75, 95), 2)

    # Warehouse building roof on upper half
    cv2.rectangle(img, (35, 32), (370, 115), roof_col, -1)
    cv2.rectangle(img, (35, 32), (370, 115), (95, 110, 128), 2)
    for rx in range(60, 355, 45):
        cv2.rectangle(img, (rx, 50), (rx + 26, 92), (54, 64, 78) if not night else (20, 28, 38), -1)

    # Main Gate checkpoint booth + restricted hatch
    cv2.rectangle(img, (440, 62), (555, 118), (62, 74, 92) if not night else (28, 40, 56), -1)
    cv2.putText(img, zone_label, (445, 94), cv2.FONT_HERSHEY_SIMPLEX, 0.45, (190, 220, 245), 1, cv2.LINE_AA)

    # Restricted zone floor marking
    cv2.rectangle(img, (395, 140), (590, 270), (45, 95, 165) if night else (50, 130, 210), 1)
    if night:
        # Subtle IR spotlight cone near gate
        overlay = img.copy()
        cv2.circle(overlay, (490, 200), 85, (48, 70, 88), -1)
        cv2.addWeighted(overlay, 0.25, img, 0.75, 0, img)

    # Subtle aerial camera reticle
    cx, cy = width // 2, height // 2
    cv2.line(img, (cx - 14, cy), (cx + 14, cy), (90, 140, 180), 1)
    cv2.line(img, (cx, cy - 14), (cx, cy + 14), (90, 140, 180), 1)
    return img


def _draw_truck(img: np.ndarray, x: int, y: int, w: int = 112, h: int = 56, color=(195, 105, 35)) -> None:
    """Draw a top-down freight truck (blue in BGR: (195, 105, 35))."""
    # Cargo trailer
    cv2.rectangle(img, (x, y), (x + int(w * 0.72), y + h), color, -1)
    cv2.rectangle(img, (x, y), (x + int(w * 0.72), y + h), (235, 220, 200), 1)
    # Cab
    cab_x = x + int(w * 0.74)
    cv2.rectangle(img, (cab_x, y + 4), (x + w, y + h - 4), (165, 85, 25), -1)
    # Windshield
    cv2.rectangle(img, (x + w - 12, y + 8), (x + w - 4, y + h - 8), (40, 55, 70), -1)


def _draw_person(img: np.ndarray, cx: int, cy: int, jacket_color=(70, 200, 235)) -> None:
    """Draw an overhead person silhouette with head and shoulders."""
    cv2.ellipse(img, (cx, cy), (14, 18), 0, 0, 360, jacket_color, -1)
    cv2.circle(img, (cx, cy - 2), 7, (220, 205, 195), -1)


def _add_hud(img: np.ndarray, label: str, ts_str: str, night: bool = False) -> None:
    cv2.rectangle(img, (0, 0), (img.shape[1], 26), (10, 15, 24), -1)
    mode = "IR-SIM" if night else "EO-SIM"
    cv2.putText(
        img,
        f"DRONEGUARD // {mode} // {label} // {ts_str}",
        (12, 18),
        cv2.FONT_HERSHEY_SIMPLEX,
        0.44,
        (170, 215, 255),
        1,
        cv2.LINE_AA,
    )


def ensure_demo_videos() -> dict[str, Path]:
    """Create the two demonstration .mp4 files if not already present."""
    day_video = VIDEOS_DIR / "warehouse_day_patrol.mp4"
    night_video = VIDEOS_DIR / "night_gate_loitering.mp4"
    fourcc = cv2.VideoWriter_fourcc(*"mp4v")

    if not day_video.exists():
        writer = cv2.VideoWriter(str(day_video), fourcc, 4.0, (640, 360))
        for i in range(24):
            frame = _draw_warehouse_backdrop(night=False, zone_label="MAIN GATE")
            if i < 6:
                _draw_truck(frame, 60 + i * 28, 165)
            elif i < 12:
                _draw_truck(frame, 230, 165)
                _draw_person(frame, 455 + (i % 3) * 4, 155)
                _draw_person(frame, 495 - (i % 3) * 3, 185, jacket_color=(85, 185, 130))
            elif i < 18:
                _draw_truck(frame, 250 + (i - 12) * 34, 170)
            else:
                _draw_truck(frame, 460 + (i - 18) * 26, 172)
            _add_hud(frame, "DAY PATROL (DEMO)", f"12:{i // 2:02d}:{(i % 2) * 30:02d} PM", night=False)
            writer.write(frame)
        writer.release()

    if not night_video.exists():
        writer = cv2.VideoWriter(str(night_video), fourcc, 4.0, (640, 360))
        for i in range(20):
            frame = _draw_warehouse_backdrop(night=True, zone_label="RESTRICTED GATE")
            px = 475 + int(8 * np.sin(i * 0.5))
            py = 198 + int(6 * np.cos(i * 0.4))
            _draw_person(frame, px, py, jacket_color=(90, 210, 210))
            _add_hud(frame, "NIGHT PERIMETER (DEMO)", f"00:{i // 3:02d}:{(i % 3) * 20:02d} AM", night=True)
            writer.write(frame)
        writer.release()

    return {"day": day_video, "night": night_video}


def _save_scenario_frame(
    video_id: str,
    frame_number: int,
    scene: str,
    ts_str: str,
) -> str:
    out_dir = FRAMES_DIR / video_id
    out_dir.mkdir(parents=True, exist_ok=True)
    if scene == "truck_gate":
        img = _draw_warehouse_backdrop(night=False, zone_label="MAIN GATE")
        _draw_truck(img, 175, 168)
        _add_hud(img, "MAIN GATE", ts_str, night=False)
    elif scene == "two_people":
        img = _draw_warehouse_backdrop(night=False, zone_label="MAIN GATE")
        _draw_truck(img, 245, 168)
        _draw_person(img, 452, 162, jacket_color=(75, 200, 240))
        _draw_person(img, 496, 195, jacket_color=(90, 190, 130))
        _add_hud(img, "MAIN GATE", ts_str, night=False)
    elif scene == "truck_loading":
        img = _draw_warehouse_backdrop(night=False, zone_label="LOADING ZONE")
        _draw_truck(img, 360, 172)
        _add_hud(img, "LOADING ZONE", ts_str, night=False)
    elif scene == "truck_exit":
        img = _draw_warehouse_backdrop(night=False, zone_label="MAIN GATE EXIT")
        _draw_truck(img, 495, 172)
        _add_hud(img, "MAIN GATE", ts_str, night=False)
    elif scene.startswith("night_person"):
        img = _draw_warehouse_backdrop(night=True, zone_label="MAIN GATE [RESTRICTED]")
        offset = {"night_person_1": 0, "night_person_2": 6, "night_person_3": 3}.get(scene, 0)
        _draw_person(img, 478 + offset, 196 - offset, jacket_color=(85, 220, 210))
        _add_hud(img, "MAIN GATE", ts_str, night=True)
    else:
        img = _draw_warehouse_backdrop(night=False, zone_label="PARKING AREA")
        _add_hud(img, "PERIMETER SCAN", ts_str, night=False)

    filename = f"frame_{frame_number:04d}.jpg"
    cv2.imwrite(str(out_dir / filename), img, [int(cv2.IMWRITE_JPEG_QUALITY), 90])
    return f"{video_id}/{filename}"


def _ensure_extended_seed_data(db: Session) -> None:
    """Idempotently seed standby drone, patrol schedule, entity re-ID profiles, and audit log."""
    if db.query(Drone).count() < 2:
        standby = Drone(
            drone_name="Sentinel-02 (Interceptor)",
            role="standby",
            status="standby",
            battery_level=99.0,
            current_location="Restricted Storage Area",
            altitude=15.0,
            speed=0.0,
            heading=0.0,
            latitude=37.76765,
            longitude=-122.38965,
        )
        db.add(standby)
        db.flush()

    if db.query(PatrolSchedule).first() is None:
        db.add_all(
            [
                PatrolSchedule(
                    name="Night Restricted Storage Sweep",
                    zone_name="Restricted Storage Area",
                    interval_minutes=30,
                    active_hours_start="22:00",
                    active_hours_end="05:00",
                    enabled=True,
                ),
                PatrolSchedule(
                    name="Main Gate Perimeter Check",
                    zone_name="Main Gate",
                    interval_minutes=15,
                    active_hours_start="00:00",
                    active_hours_end="23:59",
                    enabled=False,
                ),
            ]
        )

    if db.query(TrackedEntityProfile).first() is None:
        now = datetime.now(timezone.utc)
        db.add_all(
            [
                TrackedEntityProfile(
                    entity_code="ENT-VEH-001",
                    object_type="truck",
                    plate_number="CA-7DG912",
                    color_label="blue",
                    visual_signature_json={"hist": [0.05, 0.08, 0.62, 0.15, 0.10], "aspect": 1.92},
                    visit_count=4,
                    first_seen=now - timedelta(hours=2),
                    last_seen=now - timedelta(minutes=10),
                    last_location="Main Gate",
                ),
                TrackedEntityProfile(
                    entity_code="ENT-PER-003",
                    object_type="person",
                    plate_number=None,
                    color_label="dark",
                    visual_signature_json={"hist": [0.42, 0.25, 0.18, 0.10, 0.05], "aspect": 0.72},
                    visit_count=3,
                    first_seen=now - timedelta(hours=12),
                    last_seen=now - timedelta(hours=11),
                    last_location="Main Gate",
                ),
            ]
        )

    if db.query(AuditLog).first() is None:
        db.add(
            AuditLog(
                actor="System Initializer",
                action="scenario_initialized",
                target_type="property",
                target_id="1",
                details_json={"property": "Apex Industrial Warehouse", "drones": 2},
            )
        )

    settings_row = db.query(SystemSettings).first()
    if settings_row and not settings_row.webhooks_json:
        settings_row.webhooks_json = {
            "slack_webhook_url": "",
            "discord_webhook_url": "",
            "custom_webhook_url": "",
            "notify_on_severities": ["critical", "high"],
            "enabled": False,
        }
    if settings_row and settings_row.geofences_json is None:
        settings_row.geofences_json = []

    db.commit()


def seed_demo_data(db: Session) -> None:
    """Seed Apex Industrial Warehouse demonstration scenario if database is empty."""
    if db.query(Drone).first() is not None:
        ensure_demo_videos()
        _ensure_extended_seed_data(db)
        return

    cfg = get_settings()
    videos = ensure_demo_videos()

    # 1. System Settings
    settings_row = SystemSettings(
        id=1,
        property_name=cfg.default_property_name,
        property_address="740 Maritime Industrial Blvd, Bay Logistics Corridor",
        zones_json=DEFAULT_ZONES,
        loitering_threshold_sec=cfg.loitering_threshold_sec,
        battery_warning_threshold=cfg.battery_warning_threshold,
        confidence_threshold=cfg.yolo_confidence_threshold,
        restricted_hours_start=cfg.restricted_hours_start,
        restricted_hours_end=cfg.restricted_hours_end,
        repeated_vehicle_threshold=2,
        notifications_json={
            "email_enabled": True,
            "webhook_enabled": False,
            "critical_sound": True,
            "digest_frequency": "hourly",
        },
        agent_config_json={
            "grounding_strictness": "strict",
            "include_telemetry_context": True,
            "max_history_events": 50,
            "auto_summarize_videos": True,
        },
    )
    db.add(settings_row)

    # 2. Primary Autonomous Drone
    drone = Drone(
        drone_name="Sentinel-01 (Hexacopter)",
        status="standby",
        battery_level=86.5,
        current_location="Main Gate",
        altitude=36.0,
        speed=5.4,
        heading=92.0,
        latitude=37.76885,
        longitude=-122.39045,
    )
    db.add(drone)
    db.flush()

    # 3. Video Records (real .mp4 files on disk)
    day_vid = VideoRecord(
        id="demo-day-patrol",
        filename="warehouse_day_patrol.mp4",
        title="Daytime Gate & Loading Zone Patrol (Demo)",
        video_path=str(videos["day"]),
        duration_sec=6.0,
        fps=4.0,
        total_frames=4,
        status="processed",
        summary=(
            "The video shows a blue truck entering the property near the Main Gate, "
            "two people walking near the entrance, and the tracked truck proceeding to the Loading Zone before exiting."
        ),
        detector_backend="yolov8n-sim-indexed",
        is_simulated=True,
    )
    night_vid = VideoRecord(
        id="demo-night-gate",
        filename="night_gate_loitering.mp4",
        title="Midnight Perimeter Gate Surveillance (Demo)",
        video_path=str(videos["night"]),
        duration_sec=5.0,
        fps=4.0,
        total_frames=3,
        status="processed",
        summary=(
            "Nighttime perimeter scan near Main Gate detects one tracked individual remaining inside the "
            "restricted gate area across midnight beyond the 180s loitering threshold."
        ),
        detector_backend="yolov8n-sim-indexed",
        is_simulated=True,
    )
    db.add_all([day_vid, night_vid])
    db.flush()

    # Anchor timestamps to current UTC date so 'Today' and 'Last 7 Days' work cleanly
    now = datetime.now(timezone.utc)
    today_midnight = datetime(now.year, now.month, now.day, 0, 0, 0, tzinfo=timezone.utc)
    yesterday = today_midnight - timedelta(days=1)

    scenario_steps: list[dict[str, Any]] = [
        # Historical 7-day baseline scan for Analytics trends
        {
            "video_id": "demo-day-patrol",
            "frame_number": 101,
            "scene": "perimeter",
            "ts": today_midnight - timedelta(days=3, hours=10),
            "location": "Parking Area",
            "battery": 94.0,
            "speed": 6.1,
            "event_type": "vehicle_activity",
            "description": "Routine daytime patrol logged 1 passenger car parked in Parking Area.",
            "severity": "low",
            "detections": [
                ("car", 0.87, "TRK-CAR-090", {"x1": 180, "y1": 165, "x2": 265, "y2": 212, "w": 85, "h": 47, "color": "gray"}),
            ],
        },
        {
            "video_id": "demo-day-patrol",
            "frame_number": 102,
            "scene": "perimeter",
            "ts": today_midnight - timedelta(days=2, hours=8),
            "location": "Restricted Storage Area",
            "battery": 91.5,
            "speed": 5.5,
            "event_type": "perimeter_scan",
            "description": "Automated sweep of Restricted Storage Area confirmed clear perimeter.",
            "severity": "low",
            "detections": [],
        },
        # --- Section 11 Night Loitering Sequence (11:58 PM -> 12:05 AM) ---
        {
            "video_id": "demo-night-gate",
            "frame_number": 1,
            "scene": "night_person_1",
            "ts": yesterday + timedelta(hours=23, minutes=58),
            "location": "Main Gate",
            "battery": 89.0,
            "speed": 3.4,
            "event_type": "person_detected",
            "description": "Person (TRK-PER-003) detected near the Main Gate during restricted hours.",
            "severity": "medium",
            "detections": [
                ("person", 0.89, "TRK-PER-003", {"x1": 460, "y1": 176, "x2": 496, "y2": 218, "w": 36, "h": 42, "color": "dark"}),
            ],
        },
        {
            "video_id": "demo-night-gate",
            "frame_number": 2,
            "scene": "night_person_2",
            "ts": today_midnight + timedelta(minutes=1),
            "location": "Main Gate",
            "battery": 88.2,
            "speed": 2.1,
            "event_type": "person_tracking",
            "description": "Same tracked person (TRK-PER-003) remains stationary near the Main Gate (180s elapsed).",
            "severity": "high",
            "detections": [
                ("person", 0.91, "TRK-PER-003", {"x1": 466, "y1": 170, "x2": 502, "y2": 212, "w": 36, "h": 42, "color": "dark"}),
            ],
        },
        {
            "video_id": "demo-night-gate",
            "frame_number": 3,
            "scene": "night_person_3",
            "ts": today_midnight + timedelta(minutes=3),
            "location": "Main Gate",
            "battery": 87.5,
            "speed": 1.8,
            "event_type": "loitering_detected",
            "description": "Loitering threshold exceeded near Main Gate: tracked person TRK-PER-003 present for 300s.",
            "severity": "critical",
            "detections": [
                ("person", 0.93, "TRK-PER-003", {"x1": 463, "y1": 173, "x2": 499, "y2": 215, "w": 36, "h": 42, "color": "dark"}),
            ],
        },
        # --- Section 11 Daytime Delivery Sequence (12:00 PM -> 12:10 PM) ---
        {
            "video_id": "demo-day-patrol",
            "frame_number": 1,
            "scene": "truck_gate",
            "ts": today_midnight + timedelta(hours=12, minutes=0),
            "location": "Main Gate",
            "battery": 90.0,
            "speed": 4.9,
            "event_type": "vehicle_entry",
            "description": "Blue truck (TRK-TRK-001) detected entering near Main Gate.",
            "severity": "low",
            "detections": [
                ("truck", 0.94, "TRK-TRK-001", {"x1": 170, "y1": 164, "x2": 292, "y2": 228, "w": 122, "h": 64, "color": "blue"}),
            ],
        },
        {
            "video_id": "demo-day-patrol",
            "frame_number": 2,
            "scene": "two_people",
            "ts": today_midnight + timedelta(hours=12, minutes=2),
            "location": "Main Gate",
            "battery": 89.1,
            "speed": 4.2,
            "event_type": "person_detected",
            "description": "Two people (TRK-PER-001, TRK-PER-002) detected near the Main Gate entrance alongside blue truck.",
            "severity": "low",
            "detections": [
                ("truck", 0.92, "TRK-TRK-001", {"x1": 240, "y1": 164, "x2": 362, "y2": 228, "w": 122, "h": 64, "color": "blue"}),
                ("person", 0.88, "TRK-PER-001", {"x1": 436, "y1": 142, "x2": 468, "y2": 182, "w": 32, "h": 40, "color": "yellow"}),
                ("person", 0.86, "TRK-PER-002", {"x1": 480, "y1": 175, "x2": 512, "y2": 215, "w": 32, "h": 40, "color": "green"}),
            ],
        },
        {
            "video_id": "demo-day-patrol",
            "frame_number": 3,
            "scene": "truck_loading",
            "ts": today_midnight + timedelta(hours=12, minutes=5),
            "location": "Loading Zone",
            "battery": 87.8,
            "speed": 5.8,
            "event_type": "vehicle_movement",
            "description": "Tracked blue truck (TRK-TRK-001) moved towards the Loading Zone freight bay.",
            "severity": "low",
            "detections": [
                ("truck", 0.95, "TRK-TRK-001", {"x1": 355, "y1": 168, "x2": 478, "y2": 232, "w": 123, "h": 64, "color": "blue"}),
            ],
        },
        {
            "video_id": "demo-day-patrol",
            "frame_number": 4,
            "scene": "truck_exit",
            "ts": today_midnight + timedelta(hours=12, minutes=10),
            "location": "Main Gate",
            "battery": 86.5,
            "speed": 5.4,
            "event_type": "vehicle_exit",
            "description": "Tracked blue truck (TRK-TRK-001) exited the property via Main Gate.",
            "severity": "low",
            "detections": [
                ("truck", 0.91, "TRK-TRK-001", {"x1": 490, "y1": 168, "x2": 608, "y2": 232, "w": 118, "h": 64, "color": "blue"}),
            ],
        },
    ]

    exported_records: list[dict[str, Any]] = []
    for idx, item in enumerate(scenario_steps):
        ts = item["ts"]
        tel_payload = generate_telemetry_for_location(
            location_name=item["location"],
            timestamp=ts,
            battery_level=item["battery"],
            speed=item["speed"],
            flight_status="patrolling",
            step_idx=idx,
        )
        tel = Telemetry(drone_id=drone.id, **tel_payload)
        db.add(tel)
        db.flush()

        ts_label = ts.strftime("%I:%M %p").lstrip("0")
        rel_path = _save_scenario_frame(item["video_id"], item["frame_number"], item["scene"], ts_label)

        frame = VideoFrame(
            video_id=item["video_id"],
            frame_number=item["frame_number"],
            timestamp=ts,
            image_path=rel_path,
            location=item["location"],
            description=item["description"],
            processing_status="processed",
            telemetry_id=tel.id,
            is_simulated=True,
        )
        db.add(frame)
        db.flush()

        det_rows: list[Detection] = []
        for obj_type, conf, tid, bbox in item["detections"]:
            d_row = Detection(
                frame_id=frame.id,
                object_type=obj_type,
                confidence=conf,
                tracking_id=tid,
                bounding_box=bbox,
            )
            db.add(d_row)
            det_rows.append(d_row)
        db.flush()

        ev = Event(
            event_type=item["event_type"],
            description=item["description"],
            location=item["location"],
            timestamp=ts,
            severity=item["severity"],
            frame_id=frame.id,
            drone_id=drone.id,
            is_simulated=True,
            metadata_json={"video_id": item["video_id"], "demo_scenario": "Industrial Warehouse"},
        )
        db.add(ev)
        db.flush()

        evaluate_event_rules(
            db=db,
            event=ev,
            frame=frame,
            detections=det_rows,
            settings_row=settings_row,
            drone=drone,
        )

        exported_records.append(
            {
                "event_id": ev.id,
                "timestamp": ts.isoformat(),
                "location": item["location"],
                "event_type": item["event_type"],
                "description": item["description"],
                "frame_id": frame.id,
                "telemetry_id": tel.id,
            }
        )

    db.commit()

    # Save sample_events JSON snapshot
    sample_file = SAMPLE_EVENTS_DIR / "warehouse_scenario.json"
    sample_file.write_text(
        json.dumps({"property": cfg.default_property_name, "is_simulated": True, "events": exported_records}, indent=2),
        encoding="utf-8",
    )
    _ensure_extended_seed_data(db)
