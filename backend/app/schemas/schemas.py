"""Pydantic schemas for request and response models."""

from datetime import datetime
from typing import Any, Optional
from pydantic import BaseModel, Field


class DetectionOut(BaseModel):
    id: int
    frame_id: int
    object_type: str
    confidence: float
    tracking_id: Optional[str] = None
    bounding_box: dict[str, Any]

    model_config = {"from_attributes": True}


class TelemetryOut(BaseModel):
    id: int
    drone_id: int
    timestamp: datetime
    latitude: float
    longitude: float
    altitude: float
    speed: float
    heading: float
    battery_level: float
    flight_status: str
    location: str

    model_config = {"from_attributes": True}


class VideoFrameOut(BaseModel):
    id: int
    video_id: str
    frame_number: int
    timestamp: datetime
    image_path: str
    image_url: str
    location: str
    description: str
    processing_status: str
    telemetry_id: Optional[int] = None
    is_simulated: bool = True
    detections: list[DetectionOut] = Field(default_factory=list)
    telemetry: Optional[TelemetryOut] = None


class VideoRecordOut(BaseModel):
    id: str
    filename: str
    title: str
    duration_sec: float
    fps: float
    total_frames: int
    status: str
    summary: Optional[str] = None
    detector_backend: str
    is_simulated: bool
    created_at: datetime

    model_config = {"from_attributes": True}


class EventOut(BaseModel):
    id: int
    event_type: str
    description: str
    location: str
    timestamp: datetime
    severity: str
    frame_id: Optional[int] = None
    drone_id: int
    is_simulated: bool
    metadata_json: Optional[dict[str, Any]] = None
    detections: list[DetectionOut] = Field(default_factory=list)
    frame_url: Optional[str] = None
    frame_description: Optional[str] = None
    telemetry: Optional[TelemetryOut] = None
    related_alert_id: Optional[int] = None
    related_alert_title: Optional[str] = None


class AlertOut(BaseModel):
    id: int
    event_id: int
    title: str
    category: str
    severity: str
    reason: str
    recommended_action: str
    rule_name: str
    status: str
    evidence_json: Optional[dict[str, Any]] = None
    created_at: datetime
    acknowledged_at: Optional[datetime] = None
    resolved_at: Optional[datetime] = None
    location: Optional[str] = None
    event_timestamp: Optional[datetime] = None
    frame_id: Optional[int] = None
    frame_url: Optional[str] = None


class AlertUpdateRequest(BaseModel):
    status: str = Field(..., pattern="^(open|acknowledged|resolved)$")


class DroneOut(BaseModel):
    id: int
    drone_name: str
    role: str = "primary"
    status: str
    battery_level: float
    current_location: str
    altitude: float
    speed: float
    heading: float
    latitude: float
    longitude: float
    created_at: datetime

    model_config = {"from_attributes": True}


class TrackedEntityProfileOut(BaseModel):
    id: int
    entity_code: str
    object_type: str
    plate_number: Optional[str] = None
    color_label: Optional[str] = None
    visit_count: int
    first_seen: datetime
    last_seen: datetime
    last_location: str
    last_frame_id: Optional[int] = None

    model_config = {"from_attributes": True}


class PatrolScheduleCreate(BaseModel):
    name: str = Field(..., min_length=2, max_length=160)
    zone_name: str = Field(..., min_length=2, max_length=120)
    interval_minutes: int = Field(30, ge=1, le=1440)
    active_hours_start: str = "22:00"
    active_hours_end: str = "05:00"
    enabled: bool = True


class PatrolScheduleOut(PatrolScheduleCreate):
    id: int
    last_run_at: Optional[datetime] = None
    created_at: datetime

    model_config = {"from_attributes": True}


class AuditLogOut(BaseModel):
    id: int
    actor: str
    action: str
    target_type: str
    target_id: Optional[str] = None
    details_json: Optional[dict[str, Any]] = None
    timestamp: datetime

    model_config = {"from_attributes": True}


class VideoProcessRequest(BaseModel):
    video_id: str
    location: Optional[str] = None
    confidence_threshold: Optional[float] = None
    interval_sec: Optional[float] = None
    simulate_restricted_hour: Optional[bool] = False


class AgentChatRequest(BaseModel):
    message: str = Field(..., min_length=1, max_length=2000)
    conversation_id: Optional[str] = None


class AgentReference(BaseModel):
    event_id: Optional[int] = None
    frame_id: Optional[int] = None
    alert_id: Optional[int] = None
    telemetry_id: Optional[int] = None
    timestamp: Optional[str] = None
    location: Optional[str] = None
    summary: str
    image_url: Optional[str] = None


class AgentChatResponse(BaseModel):
    conversation_id: str
    user_message: str
    agent_response: str
    intent: str
    reasoning_steps: list[str]
    references: list[AgentReference]
    actions_taken: list[str] = Field(default_factory=list)
    llm_mode: str
    timestamp: datetime


class ZoneConfig(BaseModel):
    id: str
    name: str
    restricted: bool
    latitude: float
    longitude: float
    radius_m: float
    description: str


class SystemSettingsUpdate(BaseModel):
    property_name: Optional[str] = None
    property_address: Optional[str] = None
    zones_json: Optional[list[dict[str, Any]]] = None
    loitering_threshold_sec: Optional[int] = Field(None, ge=10, le=3600)
    battery_warning_threshold: Optional[int] = Field(None, ge=5, le=80)
    confidence_threshold: Optional[float] = Field(None, ge=0.1, le=0.95)
    restricted_hours_start: Optional[str] = None
    restricted_hours_end: Optional[str] = None
    repeated_vehicle_threshold: Optional[int] = Field(None, ge=2, le=20)
    notifications_json: Optional[dict[str, Any]] = None
    agent_config_json: Optional[dict[str, Any]] = None
    geofences_json: Optional[list[dict[str, Any]]] = None
    webhooks_json: Optional[dict[str, Any]] = None


class SystemSettingsOut(BaseModel):
    id: int
    property_name: str
    property_address: str
    zones_json: list[dict[str, Any]]
    loitering_threshold_sec: int
    battery_warning_threshold: int
    confidence_threshold: float
    restricted_hours_start: str
    restricted_hours_end: str
    repeated_vehicle_threshold: int
    notifications_json: dict[str, Any]
    agent_config_json: dict[str, Any]
    geofences_json: list[dict[str, Any]] = Field(default_factory=list)
    webhooks_json: dict[str, Any] = Field(default_factory=dict)
    updated_at: datetime

    model_config = {"from_attributes": True}
