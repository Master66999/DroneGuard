"""Live Monitoring Engine (Simulated Patrol + Real Webcam/RTSP Stream) & WebSocket Manager."""

from __future__ import annotations

import asyncio
from datetime import datetime, timezone
import time
from typing import Any, Optional

import cv2
import numpy as np
from fastapi import WebSocket

from app.alerts.rule_engine import evaluate_event_rules, is_in_restricted_hours
from app.core.config import FRAMES_DIR
from app.database.session import SessionLocal
from app.models.models import Detection, Drone, Event, SystemSettings, VideoFrame, VideoRecord
from app.telemetry.simulator import advance_patrol_telemetry, find_nearest_telemetry
from app.vision.processor import CentroidIOUTracker, VisionProcessor
from app.vision.reid import match_or_create_entity_profile


class MonitoringManager:
    """Manages simulated patrol loop, live camera/RTSP stream ingestion, MJPEG buffer, and WebSockets."""

    def __init__(self):
        self.status: str = "stopped"  # running, paused, stopped
        self.mode: str = "simulated"  # simulated, rtsp
        self.stream_url: Optional[str] = None
        self.stream_location: str = "Main Gate"
        self.playback_speed: float = 1.0
        self.step_index: int = 0
        self.live_frame_counter: int = 0
        self.latest_annotated_jpeg: Optional[bytes] = None
        self._task: Optional[asyncio.Task] = None
        self._cap: Optional[cv2.VideoCapture] = None
        self._vision = VisionProcessor()
        self._live_tracker = CentroidIOUTracker()
        self.clients: set[WebSocket] = set()

    async def connect(self, ws: WebSocket) -> None:
        await ws.accept()
        self.clients.add(ws)
        await ws.send_json(
            {
                "type": "status",
                "status": self.status,
                "mode": self.mode,
                "playback_speed": self.playback_speed,
            }
        )

    def disconnect(self, ws: WebSocket) -> None:
        self.clients.discard(ws)

    async def broadcast(self, payload: dict[str, Any]) -> None:
        dead: list[WebSocket] = []
        for ws in list(self.clients):
            try:
                await ws.send_json(payload)
            except Exception:
                dead.append(ws)
        for ws in dead:
            self.clients.discard(ws)

    def _release_cap(self) -> None:
        if self._cap is not None:
            try:
                self._cap.release()
            except Exception:
                pass
            self._cap = None

    def start(self, speed: float = 1.0) -> dict[str, Any]:
        self._release_cap()
        self.mode = "simulated"
        self.stream_url = None
        self.playback_speed = max(0.5, min(4.0, speed))
        self.status = "running"
        with SessionLocal() as db:
            drone = db.query(Drone).first()
            if drone:
                drone.status = "patrolling"
                db.commit()
        if self._task is None or self._task.done():
            self._task = asyncio.create_task(self._loop())
        elif self.status == "running":
            # Ensure immediate feedback on speed change or resume
            self._task.cancel()
            self._task = asyncio.create_task(self._loop())
        return {"status": self.status, "mode": self.mode, "playback_speed": self.playback_speed}

    def start_stream(self, stream_url: str, location: str = "Main Gate") -> dict[str, Any]:
        """Connect to a real RTSP/HTTP stream URL or local camera index (e.g. '0')."""
        self.stop()
        source: Any = int(stream_url) if stream_url.strip().isdigit() else stream_url.strip()
        cap = cv2.VideoCapture(source)
        if not cap.isOpened():
            cap.release()
            raise ValueError(f"Unable to open live video stream: {stream_url}")

        self._cap = cap
        self.mode = "rtsp"
        self.stream_url = stream_url.strip()
        self.stream_location = location
        self.status = "running"
        self._task = asyncio.create_task(self._rtsp_loop())
        return {"status": self.status, "mode": self.mode, "stream_url": self.stream_url}

    def pause(self) -> dict[str, Any]:
        self.status = "paused"
        with SessionLocal() as db:
            drone = db.query(Drone).first()
            if drone:
                drone.status = "paused"
                db.commit()
        return {"status": self.status, "mode": self.mode, "playback_speed": self.playback_speed}

    def stop(self) -> dict[str, Any]:
        self.status = "stopped"
        if self._task and not self._task.done():
            self._task.cancel()
        self._task = None
        self._release_cap()
        self.mode = "simulated"
        self.stream_url = None
        with SessionLocal() as db:
            drone = db.query(Drone).first()
            if drone:
                drone.status = "standby"
                drone.speed = 0.0
                db.commit()
        return {"status": self.status, "mode": self.mode, "playback_speed": self.playback_speed}

    async def _loop(self) -> None:
        try:
            while self.status in ("running", "paused") and self.mode == "simulated":
                if self.status == "paused":
                    await asyncio.sleep(0.5)
                    continue

                tick_payload = await asyncio.to_thread(self._step_once)
                if tick_payload:
                    await self.broadcast(tick_payload)

                sleep_sec = max(0.6, 2.4 / max(0.5, self.playback_speed))
                await asyncio.sleep(sleep_sec)
        except asyncio.CancelledError:
            return

    async def _rtsp_loop(self) -> None:
        consecutive_failures = 0
        try:
            while self.status in ("running", "paused") and self.mode == "rtsp":
                if self.status == "paused":
                    await asyncio.sleep(0.5)
                    continue

                payload = await asyncio.to_thread(self._read_and_process_rtsp_frame)
                if payload:
                    consecutive_failures = 0
                    await self.broadcast(payload)
                else:
                    consecutive_failures += 1
                    if consecutive_failures == 5:
                        await self.broadcast(
                            {
                                "type": "stream_error",
                                "error": f"No frames received from stream '{self.stream_url}'. Check URL or camera availability.",
                            }
                        )
                await asyncio.sleep(0.9)
        except asyncio.CancelledError:
            return

    def _read_and_process_rtsp_frame(self) -> Optional[dict[str, Any]]:
        if self._cap is None or not self._cap.isOpened():
            return None
        ret, frame = self._cap.read()
        if not ret or frame is None:
            return None
        ok, buf = cv2.imencode(".jpg", frame, [int(cv2.IMWRITE_JPEG_QUALITY), 85])
        if not ok:
            return None
        return self.process_live_frame_sync(
            image_bytes=buf.tobytes(),
            location=self.stream_location,
            persist_record=True,
        )

    def process_live_frame_sync(
        self,
        image_bytes: bytes,
        location: str = "Main Gate",
        persist_record: bool = True,
        conf_override: Optional[float] = None,
    ) -> dict[str, Any]:
        """Run real YOLOv8n full-class detection + tracking on an incoming live camera JPEG frame."""
        arr = np.frombuffer(image_bytes, dtype=np.uint8)
        frame = cv2.imdecode(arr, cv2.IMREAD_COLOR)
        if frame is None:
            raise ValueError("Invalid image frame bytes")

        h, w = frame.shape[:2]
        self.live_frame_counter += 1
        now = datetime.now(timezone.utc)
        t0 = time.perf_counter()

        with SessionLocal() as db:
            settings_row = db.query(SystemSettings).first()
            drone = db.query(Drone).order_by(Drone.role.asc(), Drone.id.asc()).first()
            base_conf = settings_row.confidence_threshold if settings_row else 0.35
            conf = conf_override if conf_override is not None else max(0.30, min(base_conf, 0.35))

            # Full 80-class COCO detection at 640px for responsive live FPS + small item capture
            dets = self._vision._detect_with_yolo(frame, conf, detect_all_classes=True, imgsz=640)
            dets = self._live_tracker.update(dets, self.live_frame_counter)
            inference_ms = round((time.perf_counter() - t0) * 1000.0, 1)

            # Draw annotated JPEG buffer for low-latency MJPEG stream subscribers
            annotated = frame.copy()
            for d in dets:
                col = (75, 133, 229) if d.object_type == "person" else ((131, 181, 56) if d.object_type in ("truck", "car", "bus") else (217, 167, 124))
                cv2.rectangle(annotated, (d.x1, d.y1), (d.x2, d.y2), col, 2)
                cv2.putText(
                    annotated,
                    f"{d.object_type} {int(d.confidence * 100)}%",
                    (d.x1, max(16, d.y1 - 6)),
                    cv2.FONT_HERSHEY_SIMPLEX,
                    0.48,
                    col,
                    1,
                    cv2.LINE_AA,
                )
            ok_ann, buf_ann = cv2.imencode(".jpg", annotated, [int(cv2.IMWRITE_JPEG_QUALITY), 82])
            if ok_ann:
                self.latest_annotated_jpeg = buf_ann.tobytes()

            restricted_hours = (
                is_in_restricted_hours(now, settings_row.restricted_hours_start, settings_row.restricted_hours_end)
                if settings_row
                else False
            )
            description = self._vision.build_frame_description(
                dets, location=location, timestamp=now, restricted_hours=restricted_hours
            )

            frame_id: Optional[int] = None
            image_url: Optional[str] = None
            new_event_data = None
            new_alerts_data = []

            if persist_record and (dets or self.live_frame_counter % 5 == 1) and drone and settings_row:
                vid = db.query(VideoRecord).filter(VideoRecord.id == "live-camera-stream").first()
                if vid is None:
                    vid = VideoRecord(
                        id="live-camera-stream",
                        filename="live_camera_stream.mjpeg",
                        title="Live Camera Stream (YOLOv8n)",
                        video_path=self.stream_url or "browser-webcam",
                        status="processing",
                        detector_backend="yolov8n",
                        is_simulated=False,
                    )
                    db.add(vid)
                    db.flush()

                out_dir = FRAMES_DIR / "live-camera-stream"
                out_dir.mkdir(parents=True, exist_ok=True)
                img_name = f"live_{self.live_frame_counter:05d}.jpg"
                cv2.imwrite(str(out_dir / img_name), frame, [int(cv2.IMWRITE_JPEG_QUALITY), 86])

                tel = find_nearest_telemetry(db, drone.id, now)
                fr = VideoFrame(
                    video_id=vid.id,
                    frame_number=self.live_frame_counter,
                    timestamp=now,
                    image_path=f"live-camera-stream/{img_name}",
                    location=location,
                    description=description,
                    processing_status="processed",
                    telemetry_id=tel.id if tel else None,
                    is_simulated=False,
                )
                db.add(fr)
                db.flush()
                frame_id = fr.id
                image_url = f"/api/frames/{fr.id}/image"

                det_rows: list[Detection] = []
                for d in dets:
                    d_row = Detection(
                        frame_id=fr.id,
                        object_type=d.object_type,
                        confidence=d.confidence,
                        tracking_id=d.tracking_id,
                        bounding_box=d.to_bbox_dict(),
                    )
                    db.add(d_row)
                    det_rows.append(d_row)
                    if d.object_type in ("person", "truck", "car", "bus"):
                        crop = frame[max(0, d.y1) : max(1, d.y2), max(0, d.x1) : max(1, d.x2)]
                        match_or_create_entity_profile(
                            db=db,
                            object_type=d.object_type,
                            color_label=d.color_label,
                            crop=crop,
                            bbox=d.to_bbox_dict(),
                            location=location,
                            timestamp=now,
                            frame_id=fr.id,
                        )
                db.flush()

                if det_rows:
                    ev_type = (
                        "vehicle_activity"
                        if any(d.object_type in ("truck", "car", "bus") for d in det_rows)
                        else "person_detected"
                    )
                    ev = Event(
                        event_type=ev_type,
                        description=description,
                        location=location,
                        timestamp=now,
                        severity="medium" if restricted_hours else "low",
                        frame_id=fr.id,
                        drone_id=drone.id,
                        is_simulated=False,
                        metadata_json={"source": "live-camera", "detector": "yolov8n"},
                    )
                    db.add(ev)
                    db.flush()
                    created_alerts = evaluate_event_rules(
                        db=db,
                        event=ev,
                        frame=fr,
                        detections=det_rows,
                        settings_row=settings_row,
                        drone=drone,
                    )
                    new_event_data = {
                        "id": ev.id,
                        "event_type": ev.event_type,
                        "description": ev.description,
                        "location": ev.location,
                        "timestamp": ev.timestamp.isoformat(),
                        "severity": ev.severity,
                        "frame_id": ev.frame_id,
                        "is_simulated": False,
                    }
                    for a in created_alerts:
                        new_alerts_data.append(
                            {
                                "id": a.id,
                                "title": a.title,
                                "severity": a.severity,
                                "category": a.category,
                                "created_at": a.created_at.isoformat(),
                            }
                        )

                vid.total_frames = self.live_frame_counter
                db.commit()

            det_payload = [
                {
                    "id": idx + 1,
                    "object_type": d.object_type,
                    "confidence": d.confidence,
                    "tracking_id": d.tracking_id,
                    "bounding_box": d.to_bbox_dict(),
                }
                for idx, d in enumerate(dets)
            ]

            return {
                "type": "telemetry_tick",
                "status": self.status,
                "mode": "live_camera",
                "is_simulated": False,
                "inference_ms": inference_ms,
                "timestamp": now.isoformat(),
                "width": w,
                "height": h,
                "drone": {
                    "id": drone.id,
                    "drone_name": drone.drone_name,
                    "status": drone.status,
                    "battery_level": drone.battery_level,
                    "current_location": location,
                    "altitude": drone.altitude,
                    "speed": drone.speed,
                    "heading": drone.heading,
                    "latitude": drone.latitude,
                    "longitude": drone.longitude,
                }
                if drone
                else None,
                "frame": {
                    "id": frame_id,
                    "video_id": "live-camera-stream",
                    "frame_number": self.live_frame_counter,
                    "image_url": image_url,
                    "location": location,
                    "description": description,
                    "detections": det_payload,
                },
                "new_event": new_event_data,
                "new_alerts": new_alerts_data,
            }

    def _step_once(self) -> Optional[dict[str, Any]]:
        self.step_index += 1
        with SessionLocal() as db:
            drone = db.query(Drone).first()
            settings_row = db.query(SystemSettings).first()
            if not drone or not settings_row:
                return None

            tel = advance_patrol_telemetry(db, drone, self.step_index, zones=settings_row.zones_json)

            frames = (
                db.query(VideoFrame)
                .filter(VideoFrame.video_id.in_(["demo-day-patrol", "demo-night-gate"]))
                .order_by(VideoFrame.id.asc())
                .all()
            )
            current_frame = frames[self.step_index % len(frames)] if frames else None

            new_event_data = None
            new_alerts_data = []

            if self.step_index % 4 == 0 and current_frame is not None:
                now = datetime.now(timezone.utc)
                ev = Event(
                    event_type="live_patrol_scan",
                    description=f"Live simulated patrol telemetry over {tel.location} (alt {tel.altitude:.1f}m).",
                    location=tel.location,
                    timestamp=now,
                    severity="low",
                    frame_id=current_frame.id,
                    drone_id=drone.id,
                    is_simulated=True,
                    metadata_json={"live_tick": self.step_index, "simulated_feed": True},
                )
                db.add(ev)
                db.flush()

                dets = db.query(Detection).filter(Detection.frame_id == current_frame.id).all()
                created_alerts = evaluate_event_rules(
                    db=db,
                    event=ev,
                    frame=current_frame,
                    detections=dets,
                    settings_row=settings_row,
                    drone=drone,
                )
                new_event_data = {
                    "id": ev.id,
                    "event_type": ev.event_type,
                    "description": ev.description,
                    "location": ev.location,
                    "timestamp": ev.timestamp.isoformat(),
                    "severity": ev.severity,
                    "frame_id": ev.frame_id,
                    "is_simulated": True,
                }
                for a in created_alerts:
                    new_alerts_data.append(
                        {
                            "id": a.id,
                            "title": a.title,
                            "severity": a.severity,
                            "category": a.category,
                            "created_at": a.created_at.isoformat(),
                        }
                    )

            db.commit()

            frame_payload = None
            if current_frame:
                dets = db.query(Detection).filter(Detection.frame_id == current_frame.id).all()
                img_file = FRAMES_DIR / current_frame.image_path
                if img_file.exists():
                    img_bgr = cv2.imread(str(img_file))
                    if img_bgr is not None:
                        for d in dets:
                            bb = d.bounding_box or {}
                            col = (75, 133, 229) if d.object_type == "person" else (131, 181, 56)
                            cv2.rectangle(
                                img_bgr,
                                (int(bb.get("x1", 0)), int(bb.get("y1", 0))),
                                (int(bb.get("x2", 0)), int(bb.get("y2", 0))),
                                col,
                                2,
                            )
                        ok_sim, buf_sim = cv2.imencode(".jpg", img_bgr, [int(cv2.IMWRITE_JPEG_QUALITY), 84])
                        if ok_sim:
                            self.latest_annotated_jpeg = buf_sim.tobytes()

                frame_payload = {
                    "id": current_frame.id,
                    "video_id": current_frame.video_id,
                    "frame_number": current_frame.frame_number,
                    "image_url": f"/api/frames/{current_frame.id}/image",
                    "location": tel.location,
                    "description": current_frame.description,
                    "detections": [
                        {
                            "id": d.id,
                            "object_type": d.object_type,
                            "confidence": d.confidence,
                            "tracking_id": d.tracking_id,
                            "bounding_box": d.bounding_box,
                        }
                        for d in dets
                    ],
                }

            return {
                "type": "telemetry_tick",
                "status": self.status,
                "mode": "simulated",
                "is_simulated": True,
                "timestamp": tel.timestamp.isoformat(),
                "drone": {
                    "id": drone.id,
                    "drone_name": drone.drone_name,
                    "status": drone.status,
                    "battery_level": drone.battery_level,
                    "current_location": drone.current_location,
                    "altitude": drone.altitude,
                    "speed": drone.speed,
                    "heading": drone.heading,
                    "latitude": drone.latitude,
                    "longitude": drone.longitude,
                },
                "frame": frame_payload,
                "new_event": new_event_data,
                "new_alerts": new_alerts_data,
            }


monitoring_manager = MonitoringManager()
