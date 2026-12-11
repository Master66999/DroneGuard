"""Automated test suite covering DroneGuard AI core requirements (Section 10)."""

from __future__ import annotations

import asyncio
import json
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

# Ensure backend/ is importable
BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.agent.security_agent import SecurityQueryAgent
from app.alerts.rule_engine import evaluate_event_rules
from app.core.config import REPORTS_DIR
from app.database.seed import ensure_demo_videos
from app.database.session import Base, get_db
from app.main import create_app
from app.models.models import (
    Alert,
    Detection,
    Drone,
    Event,
    SystemSettings,
    Telemetry,
    VideoFrame,
    VideoRecord,
)
from app.telemetry.simulator import DEFAULT_ZONES, find_nearest_telemetry


@pytest.fixture()
def db_session(tmp_path):
    db_path = tmp_path / "test_droneguard.db"
    engine = create_engine(f"sqlite:///{db_path.as_posix()}", connect_args={"check_same_thread": False})
    Base.metadata.create_all(bind=engine)
    TestingSession = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    db = TestingSession()

    settings_row = SystemSettings(
        id=1,
        property_name="Apex Industrial Warehouse",
        property_address="Test Facility",
        zones_json=DEFAULT_ZONES,
        loitering_threshold_sec=180,
        battery_warning_threshold=25,
        confidence_threshold=0.40,
        restricted_hours_start="22:00",
        restricted_hours_end="05:00",
        repeated_vehicle_threshold=2,
        notifications_json={},
        agent_config_json={},
    )
    drone = Drone(
        drone_name="Sentinel-Test-01",
        status="patrolling",
        battery_level=85.0,
        current_location="Main Gate",
        altitude=35.0,
        speed=5.0,
        heading=90.0,
        latitude=37.76885,
        longitude=-122.39045,
    )
    vid = VideoRecord(
        id="test-vid-01",
        filename="warehouse_day_patrol.mp4",
        title="Test Video",
        video_path=str(ensure_demo_videos()["day"]),
        status="uploaded",
        is_simulated=True,
    )
    db.add_all([settings_row, drone, vid])
    db.commit()

    yield db, engine, TestingSession
    db.close()
    engine.dispose()


def _create_frame_event(
    db,
    drone: Drone,
    video_id: str,
    frame_number: int,
    ts: datetime,
    location: str,
    detections_spec: list[tuple[str, float, str]],
    description: str,
    telemetry_id: int | None = None,
):
    fr = VideoFrame(
        video_id=video_id,
        frame_number=frame_number,
        timestamp=ts,
        image_path=f"{video_id}/frame_{frame_number:04d}.jpg",
        location=location,
        description=description,
        processing_status="processed",
        telemetry_id=telemetry_id,
        is_simulated=True,
    )
    db.add(fr)
    db.flush()

    det_rows = []
    for obj_type, conf, tid in detections_spec:
        d = Detection(
            frame_id=fr.id,
            object_type=obj_type,
            confidence=conf,
            tracking_id=tid,
            bounding_box={"x1": 100, "y1": 100, "x2": 180, "y2": 160, "w": 80, "h": 60, "color": "blue"},
        )
        db.add(d)
        det_rows.append(d)
    db.flush()

    ev = Event(
        event_type="detection_event",
        description=description,
        location=location,
        timestamp=ts,
        severity="low",
        frame_id=fr.id,
        drone_id=drone.id,
        is_simulated=True,
    )
    db.add(ev)
    db.flush()
    return fr, det_rows, ev


def test_01_truck_detection_stored(db_session):
    db, _, _ = db_session
    drone = db.query(Drone).first()
    ts = datetime(2026, 12, 10, 12, 0, tzinfo=timezone.utc)
    fr, _, _ = _create_frame_event(
        db, drone, "test-vid-01", 1, ts, "Loading Zone", [("truck", 0.94, "TRK-TRK-001")], "Blue truck detected"
    )
    db.commit()
    stored = db.query(Detection).filter(Detection.frame_id == fr.id, Detection.object_type == "truck").first()
    assert stored is not None
    assert stored.tracking_id == "TRK-TRK-001"
    assert stored.confidence == pytest.approx(0.94)


