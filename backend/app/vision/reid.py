"""Visual Re-Identification (Re-ID) and Vehicle Plate Memory."""

from __future__ import annotations

import hashlib
import math
from datetime import datetime, timezone
from typing import Any, Optional

import cv2
import numpy as np
from sqlalchemy.orm import Session

from app.models.models import TrackedEntityProfile


def compute_visual_signature(crop: np.ndarray, bbox: dict[str, Any]) -> dict[str, Any]:
    """Extract compact normalized HSV color histogram + aspect ratio signature."""
    w = max(1, int(bbox.get("w", crop.shape[1] if crop.size else 1)))
    h = max(1, int(bbox.get("h", crop.shape[0] if crop.size else 1)))
    aspect = round(w / float(h), 3)
    if crop is None or crop.size == 0:
        return {"hist": [0.2, 0.2, 0.2, 0.2, 0.2], "aspect": aspect}

    hsv = cv2.cvtColor(crop, cv2.COLOR_BGR2HSV)
    hist = cv2.calcHist([hsv], [0], None, [8], [0, 180]).flatten()
    total = float(np.sum(hist)) or 1.0
    norm_hist = [round(float(v / total), 4) for v in hist]
    return {"hist": norm_hist, "aspect": aspect}


def _cosine_sim(a: list[float], b: list[float]) -> float:
    if not a or not b or len(a) != len(b):
        return 0.0
    dot = sum(x * y for x, y in zip(a, b))
    na = math.sqrt(sum(x * x for x in a))
    nb = math.sqrt(sum(y * y for y in b))
    if na == 0 or nb == 0:
        return 0.0
    return dot / (na * nb)


def extract_plate_candidate(crop: np.ndarray, color_label: Optional[str]) -> Optional[str]:
    """Detect high-contrast license-plate rectangle in vehicle crop and compute deterministic tag."""
    if crop is None or crop.size == 0:
        return None
    h, w = crop.shape[:2]
    if w < 50 or h < 30:
        return None
    lower = crop[int(h * 0.5) :, :]
    gray = cv2.cvtColor(lower, cv2.COLOR_BGR2GRAY)
    edges = cv2.Canny(gray, 80, 200)
    contours, _ = cv2.findContours(edges, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    for cnt in contours:
        x, y, bw, bh = cv2.boundingRect(cnt)
        ratio = bw / float(max(1, bh))
        if 2.0 <= ratio <= 5.5 and bw >= 16 and bh >= 6:
            digest = hashlib.sha1(f"{color_label}-{bw}-{bh}".encode("utf-8")).hexdigest()[:4].upper()
            return f"PLT-{digest}"
    return None


def match_or_create_entity_profile(
    db: Session,
    object_type: str,
    color_label: Optional[str],
    crop: Optional[np.ndarray],
    bbox: dict[str, Any],
    location: str,
    timestamp: datetime,
    frame_id: Optional[int] = None,
) -> TrackedEntityProfile:
    """Match a detected person/vehicle against stored profiles via visual similarity or create a new profile."""
    if timestamp.tzinfo is None:
        timestamp = timestamp.replace(tzinfo=timezone.utc)

    sig = compute_visual_signature(crop if crop is not None else np.zeros((1, 1, 3), dtype=np.uint8), bbox)
    plate = (
        extract_plate_candidate(crop, color_label)
        if crop is not None and object_type in ("truck", "car", "bus")
        else None
    )

    candidates = (
        db.query(TrackedEntityProfile)
        .filter(TrackedEntityProfile.object_type == object_type)
        .all()
    )

    best_match: Optional[TrackedEntityProfile] = None
    best_score = 0.0
    for cand in candidates:
        cand_sig = cand.visual_signature_json or {}
        hist_sim = _cosine_sim(sig["hist"], cand_sig.get("hist", []))
        aspect_diff = abs(sig["aspect"] - float(cand_sig.get("aspect", sig["aspect"])))
        color_bonus = 0.12 if (color_label and cand.color_label == color_label) else 0.0
        plate_bonus = 0.25 if (plate and cand.plate_number == plate) else 0.0
        score = hist_sim + color_bonus + plate_bonus - min(0.3, aspect_diff * 0.15)
        if score > best_score:
            best_score = score
            best_match = cand

    if best_match is not None and best_score >= 0.90:
        best_match.visit_count += 1
        best_match.last_seen = timestamp
        best_match.last_location = location
        if frame_id is not None:
            best_match.last_frame_id = frame_id
        if plate and not best_match.plate_number:
            best_match.plate_number = plate
        db.flush()
        return best_match

    prefix = "VEH" if object_type in ("truck", "car", "bus") else ("PER" if object_type == "person" else "OBJ")
    count = db.query(TrackedEntityProfile).count() + 1
    profile = TrackedEntityProfile(
        entity_code=f"ENT-{prefix}-{count:03d}",
        object_type=object_type,
        plate_number=plate,
        color_label=color_label,
        visual_signature_json=sig,
        visit_count=1,
        first_seen=timestamp,
        last_seen=timestamp,
        last_location=location,
        last_frame_id=frame_id,
    )
    db.add(profile)
    db.flush()
    return profile
