import React, { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { ShieldAlert, Check, CheckCheck, Eye, Filter, ClipboardList } from 'lucide-react';
import { api } from '../services/api';
import type { AlertStatus, AuditLogEntry, SecurityAlert } from '../types';
import { SeverityBadge, StatusBadge } from '../components/SeverityBadge';
import { FrameDetailModal } from '../components/FrameDetailModal';
import { TableSkeleton } from '../components/Skeleton';
import { useToast } from '../components/Toast';

export const SecurityAlertsPage: React.FC = () => {
  const { pushToast } = useToast();
  const [alerts, setAlerts] = useState<SecurityAlert[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [severity, setSeverity] = useState('');
  const [category, setCategory] = useState('');
  const [status, setStatus] = useState('');
  const [range, setRange] = useState('');
  const [inspectFrameId, setInspectFrameId] = useState<number | null>(null);

  const loadAlerts = async () => {
    setLoading(true);
    try {
      const [data, logs] = await Promise.all([
        api.getAlerts({
          severity: severity || undefined,
          category: category || undefined,
          status: status || undefined,
          range: range || undefined,
        }),
        api.getAuditLogs(15),
      ]);
      setAlerts(data);
      setAuditLogs(logs);
      if (data.length > 0 && !data.some((a) => a.id === selectedId)) {
        setSelectedId(data[0].id);
      }
    } catch (err: any) {
      pushToast('error', err.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAlerts();
  }, [severity, category, status, range]);

  const handleAction = async (alertId: number, nextStatus: AlertStatus) => {
    try {
      const updated = await api.updateAlertStatus(alertId, nextStatus);
      setAlerts((prev) => prev.map((a) => (a.id === alertId ? updated : a)));
      api.getAuditLogs(15).then(setAuditLogs).catch(() => {});
      pushToast('success', `Alert #${alertId} marked as ${nextStatus}.`);
    } catch (err: any) {
      pushToast('error', err.message);
    }
  };

  const activeAlert = alerts.find((a) => a.id === selectedId) || alerts[0] || null;

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.18 }}
      className="space-y-4"
    >
      <div className="flex flex-col gap-3 border-b border-[#272B33] pb-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <span className="font-mono text-[11px] uppercase tracking-widest text-[#E5854B]">
            Incident Triage Inbox
          </span>
          <h1 className="mt-1 text-xl font-semibold tracking-tight text-[#ECEFF4]">Security Alerts</h1>
          <p className="text-xs text-[#8B929E]">
            Rule-evaluated incidents generated from tracked detections, zone rules, and telemetry thresholds.
          </p>
        </div>

        {/* Inline Filter Strip */}
        <div className="flex flex-wrap items-center gap-2">
          <Filter className="h-3.5 w-3.5 text-[#E5854B]" />
          <select
            value={severity}
            onChange={(e) => setSeverity(e.target.value)}
            className="rounded border border-[#272B33] bg-[#121417] px-2.5 py-1.5 text-xs text-[#ECEFF4]"
          >
            <option value="">All Severities</option>
            <option value="critical">Critical</option>
            <option value="high">High</option>
            <option value="medium">Medium</option>
            <option value="low">Low</option>
          </select>
          <select
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            className="rounded border border-[#272B33] bg-[#121417] px-2.5 py-1.5 text-xs text-[#ECEFF4]"
          >
            <option value="">All Categories</option>
            <option value="Loitering">Loitering</option>
            <option value="Restricted-zone entry">Restricted-zone entry</option>
            <option value="Unusual activity">Unusual activity</option>
            <option value="Unexpected vehicle activity">Unexpected vehicle activity</option>
            <option value="Drone operational anomaly">Drone operational anomaly</option>
          </select>
          <select
            value={status}
            onChange={(e) => setStatus(e.target.value)}
            className="rounded border border-[#272B33] bg-[#121417] px-2.5 py-1.5 text-xs text-[#ECEFF4]"
          >
            <option value="">All Statuses</option>
            <option value="open">Open</option>
            <option value="acknowledged">Acknowledged</option>
            <option value="resolved">Resolved</option>
          </select>
          <select
            value={range}
            onChange={(e) => setRange(e.target.value)}
            className="rounded border border-[#272B33] bg-[#121417] px-2.5 py-1.5 text-xs text-[#ECEFF4]"
          >
            <option value="">All Dates</option>
            <option value="today">Today</option>
            <option value="7d">Last 7 Days</option>
            <option value="30d">Last 30 Days</option>
          </select>
        </div>
      </div>

      {/* Master-Detail Triage Pane */}
      {loading ? (
        <TableSkeleton rows={5} />
      ) : alerts.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-md border border-dashed border-[#272B33] bg-[#121417] py-14 text-center">
          <ShieldAlert className="h-7 w-7 text-[#5C6370]" />
          <div className="mt-2 text-xs font-medium text-[#ECEFF4]">No matching alerts</div>
          <p className="mt-1 text-[11px] text-[#8B929E]">Adjust filters or process new video footage.</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          {/* Left Queue (5 cols) */}
          <div className="lg:col-span-5 divide-y divide-[#272B33] rounded-md border border-[#272B33] bg-[#121417] max-h-[600px] overflow-y-auto">
            {alerts.map((alert) => {
              const isSelected = activeAlert?.id === alert.id;
              return (
                <button
                  key={alert.id}
                  onClick={() => setSelectedId(alert.id)}
                  className={`w-full px-4 py-3 text-left transition-colors ${
                    isSelected ? 'bg-[#1A1D22] border-l-2 border-l-[#E5854B]' : 'hover:bg-[#1A1D22]/40'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-[10px] text-[#8B929E]">ALT-{alert.id}</span>
                      <SeverityBadge severity={alert.severity} />
                    </div>
                    <StatusBadge status={alert.status} />
                  </div>
                  <div className="mt-1.5 text-xs font-medium text-[#ECEFF4] truncate">{alert.title}</div>
                  <div className="mt-1 flex items-center justify-between font-mono text-[10px] text-[#8B929E]">
                    <span>{alert.location || 'Perimeter'}</span>
                    <span>{new Date(alert.created_at).toLocaleString()}</span>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Right Dossier (7 cols) */}
          <div className="lg:col-span-7 rounded-md border border-[#272B33] bg-[#121417] p-5 space-y-4">
            {activeAlert && (
              <>
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#272B33] pb-4">
                  <div className="space-y-1.5">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs text-[#E5854B]">ALT-{activeAlert.id}</span>
                      <SeverityBadge severity={activeAlert.severity} />
                      <StatusBadge status={activeAlert.status} />
                      <span className="font-mono text-[11px] text-[#8B929E]">
                        {activeAlert.category}
                      </span>
                    </div>
                    <h2 className="text-base font-semibold text-[#ECEFF4]">{activeAlert.title}</h2>
                    <div className="font-mono text-[11px] text-[#8B929E]">
                      Zone: {activeAlert.location || 'Perimeter'} · Rule: {activeAlert.rule_name} ·{' '}
                      {new Date(activeAlert.created_at).toLocaleString()}
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    {activeAlert.frame_id && (
                      <button
                        onClick={() => setInspectFrameId(activeAlert.frame_id!)}
                        className="inline-flex items-center gap-1.5 rounded border border-[#272B33] bg-[#1A1D22] px-3 py-1.5 text-xs font-medium text-[#E5854B] hover:border-[#E5854B]/60"
                      >
                        <Eye className="h-3.5 w-3.5" /> Inspect Evidence
                      </button>
                    )}
                    {activeAlert.status === 'open' && (
                      <button
                        onClick={() => handleAction(activeAlert.id, 'acknowledged')}
                        className="inline-flex items-center gap-1.5 rounded border border-[#E6B445]/40 bg-[#E6B445]/10 px-3 py-1.5 text-xs font-medium text-[#E6B445] hover:bg-[#E6B445]/20"
                      >
                        <Check className="h-3.5 w-3.5" /> Acknowledge
                      </button>
                    )}
                    {activeAlert.status !== 'resolved' && (
                      <button
                        onClick={() => handleAction(activeAlert.id, 'resolved')}
                        className="inline-flex items-center gap-1.5 rounded bg-[#38B583] px-3 py-1.5 text-xs font-semibold text-[#0B0C0E] hover:bg-[#38B583]/90"
                      >
                        <CheckCheck className="h-3.5 w-3.5" /> Resolve
                      </button>
                    )}
                  </div>
                </div>

                {activeAlert.frame_url && (
                  <div className="overflow-hidden rounded border border-[#272B33] bg-[#0B0C0E]">
                    <img
                      src={activeAlert.frame_url}
                      alt={`Evidence for Alert ${activeAlert.id}`}
                      className="max-h-60 w-full object-cover cursor-pointer"
                      onClick={() => activeAlert.frame_id && setInspectFrameId(activeAlert.frame_id)}
                    />
                  </div>
                )}

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="rounded border border-[#272B33] bg-[#0B0C0E] p-3.5 text-xs">
                    <div className="font-mono text-[10px] uppercase text-[#8B929E]">Trigger Reason</div>
                    <p className="mt-1.5 leading-relaxed text-[#ECEFF4]">{activeAlert.reason}</p>
                  </div>
                  <div className="rounded border border-[#272B33] bg-[#0B0C0E] p-3.5 text-xs">
                    <div className="font-mono text-[10px] uppercase text-[#38B583]">Recommended Action</div>
                    <p className="mt-1.5 leading-relaxed text-[#ECEFF4]">{activeAlert.recommended_action}</p>
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Operator & Agent Audit Trail */}
      <div className="rounded-md border border-[#272B33] bg-[#121417] p-4 space-y-2.5">
        <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#ECEFF4]">
          <ClipboardList className="h-4 w-4 text-[#E5854B]" /> Operator & AI-Agent Audit Log
        </div>
        {auditLogs.length === 0 ? (
          <p className="text-xs text-[#8B929E]">No audit log entries yet.</p>
        ) : (
          <div className="divide-y divide-[#272B33] max-h-48 overflow-y-auto font-mono text-[11px]">
            {auditLogs.map((log) => (
              <div key={log.id} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
                <span>
                  <span className="text-[#E5854B]">{log.actor}</span>{' '}
                  <span className="text-[#ECEFF4]">{log.action}</span>{' '}
                  <span className="text-[#8B929E]">
                    ({log.target_type} {log.target_id ? `#${log.target_id}` : ''})
                  </span>
                </span>
                <span className="text-[#5C6370]">{new Date(log.timestamp).toLocaleString()}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      <FrameDetailModal frameId={inspectFrameId} onClose={() => setInspectFrameId(null)} />
    </motion.div>
  );
};
