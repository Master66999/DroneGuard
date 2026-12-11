import React, { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { Save, Shield, CalendarClock, Plus, Play, Trash2, Webhook, Cloud, RefreshCw } from 'lucide-react';
import { api } from '../services/api';
import { supabase } from '../lib/supabase';
import type { PatrolSchedule, SupabaseStatusResponse, SystemSettingsData } from '../types';
import { useToast } from '../components/Toast';

export const SettingsPage: React.FC = () => {
  const { pushToast } = useToast();
  const [settings, setSettings] = useState<SystemSettingsData | null>(null);
  const [schedules, setSchedules] = useState<PatrolSchedule[]>([]);
  const [newSchedName, setNewSchedName] = useState('');
  const [newSchedZone, setNewSchedZone] = useState('Restricted Storage Area');
  const [newSchedInterval, setNewSchedInterval] = useState(30);
  const [saving, setSaving] = useState(false);
  const [sbStatus, setSbStatus] = useState<SupabaseStatusResponse | null>(null);
  const [sbSyncing, setSbSyncing] = useState(false);

  const loadAll = async () => {
    try {
      const [s, sch, sb] = await Promise.all([
        api.getSettings(),
        api.getSchedules(),
        api.getSupabaseStatus().catch(() => null),
      ]);
      setSettings(s);
      setSchedules(sch);
      if (sb) setSbStatus(sb);
    } catch (err: any) {
      pushToast('error', err.message);
    }
  };

  useEffect(() => {
    loadAll();
  }, []);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settings) return;
    setSaving(true);
    try {
      const updated = await api.updateSettings({
        property_name: settings.property_name,
        property_address: settings.property_address,
        zones_json: settings.zones_json,
        loitering_threshold_sec: settings.loitering_threshold_sec,
        battery_warning_threshold: settings.battery_warning_threshold,
        confidence_threshold: settings.confidence_threshold,
        restricted_hours_start: settings.restricted_hours_start,
        restricted_hours_end: settings.restricted_hours_end,
        repeated_vehicle_threshold: settings.repeated_vehicle_threshold,
        notifications_json: settings.notifications_json,
        agent_config_json: settings.agent_config_json,
        webhooks_json: settings.webhooks_json,
      });
      setSettings(updated);
      pushToast('success', 'Security policies, webhooks, and thresholds saved.');
    } catch (err: any) {
      pushToast('error', err.message);
    } finally {
      setSaving(false);
    }
  };

  const handleAddSchedule = async () => {
    if (!newSchedName.trim()) return;
    try {
      const created = await api.createSchedule({
        name: newSchedName.trim(),
        zone_name: newSchedZone,
        interval_minutes: newSchedInterval,
        active_hours_start: settings?.restricted_hours_start || '22:00',
        active_hours_end: settings?.restricted_hours_end || '05:00',
        enabled: true,
      });
      setSchedules((prev) => [...prev, created]);
      setNewSchedName('');
      pushToast('success', `Scheduled patrol "${created.name}" created.`);
    } catch (err: any) {
      pushToast('error', err.message);
    }
  };

  const handleRunSchedule = async (id: number) => {
    try {
      const res = await api.runScheduleNow(id);
      setSchedules((prev) => prev.map((s) => (s.id === id ? res.schedule : s)));
      pushToast('success', `Executed mission "${res.schedule.name}" -> ${res.telemetry.location}.`);
    } catch (err: any) {
      pushToast('error', err.message);
    }
  };

  const handleToggleSchedule = async (id: number) => {
    try {
      const updated = await api.toggleSchedule(id);
      setSchedules((prev) => prev.map((s) => (s.id === id ? updated : s)));
    } catch (err: any) {
      pushToast('error', err.message);
    }
  };

  const handleDeleteSchedule = async (id: number) => {
    try {
      await api.deleteSchedule(id);
      setSchedules((prev) => prev.filter((s) => s.id !== id));
      pushToast('info', 'Schedule removed.');
    } catch (err: any) {
      pushToast('error', err.message);
    }
  };

  const handleTestWebhook = async () => {
    try {
      const res = await api.testWebhook();
      if (res.tested === 0) {
        pushToast('info', 'Dry-run verified: add a Slack/Discord/Custom URL and Save first to deliver live HTTP webhooks.');
      } else {
        pushToast('success', `Webhook test finished (${res.results.map((r) => `${r.target}: ${r.detail}`).join(', ')})`);
      }
    } catch (err: any) {
      pushToast('error', err.message);
    }
  };

  const handleSupabaseSync = async () => {
    setSbSyncing(true);
    try {
      const sess = supabase ? (await supabase.auth.getSession()).data.session : null;
      const res = await api.syncSupabase(sess?.access_token);
      if (res.status) setSbStatus(res.status);
      pushToast(res.synced ? 'success' : 'info', res.message);
    } catch (err: any) {
      pushToast('error', err.message || 'Supabase sync error');
    } finally {
      setSbSyncing(false);
    }
  };

  if (!settings) {
    return <div className="h-64 animate-pulse rounded-md bg-[#121417]" />;
  }

  const webhooks = settings.webhooks_json || {};

  const toggleZoneRestricted = (id: string) => {
    setSettings((prev) =>
      prev
        ? {
            ...prev,
            zones_json: prev.zones_json.map((z) =>
              z.id === id ? { ...z, restricted: !z.restricted } : z
            ),
          }
        : prev
    );
  };

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.18 }}
      className="space-y-5"
    >
      <div className="border-b border-[#272B33] pb-4">
        <span className="font-mono text-[11px] uppercase tracking-widest text-[#E5854B]">
          Perimeter Policy Manifest
        </span>
        <h1 className="mt-1 text-xl font-semibold tracking-tight text-[#ECEFF4]">Settings</h1>
        <p className="text-xs text-[#8B929E]">
          Configure zones, alert thresholds, scheduled patrol missions, outbound webhooks, and AI agent policy.
        </p>
      </div>

      <form onSubmit={handleSave} className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left Manifest Summary Rail */}
        <div className="lg:col-span-4 space-y-3">
          <div className="sticky top-28 rounded-md border border-[#272B33] bg-[#121417] p-4 space-y-3 text-xs">
            <div className="font-semibold text-[#ECEFF4]">Active Rule Summary</div>
            <div className="space-y-2 border-t border-[#272B33] pt-3 font-mono text-[11px] text-[#8B929E]">
              <div className="flex justify-between">
                <span>Loitering Window</span>
                <span className="text-[#ECEFF4]">{settings.loitering_threshold_sec}s</span>
              </div>
              <div className="flex justify-between">
                <span>Min Confidence</span>
                <span className="text-[#E5854B]">{Math.round(settings.confidence_threshold * 100)}%</span>
              </div>
              <div className="flex justify-between">
                <span>Battery Warning</span>
                <span className="text-[#38B583]">{settings.battery_warning_threshold}%</span>
              </div>
              <div className="flex justify-between">
                <span>Restricted Hours</span>
                <span className="text-[#ECEFF4]">
                  {settings.restricted_hours_start}–{settings.restricted_hours_end}
                </span>
              </div>
              <div className="flex justify-between">
                <span>Patrol Schedules</span>
                <span className="text-[#ECEFF4]">{schedules.filter((s) => s.enabled).length} active</span>
              </div>
              <div className="flex justify-between">
                <span>Alert Webhooks</span>
                <span className={webhooks.enabled ? 'text-[#38B583]' : 'text-[#8B929E]'}>
                  {webhooks.enabled ? 'ENABLED' : 'OFF'}
                </span>
              </div>
            </div>
            <button
              type="submit"
              disabled={saving}
              className="mt-2 inline-flex w-full items-center justify-center gap-2 rounded bg-[#E5854B] px-4 py-2 text-xs font-semibold text-[#0B0C0E] hover:bg-[#E5854B]/90 disabled:opacity-50"
            >
              <Save className="h-3.5 w-3.5" />
              {saving ? 'Saving Policy...' : 'Save Configuration'}
            </button>
          </div>
        </div>

        {/* Right Policy Sections */}
        <div className="lg:col-span-8 space-y-5">
          <div className="rounded-md border border-[#272B33] bg-[#121417] p-5 space-y-4">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-[#ECEFF4]">
              Property Profile
            </h2>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div>
                <label className="mb-1 block font-mono text-[10px] uppercase text-[#8B929E]">Property Name</label>
                <input
                  type="text"
                  value={settings.property_name}
                  onChange={(e) => setSettings({ ...settings, property_name: e.target.value })}
                  className="w-full rounded border border-[#272B33] bg-[#0B0C0E] px-3 py-2 text-xs text-[#ECEFF4]"
                />
              </div>
              <div>
                <label className="mb-1 block font-mono text-[10px] uppercase text-[#8B929E]">Facility Address</label>
                <input
                  type="text"
                  value={settings.property_address}
                  onChange={(e) => setSettings({ ...settings, property_address: e.target.value })}
                  className="w-full rounded border border-[#272B33] bg-[#0B0C0E] px-3 py-2 text-xs text-[#ECEFF4]"
                />
              </div>
            </div>
          </div>

          <div className="rounded-md border border-[#272B33] bg-[#121417] p-5 space-y-3">
            <div className="flex items-center gap-2">
              <Shield className="h-4 w-4 text-[#E5854B]" />
              <h2 className="text-xs font-semibold uppercase tracking-wider text-[#ECEFF4]">
                Monitoring Zones
              </h2>
            </div>
            <div className="divide-y divide-[#272B33] rounded border border-[#272B33] bg-[#0B0C0E]">
              {settings.zones_json.map((zone) => (
                <div key={zone.id} className="flex items-center justify-between p-3">
                  <div className="pr-3">
                    <div className="text-xs font-medium text-[#ECEFF4]">{zone.name}</div>
                    <div className="text-[11px] text-[#8B929E]">{zone.description}</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => toggleZoneRestricted(zone.id)}
                    className={`shrink-0 rounded border px-2.5 py-1 font-mono text-[10px] uppercase ${
                      zone.restricted
                        ? 'border-[#E05252]/50 bg-[#E05252]/10 text-[#E05252]'
                        : 'border-[#38B583]/40 bg-[#38B583]/10 text-[#38B583]'
                    }`}
                  >
                    {zone.restricted ? 'Restricted' : 'Standard'}
                  </button>
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-md border border-[#272B33] bg-[#121417] p-5 space-y-4">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-[#ECEFF4]">
              Alert Rules & Detection Thresholds
            </h2>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <div>
                <label className="mb-1 block font-mono text-[10px] uppercase text-[#8B929E]">
                  Loitering Threshold (sec)
                </label>
                <input
                  type="number"
                  min={10}
                  max={3600}
                  value={settings.loitering_threshold_sec}
                  onChange={(e) =>
                    setSettings({ ...settings, loitering_threshold_sec: Number(e.target.value) })
                  }
                  className="w-full rounded border border-[#272B33] bg-[#0B0C0E] px-3 py-1.5 font-mono text-xs text-[#ECEFF4]"
                />
              </div>

              <div>
                <label className="mb-1 block font-mono text-[10px] uppercase text-[#8B929E]">
                  Confidence ({Math.round(settings.confidence_threshold * 100)}%)
                </label>
                <input
                  type="range"
                  min={0.15}
                  max={0.9}
                  step={0.05}
                  value={settings.confidence_threshold}
                  onChange={(e) =>
                    setSettings({ ...settings, confidence_threshold: Number(e.target.value) })
                  }
                  className="mt-2 w-full accent-[#E5854B]"
                />
              </div>

              <div>
                <label className="mb-1 block font-mono text-[10px] uppercase text-[#8B929E]">
                  Battery Warning (%)
                </label>
                <input
                  type="number"
                  min={5}
                  max={80}
                  value={settings.battery_warning_threshold}
                  onChange={(e) =>
                    setSettings({ ...settings, battery_warning_threshold: Number(e.target.value) })
                  }
                  className="w-full rounded border border-[#272B33] bg-[#0B0C0E] px-3 py-1.5 font-mono text-xs text-[#ECEFF4]"
                />
              </div>

              <div>
                <label className="mb-1 block font-mono text-[10px] uppercase text-[#8B929E]">
                  Restricted Start
                </label>
                <input
                  type="time"
                  value={settings.restricted_hours_start}
                  onChange={(e) =>
                    setSettings({ ...settings, restricted_hours_start: e.target.value })
                  }
                  className="w-full rounded border border-[#272B33] bg-[#0B0C0E] px-3 py-1.5 font-mono text-xs text-[#ECEFF4]"
                />
              </div>

              <div>
                <label className="mb-1 block font-mono text-[10px] uppercase text-[#8B929E]">
                  Restricted End
                </label>
                <input
                  type="time"
                  value={settings.restricted_hours_end}
                  onChange={(e) =>
                    setSettings({ ...settings, restricted_hours_end: e.target.value })
                  }
                  className="w-full rounded border border-[#272B33] bg-[#0B0C0E] px-3 py-1.5 font-mono text-xs text-[#ECEFF4]"
                />
              </div>

              <div>
                <label className="mb-1 block font-mono text-[10px] uppercase text-[#8B929E]">
                  Repeat Vehicle Count
                </label>
                <input
                  type="number"
                  min={2}
                  max={20}
                  value={settings.repeated_vehicle_threshold}
                  onChange={(e) =>
                    setSettings({ ...settings, repeated_vehicle_threshold: Number(e.target.value) })
                  }
                  className="w-full rounded border border-[#272B33] bg-[#0B0C0E] px-3 py-1.5 font-mono text-xs text-[#ECEFF4]"
                />
              </div>
            </div>
          </div>

          {/* Scheduled Patrol Missions */}
          <div className="rounded-md border border-[#272B33] bg-[#121417] p-5 space-y-3">
            <div className="flex items-center gap-2">
              <CalendarClock className="h-4 w-4 text-[#E5854B]" />
              <h2 className="text-xs font-semibold uppercase tracking-wider text-[#ECEFF4]">
                Scheduled Patrol Missions
              </h2>
            </div>

            <div className="flex flex-wrap gap-2">
              <input
                type="text"
                value={newSchedName}
                onChange={(e) => setNewSchedName(e.target.value)}
                placeholder="Mission name (e.g., Midnight Gate Sweep)"
                className="flex-1 min-w-[180px] rounded border border-[#272B33] bg-[#0B0C0E] px-3 py-1.5 text-xs text-[#ECEFF4]"
              />
              <select
                value={newSchedZone}
                onChange={(e) => setNewSchedZone(e.target.value)}
                className="rounded border border-[#272B33] bg-[#0B0C0E] px-2.5 py-1.5 text-xs text-[#ECEFF4]"
              >
                <option value="Main Gate">Main Gate</option>
                <option value="Parking Area">Parking Area</option>
                <option value="Loading Zone">Loading Zone</option>
                <option value="Restricted Storage Area">Restricted Storage Area</option>
              </select>
              <input
                type="number"
                min={5}
                max={720}
                value={newSchedInterval}
                onChange={(e) => setNewSchedInterval(Number(e.target.value))}
                className="w-20 rounded border border-[#272B33] bg-[#0B0C0E] px-2.5 py-1.5 font-mono text-xs text-[#ECEFF4]"
                title="Interval in minutes"
              />
              <button
                type="button"
                onClick={handleAddSchedule}
                className="inline-flex items-center gap-1 rounded bg-[#38B583] px-3 py-1.5 text-xs font-semibold text-[#0B0C0E]"
              >
                <Plus className="h-3.5 w-3.5" /> Add
              </button>
            </div>

            <div className="divide-y divide-[#272B33] rounded border border-[#272B33] bg-[#0B0C0E]">
              {schedules.map((sch) => (
                <div key={sch.id} className="flex flex-wrap items-center justify-between gap-2 p-3 text-xs">
                  <div>
                    <div className="font-medium text-[#ECEFF4]">{sch.name}</div>
                    <div className="font-mono text-[10px] text-[#8B929E]">
                      {sch.zone_name} · Every {sch.interval_minutes}m ({sch.active_hours_start}–{sch.active_hours_end})
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => handleRunSchedule(sch.id)}
                      className="inline-flex items-center gap-1 rounded border border-[#272B33] bg-[#121417] px-2 py-1 font-mono text-[10px] text-[#E5854B]"
                    >
                      <Play className="h-3 w-3" /> Run
                    </button>
                    <button
                      type="button"
                      onClick={() => handleToggleSchedule(sch.id)}
                      className={`rounded border px-2 py-1 font-mono text-[10px] ${
                        sch.enabled
                          ? 'border-[#38B583]/40 bg-[#38B583]/10 text-[#38B583]'
                          : 'border-[#272B33] bg-[#121417] text-[#8B929E]'
                      }`}
                    >
                      {sch.enabled ? 'Enabled' : 'Paused'}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteSchedule(sch.id)}
                      className="rounded p-1 text-[#E05252] hover:bg-[#1A1D22]"
                      title="Delete schedule"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Outbound Alert Webhooks */}
          <div className="rounded-md border border-[#272B33] bg-[#121417] p-5 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Webhook className="h-4 w-4 text-[#E5854B]" />
                <h2 className="text-xs font-semibold uppercase tracking-wider text-[#ECEFF4]">
                  Alert Webhooks (Slack / Discord / Custom)
                </h2>
              </div>
              <button
                type="button"
                onClick={handleTestWebhook}
                className="rounded border border-[#272B33] bg-[#0B0C0E] px-2.5 py-1 font-mono text-[10px] text-[#E5854B] hover:border-[#E5854B]/60"
              >
                Test Webhook
              </button>
            </div>

            <label className="flex items-center gap-2 text-xs text-[#ECEFF4]">
              <input
                type="checkbox"
                checked={Boolean(webhooks.enabled)}
                onChange={(e) =>
                  setSettings({
                    ...settings,
                    webhooks_json: { ...webhooks, enabled: e.target.checked },
                  })
                }
                className="accent-[#E5854B]"
              />
              Enable real-time outbound webhook dispatch on Critical/High alerts
            </label>

            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <div>
                <label className="mb-1 block font-mono text-[10px] uppercase text-[#8B929E]">
                  Slack Webhook URL
                </label>
                <input
                  type="url"
                  value={webhooks.slack_webhook_url || ''}
                  onChange={(e) =>
                    setSettings({
                      ...settings,
                      webhooks_json: { ...webhooks, slack_webhook_url: e.target.value },
                    })
                  }
                  placeholder="https://hooks.slack.com/services/..."
                  className="w-full rounded border border-[#272B33] bg-[#0B0C0E] px-3 py-1.5 font-mono text-xs text-[#ECEFF4]"
                />
              </div>
              <div>
                <label className="mb-1 block font-mono text-[10px] uppercase text-[#8B929E]">
                  Discord / Custom Webhook URL
                </label>
                <input
                  type="url"
                  value={webhooks.discord_webhook_url || ''}
                  onChange={(e) =>
                    setSettings({
                      ...settings,
                      webhooks_json: { ...webhooks, discord_webhook_url: e.target.value },
                    })
                  }
                  placeholder="https://discord.com/api/webhooks/..."
                  className="w-full rounded border border-[#272B33] bg-[#0B0C0E] px-3 py-1.5 font-mono text-xs text-[#ECEFF4]"
                />
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="rounded-md border border-[#272B33] bg-[#121417] p-4 space-y-3">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-[#ECEFF4]">Notifications</h2>
              <label className="flex items-center justify-between text-xs text-[#ECEFF4]">
                <span>Email incident digests</span>
                <input
                  type="checkbox"
                  checked={Boolean(settings.notifications_json.email_enabled)}
                  onChange={(e) =>
                    setSettings({
                      ...settings,
                      notifications_json: {
                        ...settings.notifications_json,
                        email_enabled: e.target.checked,
                      },
                    })
                  }
                  className="accent-[#E5854B]"
                />
              </label>
              <label className="flex items-center justify-between text-xs text-[#ECEFF4]">
                <span>Critical alert chime</span>
                <input
                  type="checkbox"
                  checked={Boolean(settings.notifications_json.critical_sound)}
                  onChange={(e) =>
                    setSettings({
                      ...settings,
                      notifications_json: {
                        ...settings.notifications_json,
                        critical_sound: e.target.checked,
                      },
                    })
                  }
                  className="accent-[#E5854B]"
                />
              </label>
            </div>

            <div className="rounded-md border border-[#272B33] bg-[#121417] p-4 space-y-3">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-[#ECEFF4]">AI Agent Policy</h2>
              <label className="flex items-center justify-between text-xs text-[#ECEFF4]">
                <span>Include telemetry context</span>
                <input
                  type="checkbox"
                  checked={Boolean(settings.agent_config_json.include_telemetry_context)}
                  onChange={(e) =>
                    setSettings({
                      ...settings,
                      agent_config_json: {
                        ...settings.agent_config_json,
                        include_telemetry_context: e.target.checked,
                      },
                    })
                  }
                  className="accent-[#E5854B]"
                />
              </label>
              <label className="flex items-center justify-between text-xs text-[#ECEFF4]">
                <span>Auto-summarize processed videos</span>
                <input
                  type="checkbox"
                  checked={Boolean(settings.agent_config_json.auto_summarize_videos)}
                  onChange={(e) =>
                    setSettings({
                      ...settings,
                      agent_config_json: {
                        ...settings.agent_config_json,
                        auto_summarize_videos: e.target.checked,
                      },
                    })
                  }
                  className="accent-[#E5854B]"
                />
              </label>
            </div>
          </div>

          {/* Supabase Cloud Database & Sync */}
          <div className="rounded-md border border-[#272B33] bg-[#121417] p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Cloud className={`h-4 w-4 ${sbStatus?.connected ? 'text-[#38B583]' : 'text-[#E5854B]'}`} />
                <div>
                  <h2 className="text-xs font-semibold uppercase tracking-wider text-[#ECEFF4]">
                    Supabase Postgres Cloud & Realtime
                  </h2>
                  <p className="font-mono text-[10px] text-[#8B929E]">
                    Project: {sbStatus?.project_ref || '--'} · Mode: {sbStatus?.write_mode || '--'}
                    {sbStatus?.latency_ms ? ` · ${sbStatus.latency_ms}ms` : ''}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => api.getSupabaseStatus(true).then(setSbStatus).catch(() => {})}
                  className="rounded border border-[#272B33] bg-[#0B0C0E] px-2.5 py-1 font-mono text-[10px] text-[#ECEFF4] hover:border-[#E5854B]/60"
                >
                  Refresh
                </button>
                <button
                  type="button"
                  onClick={handleSupabaseSync}
                  disabled={sbSyncing}
                  className="inline-flex items-center gap-1 rounded bg-[#E5854B] px-3 py-1 font-mono text-[10px] font-semibold text-[#0B0C0E] hover:bg-[#ea9662] disabled:opacity-50"
                >
                  <RefreshCw className={`h-3 w-3 ${sbSyncing ? 'animate-spin' : ''}`} />
                  {sbSyncing ? 'Syncing...' : 'Sync Cloud'}
                </button>
              </div>
            </div>

            {sbStatus && (
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-6">
                {(['drones', 'telemetry', 'events', 'alerts', 'video_frames', 'detections'] as const).map((tbl) => (
                  <div key={tbl} className="rounded border border-[#272B33] bg-[#0B0C0E] p-2.5">
                    <div className="font-mono text-[10px] uppercase text-[#8B929E]">{tbl}</div>
                    <div className="mt-1 flex items-baseline justify-between font-mono text-xs">
                      <span className="text-[#ECEFF4]" title="Supabase Cloud Rows">
                        {sbStatus.cloud_counts[tbl] ?? '--'}
                      </span>
                      <span className="text-[10px] text-[#5C6370]" title="Local SQLite Rows">
                        loc {sbStatus.local_counts[tbl] ?? 0}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </form>
    </motion.div>
  );
};
