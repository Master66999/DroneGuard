export type Severity = 'critical' | 'high' | 'medium' | 'low';
export type AlertStatus = 'open' | 'acknowledged' | 'resolved';
export type DateRangeKey = 'today' | '7d' | '30d';

export interface Detection {
  id: number;
  frame_id?: number;
  object_type: string;
  confidence: number;
  tracking_id?: string | null;
  bounding_box: {
    x1: number;
    y1: number;
    x2: number;
    y2: number;
    w: number;
    h: number;
    color?: string;
  };
}

export interface TelemetryPoint {
  id: number;
  drone_id: number;
  timestamp: string;
  latitude: number;
  longitude: number;
  altitude: number;
  speed: number;
  heading: number;
  battery_level: number;
  flight_status: string;
  location: string;
}

export interface DroneStatus {
  id: number;
  drone_name: string;
  role?: string;
  status: string;
  battery_level: number;
  current_location: string;
  altitude: number;
  speed: number;
  heading: number;
  latitude: number;
  longitude: number;
  created_at?: string;
}

export interface CustomGeofence {
  id: string;
  name: string;
  restricted: boolean;
  points: [number, number][];
}

export interface TrackedEntityProfile {
  id: number;
  entity_code: string;
  object_type: string;
  plate_number?: string | null;
  color_label?: string | null;
  visit_count: number;
  first_seen: string;
  last_seen: string;
  last_location: string;
  last_frame_id?: number | null;
}

export interface PatrolSchedule {
  id: number;
  name: string;
  zone_name: string;
  interval_minutes: number;
  active_hours_start: string;
  active_hours_end: string;
  enabled: boolean;
  last_run_at?: string | null;
  created_at: string;
}

export interface AuditLogEntry {
  id: number;
  actor: string;
  action: string;
  target_type: string;
  target_id?: string | null;
  details_json?: Record<string, unknown> | null;
  timestamp: string;
}

export interface ZoneConfig {
  id: string;
  name: string;
  restricted: boolean;
  latitude: number;
  longitude: number;
  radius_m: number;
  description: string;
}

export interface VideoRecord {
  id: string;
  filename: string;
  title: string;
  duration_sec: number;
  fps: number;
  total_frames: number;
  status: string;
  summary?: string | null;
  detector_backend: string;
  is_simulated: boolean;
  created_at: string;
}

export interface VideoFrame {
  id: number;
  video_id: string;
  frame_number: number;
  timestamp: string;
  image_path: string;
  image_url: string;
  location: string;
  description: string;
  processing_status: string;
  telemetry_id?: number | null;
  is_simulated: boolean;
  detections: Detection[];
  telemetry?: TelemetryPoint | null;
}

export interface SecurityEvent {
  id: number;
  event_type: string;
  description: string;
  location: string;
  timestamp: string;
  severity: Severity;
  frame_id?: number | null;
  drone_id: number;
  is_simulated: boolean;
  metadata_json?: Record<string, unknown> | null;
  detections: Detection[];
  frame_url?: string | null;
  frame_description?: string | null;
  telemetry?: TelemetryPoint | null;
  related_alert_id?: number | null;
  related_alert_title?: string | null;
}

export interface SecurityAlert {
  id: number;
  event_id: number;
  title: string;
  category: string;
  severity: Severity;
  reason: string;
  recommended_action: string;
  rule_name: string;
  status: AlertStatus;
  evidence_json?: Record<string, unknown> | null;
  created_at: string;
  acknowledged_at?: string | null;
  resolved_at?: string | null;
  location?: string | null;
  event_timestamp?: string | null;
  frame_id?: number | null;
  frame_url?: string | null;
}

export interface AgentReference {
  event_id?: number | null;
  frame_id?: number | null;
  alert_id?: number | null;
  telemetry_id?: number | null;
  timestamp?: string | null;
  location?: string | null;
  summary: string;
  image_url?: string | null;
}

export interface AgentChatResponse {
  conversation_id: string;
  user_message: string;
  agent_response: string;
  intent: string;
  reasoning_steps: string[];
  references: AgentReference[];
  actions_taken?: string[];
  llm_mode: string;
  timestamp: string;
}

export interface SystemSettingsData {
  id: number;
  property_name: string;
  property_address: string;
  zones_json: ZoneConfig[];
  loitering_threshold_sec: number;
  battery_warning_threshold: number;
  confidence_threshold: number;
  restricted_hours_start: string;
  restricted_hours_end: string;
  repeated_vehicle_threshold: number;
  notifications_json: Record<string, unknown>;
  agent_config_json: Record<string, unknown>;
  geofences_json?: CustomGeofence[];
  webhooks_json?: {
    slack_webhook_url?: string;
    discord_webhook_url?: string;
    custom_webhook_url?: string;
    notify_on_severities?: string[];
    enabled?: boolean;
  };
  updated_at: string;
}

export interface DashboardSummary {
  range: DateRangeKey;
  zone?: string | null;
  is_demo_data: boolean;
  live_events_count?: number;
  simulated_events_count?: number;
  monitoring_status?: string;
  property_name: string;
  zones: ZoneConfig[];
  kpis: {
    total_events: number;
    people_detected: number;
    vehicles_detected: number;
    other_objects_detected?: number;
    active_alerts: number;
    drone_status: string;
    drone_battery: number;
  };
  drone: DroneStatus | null;
  recent_telemetry?: TelemetryPoint[];
  timeline: Array<{ label: string; events: number; alerts: number; people: number; vehicles: number }>;
  event_distribution: Array<{ name: string; value: number }>;
  object_distribution: Array<{ name: string; value: number }>;
  risk_distribution: Array<{ name: string; value: number; key: string }>;
  recent_incidents: SecurityAlert[];
  recent_events: SecurityEvent[];
  latest_detections: Array<{
    id: number;
    object_type: string;
    confidence: number;
    tracking_id?: string | null;
    location: string;
    timestamp: string;
    frame_id?: number | null;
    color?: string;
    is_simulated?: boolean;
  }>;
}

export interface SupabaseStatusResponse {
  configured: boolean;
  connected: boolean;
  project_ref?: string | null;
  url?: string | null;
  write_mode: string;
  realtime_enabled: boolean;
  latency_ms?: number | null;
  error?: string | null;
  local_counts: Record<string, number>;
  cloud_counts: Record<string, number>;
  checked_at: string;
}

export interface SupabaseSyncResponse {
  synced: boolean;
  mode: string;
  message: string;
  synced_tables: Record<string, number>;
  skipped_tables: Array<{ table: string; detail: string }> | string[];
  status?: SupabaseStatusResponse;
}
