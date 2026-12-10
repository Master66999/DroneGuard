import React, { useCallback, useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import {
  Activity,
  Users,
  Truck,
  ShieldAlert,
  Radio,
  MapPin,
  Battery,
  Play,
  Pause,
  StepForward,
  RefreshCw,
  Check,
  CheckCheck,
  Globe,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { api } from '../services/api';
import { subscribeToDroneGuardRealtime } from '../lib/supabase';
import type { AlertStatus, DashboardSummary, DateRangeKey, TelemetryPoint } from '../types';
import { SeverityBadge, StatusBadge } from '../components/SeverityBadge';
import { PropertyMap } from '../components/PropertyMap';
import { FrameDetailModal } from '../components/FrameDetailModal';
import { useToast } from '../components/Toast';

const RISK_COLORS: Record<string, string> = {
  critical: '#E05252',
  high: '#E5854B',
  medium: '#E6B445',
  low: '#38B583',
};

export const OverviewPage: React.FC = () => {
  const { pushToast } = useToast();
  const [range, setRange] = useState<DateRangeKey>('today');
  const [zoneFilter, setZoneFilter] = useState<string>('');
  const [objectFilter, setObjectFilter] = useState<'all' | 'person' | 'vehicle' | 'other'>('all');
  const [autoSync, setAutoSync] = useState(true);
  const [tileMode, setTileMode] = useState<'dark' | 'osm'>('dark');
  const [data, setData] = useState<DashboardSummary | null>(null);
  const [liveTelemetry, setLiveTelemetry] = useState<TelemetryPoint[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<string>('');
  const [selectedFrameId, setSelectedFrameId] = useState<number | null>(null);
  const wsRef = useRef<WebSocket | null>(null);

  const fetchSummary = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      setError(null);
      try {
        const res = await api.getDashboardSummary(range, zoneFilter || undefined);
        setData(res);
        if (res.recent_telemetry) setLiveTelemetry(res.recent_telemetry);
        setLastSyncedAt(new Date().toLocaleTimeString());
      } catch (err: any) {
        setError(err.message);
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [range, zoneFilter]
  );

  useEffect(() => {
    fetchSummary(false);
  }, [fetchSummary]);

  // Real-time WebSocket + periodic auto-sync
  useEffect(() => {
    if (!autoSync) return;

    const timer = window.setInterval(() => {
      fetchSummary(true);
    }, 5000);

    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${proto}//${window.location.host}/ws/monitoring`);
    wsRef.current = ws;

    ws.onmessage = (evt) => {
      try {
        const msg = JSON.parse(evt.data);
        if (msg.type === 'status') {
          setData((prev) =>
            prev
              ? {
                  ...prev,
                  monitoring_status: msg.status,
                  kpis: { ...prev.kpis, drone_status: msg.status === 'running' ? 'patrolling' : prev.kpis.drone_status },
                }
              : prev
          );
        } else if (msg.type === 'telemetry_tick') {
          if (msg.drone) {
            setData((prev) =>
              prev
                ? {
                    ...prev,
                    monitoring_status: msg.status || prev.monitoring_status,
                    drone: msg.drone,
                    kpis: {
                      ...prev.kpis,
                      drone_status: msg.drone.status,
                      drone_battery: msg.drone.battery_level,
                    },
                  }
                : prev
            );
            setLiveTelemetry((prev) => [
              ...prev.slice(-39),
              {
                id: Date.now(),
                drone_id: msg.drone.id,
                timestamp: msg.timestamp,
                latitude: msg.drone.latitude,
                longitude: msg.drone.longitude,
                altitude: msg.drone.altitude,
                speed: msg.drone.speed,
                heading: msg.drone.heading,
                battery_level: msg.drone.battery_level,
                flight_status: msg.drone.status,
                location: msg.drone.current_location,
              },
            ]);
          }
          setLastSyncedAt(new Date().toLocaleTimeString());
          if (msg.new_event || msg.new_alerts?.length) {
            fetchSummary(true);
          }
        }
      } catch {
        // ignore malformed ws message
      }
    };

    const unsubRealtime = subscribeToDroneGuardRealtime({
      onChange: () => {
        void fetchSummary(true);
      },
    });

    return () => {
      window.clearInterval(timer);
      ws.close();
      unsubRealtime();
    };
  }, [autoSync, fetchSummary]);

  const handleTogglePatrol = async () => {
    const isRunning = data?.monitoring_status === 'running';
    try {
      if (isRunning) {
        await api.pauseMonitoring();
        pushToast('info', 'Live patrol paused.');
      } else {
        await api.startMonitoring(1.0);
        pushToast('success', 'Live patrol started.');
      }
      fetchSummary(true);
    } catch (err: any) {
      pushToast('error', err.message);
    }
  };

  const handleStepOrDispatch = async (targetZone?: string) => {
    try {
      const res = await api.simulateTelemetryStep(targetZone);
      setData((prev) => (prev ? { ...prev, drone: res.drone } : prev));
      setLiveTelemetry((prev) => [...prev.slice(-39), res.telemetry]);
      pushToast(
        'success',
        targetZone ? `Dispatched drone to ${targetZone}.` : `Moved drone to ${res.telemetry.location}.`
      );
      fetchSummary(true);
    } catch (err: any) {
      pushToast('error', err.message);
    }
  };

  const handleAlertQuickAction = async (alertId: number, status: AlertStatus) => {
    try {
      await api.updateAlertStatus(alertId, status);
      pushToast('success', `Alert #${alertId} marked ${status}.`);
      fetchSummary(true);
    } catch (err: any) {
      pushToast('error', err.message);
    }
  };

  const filteredDetections = (data?.latest_detections || []).filter((d) => {
    if (objectFilter === 'all') return true;
    if (objectFilter === 'person') return d.object_type === 'person';
    if (objectFilter === 'vehicle') {
      return ['truck', 'car', 'bus', 'motorcycle', 'bicycle'].includes(d.object_type);
    }
    return !['person', 'truck', 'car', 'bus', 'motorcycle', 'bicycle'].includes(d.object_type);
  });

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.18 }}
      className="space-y-4"
    >
      {/* Dynamic Command Header */}
      <div className="flex flex-col gap-3 border-b border-[#272B33] pb-4 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="font-mono text-[11px] uppercase tracking-widest text-[#E5854B]">
              Perimeter Command
            </span>
            {data && (
              <span className="rounded border border-[#272B33] bg-[#121417] px-1.5 py-0.5 font-mono text-[10px] text-[#8B929E]">
                {data.live_events_count ? `${data.live_events_count} Live + ${data.simulated_events_count} Demo` : 'Demo Scenario Data'}
              </span>
            )}
            <button
              onClick={() => setAutoSync((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded border px-2 py-0.5 font-mono text-[10px] ${
                autoSync
                  ? 'border-[#38B583]/40 bg-[#38B583]/10 text-[#38B583]'
                  : 'border-[#272B33] bg-[#121417] text-[#8B929E]'
              }`}
            >
              <span className={`h-1.5 w-1.5 rounded-full ${autoSync ? 'bg-[#38B583]' : 'bg-[#5C6370]'}`} />
              {autoSync ? `LIVE SYNC · ${lastSyncedAt || 'ON'}` : 'SYNC PAUSED'}
            </button>
          </div>
          <h1 className="mt-1 text-xl font-semibold tracking-tight text-[#ECEFF4]">Security Overview</h1>
          <p className="text-xs text-[#8B929E]">
            Monitor your property and understand what's happening across your perimeter.
          </p>
        </div>

        {/* Live Action & Filter Controls */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={handleTogglePatrol}
            className={`inline-flex items-center gap-1.5 rounded px-3 py-1.5 text-xs font-semibold ${
              data?.monitoring_status === 'running'
                ? 'border border-[#E6B445]/50 bg-[#121417] text-[#E6B445]'
                : 'bg-[#38B583] text-[#0B0C0E]'
            }`}
          >
            {data?.monitoring_status === 'running' ? (
              <>
                <Pause className="h-3.5 w-3.5" /> Pause Patrol
              </>
            ) : (
              <>
                <Play className="h-3.5 w-3.5" /> Start Patrol
              </>
            )}
          </button>

          <button
            onClick={() => handleStepOrDispatch()}
            className="inline-flex items-center gap-1 rounded border border-[#272B33] bg-[#121417] px-2.5 py-1.5 text-xs text-[#ECEFF4] hover:border-[#E5854B]/60"
          >
            <StepForward className="h-3.5 w-3.5 text-[#E5854B]" /> Step Drone
          </button>

          <button
            onClick={() => fetchSummary(true)}
            className="inline-flex items-center gap-1 rounded border border-[#272B33] bg-[#121417] px-2.5 py-1.5 text-xs text-[#8B929E] hover:text-[#ECEFF4]"
            title="Refresh now"
          >
            <RefreshCw className="h-3.5 w-3.5" />
          </button>

          <div className="inline-flex rounded border border-[#272B33] bg-[#121417] p-0.5">
            {(
              [
                { key: 'today', label: 'Today' },
                { key: '7d', label: '7D' },
                { key: '30d', label: '30D' },
              ] as const
            ).map((item) => (
              <button
                key={item.key}
                onClick={() => setRange(item.key)}
                className={`rounded-sm px-2.5 py-1 text-xs font-medium ${
                  range === item.key
                    ? 'bg-[#1A1D22] text-[#ECEFF4] border border-[#E5854B]/40'
                    : 'text-[#8B929E] hover:text-[#ECEFF4]'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Dynamic Zone Filter Bar */}
      {data && data.zones.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <span className="font-mono text-[10px] uppercase text-[#5C6370] mr-1">Zone Scope:</span>
          <button
            onClick={() => setZoneFilter('')}
            className={`rounded border px-2.5 py-1 text-[11px] ${
              zoneFilter === ''
                ? 'border-[#E5854B] bg-[#E5854B]/15 text-[#E5854B]'
                : 'border-[#272B33] bg-[#121417] text-[#8B929E] hover:text-[#ECEFF4]'
            }`}
          >
            All Zones
          </button>
          {data.zones.map((z) => (
            <button
              key={z.id}
              onClick={() => setZoneFilter(z.name)}
              className={`rounded border px-2.5 py-1 text-[11px] ${
                zoneFilter === z.name
                  ? 'border-[#E5854B] bg-[#E5854B]/15 text-[#E5854B]'
                  : 'border-[#272B33] bg-[#121417] text-[#8B929E] hover:text-[#ECEFF4]'
              }`}
            >
              {z.name}
            </button>
          ))}
        </div>
      )}

      {error && (
        <div className="rounded border border-[#E05252]/40 bg-[#E05252]/10 p-3 text-xs text-[#E05252]">
          Failed to load security overview: {error}
        </div>
      )}

      {/* Unified Live KPI Strip */}
      <div className="grid grid-cols-2 divide-y divide-[#272B33] rounded-md border border-[#272B33] bg-[#121417] sm:grid-cols-5 sm:divide-x sm:divide-y-0">
        {loading || !data
          ? Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="p-4 animate-pulse">
                <div className="h-3 w-20 rounded bg-[#1A1D22]" />
                <div className="mt-3 h-6 w-12 rounded bg-[#1A1D22]" />
              </div>
            ))
          : [
              {
                label: range === 'today' ? 'Events Today' : `Events (${range})`,
                value: data.kpis.total_events,
                icon: Activity,
                accent: '#E5854B',
              },
              {
                label: 'People Detected',
                value: data.kpis.people_detected,
                sub: data.kpis.other_objects_detected ? `+${data.kpis.other_objects_detected} items` : undefined,
                icon: Users,
                accent: '#E6B445',
              },
              {
                label: 'Vehicles Detected',
                value: data.kpis.vehicles_detected,
                icon: Truck,
                accent: '#38B583',
              },
              {
                label: 'Active Alerts',
                value: data.kpis.active_alerts,
                icon: ShieldAlert,
                accent: '#E05252',
              },
              {
                label: 'Drone Operational',
                value: data.kpis.drone_status.toUpperCase(),
                sub: `${data.kpis.drone_battery.toFixed(1)}% BAT`,
                icon: Radio,
                accent: '#38B583',
              },
            ].map((cell) => {
              const Icon = cell.icon;
              return (
                <div key={cell.label} className="px-4 py-3.5">
                  <div className="flex items-center justify-between text-[11px] text-[#8B929E]">
                    <span>{cell.label}</span>
                    <Icon className="h-3.5 w-3.5" style={{ color: cell.accent }} />
                  </div>
                  <div className="mt-2 flex items-baseline justify-between">
                    <span className="font-mono text-xl font-semibold text-[#ECEFF4]">{cell.value}</span>
                    {cell.sub && <span className="font-mono text-[10px] text-[#38B583]">{cell.sub}</span>}
                  </div>
                </div>
              );
            })}
      </div>

      {/* Dynamic Asymmetric Workbench */}
      {data && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          {/* Left 8-col Perimeter Map */}
          <div className="lg:col-span-8 flex flex-col rounded-md border border-[#272B33] bg-[#121417]">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#272B33] px-4 py-2.5">
              <div className="flex items-center gap-2">
                <MapPin className="h-3.5 w-3.5 text-[#E5854B]" />
                <h2 className="text-xs font-semibold uppercase tracking-wider text-[#ECEFF4]">
                  Perimeter Tactical Map
                </h2>
              </div>

              <button
                onClick={() => setTileMode((m) => (m === 'dark' ? 'osm' : 'dark'))}
                className="inline-flex items-center gap-1 rounded border border-[#272B33] bg-[#0B0C0E] px-2 py-0.5 font-mono text-[10px] text-[#ECEFF4] hover:border-[#E5854B]/60"
              >
                <Globe className="h-3 w-3 text-[#E5854B]" /> {tileMode === 'osm' ? 'OSM' : 'Dark'}
              </button>
            </div>

            <div className="p-4">
              <PropertyMap
                zones={data.zones}
                drone={data.drone}
                telemetry={liveTelemetry}
                tileMode={tileMode}
                heightClass="h-[340px]"
                onDispatchZone={(zName) => handleStepOrDispatch(zName)}
              />
            </div>

            {/* Dynamic Risk Matrix Footer */}
            <div className="border-t border-[#272B33] px-4 py-3">
              <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
                <span className="font-mono text-[11px] uppercase tracking-wider text-[#8B929E]">
                  Risk Distribution
                </span>
                <div className="flex flex-wrap items-center gap-4">
                  {data.risk_distribution.map((r) => (
                    <span key={r.key} className="inline-flex items-center gap-1.5 font-mono text-xs">
                      <span
                        className="h-2 w-2 rounded-full"
                        style={{ backgroundColor: RISK_COLORS[r.key] || '#E5854B' }}
                      />
                      <span className="text-[#8B929E]">{r.name}:</span>
                      <span className="font-semibold text-[#ECEFF4]">{r.value}</span>
                    </span>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* Right 4-col Live Interactive Incident Ledger */}
          <div className="lg:col-span-4 flex flex-col rounded-md border border-[#272B33] bg-[#121417]">
            <div className="flex items-center justify-between border-b border-[#272B33] px-4 py-3">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-[#ECEFF4]">
                Live Incident Triage
              </h2>
              <Link to="/alerts" className="font-mono text-[11px] text-[#E5854B] hover:underline">
                Triage All
              </Link>
            </div>

            <div className="flex-1 divide-y divide-[#272B33] overflow-y-auto max-h-[300px]">
              {data.recent_incidents.length === 0 ? (
                <p className="p-6 text-center text-xs text-[#8B929E]">No incidents in selected zone.</p>
              ) : (
                data.recent_incidents.map((a) => (
                  <div key={a.id} className="px-4 py-3 hover:bg-[#1A1D22]/40 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <SeverityBadge severity={a.severity} />
                          <StatusBadge status={a.status} />
                        </div>
                        <div className="mt-1.5 text-xs font-medium text-[#ECEFF4] truncate">{a.title}</div>
                        <div className="mt-0.5 font-mono text-[10px] text-[#8B929E]">
                          {a.location || 'Perimeter'} · {new Date(a.created_at).toLocaleTimeString()}
                        </div>
                      </div>
                      {a.frame_id && (
                        <button
                          onClick={() => setSelectedFrameId(a.frame_id!)}
                          className="shrink-0 rounded border border-[#272B33] bg-[#1A1D22] px-2 py-1 font-mono text-[10px] text-[#E5854B] hover:border-[#E5854B]/60"
                        >
                          #{a.frame_id}
                        </button>
                      )}
                    </div>

                    {a.status !== 'resolved' && (
                      <div className="flex items-center gap-1.5">
                        {a.status === 'open' && (
                          <button
                            onClick={() => handleAlertQuickAction(a.id, 'acknowledged')}
                            className="inline-flex items-center gap-1 rounded border border-[#E6B445]/40 bg-[#E6B445]/10 px-2 py-0.5 font-mono text-[10px] text-[#E6B445]"
                          >
                            <Check className="h-2.5 w-2.5" /> Ack
                          </button>
                        )}
                        <button
                          onClick={() => handleAlertQuickAction(a.id, 'resolved')}
                          className="inline-flex items-center gap-1 rounded border border-[#38B583]/40 bg-[#38B583]/10 px-2 py-0.5 font-mono text-[10px] text-[#38B583]"
                        >
                          <CheckCheck className="h-2.5 w-2.5" /> Resolve
                        </button>
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>

            {data.drone && (
              <div className="border-t border-[#272B33] bg-[#0B0C0E]/60 px-4 py-3 text-xs space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="font-medium text-[#ECEFF4]">{data.drone.drone_name}</span>
                  <span className="font-mono text-[11px] text-[#38B583]">
                    <Battery className="mr-1 inline h-3 w-3" />
                    {data.drone.battery_level.toFixed(1)}%
                  </span>
                </div>
                <div className="flex items-center justify-between font-mono text-[11px] text-[#8B929E]">
                  <span>
                    <MapPin className="mr-1 inline h-3 w-3 text-[#E5854B]" />
                    {data.drone.current_location}
                  </span>
                  <span>
                    ALT {data.drone.altitude}m · {data.drone.speed} m/s
                  </span>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Dynamic Filterable Latest Detections Feed */}
      {data && (
        <div className="rounded-md border border-[#272B33] bg-[#121417]">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#272B33] px-4 py-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-[#ECEFF4]">
                Live & Historical Detections ({filteredDetections.length})
              </h2>
              <div className="inline-flex rounded border border-[#272B33] bg-[#0B0C0E] p-0.5">
                {(
                  [
                    { id: 'all', label: 'All' },
                    { id: 'person', label: 'People' },
                    { id: 'vehicle', label: 'Vehicles' },
                    { id: 'other', label: 'Small Items' },
                  ] as const
                ).map((f) => (
                  <button
                    key={f.id}
                    onClick={() => setObjectFilter(f.id)}
                    className={`rounded-sm px-2 py-0.5 font-mono text-[10px] ${
                      objectFilter === f.id ? 'bg-[#1A1D22] text-[#E5854B]' : 'text-[#8B929E]'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>
            <Link to="/agent" className="font-mono text-[11px] text-[#E5854B] hover:underline">
              Ask AI Analyst
            </Link>
          </div>
          {filteredDetections.length === 0 ? (
            <p className="p-6 text-center text-xs text-[#8B929E]">No detections matching filter.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#272B33] bg-[#0B0C0E]/50 font-mono text-[10px] uppercase text-[#8B929E]">
                  <tr>
                    <th className="px-4 py-2 font-medium">Entity</th>
                    <th className="px-4 py-2 font-medium">Tracking ID</th>
                    <th className="px-4 py-2 font-medium">Zone</th>
                    <th className="px-4 py-2 font-medium">Source</th>
                    <th className="px-4 py-2 font-medium">Timestamp</th>
                    <th className="px-4 py-2 font-medium">Confidence</th>
                    <th className="px-4 py-2 text-right font-medium">Evidence</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#272B33]/70">
                  {filteredDetections.map((d) => (
                    <tr
                      key={d.id}
                      onClick={() => d.frame_id && setSelectedFrameId(d.frame_id)}
                      className={`hover:bg-[#1A1D22]/40 ${d.frame_id ? 'cursor-pointer' : ''}`}
                    >
                      <td className="px-4 py-2 font-medium capitalize text-[#ECEFF4]">{d.object_type}</td>
                      <td className="px-4 py-2 font-mono text-[#E5854B]">{d.tracking_id || '—'}</td>
                      <td className="px-4 py-2 text-[#8B929E]">{d.location}</td>
                      <td className="px-4 py-2 font-mono text-[10px]">
                        <span
                          className={d.is_simulated ? 'text-[#8B929E]' : 'text-[#38B583]'}
                        >
                          {d.is_simulated ? 'DEMO' : 'LIVE'}
                        </span>
                      </td>
                      <td className="px-4 py-2 font-mono text-[#8B929E]">
                        {new Date(d.timestamp).toLocaleTimeString()}
                      </td>
                      <td className="px-4 py-2 font-mono text-[#38B583]">{Math.round(d.confidence * 100)}%</td>
                      <td className="px-4 py-2 text-right">
                        {d.frame_id ? (
                          <span className="font-mono text-[#E5854B]">Frame #{d.frame_id}</span>
                        ) : (
                          '—'
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      <FrameDetailModal frameId={selectedFrameId} onClose={() => setSelectedFrameId(null)} />
    </motion.div>
  );
};
