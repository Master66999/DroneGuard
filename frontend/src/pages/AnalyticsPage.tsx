import React, { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { Download, Printer, CheckCircle2, XCircle, Sparkles } from 'lucide-react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  LineChart,
  Line,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
} from 'recharts';
import { api } from '../services/api';
import type { DateRangeKey } from '../types';
import { useToast } from '../components/Toast';

export const AnalyticsPage: React.FC = () => {
  const { pushToast } = useToast();
  const [range, setRange] = useState<DateRangeKey>('30d');
  const [data, setData] = useState<Awaited<ReturnType<typeof api.getAnalyticsSummary>> | null>(null);
  const [testReport, setTestReport] = useState<Awaited<ReturnType<typeof api.getTestReport>> | null>(null);
  const [briefing, setBriefing] = useState<{
    briefing: string;
    llm_mode: string;
    generated_at: string;
  } | null>(null);
  const [loadingBriefing, setLoadingBriefing] = useState(false);

  const handleGenerateBriefing = async () => {
    setLoadingBriefing(true);
    try {
      const res = await api.getShiftBriefing(range);
      setBriefing(res);
      pushToast('success', 'Executive shift briefing generated.');
    } catch (err: any) {
      pushToast('error', err.message);
    } finally {
      setLoadingBriefing(false);
    }
  };

  useEffect(() => {
    api
      .getAnalyticsSummary(range)
      .then(setData)
      .catch((err) => pushToast('error', err.message));
  }, [range, pushToast]);

  useEffect(() => {
    api.getTestReport().then(setTestReport).catch(() => {});
  }, []);

  const handleCsvExport = () => {
    window.location.href = `/api/analytics/export?range=${range}`;
    pushToast('success', `Exporting CSV security report (${range}).`);
  };

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.18 }}
      className="space-y-5"
    >
      <div className="flex flex-col gap-3 border-b border-[#272B33] pb-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <span className="font-mono text-[11px] uppercase tracking-widest text-[#E5854B]">
            Executive Audit & Verification
          </span>
          <h1 className="mt-1 text-xl font-semibold tracking-tight text-[#ECEFF4]">Reports & Analytics</h1>
          <p className="text-xs text-[#8B929E]">
            Historical detection trends, zone monitoring frequency, CSV/PDF exports, and automated test verification.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded border border-[#272B33] bg-[#121417] p-0.5">
            {(['today', '7d', '30d'] as const).map((r) => (
              <button
                key={r}
                onClick={() => setRange(r)}
                className={`rounded-sm px-2.5 py-1 text-xs font-medium ${
                  range === r ? 'bg-[#1A1D22] text-[#ECEFF4] border border-[#E5854B]/40' : 'text-[#8B929E]'
                }`}
              >
                {r === 'today' ? 'Today' : r === '7d' ? '7 Days' : '30 Days'}
              </button>
            ))}
          </div>

          <button
            onClick={handleGenerateBriefing}
            disabled={loadingBriefing}
            className="inline-flex items-center gap-1.5 rounded border border-[#38B583]/40 bg-[#121417] px-3 py-1.5 text-xs font-medium text-[#38B583] hover:bg-[#1A1D22] disabled:opacity-50"
          >
            <Sparkles className="h-3.5 w-3.5" />
            {loadingBriefing ? 'Generating...' : 'AI Shift Briefing'}
          </button>
          <button
            onClick={handleCsvExport}
            className="inline-flex items-center gap-1.5 rounded bg-[#E5854B] px-3 py-1.5 text-xs font-semibold text-[#0B0C0E] hover:bg-[#E5854B]/90"
          >
            <Download className="h-3.5 w-3.5" /> Export CSV
          </button>
          <button
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 rounded border border-[#272B33] bg-[#121417] px-3 py-1.5 text-xs font-medium text-[#ECEFF4] hover:border-[#E5854B]/50"
          >
            <Printer className="h-3.5 w-3.5" /> Print / PDF
          </button>
        </div>
      </div>

      {briefing && (
        <div className="rounded-md border border-[#E5854B]/40 bg-[#121417] p-4 space-y-2">
          <div className="flex items-center justify-between font-mono text-[10px] text-[#8B929E]">
            <span className="text-[#E5854B]">EXECUTIVE SHIFT BRIEFING ({briefing.llm_mode})</span>
            <span>{new Date(briefing.generated_at).toLocaleString()}</span>
          </div>
          <div className="whitespace-pre-line text-xs leading-relaxed text-[#ECEFF4]">
            {briefing.briefing}
          </div>
        </div>
      )}

      {data && (
        <>
          <div className="grid grid-cols-1 divide-y divide-[#272B33] rounded-md border border-[#272B33] bg-[#121417] sm:grid-cols-3 sm:divide-x sm:divide-y-0">
            <div className="p-4">
              <div className="font-mono text-[10px] uppercase text-[#8B929E]">Total Indexed Events</div>
              <div className="mt-1.5 font-mono text-2xl font-semibold text-[#ECEFF4]">{data.total_events}</div>
            </div>
            <div className="p-4">
              <div className="font-mono text-[10px] uppercase text-[#8B929E]">Total Object Detections</div>
              <div className="mt-1.5 font-mono text-2xl font-semibold text-[#E5854B]">{data.total_detections}</div>
            </div>
            <div className="p-4">
              <div className="font-mono text-[10px] uppercase text-[#8B929E]">Security Alerts Triggered</div>
              <div className="mt-1.5 font-mono text-2xl font-semibold text-[#E05252]">{data.total_alerts}</div>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            <div className="rounded-md border border-[#272B33] bg-[#121417] p-4">
              <h2 className="mb-3 text-xs font-semibold uppercase tracking-wider text-[#ECEFF4]">
                Daily Event, People & Vehicle Trends
              </h2>
              <div className="h-60">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={data.daily_trends}>
                    <CartesianGrid stroke="#272B33" strokeDasharray="3 3" vertical={false} />
                    <XAxis dataKey="date" stroke="#8B929E" fontSize={10} />
                    <YAxis stroke="#8B929E" fontSize={10} allowDecimals={false} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#121417',
                        borderColor: '#272B33',
                        borderRadius: '6px',
                        fontSize: '11px',
                      }}
                    />
                    <Line type="monotone" dataKey="events" name="Events" stroke="#E5854B" strokeWidth={2} />
                    <Line type="monotone" dataKey="people" name="People" stroke="#E6B445" strokeWidth={2} />
                    <Line type="monotone" dataKey="vehicles" name="Vehicles" stroke="#38B583" strokeWidth={2} />
                    <Line type="monotone" dataKey="incidents" name="Incidents" stroke="#E05252" strokeWidth={2} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="rounded-md border border-[#272B33] bg-[#121417] p-4">
              <h2 className="mb-3 text-xs font-semibold uppercase tracking-wider text-[#ECEFF4]">
                Object Detection Distribution
              </h2>
              <div className="h-60">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data.object_distribution}>
                    <CartesianGrid stroke="#272B33" strokeDasharray="3 3" vertical={false} />
                    <XAxis dataKey="name" stroke="#8B929E" fontSize={10} />
                    <YAxis stroke="#8B929E" fontSize={10} allowDecimals={false} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#121417',
                        borderColor: '#272B33',
                        borderRadius: '6px',
                        fontSize: '11px',
                      }}
                    />
                    <Bar dataKey="value" name="Detections" fill="#E5854B" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="rounded-md border border-[#272B33] bg-[#121417] p-4">
              <h2 className="mb-3 text-xs font-semibold uppercase tracking-wider text-[#ECEFF4]">
                Most Monitored Locations
              </h2>
              <div className="h-56">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data.monitored_locations} layout="vertical" margin={{ left: 20 }}>
                    <CartesianGrid stroke="#272B33" strokeDasharray="3 3" horizontal={false} />
                    <XAxis type="number" stroke="#8B929E" fontSize={10} allowDecimals={false} />
                    <YAxis type="category" dataKey="location" stroke="#8B929E" fontSize={10} width={135} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#121417',
                        borderColor: '#272B33',
                        borderRadius: '6px',
                        fontSize: '11px',
                      }}
                    />
                    <Bar dataKey="count" name="Events" fill="#38B583" radius={[0, 4, 4, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="rounded-md border border-[#272B33] bg-[#121417] p-4">
              <h2 className="mb-3 text-xs font-semibold uppercase tracking-wider text-[#ECEFF4]">
                Alert Severity Distribution
              </h2>
              <div className="h-56">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data.alert_severity_distribution}>
                    <CartesianGrid stroke="#272B33" strokeDasharray="3 3" vertical={false} />
                    <XAxis dataKey="name" stroke="#8B929E" fontSize={10} />
                    <YAxis stroke="#8B929E" fontSize={10} allowDecimals={false} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#121417',
                        borderColor: '#272B33',
                        borderRadius: '6px',
                        fontSize: '11px',
                      }}
                    />
                    <Bar dataKey="value" name="Alerts" fill="#E05252" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>
        </>
      )}

      {testReport && testReport.total > 0 && (
        <div className="rounded-md border border-[#272B33] bg-[#121417] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#272B33] pb-2.5">
            <div>
              <h2 className="text-xs font-semibold uppercase tracking-wider text-[#ECEFF4]">
                Automated Test Suite Verification
              </h2>
              <p className="text-[11px] text-[#8B929E]">
                {testReport.passed}/{testReport.total} passing
                {testReport.run_at ? ` · Last run: ${testReport.run_at}` : ''}
              </p>
            </div>
            <span className="rounded border border-[#38B583]/40 bg-[#38B583]/10 px-2 py-0.5 font-mono text-[11px] text-[#38B583]">
              {testReport.passed}/{testReport.total} PASSED
            </span>
          </div>
          <div className="grid grid-cols-1 gap-1.5 md:grid-cols-2">
            {testReport.tests.map((t) => (
              <div
                key={t.name}
                className="flex items-center justify-between rounded border border-[#272B33] bg-[#0B0C0E] px-3 py-2 text-xs"
              >
                <span className="flex items-center gap-2 font-mono text-[11px] text-[#ECEFF4] truncate">
                  {t.outcome === 'passed' ? (
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#38B583]" />
                  ) : (
                    <XCircle className="h-3.5 w-3.5 shrink-0 text-[#E05252]" />
                  )}
                  {t.name}
                </span>
                <span className="font-mono text-[10px] text-[#8B929E]">{t.duration_ms} ms</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </motion.div>
  );
};
