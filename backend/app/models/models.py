"""SQLAlchemy ORM models and indexes for DroneGuard AI."""

from datetime import datetime, timezone
from sqlalchemy import (
    Boolean,
    Column,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    JSON,
    String,
    Text,
)
from sqlalchemy.orm import relationship

from app.database.session import Base


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


class Drone(Base):
    """Registered autonomous security drone."""

    __tablename__ = "drones"

    id = Column(Integer, primary_key=True, index=True)
    drone_name = Column(String(120), nullable=False, unique=True)
    role = Column(String(32), nullable=False, default="primary")  # primary, standby
    status = Column(String(40), nullable=False, default="standby")  # standby, patrolling, paused, returning, offline
    battery_level = Column(Float, nullable=False, default=92.0)
    current_location = Column(String(120), nullable=False, default="Main Gate")
    altitude = Column(Float, nullable=False, default=35.0)
    speed = Column(Float, nullable=False, default=0.0)
    heading = Column(Float, nullable=False, default=0.0)
    latitude = Column(Float, nullable=False, default=37.7749)
    longitude = Column(Float, nullable=False, default=-122.4194)
    created_at = Column(DateTime(timezone=True), default=utcnow, nullable=False)

    telemetry_records = relationship("Telemetry", back_populates="drone", cascade="all, delete-orphan")
    events = relationship("Event", back_populates="drone", cascade="all, delete-orphan")


class Telemetry(Base):
    """Timestamped drone flight telemetry sample."""

    __tablename__ = "telemetry"

    id = Column(Integer, primary_key=True, index=True)
    drone_id = Column(Integer, ForeignKey("drones.id", ondelete="CASCADE"), nullable=False, index=True)
    timestamp = Column(DateTime(timezone=True), nullable=False, index=True)
    latitude = Column(Float, nullable=False)
    longitude = Column(Float, nullable=False)
    altitude = Column(Float, nullable=False)
    speed = Column(Float, nullable=False)
    heading = Column(Float, nullable=False)
    battery_level = Column(Float, nullable=False, default=90.0)
    flight_status = Column(String(40), nullable=False, default="patrolling")
    location = Column(String(120), nullable=False, default="Main Gate")

    drone = relationship("Drone", back_populates="telemetry_records")
    frames = relationship("VideoFrame", back_populates="telemetry")


class VideoRecord(Base):
    """Uploaded or sample security video metadata and AI summary."""

    __tablename__ = "videos"

    id = Column(String(64), primary_key=True)
    filename = Column(String(255), nullable=False)
    title = Column(String(255), nullable=False)
    video_path = Column(String(512), nullable=False)
    duration_sec = Column(Float, nullable=False, default=0.0)
    fps = Column(Float, nullable=False, default=2.0)
    total_frames = Column(Integer, nullable=False, default=0)
    status = Column(String(40), nullable=False, default="uploaded")  # uploaded, processing, processed, failed
    summary = Column(Text, nullable=True)
    detector_backend = Column(String(64), nullable=False, default="yolov8n")
    is_simulated = Column(Boolean, nullable=False, default=True)
    created_at = Column(DateTime(timezone=True), default=utcnow, nullable=False)

    frames = relationship("VideoFrame", back_populates="video", cascade="all, delete-orphan")


class VideoFrame(Base):
    """Extracted video frame with AI description and telemetry link."""

    __tablename__ = "video_frames"

    id = Column(Integer, primary_key=True, index=True)
    video_id = Column(String(64), ForeignKey("videos.id", ondelete="CASCADE"), nullable=False, index=True)
    frame_number = Column(Integer, nullable=False)
    timestamp = Column(DateTime(timezone=True), nullable=False, index=True)
    image_path = Column(String(512), nullable=False)
    location = Column(String(120), nullable=False, index=True)
    description = Column(Text, nullable=False)
    processing_status = Column(String(40), nullable=False, default="processed")
    telemetry_id = Column(Integer, ForeignKey("telemetry.id", ondelete="SET NULL"), nullable=True, index=True)
    is_simulated = Column(Boolean, nullable=False, default=True)

    video = relationship("VideoRecord", back_populates="frames")
    telemetry = relationship("Telemetry", back_populates="frames")
    detections = relationship("Detection", back_populates="frame", cascade="all, delete-orphan")
    events = relationship("Event", back_populates="frame")


class Detection(Base):
    """Object detection and tracking record linked to a video frame."""

    __tablename__ = "detections"

    id = Column(Integer, primary_key=True, index=True)
    frame_id = Column(Integer, ForeignKey("video_frames.id", ondelete="CASCADE"), nullable=False, index=True)
    object_type = Column(String(64), nullable=False, index=True)
    confidence = Column(Float, nullable=False)
    tracking_id = Column(String(64), nullable=True, index=True)
    bounding_box = Column(JSON, nullable=False)  # {"x1": int, "y1": int, "x2": int, "y2": int, "w": int, "h": int, "color": str}

    frame = relationship("VideoFrame", back_populates="detections")


class Event(Base):
    """Indexed contextual security event generated by perception/correlation."""

    __tablename__ = "events"

    id = Column(Integer, primary_key=True, index=True)
    event_type = Column(String(64), nullable=False, index=True)
    description = Column(Text, nullable=False)
    location = Column(String(120), nullable=False, index=True)
    timestamp = Column(DateTime(timezone=True), nullable=False, index=True)
    severity = Column(String(24), nullable=False, default="low", index=True)  # critical, high, medium, low
    frame_id = Column(Integer, ForeignKey("video_frames.id", ondelete="SET NULL"), nullable=True, index=True)
    drone_id = Column(Integer, ForeignKey("drones.id", ondelete="CASCADE"), nullable=False, index=True)
    is_simulated = Column(Boolean, nullable=False, default=True)
    metadata_json = Column(JSON, nullable=True)

    frame = relationship("VideoFrame", back_populates="events")
    drone = relationship("Drone", back_populates="events")
    alerts = relationship("Alert", back_populates="event", cascade="all, delete-orphan")