def test_02_person_detection_stored(db_session):
    db, _, _ = db_session
    drone = db.query(Drone).first()
    ts = datetime(2026, 12, 10, 12, 2, tzinfo=timezone.utc)
    fr, _, _ = _create_frame_event(
        db, drone, "test-vid-01", 2, ts, "Parking Area", [("person", 0.89, "TRK-PER-001")], "Person near parking"
    )
    db.commit()
    stored = db.query(Detection).filter(Detection.frame_id == fr.id, Detection.object_type == "person").first()
    assert stored is not None
    assert stored.tracking_id == "TRK-PER-001"


def test_03_frame_timestamps_associated(db_session):
    db, _, _ = db_session
    drone = db.query(Drone).first()
    t1 = datetime(2026, 12, 10, 12, 0, 0, tzinfo=timezone.utc)
    t2 = datetime(2026, 12, 10, 12, 5, 0, tzinfo=timezone.utc)
    f1, _, _ = _create_frame_event(db, drone, "test-vid-01", 1, t1, "Main Gate", [], "Scan 1")
    f2, _, _ = _create_frame_event(db, drone, "test-vid-01", 2, t2, "Loading Zone", [], "Scan 2")
    db.commit()
    assert f1.timestamp.replace(tzinfo=timezone.utc) == t1
    assert f2.timestamp.replace(tzinfo=timezone.utc) == t2
    assert (f2.timestamp - f1.timestamp).total_seconds() == 300


def test_04_telemetry_linked_to_correct_frame(db_session):
    db, _, _ = db_session
    drone = db.query(Drone).first()
    t_early = datetime(2026, 12, 10, 11, 55, 0, tzinfo=timezone.utc)
    t_match = datetime(2026, 12, 10, 12, 0, 5, tzinfo=timezone.utc)
    t_frame = datetime(2026, 12, 10, 12, 0, 0, tzinfo=timezone.utc)

    tel1 = Telemetry(
        drone_id=drone.id, timestamp=t_early, latitude=37.768, longitude=-122.391,
        altitude=30.0, speed=4.0, heading=0.0, battery_level=90.0, flight_status="patrolling", location="Parking Area"
    )
    tel2 = Telemetry(
        drone_id=drone.id, timestamp=t_match, latitude=37.76885, longitude=-122.39045,
        altitude=36.5, speed=5.2, heading=90.0, battery_level=88.5, flight_status="patrolling", location="Main Gate"
    )
    db.add_all([tel1, tel2])
    db.flush()

    matched = find_nearest_telemetry(db, drone.id, t_frame)
    assert matched is not None
    assert matched.id == tel2.id
    fr, _, _ = _create_frame_event(
        db, drone, "test-vid-01", 1, t_frame, "Main Gate", [], "Linked frame", telemetry_id=matched.id
    )
    db.commit()
    assert fr.telemetry_id == tel2.id


def test_05_loitering_alert_generated_after_threshold(db_session):
    db, _, _ = db_session
    drone = db.query(Drone).first()
    settings_row = db.query(SystemSettings).first()
    t0 = datetime(2026, 12, 10, 14, 0, 0, tzinfo=timezone.utc)
    t1 = t0 + timedelta(seconds=210)  # Exceeds 180s threshold

    fr1, dets1, ev1 = _create_frame_event(
        db, drone, "test-vid-01", 1, t0, "Parking Area", [("person", 0.88, "TRK-PER-777")], "Person observed"
    )
    alerts1 = evaluate_event_rules(db, ev1, fr1, dets1, settings_row, drone)
    assert not any(a.rule_name == "rule_loitering" for a in alerts1)

    fr2, dets2, ev2 = _create_frame_event(
        db, drone, "test-vid-01", 2, t1, "Parking Area", [("person", 0.91, "TRK-PER-777")], "Same person remains"
    )
    alerts2 = evaluate_event_rules(db, ev2, fr2, dets2, settings_row, drone)
    db.commit()
    loiter_alerts = [a for a in alerts2 if a.rule_name == "rule_loitering"]
    assert len(loiter_alerts) == 1
    assert loiter_alerts[0].evidence_json["tracking_id"] == "TRK-PER-777"
    assert loiter_alerts[0].evidence_json["dwell_seconds"] == 210


