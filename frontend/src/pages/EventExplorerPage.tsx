import React, { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { useSearchParams } from 'react-router-dom';
import { Search, RotateCcw, ExternalLink, Sparkles, Fingerprint } from 'lucide-react';
import { api } from '../services/api';
import type { SecurityEvent, TrackedEntityProfile } from '../types';
import { SeverityBadge } from '../components/SeverityBadge';
import { FrameDetailModal } from '../components/FrameDetailModal';
import { TableSkeleton } from '../components/Skeleton';
import { useToast } from '../components/Toast';

const PRESET_QUERIES = [
  { label: 'Truck detections', params: { object_type: 'truck', location: '', severity: '', q: '' } },
  { label: 'People near Main Gate', params: { object_type: 'person', location: 'Main Gate', severity: '', q: '' } },
  { label: 'Vehicles entering', params: { object_type: 'vehicle', location: '', severity: '', q: 'entering' } },
  { label: 'High/Critical events', params: { object_type: '', location: '', severity: 'high', q: '' } },
];

export const EventExplorerPage: React.FC = () => {
  const { pushToast } = useToast();
  const [searchParams] = useSearchParams();
  const [mode, setMode] = useState<'ledger' | 'semantic' | 'reid'>('ledger');
  const [q, setQ] = useState(searchParams.get('q') || '');
  const [objectType, setObjectType] = useState('');
  const [location, setLocation] = useState('');
  const [severity, setSeverity] = useState('');
  const [startTime, setStartTime] = useState('');
  const [endTime, setEndTime] = useState('');
  const [events, setEvents] = useState<SecurityEvent[]>([]);
  const [semanticHits, setSemanticHits] = useState<
    Awaited<ReturnType<typeof api.semanticSearchFrames>>['results']
  >([]);
  const [semanticQuery, setSemanticQuery] = useState('blue truck near main gate');
  const [entities, setEntities] = useState<TrackedEntityProfile[]>([]);
  const [loading, setLoading] = useState(true);
  const [inspectFrameId, setInspectFrameId] = useState<number | null>(null);

  const runSearch = async (overrides?: Record<string, string>) => {
    setLoading(true);
    try {
      const data = await api.getEvents({
        q: overrides?.q ?? q,
        object_type: overrides?.object_type ?? objectType,
        location: overrides?.location ?? location,
        severity: overrides?.severity ?? severity,
        start_time: startTime || undefined,
        end_time: endTime || undefined,
      });
      setEvents(data);
    } catch (err: any) {
      pushToast('error', err.message);
    } finally {
      setLoading(false);
    }
  };

  const runSemantic = async (queryText?: string) => {
    const target = (queryText ?? semanticQuery).trim();
    if (!target) return;
    setLoading(true);
    try {
      const res = await api.semanticSearchFrames(target, 12);
      setSemanticHits(res.results);
    } catch (err: any) {
      pushToast('error', err.message);
    } finally {
      setLoading(false);
    }
  };

  const loadEntities = async () => {
    setLoading(true);
    try {
      const res = await api.getEntities();
      setEntities(res);
    } catch (err: any) {
      pushToast('error', err.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const urlQ = searchParams.get('q') || '';
    setQ(urlQ);
    runSearch({ q: urlQ });
  }, [searchParams]);

  useEffect(() => {
    if (mode === 'semantic') runSemantic();
    else if (mode === 'reid') loadEntities();
  }, [mode]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    runSearch();
  };

  const handleReset = () => {
    setQ('');
    setObjectType('');
    setLocation('');
    setSeverity('');
    setStartTime('');
    setEndTime('');
    runSearch({ q: '', object_type: '', location: '', severity: '' });
  };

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
            Indexed Memory Ledger
          </span>
          <h1 className="mt-1 text-xl font-semibold tracking-tight text-[#ECEFF4]">Event Explorer</h1>
          <p className="text-xs text-[#8B929E]">
            SQL event ledger, TF-IDF semantic frame search, and cross-visit visual Re-ID entity profiles.
          </p>
        </div>

        <div className="inline-flex rounded border border-[#272B33] bg-[#121417] p-0.5">
          {(
            [
              { id: 'ledger', label: 'SQL Event Ledger' },
              { id: 'semantic', label: 'Semantic Frame Search' },
              { id: 'reid', label: 'Re-ID & Plate Memory' },
            ] as const
          ).map((m) => (
            <button
              key={m.id}
              onClick={() => setMode(m.id)}
              className={`rounded-sm px-3 py-1 text-xs font-medium ${
                mode === m.id
                  ? 'bg-[#1A1D22] text-[#ECEFF4] border border-[#E5854B]/40'
                  : 'text-[#8B929E] hover:text-[#ECEFF4]'
              }`}
            >
              {m.label}
            </button>
          ))}
        </div>
      </div>

      {mode === 'ledger' && (
        <>
          <form
            onSubmit={handleSubmit}
            className="rounded-md border border-[#272B33] bg-[#121417] p-4 space-y-3"
          >
            <div className="grid grid-cols-1 gap-2.5 md:grid-cols-6">
              <div className="md:col-span-2 relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#5C6370]" />
                <input
                  type="text"
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  placeholder="Search description, tracking ID, activity..."
                  className="w-full rounded border border-[#272B33] bg-[#0B0C0E] py-1.5 pl-8 pr-3 text-xs text-[#ECEFF4] placeholder-[#5C6370] focus:border-[#E5854B] focus:outline-none"
                />
              </div>

              <select
                value={objectType}
                onChange={(e) => setObjectType(e.target.value)}
                className="rounded border border-[#272B33] bg-[#0B0C0E] px-2.5 py-1.5 text-xs text-[#ECEFF4]"
              >
                <option value="">All Objects</option>
                <option value="truck">Truck</option>
                <option value="person">Person</option>
                <option value="car">Car</option>
                <option value="vehicle">Any Vehicle</option>
              </select>

              <select
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                className="rounded border border-[#272B33] bg-[#0B0C0E] px-2.5 py-1.5 text-xs text-[#ECEFF4]"
              >
                <option value="">All Locations</option>
                <option value="Main Gate">Main Gate</option>
                <option value="Parking Area">Parking Area</option>
                <option value="Loading Zone">Loading Zone</option>
                <option value="Restricted Storage Area">Restricted Storage Area</option>
              </select>

              <select
                value={severity}
                onChange={(e) => setSeverity(e.target.value)}
                className="rounded border border-[#272B33] bg-[#0B0C0E] px-2.5 py-1.5 text-xs text-[#ECEFF4]"
              >
                <option value="">All Severities</option>
                <option value="critical">Critical</option>
                <option value="high">High</option>
                <option value="medium">Medium</option>
                <option value="low">Low</option>
              </select>

              <div className="flex gap-1.5">
                <button
                  type="submit"
                  className="flex-1 rounded bg-[#E5854B] px-3 py-1.5 text-xs font-semibold text-[#0B0C0E] hover:bg-[#E5854B]/90"
                >
                  Query
                </button>
                <button
                  type="button"
                  onClick={handleReset}
                  className="rounded border border-[#272B33] bg-[#1A1D22] px-2.5 py-1.5 text-[#8B929E] hover:text-[#ECEFF4]"
                  title="Reset filters"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#272B33] pt-2.5">
              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                <span className="font-mono text-[10px] uppercase text-[#5C6370]">Presets:</span>
                {PRESET_QUERIES.map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => {
                      setObjectType(preset.params.object_type);
                      setLocation(preset.params.location);
                      setSeverity(preset.params.severity);
                      setQ(preset.params.q);
                      runSearch(preset.params);
                    }}
                    className="rounded border border-[#272B33] bg-[#0B0C0E] px-2 py-0.5 text-[11px] text-[#ECEFF4] hover:border-[#E5854B]/50"
                  >
                    {preset.label}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] text-[#8B929E]">
                <span>WINDOW</span>
                <input
                  type="datetime-local"
                  value={startTime}
                  onChange={(e) => setStartTime(e.target.value)}
                  className="rounded border border-[#272B33] bg-[#0B0C0E] px-2 py-0.5 text-[11px] text-[#ECEFF4]"
                />
                <span>TO</span>
                <input
                  type="datetime-local"
                  value={endTime}
                  onChange={(e) => setEndTime(e.target.value)}
                  className="rounded border border-[#272B33] bg-[#0B0C0E] px-2 py-0.5 text-[11px] text-[#ECEFF4]"
                />
              </div>
            </div>
          </form>

          {loading ? (
            <TableSkeleton rows={6} />
          ) : events.length === 0 ? (
            <div className="rounded-md border border-dashed border-[#272B33] bg-[#121417] py-14 text-center">
              <Search className="mx-auto h-7 w-7 text-[#5C6370]" />
              <div className="mt-2 text-xs font-medium text-[#ECEFF4]">No matching events in database</div>
            </div>
          ) : (
            <div className="overflow-hidden rounded-md border border-[#272B33] bg-[#121417]">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[#272B33] bg-[#0B0C0E] font-mono text-[10px] uppercase text-[#8B929E]">
                    <tr>
                      <th className="px-4 py-2.5 font-medium">Event ID</th>
                      <th className="px-4 py-2.5 font-medium">Frame</th>
                      <th className="px-4 py-2.5 font-medium">Timestamp</th>
                      <th className="px-4 py-2.5 font-medium">Objects</th>
                      <th className="px-4 py-2.5 font-medium">Zone</th>
                      <th className="px-4 py-2.5 font-medium">Observation</th>
                      <th className="px-4 py-2.5 font-medium">Severity / Alert</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#272B33]/70">
                    {events.map((ev) => (
                      <tr
                        key={ev.id}
                        onClick={() => ev.frame_id && setInspectFrameId(ev.frame_id)}
                        className={`transition-colors hover:bg-[#1A1D22]/60 ${
                          ev.frame_id ? 'cursor-pointer' : ''
                        }`}
                      >
                        <td className="px-4 py-2.5 font-mono text-[#8B929E]">EVT-{ev.id}</td>
                        <td className="px-4 py-2.5 font-mono text-[#E5854B]">
                          {ev.frame_id ? (
                            <span className="inline-flex items-center gap-1">
                              #{ev.frame_id} <ExternalLink className="h-3 w-3" />
                            </span>
                          ) : (
                            '—'
                          )}
                        </td>
                        <td className="px-4 py-2.5 font-mono text-[#ECEFF4] whitespace-nowrap">
                          {new Date(ev.timestamp).toLocaleString()}
                        </td>
                        <td className="px-4 py-2.5">
                          {ev.detections.length === 0 ? (
                            <span className="text-[#5C6370]">None</span>
                          ) : (
                            <div className="flex flex-wrap gap-1">
                              {ev.detections.map((d) => (
                                <span
                                  key={d.id}
                                  className="rounded border border-[#272B33] bg-[#0B0C0E] px-1.5 py-0.5 font-mono text-[10px] text-[#ECEFF4]"
                                >
                                  {d.object_type} {d.tracking_id ? `(${d.tracking_id})` : ''}
                                </span>
                              ))}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-2.5 text-[#ECEFF4] whitespace-nowrap">{ev.location}</td>
                        <td className="px-4 py-2.5 text-[#ECEFF4] max-w-md">{ev.description}</td>
                        <td className="px-4 py-2.5">
                          <div className="flex flex-col gap-1">
                            <SeverityBadge severity={ev.severity} />
                            {ev.related_alert_title && (
                              <span className="text-[10px] text-[#E05252] truncate max-w-[170px]">
                                {ev.related_alert_title}
                              </span>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}

      {mode === 'semantic' && (
        <div className="space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              runSemantic();
            }}
            className="flex gap-2 rounded-md border border-[#272B33] bg-[#121417] p-4"
          >
            <div className="relative flex-1">
              <Sparkles className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#E5854B]" />
              <input
                type="text"
                value={semanticQuery}
                onChange={(e) => setSemanticQuery(e.target.value)}
                placeholder="Describe what to find (e.g., intruder at night, blue vehicle, person holding phone)..."
                className="w-full rounded border border-[#272B33] bg-[#0B0C0E] py-2 pl-9 pr-3 text-xs text-[#ECEFF4] placeholder-[#5C6370] focus:border-[#E5854B] focus:outline-none"
              />
            </div>
            <button
              type="submit"
              className="rounded bg-[#E5854B] px-4 py-2 text-xs font-semibold text-[#0B0C0E]"
            >
              Semantic Search
            </button>
          </form>

          {loading ? (
            <TableSkeleton rows={4} />
          ) : semanticHits.length === 0 ? (
            <div className="rounded-md border border-dashed border-[#272B33] bg-[#121417] py-12 text-center text-xs text-[#8B929E]">
              No frames matched that semantic query.
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
              {semanticHits.map((hit) => (
                <div
                  key={hit.frame_id}
                  onClick={() => setInspectFrameId(hit.frame_id)}
                  className="cursor-pointer rounded-md border border-[#272B33] bg-[#121417] p-3 hover:border-[#E5854B]/60 space-y-2.5"
                >
                  <img
                    src={hit.image_url}
                    alt={`Frame ${hit.frame_id}`}
                    className="aspect-video w-full rounded border border-[#272B33] object-cover"
                  />
                  <div className="flex items-center justify-between font-mono text-[10px]">
                    <span className="text-[#E5854B]">FRAME #{hit.frame_id} · {hit.location}</span>
                    <span className="rounded bg-[#38B583]/15 px-1.5 py-0.5 text-[#38B583]">
                      SIM {(hit.similarity * 100).toFixed(0)}%
                    </span>
                  </div>
                  <p className="text-xs text-[#ECEFF4] line-clamp-2">{hit.description}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {mode === 'reid' && (
        <div className="rounded-md border border-[#272B33] bg-[#121417] overflow-hidden">
          <div className="flex items-center justify-between border-b border-[#272B33] px-4 py-3">
            <div className="flex items-center gap-2 text-xs font-semibold text-[#ECEFF4]">
              <Fingerprint className="h-4 w-4 text-[#E5854B]" /> Visual Re-ID & Plate Memory ({entities.length})
            </div>
            <button
              onClick={loadEntities}
              className="font-mono text-[11px] text-[#E5854B] hover:underline"
            >
              Refresh Profiles
            </button>
          </div>
          {loading ? (
            <TableSkeleton rows={4} />
          ) : entities.length === 0 ? (
            <p className="p-8 text-center text-xs text-[#8B929E]">No tracked Re-ID entity profiles yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#272B33] bg-[#0B0C0E] font-mono text-[10px] uppercase text-[#8B929E]">
                  <tr>
                    <th className="px-4 py-2.5">Entity Code</th>
                    <th className="px-4 py-2.5">Class</th>
                    <th className="px-4 py-2.5">Plate / Tag</th>
                    <th className="px-4 py-2.5">Color</th>
                    <th className="px-4 py-2.5">Visits</th>
                    <th className="px-4 py-2.5">Last Zone</th>
                    <th className="px-4 py-2.5">Last Seen</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#272B33]/70">
                  {entities.map((ent) => (
                    <tr
                      key={ent.id}
                      onClick={() => ent.last_frame_id && setInspectFrameId(ent.last_frame_id)}
                      className={`hover:bg-[#1A1D22]/50 ${ent.last_frame_id ? 'cursor-pointer' : ''}`}
                    >
                      <td className="px-4 py-2.5 font-mono text-[#E5854B]">{ent.entity_code}</td>
                      <td className="px-4 py-2.5 capitalize text-[#ECEFF4]">{ent.object_type}</td>
                      <td className="px-4 py-2.5 font-mono text-[#38B583]">{ent.plate_number || '—'}</td>
                      <td className="px-4 py-2.5 capitalize text-[#8B929E]">{ent.color_label || '—'}</td>
                      <td className="px-4 py-2.5 font-mono text-[#ECEFF4]">{ent.visit_count}</td>
                      <td className="px-4 py-2.5 text-[#ECEFF4]">{ent.last_location}</td>
                      <td className="px-4 py-2.5 font-mono text-[#8B929E]">
                        {new Date(ent.last_seen).toLocaleString()}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      <FrameDetailModal frameId={inspectFrameId} onClose={() => setInspectFrameId(null)} />
    </motion.div>
  );
};