class Alert(Base):
    """Rule-generated security or operational alert with evidence."""

    __tablename__ = "alerts"

    id = Column(Integer, primary_key=True, index=True)
    event_id = Column(Integer, ForeignKey("events.id", ondelete="CASCADE"), nullable=False, index=True)
    title = Column(String(200), nullable=False)
    category = Column(String(64), nullable=False, index=True)
    severity = Column(String(24), nullable=False, index=True)  # critical, high, medium, low
    reason = Column(Text, nullable=False)
    recommended_action = Column(Text, nullable=False)
    rule_name = Column(String(80), nullable=False, default="rule_engine")
    status = Column(String(32), nullable=False, default="open", index=True)  # open, acknowledged, resolved
    evidence_json = Column(JSON, nullable=True)
    created_at = Column(DateTime(timezone=True), default=utcnow, nullable=False, index=True)
    acknowledged_at = Column(DateTime(timezone=True), nullable=True)
    resolved_at = Column(DateTime(timezone=True), nullable=True)

    event = relationship("Event", back_populates="alerts")


class AgentConversation(Base):
    """Conversation history for the AI Security Analyst."""

    __tablename__ = "agent_conversations"

    id = Column(Integer, primary_key=True, index=True)
    conversation_id = Column(String(64), nullable=False, index=True)
    user_message = Column(Text, nullable=False)
    agent_response = Column(Text, nullable=False)
    references_json = Column(JSON, nullable=True)
    timestamp = Column(DateTime(timezone=True), default=utcnow, nullable=False, index=True)


class SystemSettings(Base):
    """Configurable property zones, security rules, and agent settings."""

    __tablename__ = "system_settings"

    id = Column(Integer, primary_key=True)
    property_name = Column(String(160), nullable=False, default="Apex Industrial Warehouse")
    property_address = Column(String(255), nullable=False, default="Sector 7 Logistics Park, Bay Area")
    zones_json = Column(JSON, nullable=False)
    loitering_threshold_sec = Column(Integer, nullable=False, default=180)
    battery_warning_threshold = Column(Integer, nullable=False, default=25)
    confidence_threshold = Column(Float, nullable=False, default=0.40)
    restricted_hours_start = Column(String(8), nullable=False, default="22:00")
    restricted_hours_end = Column(String(8), nullable=False, default="05:00")
    repeated_vehicle_threshold = Column(Integer, nullable=False, default=2)
    notifications_json = Column(JSON, nullable=False)
    agent_config_json = Column(JSON, nullable=False)
    geofences_json = Column(JSON, nullable=False, default=list)
    webhooks_json = Column(JSON, nullable=False, default=dict)
    updated_at = Column(DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False)


class TrackedEntityProfile(Base):
    """Cross-session visual Re-ID and vehicle plate memory."""

    __tablename__ = "tracked_entity_profiles"

    id = Column(Integer, primary_key=True, index=True)
    entity_code = Column(String(64), nullable=False, unique=True, index=True)
    object_type = Column(String(64), nullable=False, index=True)
    plate_number = Column(String(32), nullable=True, index=True)
    color_label = Column(String(32), nullable=True)
    visual_signature_json = Column(JSON, nullable=False)  # HSV histogram + aspect ratio
    visit_count = Column(Integer, nullable=False, default=1)
    first_seen = Column(DateTime(timezone=True), default=utcnow, nullable=False)
    last_seen = Column(DateTime(timezone=True), default=utcnow, nullable=False, index=True)
    last_location = Column(String(120), nullable=False, default="Main Gate")
    last_frame_id = Column(Integer, nullable=True)


class PatrolSchedule(Base):
    """Scheduled autonomous patrol mission configuration."""

    __tablename__ = "patrol_schedules"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String(160), nullable=False)
    zone_name = Column(String(120), nullable=False)
    interval_minutes = Column(Integer, nullable=False, default=30)
    active_hours_start = Column(String(8), nullable=False, default="22:00")
    active_hours_end = Column(String(8), nullable=False, default="05:00")
    enabled = Column(Boolean, nullable=False, default=True)
    last_run_at = Column(DateTime(timezone=True), nullable=True)
    created_at = Column(DateTime(timezone=True), default=utcnow, nullable=False)


class AuditLog(Base):
    """Operator, rule-engine, and AI-agent action audit trail."""

    __tablename__ = "audit_logs"

    id = Column(Integer, primary_key=True, index=True)
    actor = Column(String(80), nullable=False, index=True)
    action = Column(String(80), nullable=False, index=True)
    target_type = Column(String(40), nullable=False)
    target_id = Column(String(64), nullable=True)
    details_json = Column(JSON, nullable=True)
    timestamp = Column(DateTime(timezone=True), default=utcnow, nullable=False, index=True)


# Composite indexes for frequent time-range and multi-column queries
Index("ix_events_timestamp_type", Event.timestamp, Event.event_type)
Index("ix_events_location_timestamp", Event.location, Event.timestamp)
Index("ix_detections_object_frame", Detection.object_type, Detection.frame_id)
Index("ix_alerts_status_severity", Alert.status, Alert.severity)
Index("ix_telemetry_drone_timestamp", Telemetry.drone_id, Telemetry.timestamp)