def test_06_restricted_zone_entry_generates_alert(db_session):
    db, _, _ = db_session
    drone = db.query(Drone).first()
    settings_row = db.query(SystemSettings).first()
    ts = datetime(2026, 12, 10, 15, 0, 0, tzinfo=timezone.utc)
    fr, dets, ev = _create_frame_event(
        db, drone, "test-vid-01", 1, ts, "Restricted Storage Area", [("person", 0.90, "TRK-PER-501")], "Entry detected"
    )
    alerts = evaluate_event_rules(db, ev, fr, dets, settings_row, drone)
    db.commit()
    assert any(a.rule_name == "rule_restricted_zone" for a in alerts)


def test_07_battery_warning_generated(db_session):
    db, _, _ = db_session
    drone = db.query(Drone).first()
    settings_row = db.query(SystemSettings).first()
    drone.battery_level = 18.0  # Below 25% threshold
    ts = datetime(2026, 12, 10, 15, 10, 0, tzinfo=timezone.utc)
    fr, dets, ev = _create_frame_event(
        db, drone, "test-vid-01", 1, ts, "Parking Area", [], "Routine patrol"
    )
    alerts = evaluate_event_rules(db, ev, fr, dets, settings_row, drone)
    db.commit()
    battery_alerts = [a for a in alerts if a.rule_name == "rule_drone_battery"]
    assert len(battery_alerts) == 1
    assert battery_alerts[0].severity in ("high", "critical")


def test_08_event_search_returns_relevant_results(db_session):
    db, _, TestingSession = db_session
    drone = db.query(Drone).first()
    ts = datetime(2026, 12, 10, 12, 0, 0, tzinfo=timezone.utc)
    _create_frame_event(
        db, drone, "test-vid-01", 1, ts, "Main Gate", [("truck", 0.95, "TRK-TRK-001")], "Blue truck near Main Gate"
    )
    _create_frame_event(
        db, drone, "test-vid-01", 2, ts + timedelta(minutes=2), "Parking Area", [("person", 0.85, "TRK-PER-002")], "Worker walking"
    )
    db.commit()

    app = create_app()
    def _override_db():
        s = TestingSession()
        try:
            yield s
        finally:
            s.close()
    app.dependency_overrides[get_db] = _override_db
    client = TestClient(app)

    res = client.get("/api/events", params={"object_type": "truck", "location": "Main Gate"})
    assert res.status_code == 200
    data = res.json()
    assert len(data) == 1
    assert "Blue truck" in data[0]["description"]


def test_09_agent_answers_using_stored_historical_events(db_session):
    db, _, _ = db_session
    drone = db.query(Drone).first()
    ts = datetime(2026, 12, 10, 12, 0, 0, tzinfo=timezone.utc)
    _create_frame_event(
        db, drone, "test-vid-01", 1, ts, "Main Gate", [("truck", 0.95, "TRK-TRK-001")],
        "Blue truck (TRK-TRK-001) detected entering near Main Gate."
    )
    db.commit()

    agent = SecurityQueryAgent()
    resp = asyncio.run(agent.answer_question(db, "How many vehicles entered today?"))
    assert "TRK-TRK-001" in resp["agent_response"] or "1" in resp["agent_response"]
    assert len(resp["references"]) >= 1


