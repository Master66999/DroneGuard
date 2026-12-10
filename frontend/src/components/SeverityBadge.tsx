import React from 'react';
import type { AlertStatus, Severity } from '../types';

const SEVERITY_DOT: Record<Severity, string> = {
  critical: 'bg-[#E05252]',
  high: 'bg-[#E5854B]',
  medium: 'bg-[#E6B445]',
  low: 'bg-[#38B583]',
};

const SEVERITY_TEXT: Record<Severity, string> = {
  critical: 'text-[#E05252] border-[#E05252]/40 bg-[#E05252]/10',
  high: 'text-[#E5854B] border-[#E5854B]/40 bg-[#E5854B]/10',
  medium: 'text-[#E6B445] border-[#E6B445]/40 bg-[#E6B445]/10',
  low: 'text-[#38B583] border-[#38B583]/40 bg-[#38B583]/10',
};

const STATUS_TEXT: Record<AlertStatus, string> = {
  open: 'text-[#E05252] border-[#E05252]/35 bg-[#E05252]/10',
  acknowledged: 'text-[#E6B445] border-[#E6B445]/35 bg-[#E6B445]/10',
  resolved: 'text-[#38B583] border-[#38B583]/35 bg-[#38B583]/10',
};

export const SeverityBadge: React.FC<{ severity: string }> = ({ severity }) => {
  const key = (severity?.toLowerCase() || 'low') as Severity;
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded border px-1.5 py-0.5 font-mono text-[10px] font-medium uppercase tracking-wider ${
        SEVERITY_TEXT[key] || SEVERITY_TEXT.low
      }`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${SEVERITY_DOT[key] || SEVERITY_DOT.low}`} />
      {key}
    </span>
  );
};

export const StatusBadge: React.FC<{ status: string }> = ({ status }) => {
  const key = (status?.toLowerCase() || 'open') as AlertStatus;
  return (
    <span
      className={`inline-flex items-center rounded border px-1.5 py-0.5 font-mono text-[10px] font-medium uppercase tracking-wider ${
        STATUS_TEXT[key] || STATUS_TEXT.open
      }`}
    >
      {key}
    </span>
  );
};
