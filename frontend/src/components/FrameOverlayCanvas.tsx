import React, { useState } from 'react';
import type { Detection } from '../types';

interface Props {
  imageUrl: string;
  alt: string;
  detections?: Detection[];
  showBoxes?: boolean;
  className?: string;
}

export const FrameOverlayCanvas: React.FC<Props> = ({
  imageUrl,
  alt,
  detections = [],
  showBoxes = true,
  className = '',
}) => {
  const [dims, setDims] = useState<{ w: number; h: number }>({ w: 640, h: 360 });

  return (
    <div className={`relative overflow-hidden rounded-md border border-[#272B33] bg-[#08090B] ${className}`}>
      <img
        src={imageUrl}
        alt={alt}
        className="block h-full w-full object-cover"
        onLoad={(e) => {
          const img = e.currentTarget;
          if (img.naturalWidth && img.naturalHeight) {
            setDims({ w: img.naturalWidth, h: img.naturalHeight });
          }
        }}
      />
      {showBoxes &&
        detections.map((det) => {
          const { x1, y1, x2, y2 } = det.bounding_box;
          const left = `${(x1 / dims.w) * 100}%`;
          const top = `${(y1 / dims.h) * 100}%`;
          const width = `${((x2 - x1) / dims.w) * 100}%`;
          const height = `${((y2 - y1) / dims.h) * 100}%`;
          const isPerson = det.object_type === 'person';
          const isVehicle = ['truck', 'car', 'bus', 'motorcycle', 'bicycle'].includes(det.object_type);
          const borderColor = isPerson ? '#E5854B' : isVehicle ? '#38B583' : '#7CA7D9';

          return (
            <div
              key={det.id}
              style={{ left, top, width, height, borderColor }}
              className="pointer-events-none absolute border-2"
            >
              <span
                style={{ backgroundColor: borderColor }}
                className="absolute -top-5 left-0 whitespace-nowrap rounded-sm px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#0B0C0E]"
              >
                {det.object_type} {det.tracking_id ? `· ${det.tracking_id}` : ''} ({Math.round(det.confidence * 100)}%)
              </span>
            </div>
          );
        })}
    </div>
  );
};
