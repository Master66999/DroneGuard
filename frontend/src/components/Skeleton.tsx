import React from 'react';

export const CardSkeleton: React.FC<{ className?: string }> = ({ className = 'h-24' }) => (
  <div className={`animate-pulse rounded-md border border-[#272B33] bg-[#121417] p-4 ${className}`}>
    <div className="h-3 w-24 rounded bg-[#1A1D22]" />
    <div className="mt-4 h-6 w-16 rounded bg-[#1A1D22]" />
  </div>
);

export const TableSkeleton: React.FC<{ rows?: number }> = ({ rows = 5 }) => (
  <div className="space-y-2 rounded-md border border-[#272B33] bg-[#121417] p-4">
    {Array.from({ length: rows }).map((_, i) => (
      <div key={i} className="h-9 animate-pulse rounded bg-[#1A1D22]" />
    ))}
  </div>
);
