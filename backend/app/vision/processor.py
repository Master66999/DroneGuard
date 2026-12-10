"""Video Perception Agent: OpenCV frame extraction, YOLOv8 + CV fallback detection, and object tracking."""

from __future__ import annotations

import math
import os
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Optional

import cv2
import numpy as np

from app.core.config import DATA_DIR, FRAMES_DIR, PROJECT_ROOT, YOLO_CONFIG_DIR, get_settings

os.environ.setdefault("YOLO_CONFIG_DIR", str(YOLO_CONFIG_DIR))

# COCO classes relevant to perimeter security
SECURITY_CLASSES = {
    0: "person",
    1: "bicycle",
    2: "car",
    3: "motorcycle",
    5: "bus",
    7: "truck",
    16: "dog",
    24: "backpack",
}


@dataclass
class DetectedObject:
    object_type: str
    confidence: float
    x1: int
    y1: int
    x2: int
    y2: int
    color_label: Optional[str] = None
    tracking_id: Optional[str] = None

    @property
    def center(self) -> tuple[float, float]:
        return ((self.x1 + self.x2) / 2.0, (self.y1 + self.y2) / 2.0)

    def to_bbox_dict(self) -> dict[str, Any]:
        return {
            "x1": int(self.x1),
            "y1": int(self.y1),
            "x2": int(self.x2),
            "y2": int(self.y2),
            "w": int(max(1, self.x2 - self.x1)),
            "h": int(max(1, self.y2 - self.y1)),
            "color": self.color_label or "unknown",
        }


class CentroidIOUTracker:
    """Maintains persistent tracking IDs across consecutive frames using IoU and centroid distance."""

    def __init__(self, max_distance_px: float = 160.0, iou_threshold: float = 0.08):
        self.max_distance_px = max_distance_px
        self.iou_threshold = iou_threshold
        self._active_tracks: dict[str, dict[str, Any]] = {}
        self._counters: dict[str, int] = {}

    @staticmethod
    def _iou(a: tuple[int, int, int, int], b: tuple[int, int, int, int]) -> float:
        ax1, ay1, ax2, ay2 = a
        bx1, by1, bx2, by2 = b
        ix1, iy1 = max(ax1, bx1), max(ay1, by1)
        ix2, iy2 = min(ax2, bx2), min(ay2, by2)
        iw, ih = max(0, ix2 - ix1), max(0, iy2 - iy1)
        inter = iw * ih
        if inter <= 0:
            return 0.0
        area_a = max(1, (ax2 - ax1) * (ay2 - ay1))
        area_b = max(1, (bx2 - bx1) * (by2 - by1))
        return inter / float(area_a + area_b - inter)

    def _new_track_id(self, object_type: str) -> str:
        if object_type == "person":
            prefix = "PER"
        elif object_type == "truck":
            prefix = "TRK"
        else:
            cleaned = "".join(ch for ch in object_type.upper() if ch.isalnum())
            prefix = (cleaned[:3] or "OBJ")
        self._counters[prefix] = self._counters.get(prefix, 0) + 1
        return f"TRK-{prefix}-{self._counters[prefix]:03d}"

    def update(self, detections: list[DetectedObject], frame_idx: int) -> list[DetectedObject]:
        """Assign tracking IDs only when spatial/IoU continuity matches an active track."""
        used_tracks: set[str] = set()
        for det in detections:
            best_tid: Optional[str] = None
            best_score = -1.0
            cx, cy = det.center
            bbox = (det.x1, det.y1, det.x2, det.y2)

            for tid, state in self._active_tracks.items():
                if tid in used_tracks:
                    continue
                if state["object_type"] != det.object_type:
                    continue
                if frame_idx - state["last_frame"] > 6:
                    continue
                max_dist = 250.0 if det.object_type in ("truck", "car", "bus") else self.max_distance_px
                dist = math.hypot(cx - state["cx"], cy - state["cy"])
                iou = self._iou(bbox, state["bbox"])
                if iou >= self.iou_threshold or dist <= max_dist:
                    score = iou * 2.0 + max(0.0, 1.0 - dist / max_dist)
                    if score > best_score:
                        best_score = score
                        best_tid = tid

            if best_tid is None:
                best_tid = self._new_track_id(det.object_type)

            det.tracking_id = best_tid
            used_tracks.add(best_tid)
            self._active_tracks[best_tid] = {
                "object_type": det.object_type,
                "cx": cx,
                "cy": cy,
                "bbox": bbox,
                "last_frame": frame_idx,
            }
        return detections


