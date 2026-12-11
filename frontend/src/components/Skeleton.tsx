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

export const PageSkeleton: React.FC = () => (
  <div className="space-y-5">
    <div className="flex items-center justify-between border-b border-[#272B33] pb-4">
      <div className="space-y-2">
        <div className="h-3 w-28 animate-pulse rounded bg-[#1A1D22]" />
        <div className="h-6 w-56 animate-pulse rounded bg-[#121417]" />
      </div>
      <div className="h-8 w-36 animate-pulse rounded bg-[#121417]" />
    </div>
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
      {Array.from({ length: 5 }).map((_, i) => (
        <CardSkeleton key={i} className="h-24" />
      ))}
    </div>
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
      <CardSkeleton className="h-80 lg:col-span-8" />
      <CardSkeleton className="h-80 lg:col-span-4" />
    </div>
  </div>
);
