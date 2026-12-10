"""Semantic Frame & Event Vector Search using TF-IDF + Synonym Expansion."""

from __future__ import annotations

from typing import Any

from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.metrics.pairwise import cosine_similarity
from sqlalchemy import desc
from sqlalchemy.orm import Session, joinedload

from app.models.models import VideoFrame


SYNONYM_MAP = {
    "bag": "backpack handbag suitcase luggage",
    "phone": "cell phone mobile smartphone",
    "vehicle": "truck car bus motorcycle bicycle vehicle",
    "intruder": "person people loitering restricted unauthorized",
    "night": "midnight restricted hours 23:58 00:01 00:03",
    "gate": "main gate entrance checkpoint",
    "worker": "person people loading zone",
}


def _expand_query(query: str) -> str:
    tokens = query.lower().split()
    extras = [SYNONYM_MAP[t] for t in tokens if t in SYNONYM_MAP]
    return f"{query} {' '.join(extras)}".strip()


def semantic_search_frames(db: Session, query: str, limit: int = 12) -> list[dict[str, Any]]:
    """Rank indexed video frames by semantic TF-IDF cosine similarity against query + synonyms."""
    frames = (
        db.query(VideoFrame)
        .options(joinedload(VideoFrame.detections), joinedload(VideoFrame.events))
        .order_by(desc(VideoFrame.timestamp))
        .limit(300)
        .all()
    )
    if not frames:
        return []

    docs: list[str] = []
    for fr in frames:
        det_text = " ".join(
            f"{d.object_type} {(d.bounding_box or {}).get('color', '')} {d.tracking_id or ''}"
            for d in fr.detections
        )
        ev_text = " ".join(f"{e.event_type} {e.severity} {e.description}" for e in fr.events)
        docs.append(f"{fr.location} {fr.description} {det_text} {ev_text}")

    expanded_q = _expand_query(query)
    vectorizer = TfidfVectorizer(ngram_range=(1, 2), stop_words="english")
    matrix = vectorizer.fit_transform(docs + [expanded_q])
    sims = cosine_similarity(matrix[-1], matrix[:-1]).flatten()

    ranked_indices = sims.argsort()[::-1]
    results: list[dict[str, Any]] = []
    for idx in ranked_indices:
        score = float(sims[idx])
        if score <= 0.02 and len(results) >= 3:
            continue
        if score <= 0.0:
            continue
        fr = frames[int(idx)]
        results.append(
            {
                "frame_id": fr.id,
                "video_id": fr.video_id,
                "frame_number": fr.frame_number,
                "timestamp": fr.timestamp.isoformat(),
                "location": fr.location,
                "description": fr.description,
                "image_url": f"/api/frames/{fr.id}/image",
                "similarity": round(score, 3),
                "detections": [
                    {
                        "id": d.id,
                        "object_type": d.object_type,
                        "confidence": d.confidence,
                        "tracking_id": d.tracking_id,
                        "color": (d.bounding_box or {}).get("color", "unknown"),
                    }
                    for d in fr.detections
                ],
                "event_id": fr.events[0].id if fr.events else None,
            }
        )
        if len(results) >= limit:
            break

    return results