class VisionProcessor:
    """Runs frame extraction, YOLOv8 object detection, median-bg CV fallback, tracking, and captioning."""

    def __init__(self):
        self.settings = get_settings()
        self._yolo_model = None
        self._yolo_checked = False
        self.backend_name = "opencv-cv-tracker"

    def _resolve_model_path(self) -> Optional[Path]:
        raw = Path(self.settings.yolo_model_path)
        candidates = [
            raw,
            DATA_DIR / raw.name,
            PROJECT_ROOT / raw,
            PROJECT_ROOT / "backend" / raw.name,
        ]
        for cand in candidates:
            if cand.exists() and cand.is_file():
                return cand
        return None

    def _get_yolo(self):
        if self._yolo_checked:
            return self._yolo_model
        self._yolo_checked = True
        model_path = self._resolve_model_path()
        if model_path is None:
            self._yolo_model = None
            self.backend_name = "opencv-cv-tracker"
            return None
        try:
            from ultralytics import YOLO

            self._yolo_model = YOLO(str(model_path))
            self.backend_name = "yolov8n"
        except Exception:
            self._yolo_model = None
            self.backend_name = "opencv-cv-tracker"
        return self._yolo_model

    @staticmethod
    def _estimate_dominant_color(crop: np.ndarray) -> str:
        """Estimate dominant color from saturated foreground pixels rather than road/background pixels."""
        if crop.size == 0:
            return "neutral"
        hsv = cv2.cvtColor(crop, cv2.COLOR_BGR2HSV)
        sat_mask = hsv[:, :, 1] >= 55
        if np.count_nonzero(sat_mask) >= 15:
            hues = hsv[:, :, 0][sat_mask]
            med_h = float(np.median(hues))
            if 92 <= med_h <= 132:
                return "blue"
            if 0 <= med_h <= 12 or med_h >= 165:
                return "red"
            if 13 <= med_h <= 36:
                return "yellow"
            if 37 <= med_h <= 91:
                return "green"
            if 133 <= med_h <= 164:
                return "purple"

        mean_v = float(np.mean(hsv[:, :, 2]))
        return "dark" if mean_v < 85 else ("light" if mean_v > 180 else "gray")

    def _detect_with_opencv(
        self,
        frame: np.ndarray,
        bg_frame: Optional[np.ndarray],
        conf_thresh: float,
    ) -> list[DetectedObject]:
        """Accurate foreground + saturated-saliency detector for top-down/synthetic surveillance scenes."""
        h, w = frame.shape[:2]
        detections: list[DetectedObject] = []

        # Exclude top HUD bar (y < 32) and bottom margin
        roi_mask = np.zeros((h, w), dtype=np.uint8)
        roi_mask[int(h * 0.10) : int(h * 0.94), :] = 255

        # 1. Temporal median background subtraction (eliminates static roads, buildings, reticle)
        motion_mask = np.zeros((h, w), dtype=np.uint8)
        if bg_frame is not None:
            diff = cv2.absdiff(frame, bg_frame)
            diff_gray = cv2.cvtColor(diff, cv2.COLOR_BGR2GRAY)
            _, motion_mask = cv2.threshold(diff_gray, 22, 255, cv2.THRESH_BINARY)
            # Remove 1-2px crosshair/border artifacts, then close gaps inside trucks/people
            motion_mask = cv2.morphologyEx(motion_mask, cv2.MORPH_OPEN, np.ones((4, 4), np.uint8))
            motion_mask = cv2.morphologyEx(motion_mask, cv2.MORPH_CLOSE, np.ones((9, 9), np.uint8))

        # 2. Saturated foreground object mask (catches stationary people/vehicles; S>=115 rejects roof/booth)
        hsv = cv2.cvtColor(frame, cv2.COLOR_BGR2HSV)
        sat_mask = cv2.inRange(hsv, np.array([0, 115, 80]), np.array([180, 255, 255]))
        # Strip thin 1-2px painted zone lines using 5x5 opening
        sat_mask = cv2.morphologyEx(sat_mask, cv2.MORPH_OPEN, np.ones((5, 5), np.uint8))
        sat_mask = cv2.morphologyEx(sat_mask, cv2.MORPH_CLOSE, np.ones((7, 7), np.uint8))

        combined = cv2.bitwise_or(motion_mask, sat_mask)
        combined = cv2.bitwise_and(combined, roi_mask)

        contours, _ = cv2.findContours(combined, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        for cnt in contours:
            area = cv2.contourArea(cnt)
            if area < 220 or area > (w * h * 0.40):
                continue
            x, y, bw, bh = cv2.boundingRect(cnt)
            aspect = bw / float(max(1, bh))
            fill_ratio = area / float(max(1, bw * bh))
            if fill_ratio < 0.28:
                continue

            crop = frame[y : y + bh, x : x + bw]
            crop_hsv = cv2.cvtColor(crop, cv2.COLOR_BGR2HSV)
            # Reject flat empty tarmac ghosts caused by median background blending
            if float(np.mean(crop_hsv[:, :, 1])) < 55.0 and float(np.std(crop)) < 18.0:
                continue
            color = self._estimate_dominant_color(crop)

            if area >= 2600 and (aspect >= 1.2 or bw >= 82):
                obj_type = "truck"
                conf = min(0.95, 0.78 + (area / float(w * h)) * 1.4)
            elif area >= 1500 and 0.9 <= aspect <= 2.4:
                obj_type = "car"
                conf = min(0.91, 0.72 + (area / float(w * h)) * 1.2)
            elif 220 <= area < 2200 and 0.35 <= aspect <= 1.45:
                obj_type = "person"
                conf = min(0.92, 0.74 + (area / 2500.0) * 0.16)
            else:
                continue

            if conf >= conf_thresh:
                detections.append(
                    DetectedObject(
                        object_type=obj_type,
                        confidence=round(float(conf), 3),
                        x1=x,
                        y1=y,
                        x2=x + bw,
                        y2=y + bh,
                        color_label=color,
                    )
                )

        detections.sort(key=lambda d: d.confidence, reverse=True)
        kept: list[DetectedObject] = []
        for det in detections:
            overlaps = False
            for prev in kept:
                if CentroidIOUTracker._iou(
                    (det.x1, det.y1, det.x2, det.y2),
                    (prev.x1, prev.y1, prev.x2, prev.y2),
                ) > 0.35:
                    overlaps = True
                    break
            if not overlaps:
                kept.append(det)
        return kept[:10]

    def _detect_with_yolo(
        self,
        frame: np.ndarray,
        threshold: float,
        detect_all_classes: bool = False,
        imgsz: int = 640,
    ) -> list[DetectedObject]:
        yolo = self._get_yolo()
        if yolo is None:
            return []
        results = yolo.predict(
            frame,
            conf=threshold,
            iou=0.45,
            imgsz=imgsz,
            max_det=35,
            verbose=False,
        )
        names_map = getattr(yolo, "names", {}) or {}
        dets: list[DetectedObject] = []
        for r in results:
            for box in r.boxes:
                cls_id = int(box.cls[0])
                if not detect_all_classes and cls_id not in SECURITY_CLASSES:
                    continue
                label = SECURITY_CLASSES.get(cls_id) or str(names_map.get(cls_id, f"object_{cls_id}"))
                x1, y1, x2, y2 = [int(v) for v in box.xyxy[0].tolist()]
                conf = round(float(box.conf[0]), 3)
                crop = frame[max(0, y1) : max(1, y2), max(0, x1) : max(1, x2)]
                dets.append(
                    DetectedObject(
                        object_type=label,
                        confidence=conf,
                        x1=x1,
                        y1=y1,
                        x2=x2,
                        y2=y2,
                        color_label=self._estimate_dominant_color(crop),
                    )
                )
        return dets

    def detect_frame(
        self,
        frame: np.ndarray,
        bg_frame: Optional[np.ndarray] = None,
        conf_thresh: Optional[float] = None,
    ) -> tuple[list[DetectedObject], str]:
        """Run YOLOv8 first; fall back to median-bg OpenCV detector if no COCO detections fire."""
        threshold = conf_thresh if conf_thresh is not None else self.settings.yolo_confidence_threshold
        yolo_dets = self._detect_with_yolo(frame, threshold)
        if yolo_dets:
            return yolo_dets, "yolov8n"

        cv_dets = self._detect_with_opencv(frame, bg_frame=bg_frame, conf_thresh=threshold)
        backend = "yolov8n+cv-tracker" if self._get_yolo() is not None else "opencv-cv-tracker"
        return cv_dets, backend

    @staticmethod
    def build_frame_description(
        detections: list[DetectedObject],
        location: str,
        timestamp: datetime,
        restricted_hours: bool = False,
    ) -> str:
        """Synthesize a concise natural-language description from verified frame detections."""
        time_str = timestamp.strftime("%I:%M %p").lstrip("0")
        if not detections:
            return f"Perimeter scan at {location} ({time_str}); no persons or vehicles detected."

        parts: list[str] = []
        trucks = [d for d in detections if d.object_type == "truck"]
        cars = [d for d in detections if d.object_type == "car"]
        people = [d for d in detections if d.object_type == "person"]

        if trucks:
            c = trucks[0].color_label
            prefix = f"{c} " if c and c not in ("neutral", "unknown") else ""
            tids = ", ".join(d.tracking_id for d in trucks if d.tracking_id)
            parts.append(f"{len(trucks)} {prefix}truck{'s' if len(trucks) > 1 else ''} ({tids})")
        if cars:
            tids = ", ".join(d.tracking_id for d in cars if d.tracking_id)
            parts.append(f"{len(cars)} passenger vehicle{'s' if len(cars) > 1 else ''} ({tids})")
        if people:
            tids = ", ".join(d.tracking_id for d in people if d.tracking_id)
            parts.append(f"{len(people)} {'person' if len(people) == 1 else 'people'} ({tids})")

        others = [d for d in detections if d.object_type not in ("truck", "car", "person")]
        if others:
            parts.append(", ".join(f"{d.object_type} ({d.tracking_id})" for d in others))

        hour_note = " during restricted hours" if restricted_hours else ""
        return f"Detected {' and '.join(parts)} near {location}{hour_note} at {time_str}."

    @staticmethod
    def build_video_summary(frame_records: list[dict[str, Any]]) -> str:
        """Create an accurate whole-video narrative summary grounded in extracted frames."""
        if not frame_records:
            return "No frames were extracted from this video."
        unique_tracks: dict[str, str] = {}
        locations: list[str] = []
        restricted_count = 0
        for fr in frame_records:
            loc = fr.get("location")
            if loc and loc not in locations:
                locations.append(loc)
            if fr.get("restricted_hours"):
                restricted_count += 1
            for det in fr.get("detections", []):
                if det.tracking_id:
                    unique_tracks[det.tracking_id] = (
                        f"{det.color_label} {det.object_type}".strip()
                        if det.color_label and det.color_label not in ("neutral", "unknown")
                        else det.object_type
                    )

        if not unique_tracks:
            return (
                f"Analysed {len(frame_records)} frames across {', '.join(locations) or 'perimeter'}; "
                "no objects exceeded detection confidence threshold."
            )

        summary_items = ", ".join(f"{desc} [{tid}]" for tid, desc in list(unique_tracks.items())[:8])
        restricted_phrase = (
            f" Activity spanned {restricted_count} restricted-hours frame(s)." if restricted_count else ""
        )
        return (
            f"Analysed {len(frame_records)} extracted frames across {', '.join(locations)}. "
            f"Tracked entities observed: {summary_items}.{restricted_phrase}"
        )

    def extract_and_analyze(
        self,
        video_path: Path,
        video_id: str,
        start_time: Optional[datetime] = None,
        location: str = "Main Gate",
        interval_sec: float = 1.0,
        conf_thresh: Optional[float] = None,
        restricted_hours: bool = False,
    ) -> dict[str, Any]:
        """Extract frames via OpenCV, compute temporal background, detect & track objects, and save JPEGs."""
        cap = cv2.VideoCapture(str(video_path))
        if not cap.isOpened():
            raise ValueError(f"Unable to open video file: {video_path}")

        video_fps = cap.get(cv2.CAP_PROP_FPS) or 10.0
        total_raw_frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
        duration_sec = round(total_raw_frames / max(1.0, video_fps), 2)

        out_dir = FRAMES_DIR / video_id
        out_dir.mkdir(parents=True, exist_ok=True)

        step = max(1, int(round(video_fps * max(0.25, interval_sec))))
        base_ts = start_time or datetime.now(timezone.utc)
        if base_ts.tzinfo is None:
            base_ts = base_ts.replace(tzinfo=timezone.utc)

        sampled: list[tuple[int, datetime, np.ndarray]] = []
        bg_pool: list[np.ndarray] = []
        raw_idx = 0
        extracted_idx = 0

        while True:
            ret, frame = cap.read()
            if not ret:
                break
            if raw_idx % 2 == 0 and len(bg_pool) < 24:
                bg_pool.append(frame)
            if raw_idx % step == 0:
                extracted_idx += 1
                offset_sec = raw_idx / max(1.0, video_fps)
                frame_ts = base_ts + timedelta(seconds=offset_sec)
                sampled.append((extracted_idx, frame_ts, frame))
            raw_idx += 1
        cap.release()

        # Compute temporal median background across dense raw frames to avoid slow-object ghosts
        bg_frame: Optional[np.ndarray] = None
        if len(bg_pool) >= 4:
            stack = np.stack(bg_pool, axis=0)
            bg_frame = np.median(stack, axis=0).astype(np.uint8)
        elif len(sampled) >= 3:
            stack = np.stack([item[2] for item in sampled[:15]], axis=0)
            bg_frame = np.median(stack, axis=0).astype(np.uint8)

        tracker = CentroidIOUTracker()
        frames_out: list[dict[str, Any]] = []
        active_backend = "yolov8n" if self._get_yolo() is not None else "opencv-cv-tracker"

        for f_idx, frame_ts, frame in sampled:
            dets, used_backend = self.detect_frame(frame, bg_frame=bg_frame, conf_thresh=conf_thresh)
            active_backend = used_backend
            dets = tracker.update(dets, f_idx)

            img_filename = f"frame_{f_idx:04d}.jpg"
            img_path = out_dir / img_filename
            cv2.imwrite(str(img_path), frame, [int(cv2.IMWRITE_JPEG_QUALITY), 90])

            desc = self.build_frame_description(
                dets, location=location, timestamp=frame_ts, restricted_hours=restricted_hours
            )
            frames_out.append(
                {
                    "frame_number": f_idx,
                    "timestamp": frame_ts,
                    "image_path": f"{video_id}/{img_filename}",
                    "location": location,
                    "description": desc,
                    "detections": dets,
                    "restricted_hours": restricted_hours,
                }
            )

        summary = self.build_video_summary(frames_out)
        return {
            "fps": round(float(video_fps), 2),
            "duration_sec": duration_sec,
            "total_frames": len(frames_out),
            "detector_backend": active_backend,
            "summary": summary,
            "frames": frames_out,
        }
