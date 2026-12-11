import type {
  AgentChatResponse,
  AlertStatus,
  AuditLogEntry,
  CustomGeofence,
  DashboardSummary,
  DateRangeKey,
  DroneStatus,
  PatrolSchedule,
  SecurityAlert,
  SecurityEvent,
  SupabaseStatusResponse,
  SupabaseSyncResponse,
  SystemSettingsData,
  TelemetryPoint,
  TrackedEntityProfile,
  VideoFrame,
  VideoRecord,
  ZoneConfig,
} from '../types';

const API_BASE = '';

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: {
      ...(init?.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
      ...(init?.headers || {}),
    },
  });
  if (!res.ok) {
    let detail = `Request failed (${res.status})`;
    try {
      const errJson = await res.json();
      if (errJson?.detail) detail = String(errJson.detail);
    } catch {
      // ignore parse failure
    }
    throw new Error(detail);
  }
  return res.json() as Promise<T>;
}

export const api = {
  getDashboardSummary: (range: DateRangeKey, zone?: string) =>
    request<DashboardSummary>(
      `/api/dashboard/summary?range=${range}${zone ? `&zone=${encodeURIComponent(zone)}` : ''}`
    ),

  getEvents: (params: Record<string, string | undefined>) => {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== '') qs.set(k, v);
    });
    return request<SecurityEvent[]>(`/api/events?${qs.toString()}`);
  },

  getEvent: (id: number) => request<SecurityEvent>(`/api/events/${id}`),

  getAlerts: (params?: Record<string, string | undefined>) => {
    const qs = new URLSearchParams();
    if (params) {
      Object.entries(params).forEach(([k, v]) => {
        if (v !== undefined && v !== '') qs.set(k, v);
      });
    }
    return request<SecurityAlert[]>(`/api/alerts?${qs.toString()}`);
  },

  updateAlertStatus: (alertId: number, status: AlertStatus) =>
    request<SecurityAlert>(`/api/alerts/${alertId}`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    }),

  getTelemetry: (limit = 120, droneId?: number) =>
    request<{
      drone: DroneStatus | null;
      fleet?: DroneStatus[];
      zones: ZoneConfig[];
      geofences?: CustomGeofence[];
      telemetry: TelemetryPoint[];
      monitoring_status: string;
    }>(`/api/telemetry?limit=${limit}${droneId ? `&drone_id=${droneId}` : ''}`),

  getMonitoringStatus: () =>
    request<{ status: string; playback_speed: number; is_simulated: boolean; drone: DroneStatus | null }>(
      '/api/monitoring/status'
    ),

  startMonitoring: (speed = 1.0) =>
    request<{ status: string; playback_speed: number }>(`/api/monitoring/start?speed=${speed}`, {
      method: 'POST',
    }),

  pauseMonitoring: () =>
    request<{ status: string; playback_speed: number }>('/api/monitoring/pause', { method: 'POST' }),

  stopMonitoring: () =>
    request<{ status: string; playback_speed: number }>('/api/monitoring/stop', { method: 'POST' }),

  ingestLiveFrame: (blob: Blob, location = 'Main Gate', conf = 0.35, saveSnapshot = true) => {
    const fd = new FormData();
    fd.append('file', blob, 'webcam_frame.jpg');
    return request<{
      width: number;
      height: number;
      inference_ms?: number;
      timestamp: string;
      frame: {
        id: number | null;
        image_url: string | null;
        location: string;
        description: string;
        detections: Array<{
          id: number;
          object_type: string;
          confidence: number;
          tracking_id?: string | null;
          bounding_box: { x1: number; y1: number; x2: number; y2: number; w: number; h: number };
        }>;
      };
      new_event: { id: number; description: string; severity: string; timestamp: string } | null;
      new_alerts: Array<{ id: number; title: string; severity: string }>;
    }>(
      `/api/monitoring/ingest-frame?location=${encodeURIComponent(location)}&conf=${conf}&save_snapshot=${saveSnapshot}`,
      {
        method: 'POST',
        body: fd,
      }
    );
  },

  startLiveStream: (streamUrl: string, location = 'Main Gate') =>
    request<{ status: string; mode: string; stream_url: string }>(
      `/api/monitoring/stream/start?stream_url=${encodeURIComponent(streamUrl)}&location=${encodeURIComponent(location)}`,
      { method: 'POST' }
    ),

  simulateTelemetryStep: (targetZone?: string) =>
    request<{ drone: DroneStatus; telemetry: TelemetryPoint }>(
      `/api/telemetry/simulate-step${targetZone ? `?target_zone=${encodeURIComponent(targetZone)}` : ''}`,
      { method: 'POST' }
    ),

  returnDroneHome: () =>
    request<{ drone: DroneStatus; telemetry: TelemetryPoint }>('/api/telemetry/return-home', {
      method: 'POST',
    }),

  rechargeDrone: () =>
    request<{ drone: DroneStatus; telemetry: TelemetryPoint }>('/api/telemetry/recharge', {
      method: 'POST',
    }),

  searchOsm: (q: string) =>
    request<{
      source: string;
      query: string;
      results: Array<{
        place_id: number;
        display_name: string;
        latitude: number;
        longitude: number;
        type?: string;
        category?: string;
      }>;
      error?: string;
    }>(`/api/osm/search?q=${encodeURIComponent(q)}`),

  reverseOsm: (lat: number, lon: number) =>
    request<{
      source: string;
      latitude: number;
      longitude: number;
      display_name: string;
      error?: string;
    }>(`/api/osm/reverse?lat=${lat}&lon=${lon}`),

  nearbyOsm: (lat: number, lon: number, radius = 250) =>
    request<{
      source: string;
      count: number;
      features: Array<{
        id: number;
        kind: string;
        label: string;
        latitude: number;
        longitude: number;
      }>;
      error?: string;
    }>(`/api/osm/nearby?lat=${lat}&lon=${lon}&radius=${radius}`),

  relocateToOsm: (lat: number, lon: number, label: string) =>
    request<{
      drone: DroneStatus;
      zones: ZoneConfig[];
      telemetry: TelemetryPoint;
      address: string;
    }>(`/api/telemetry/relocate?lat=${lat}&lon=${lon}&label=${encodeURIComponent(label)}`, {
      method: 'POST',
    }),

  getVideos: (includeLive = false) =>
    request<VideoRecord[]>(`/api/videos${includeLive ? '?include_live=true' : ''}`),

  deleteVideo: (videoId: string) =>
    request<{ deleted: boolean; id: string }>(`/api/videos/${encodeURIComponent(videoId)}`, {
      method: 'DELETE',
    }),

  uploadVideo: (file: File, title?: string) => {
    const fd = new FormData();
    fd.append('file', file);
    if (title) fd.append('title', title);
    return request<VideoRecord>('/api/video/upload', { method: 'POST', body: fd });
  },

  processVideo: (payload: {
    video_id: string;
    location?: string;
    confidence_threshold?: number;
    interval_sec?: number;
    simulate_restricted_hour?: boolean;
  }) =>
    request<{
      video: VideoRecord;
      frames_processed: number;
      events_created: number;
      alerts_generated: number;
      alerts?: SecurityAlert[];
      frames: VideoFrame[];
    }>('/api/video/process', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getVideoFrames: (
    videoId?: string,
    opts?: { excludeLive?: boolean; order?: 'asc' | 'desc'; limit?: number }
  ) => {
    const qs = new URLSearchParams();
    if (videoId) qs.set('video_id', videoId);
    if (opts?.excludeLive) qs.set('exclude_live', 'true');
    if (opts?.order) qs.set('order', opts.order);
    if (opts?.limit) qs.set('limit', String(opts.limit));
    const qStr = qs.toString();
    return request<VideoFrame[]>(`/api/video/frames${qStr ? `?${qStr}` : ''}`);
  },

  getFrame: (frameId: number) => request<VideoFrame>(`/api/frames/${frameId}`),

  chatWithAgent: (message: string, conversationId?: string) =>
    request<AgentChatResponse>('/api/agent/chat', {
      method: 'POST',
      body: JSON.stringify({ message, conversation_id: conversationId }),
    }),

  getAgentHistory: (conversationId?: string) =>
    request<
      Array<{
        id: number;
        conversation_id: string;
        user_message: string;
        agent_response: string;
        references: AgentChatResponse['references'];
        intent: string;
        reasoning_steps: string[];
        timestamp: string;
      }>
    >(`/api/agent/history${conversationId ? `?conversation_id=${encodeURIComponent(conversationId)}` : ''}`),

  getAnalyticsSummary: (range: DateRangeKey) =>
    request<{
      range: string;
      total_events: number;
      total_alerts: number;
      total_detections: number;
      daily_trends: Array<{ date: string; events: number; people: number; vehicles: number; incidents: number }>;
      object_distribution: Array<{ name: string; value: number }>;
      alert_severity_distribution: Array<{ name: string; value: number }>;
      alert_category_distribution: Array<{ name: string; value: number }>;
      monitored_locations: Array<{ location: string; count: number }>;
    }>(`/api/analytics/summary?range=${range}`),

  getSettings: () => request<SystemSettingsData>('/api/settings'),

  updateSettings: (payload: Partial<SystemSettingsData>) =>
    request<SystemSettingsData>('/api/settings', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  getTestReport: () =>
    request<{
      status: string;
      passed: number;
      failed: number;
      total: number;
      duration_sec?: number;
      run_at?: string;
      tests: Array<{ name: string; outcome: string; duration_ms: number }>;
    }>('/api/system/tests'),

  semanticSearchFrames: (q: string, limit = 12) =>
    request<{
      query: string;
      results: Array<{
        frame_id: number;
        video_id: string;
        frame_number: number;
        timestamp: string;
        location: string;
        description: string;
        image_url: string;
        similarity: number;
        event_id?: number | null;
        detections: Array<{
          id: number;
          object_type: string;
          confidence: number;
          tracking_id?: string | null;
          color?: string;
        }>;
      }>;
    }>(`/api/events/semantic-search?q=${encodeURIComponent(q)}&limit=${limit}`),

  getEntities: (objectType?: string) =>
    request<TrackedEntityProfile[]>(
      `/api/entities${objectType ? `?object_type=${encodeURIComponent(objectType)}` : ''}`
    ),

  getDrones: () => request<DroneStatus[]>('/api/drones'),

  activateDrone: (droneId: number) =>
    request<DroneStatus>(`/api/drones/${droneId}/activate`, { method: 'POST' }),

  dispatchDrone: (droneId: number, targetZone: string) =>
    request<{ drone: DroneStatus; telemetry: TelemetryPoint }>(
      `/api/drones/${droneId}/dispatch?target_zone=${encodeURIComponent(targetZone)}`,
      { method: 'POST' }
    ),

  simulateLowBatteryHandoff: (droneId: number) =>
    request<{
      low_battery_drone: DroneStatus;
      promoted_drone: DroneStatus | null;
      alerts_created: number;
    }>(`/api/drones/${droneId}/simulate-low-battery`, { method: 'POST' }),

  getSchedules: () => request<PatrolSchedule[]>('/api/schedules'),

  createSchedule: (payload: {
    name: string;
    zone_name: string;
    interval_minutes: number;
    active_hours_start: string;
    active_hours_end: string;
    enabled: boolean;
  }) =>
    request<PatrolSchedule>('/api/schedules', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  toggleSchedule: (scheduleId: number) =>
    request<PatrolSchedule>(`/api/schedules/${scheduleId}/toggle`, { method: 'PATCH' }),

  runScheduleNow: (scheduleId: number) =>
    request<{ schedule: PatrolSchedule; telemetry: TelemetryPoint }>(
      `/api/schedules/${scheduleId}/run`,
      { method: 'POST' }
    ),

  deleteSchedule: (scheduleId: number) =>
    request<{ deleted: boolean }>(`/api/schedules/${scheduleId}`, { method: 'DELETE' }),

  getShiftBriefing: (range = '24h') =>
    request<{
      briefing: string;
      llm_mode: string;
      generated_at: string;
      stats: { events: number; open_alerts: number; reid_profiles: number; drones: number };
    }>(`/api/analytics/shift-briefing?range=${encodeURIComponent(range)}`),

  getAuditLogs: (limit = 40) => request<AuditLogEntry[]>(`/api/audit-logs?limit=${limit}`),

  testWebhook: () =>
    request<{ tested: number; status: string; results: Array<{ target: string; ok: boolean; detail: string }> }>(
      '/api/webhooks/test',
      { method: 'POST' }
    ),

  getSupabaseStatus: (refresh = false) =>
    request<SupabaseStatusResponse>(`/api/supabase/status${refresh ? '?refresh=true' : ''}`),

  syncSupabase: (accessToken?: string) =>
    request<SupabaseSyncResponse>('/api/supabase/sync', {
      method: 'POST',
      headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : undefined,
    }),
};
