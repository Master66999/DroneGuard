import React, { useEffect, useState } from 'react';
import { X, MapPin, Clock, Cpu, Navigation, Eye } from 'lucide-react';
import { api } from '../services/api';
import type { VideoFrame } from '../types';
import { FrameOverlayCanvas } from './FrameOverlayCanvas';

interface Props {
  frameId: number | null;
  onClose: () => void;
}

export const FrameDetailModal: React.FC<Props> = ({ frameId, onClose }) => {
  const [frame, setFrame] = useState<VideoFrame | null>(null);
  const [loading, setLoading] = useState(false);
  const [showBoxes, setShowBoxes] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!frameId) {
      setFrame(null);
      return;
    }
    setLoading(true);
    setError(null);
    api
      .getFrame(frameId)
      .then(setFrame)
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  }, [frameId]);

  if (!frameId) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
      onClick={onClose}
    >
      <div
        className="max-h-[90vh] w-full max-w-4xl overflow-y-auto rounded-md border border-[#272B33] bg-[#121417] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-[#272B33] px-5 py-3.5">
          <div>
            <h3 className="text-sm font-semibold text-[#ECEFF4]">
              Frame Evidence Dossier {frame ? `#${frame.id}` : ''}
            </h3>
            <p className="text-xs text-[#8B929E]">
              Optical capture, tracked bounding boxes, and linked flight telemetry
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => setShowBoxes((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded border border-[#272B33] bg-[#1A1D22] px-2.5 py-1 text-xs font-medium text-[#ECEFF4] hover:border-[#E5854B]/60"
            >
              <Eye className="h-3.5 w-3.5 text-[#E5854B]" />
              {showBoxes ? 'Hide Boxes' : 'Show Boxes'}
            </button>
            <button
              onClick={onClose}
              className="rounded p-1 text-[#8B929E] hover:bg-[#1A1D22] hover:text-[#ECEFF4]"
              aria-label="Close modal"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="p-5">
          {loading && <div className="h-72 animate-pulse rounded bg-[#1A1D22]" />}
          {error && (
            <div className="rounded border border-[#E05252]/40 bg-[#E05252]/10 p-3 text-xs text-[#E05252]">
              {error}
            </div>
          )}
          {frame && !loading && (
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-5">
              <div className="lg:col-span-3 space-y-3">
                <FrameOverlayCanvas
                  imageUrl={frame.image_url}
                  alt={`Frame ${frame.id}`}
                  detections={frame.detections}
                  showBoxes={showBoxes}
                  className="aspect-video w-full"
                />
                <div className="rounded border border-[#272B33] bg-[#0B0C0E] p-3 text-xs text-[#ECEFF4]">
                  <span className="font-mono text-[11px] uppercase tracking-wider text-[#E5854B]">
                    AI Description:{' '}
                  </span>
                  {frame.description}
                </div>
              </div>

              <div className="lg:col-span-2 space-y-3">
                <div className="rounded border border-[#272B33] bg-[#1A1D22]/60 p-3.5 space-y-2 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="flex items-center gap-1.5 text-[#8B929E]">
                      <MapPin className="h-3.5 w-3.5" /> Zone
                    </span>
                    <span className="font-medium text-[#ECEFF4]">{frame.location}</span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="flex items-center gap-1.5 text-[#8B929E]">
                      <Clock className="h-3.5 w-3.5" /> Timestamp
                    </span>
                    <span className="font-mono text-[#ECEFF4]">
                      {new Date(frame.timestamp).toLocaleString()}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="flex items-center gap-1.5 text-[#8B929E]">
                      <Cpu className="h-3.5 w-3.5" /> Feed Type
                    </span>
                    <span className="text-[#ECEFF4]">
                      {frame.is_simulated ? 'Simulated Scenario' : 'Uploaded Video'}
                    </span>
                  </div>
                </div>

                {frame.telemetry && (
                  <div className="rounded border border-[#272B33] bg-[#1A1D22]/60 p-3.5 space-y-2 text-xs">
                    <div className="flex items-center gap-1.5 font-medium text-[#38B583]">
                      <Navigation className="h-3.5 w-3.5" /> Correlated Telemetry
                    </div>
                    <div className="grid grid-cols-2 gap-2 pt-1 text-[#8B929E]">
                      <div>Alt: <span className="font-mono text-[#ECEFF4]">{frame.telemetry.altitude}m</span></div>
                      <div>Speed: <span className="font-mono text-[#ECEFF4]">{frame.telemetry.speed} m/s</span></div>
                      <div>Battery: <span className="font-mono text-[#ECEFF4]">{frame.telemetry.battery_level}%</span></div>
                      <div>Heading: <span className="font-mono text-[#ECEFF4]">{frame.telemetry.heading}°</span></div>
                    </div>
                  </div>
                )}

                <div className="rounded border border-[#272B33] bg-[#1A1D22]/60 p-3.5">
                  <div className="mb-2 text-xs font-medium text-[#ECEFF4]">
                    Tracked Objects ({frame.detections.length})
                  </div>
                  {frame.detections.length === 0 ? (
                    <p className="text-xs text-[#8B929E]">No objects exceeded threshold.</p>
                  ) : (
                    <div className="space-y-1.5">
                      {frame.detections.map((d) => (
                        <div
                          key={d.id}
                          className="flex items-center justify-between rounded border border-[#272B33] bg-[#0B0C0E] px-2.5 py-1.5 text-xs"
                        >
                          <div>
                            <span className="font-medium capitalize text-[#ECEFF4]">{d.object_type}</span>
                            {d.tracking_id && (
                              <span className="ml-2 font-mono text-[#E5854B]">{d.tracking_id}</span>
                            )}
                          </div>
                          <span className="font-mono text-[#38B583]">{Math.round(d.confidence * 100)}%</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