def test_10_missing_data_does_not_produce_fabricated_answers(db_session):
    db, _, _ = db_session
    agent = SecurityQueryAgent()
    resp = asyncio.run(agent.answer_question(db, "Were any helicopters detected in 2024?"))
    answer_low = resp["agent_response"].lower()
    assert any(phrase in answer_low for phrase in ("no matching", "no ", "not found", "unavailable"))
    assert len(resp["references"]) == 0


def test_11_video_processing_and_alert_update_api(db_session):
    db, _, TestingSession = db_session
    app = create_app()
    def _override_db():
        s = TestingSession()
        try:
            yield s
        finally:
            s.close()
    app.dependency_overrides[get_db] = _override_db
    client = TestClient(app)

    proc_res = client.post(
        "/api/video/process",
        json={"video_id": "test-vid-01", "location": "Main Gate", "interval_sec": 1.5, "simulate_restricted_hour": True},
    )
    assert proc_res.status_code == 200
    payload = proc_res.json()
    assert payload["frames_processed"] >= 2

    alerts_res = client.get("/api/alerts")
    assert alerts_res.status_code == 200
    alerts = alerts_res.json()
    assert len(alerts) >= 1

    ack_res = client.patch(f"/api/alerts/{alerts[0]['id']}", json={"status": "acknowledged"})
    assert ack_res.status_code == 200
    assert ack_res.json()["status"] == "acknowledged"


def test_12_agent_tool_dispatch_and_audit_log(db_session):
    db, _, _ = db_session
    from app.models.models import AuditLog

    agent = SecurityQueryAgent()
    resp = asyncio.run(agent.answer_question(db, "Dispatch drone to Loading Zone"))
    assert resp["intent"] == "action_dispatch_drone"
    assert len(resp["actions_taken"]) >= 1
    assert "Loading Zone" in resp["actions_taken"][0]
    audit = db.query(AuditLog).filter(AuditLog.action == "drone_dispatched").first()
    assert audit is not None


def test_13_semantic_search_and_reid_profiles(db_session):
    db, _, _ = db_session
    from app.agent.semantic_search import semantic_search_frames
    from app.vision.reid import match_or_create_entity_profile

    drone = db.query(Drone).first()
    ts = datetime(2026, 12, 10, 12, 0, tzinfo=timezone.utc)
    fr, _, _ = _create_frame_event(
        db, drone, "test-vid-01", 1, ts, "Main Gate", [("truck", 0.94, "TRK-TRK-001")],
        "Blue freight truck entering Main Gate"
    )
    p1 = match_or_create_entity_profile(
        db, "truck", "blue", None, {"w": 120, "h": 60}, "Main Gate", ts, frame_id=fr.id
    )
    p2 = match_or_create_entity_profile(
        db, "truck", "blue", None, {"w": 120, "h": 60}, "Loading Zone", ts + timedelta(minutes=5), frame_id=fr.id
    )
    db.commit()
    assert p1.id == p2.id
    assert p2.visit_count == 2

    hits = semantic_search_frames(db, "blue vehicle at gate", limit=5)
    assert len(hits) >= 1
    assert hits[0]["frame_id"] == fr.id


