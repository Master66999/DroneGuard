import React, { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { Upload, Cpu, Film, MapPin, Clock, Sparkles, Maximize2 } from 'lucide-react';
import { api } from '../services/api';
import type { VideoFrame, VideoRecord } from '../types';
import { FrameOverlayCanvas } from '../components/FrameOverlayCanvas';
import { FrameDetailModal } from '../components/FrameDetailModal';
import { useToast } from '../components/Toast';

export const VideoIntelligencePage: React.FC = () => {
  const { pushToast } = useToast();
  const [videos, setVideos] = useState<VideoRecord[]>([]);
  const [selectedVideoId, setSelectedVideoId] = useState<string>('');
  const [frames, setFrames] = useState<VideoFrame[]>([]);
  const [pinnedFrame, setPinnedFrame] = useState<VideoFrame | null>(null);
  const [location, setLocation] = useState('Main Gate');
  const [restrictedHourSim, setRestrictedHourSim] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [modalFrameId, setModalFrameId] = useState<number | null>(null);

  const loadData = async (vidId?: string) => {
    try {
      const vids = await api.getVideos();
      setVideos(vids);
      const targetId = vidId || selectedVideoId || vids[0]?.id || '';
      setSelectedVideoId(targetId);
      const frs = await api.getVideoFrames(targetId || undefined);
      setFrames(frs);
      setPinnedFrame(frs[0] || null);
    } catch (err: any) {
      pushToast('error', err.message);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const selectedVideo = videos.find((v) => v.id === selectedVideoId) || null;

  const handleVideoSwitch = async (id: string) => {
    setSelectedVideoId(id);
    try {
      const frs = await api.getVideoFrames(id);
      setFrames(frs);
      setPinnedFrame(frs[0] || null);
    } catch (err: any) {
      pushToast('error', err.message);
    }
  };

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    try {
      const rec = await api.uploadVideo(file);
      pushToast('success', `Uploaded ${rec.filename}. Click Process Video to extract frames.`);
      await loadData(rec.id);
    } catch (err: any) {
      pushToast('error', err.message);
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  };

  const handleProcess = async () => {
    if (!selectedVideoId) return;
    setProcessing(true);
    try {
      const res = await api.processVideo({
        video_id: selectedVideoId,
        location,
        interval_sec: 1.5,
        simulate_restricted_hour: restrictedHourSim,
      });
      pushToast(
        'success',
        `Processed ${res.frames_processed} frames (${res.events_created} events, ${res.alerts_generated} alerts).`
      );
      const vids = await api.getVideos();
      setVideos(vids);
      setFrames(res.frames);
      setPinnedFrame(res.frames[0] || null);
    } catch (err: any) {
      pushToast('error', err.message);
    } finally {
      setProcessing(false);
    }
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
            Optical Analysis Lab
          </span>
          <h1 className="mt-1 text-xl font-semibold tracking-tight text-[#ECEFF4]">Video Intelligence</h1>
          <p className="text-xs text-[#8B929E]">
            Extract frames with OpenCV, run YOLOv8 + CV object tracking, and index contextual descriptions.
          </p>
        </div>

        <label className="inline-flex cursor-pointer items-center gap-2 rounded border border-[#272B33] bg-[#121417] px-3.5 py-2 text-xs font-medium text-[#ECEFF4] hover:border-[#E5854B]/60">
          <Upload className="h-3.5 w-3.5 text-[#E5854B]" />
          {uploading ? 'Uploading...' : 'Upload Video (.mp4)'}
          <input type="file" accept="video/*" onChange={handleUpload} className="hidden" disabled={uploading} />
        </label>
      </div>

      {/* Unified Processing Ribbon */}
      <div className="flex flex-wrap items-end gap-3 rounded-md border border-[#272B33] bg-[#121417] p-4">
        <div className="flex-1 min-w-[220px]">
          <label className="mb-1 block font-mono text-[10px] uppercase text-[#8B929E]">Video Source</label>
          <select
            value={selectedVideoId}
            onChange={(e) => handleVideoSwitch(e.target.value)}
            className="w-full rounded border border-[#272B33] bg-[#0B0C0E] px-3 py-1.5 text-xs text-[#ECEFF4] focus:border-[#E5854B] focus:outline-none"
          >
            {videos.map((v) => (
              <option key={v.id} value={v.id}>
                {v.title} ({v.status})
              </option>
            ))}
          </select>
        </div>

        <div className="w-48">
          <label className="mb-1 block font-mono text-[10px] uppercase text-[#8B929E]">Zone Tag</label>
          <select
            value={location}
            onChange={(e) => setLocation(e.target.value)}
            className="w-full rounded border border-[#272B33] bg-[#0B0C0E] px-3 py-1.5 text-xs text-[#ECEFF4] focus:border-[#E5854B] focus:outline-none"
          >
            <option value="Main Gate">Main Gate</option>
            <option value="Parking Area">Parking Area</option>
            <option value="Loading Zone">Loading Zone</option>
            <option value="Restricted Storage Area">Restricted Storage Area</option>
          </select>
        </div>

        <label className="flex items-center gap-2 pb-1.5 text-xs text-[#8B929E] cursor-pointer">
          <input
            type="checkbox"
            checked={restrictedHourSim}
            onChange={(e) => setRestrictedHourSim(e.target.checked)}
            className="accent-[#E5854B]"
          />
          Restricted Hours (23:55)
        </label>

        <button
          onClick={handleProcess}
          disabled={processing || !selectedVideoId}
          className="inline-flex items-center gap-2 rounded bg-[#E5854B] px-4 py-1.5 text-xs font-semibold text-[#0B0C0E] hover:bg-[#E5854B]/90 disabled:opacity-50"
        >
          <Cpu className="h-3.5 w-3.5" />
          {processing ? 'Processing...' : 'Process Video'}
        </button>
      </div>

      {/* Studio Split: Contact Sheet (7 cols) + Pinned Frame Inspector (5 cols) */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <div className="lg:col-span-7 space-y-3">
          {selectedVideo && (
            <div className="rounded-md border border-[#272B33] bg-[#121417] p-3.5 text-xs space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-semibold text-[#ECEFF4]">
                  <Sparkles className="h-3.5 w-3.5 text-[#38B583]" /> Video Summary
                </span>
                <span className="font-mono text-[10px] text-[#8B929E]">
                  {selectedVideo.detector_backend} · {frames.length} frames
                </span>
              </div>
              <p className="text-[#ECEFF4]/90 leading-relaxed">
                {selectedVideo.summary || 'Click Process Video to extract frames and generate summary.'}
              </p>
            </div>
          )}

          {frames.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-md border border-dashed border-[#272B33] bg-[#121417] py-14 text-center">
              <Film className="h-7 w-7 text-[#5C6370]" />
              <div className="mt-2 text-xs font-medium text-[#ECEFF4]">No extracted frames</div>
              <p className="mt-1 text-[11px] text-[#8B929E]">Run Process Video to inspect extracted frames.</p>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {frames.map((frame) => {
                const isPinned = pinnedFrame?.id === frame.id;
                return (
                  <div
                    key={frame.id}
                    onClick={() => setPinnedFrame(frame)}
                    className={`cursor-pointer rounded-md border p-2.5 transition-colors ${
                      isPinned
                        ? 'border-[#E5854B] bg-[#1A1D22]'
                        : 'border-[#272B33] bg-[#121417] hover:border-[#5C6370]'
                    }`}
                  >
                    <FrameOverlayCanvas
                      imageUrl={frame.image_url}
                      alt={`Frame ${frame.id}`}
                      detections={frame.detections}
                      showBoxes={true}
                      className="aspect-video w-full"
                    />
                    <div className="mt-2 flex items-center justify-between font-mono text-[10px] text-[#8B929E]">
                      <span className="text-[#E5854B]">FRAME #{frame.id}</span>
                      <span>{new Date(frame.timestamp).toLocaleTimeString()}</span>
                    </div>
                    <p className="mt-1 line-clamp-2 text-xs text-[#ECEFF4]">{frame.description}</p>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Right Sticky Frame Inspector */}
        <div className="lg:col-span-5">
          <div className="sticky top-28 rounded-md border border-[#272B33] bg-[#121417] p-4 space-y-4">
            <div className="flex items-center justify-between border-b border-[#272B33] pb-2.5">
              <div>
                <h2 className="text-xs font-semibold uppercase tracking-wider text-[#ECEFF4]">
                  Frame Inspector {pinnedFrame ? `#${pinnedFrame.id}` : ''}
                </h2>
                <p className="text-[11px] text-[#8B929E]">Select any frame from the contact sheet</p>
              </div>
              {pinnedFrame && (
                <button
                  onClick={() => setModalFrameId(pinnedFrame.id)}
                  className="inline-flex items-center gap-1 rounded border border-[#272B33] bg-[#1A1D22] px-2 py-1 font-mono text-[10px] text-[#E5854B] hover:border-[#E5854B]/60"
                >
                  <Maximize2 className="h-3 w-3" /> Expand
                </button>
              )}
            </div>

            {!pinnedFrame ? (
              <div className="py-12 text-center text-xs text-[#8B929E]">No frame selected.</div>
            ) : (
              <div className="space-y-3">
                <FrameOverlayCanvas
                  imageUrl={pinnedFrame.image_url}
                  alt={`Pinned Frame ${pinnedFrame.id}`}
                  detections={pinnedFrame.detections}
                  showBoxes={true}
                  className="aspect-video w-full"
                />

                <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] text-[#8B929E]">
                  <span className="inline-flex items-center gap-1">
                    <MapPin className="h-3 w-3 text-[#E5854B]" /> {pinnedFrame.location}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <Clock className="h-3 w-3" /> {new Date(pinnedFrame.timestamp).toLocaleString()}
                  </span>
                </div>

                <div className="rounded border border-[#272B33] bg-[#0B0C0E] p-3 text-xs text-[#ECEFF4]">
                  {pinnedFrame.description}
                </div>

                <div>
                  <div className="mb-1.5 font-mono text-[10px] uppercase text-[#8B929E]">
                    Tracked Detections ({pinnedFrame.detections.length})
                  </div>
                  {pinnedFrame.detections.length === 0 ? (
                    <p className="text-xs text-[#8B929E]">No objects detected in this frame.</p>
                  ) : (
                    <div className="space-y-1.5">
                      {pinnedFrame.detections.map((d) => (
                        <div
                          key={d.id}
                          className="flex items-center justify-between rounded border border-[#272B33] bg-[#0B0C0E] px-2.5 py-1.5 text-xs"
                        >
                          <span>
                            <span className="font-medium capitalize text-[#ECEFF4]">{d.object_type}</span>
                            {d.bounding_box?.color && d.bounding_box.color !== 'unknown' && (
                              <span className="ml-1.5 text-[#8B929E]">({d.bounding_box.color})</span>
                            )}
                            {d.tracking_id && (
                              <span className="ml-2 font-mono text-[#E5854B]">{d.tracking_id}</span>
                            )}
                          </span>
                          <span className="font-mono text-[#38B583]">{Math.round(d.confidence * 100)}%</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      <FrameDetailModal frameId={modalFrameId} onClose={() => setModalFrameId(null)} />
    </motion.div>
  );
};