def test_14_custom_polygon_geofence_and_low_battery_handoff(db_session):
    db, _, _ = db_session
    primary = db.query(Drone).first()
    standby = Drone(
        drone_name="Sentinel-Standby-02",
        role="standby",
        status="standby",
        battery_level=98.0,
        current_location="Parking Area",
        altitude=15.0,
        speed=0.0,
        heading=0.0,
        latitude=37.768,
        longitude=-122.389,
    )
    db.add(standby)
    settings_row = db.query(SystemSettings).first()
    settings_row.geofences_json = [
        {
            "id": "gf-test",
            "name": "Vault Perimeter",
            "restricted": True,
            "points": [[37.7685, -122.3910], [37.7692, -122.3910], [37.7692, -122.3900], [37.7685, -122.3900]],
        }
    ]
    primary.latitude = 37.76885
    primary.longitude = -122.39045
    primary.battery_level = 18.0
    db.flush()

    ts = datetime(2026, 12, 10, 16, 0, tzinfo=timezone.utc)
    fr, dets, ev = _create_frame_event(db, primary, "test-vid-01", 1, ts, "Parking Area", [], "Geofence & battery test")
    alerts = evaluate_event_rules(db, ev, fr, dets, settings_row, primary)
    db.commit()

    rule_names = {a.rule_name for a in alerts}
    assert "rule_custom_geofence" in rule_names
    assert "rule_drone_battery" in rule_names
    db.refresh(standby)
    assert standby.role == "primary"
    assert standby.status == "patrolling"


def test_15_schedules_and_webhook_dry_run_api(db_session):
    db, _, TestingSession = db_session
    app = create_app()
    def _override_db():
        s = TestingSession()
        try:
            yield s
        finally:
            s.close()
    app.dependency_overrides[get_db] = _override_db
    client = TestClient(app)

    r_create = client.post(
        "/api/schedules",
        json={"name": "Gate Sweep", "zone_name": "Main Gate", "interval_minutes": 15},
    )
    assert r_create.status_code == 200
    sched_id = r_create.json()["id"]

    r_run = client.post(f"/api/schedules/{sched_id}/run")
    assert r_run.status_code == 200

    r_hook = client.post("/api/webhooks/test")
    assert r_hook.status_code == 200
    assert r_hook.json()["status"] == "no_urls_configured"


def test_16_supabase_status_and_sync_endpoint(db_session):
    _, _, TestingSession = db_session
    app = create_app()
    def _override_db():
        s = TestingSession()
        try:
            yield s
        finally:
            s.close()
    app.dependency_overrides[get_db] = _override_db
    client = TestClient(app)

    r_status = client.get("/api/supabase/status")
    assert r_status.status_code == 200
    body = r_status.json()
    assert "configured" in body
    assert "local_counts" in body
    assert "drones" in body["local_counts"]
    assert "realtime_enabled" in body

    r_sync = client.post("/api/supabase/sync")
    assert r_sync.status_code == 200
    sync_body = r_sync.json()
    assert "mode" in sync_body
    assert "synced" in sync_body


def test_17_restricted_person_entry_multi_object_and_zone_isolation(db_session):
    db, _, _ = db_session
    drone = db.query(Drone).first()
    settings_row = db.query(SystemSettings).first()
    ts = datetime(2026, 12, 10, 14, 0, tzinfo=timezone.utc)

    # First frame at Main Gate creates open alert for TRK-PER-001
    fr1, dets1, ev1 = _create_frame_event(
        db, drone, "test-vid-01", 1, ts, "Main Gate", [("person", 0.90, "TRK-PER-001")],
        "Person TRK-PER-001 at Main Gate",
    )
    a1 = evaluate_event_rules(db, ev1, fr1, dets1, settings_row, drone)
    assert any("Person" in a.title and "Main Gate" in a.title for a in a1)

    # Second video at Restricted Storage Area with bicycle first AND TRK-PER-001 person second
    fr2, dets2, ev2 = _create_frame_event(
        db,
        drone,
        "test-vid-01",
        2,
        ts + timedelta(minutes=1),
        "Restricted Storage Area",
        [("bicycle", 0.80, "TRK-BIC-001"), ("person", 0.91, "TRK-PER-001")],
        "Person TRK-PER-001 and bicycle entered Restricted Storage Area",
    )
    a2 = evaluate_event_rules(db, ev2, fr2, dets2, settings_row, drone)
    titles = [a.title for a in a2]
    assert any("Person" in t and "Restricted Storage Area" in t for t in titles)
