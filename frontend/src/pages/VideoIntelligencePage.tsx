import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import {
  Upload,
  Cpu,
  Film,
  MapPin,
  Clock,
  Sparkles,
  Maximize2,
  Play,
  Pause,
  ChevronLeft,
  ChevronRight,
  Trash2,
  Eye,
  ShieldAlert,
} from 'lucide-react';
import { api } from '../services/api';
import type { SecurityAlert, VideoFrame, VideoRecord, ZoneConfig } from '../types';
import { FrameOverlayCanvas } from '../components/FrameOverlayCanvas';
import { FrameDetailModal } from '../components/FrameDetailModal';
import { SeverityBadge, StatusBadge } from '../components/SeverityBadge';
import { useToast } from '../components/Toast';

export const VideoIntelligencePage: React.FC = () => {
  const { pushToast } = useToast();
  const [videos, setVideos] = useState<VideoRecord[]>([]);
  const [includeLiveArchive, setIncludeLiveArchive] = useState(false);
  const [selectedVideoId, setSelectedVideoId] = useState<string>('');
  const [frames, setFrames] = useState<VideoFrame[]>([]);
  const [videoAlerts, setVideoAlerts] = useState<SecurityAlert[]>([]);
  const [zones, setZones] = useState<ZoneConfig[]>([]);
  const [activeIdx, setActiveIdx] = useState<number>(0);
  const [playerMode, setPlayerMode] = useState<'sequence' | 'video'>('sequence');
  const [isPlaying, setIsPlaying] = useState(false);
  const [showBoxes, setShowBoxes] = useState(true);

  const [location, setLocation] = useState('Main Gate');
  const [intervalSec, setIntervalSec] = useState(1.5);
  const [confidenceThresh, setConfidenceThresh] = useState(0.35);
  const [restrictedHourSim, setRestrictedHourSim] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [loadingFrames, setLoadingFrames] = useState(false);
  const [modalFrameId, setModalFrameId] = useState<number | null>(null);

  const syncAlertsForFrames = async (frs: VideoFrame[]) => {
    try {
      const allAlerts = await api.getAlerts();
      const frameIdSet = new Set(frs.map((f) => f.id));
      const matched = allAlerts.filter((a) => {
        if (a.frame_id && frameIdSet.has(a.frame_id)) return true;
        const evIds = (a.evidence_json as { frame_ids?: number[] } | undefined)?.frame_ids;
        return Array.isArray(evIds) && evIds.some((id) => frameIdSet.has(id));
      });
      setVideoAlerts(matched);
    } catch {
      // keep existing alerts on transient failure
    }
  };

  const loadData = async (preferredId?: string, includeLive = includeLiveArchive) => {
    try {
      const [vids, settings] = await Promise.all([
        api.getVideos(includeLive),
        api.getSettings().catch(() => null),
      ]);
      if (settings?.zones_json?.length) setZones(settings.zones_json);
      setVideos(vids);
      const exists = vids.some((v) => v.id === (preferredId || selectedVideoId));
      const targetId = exists
        ? preferredId || selectedVideoId
        : vids.find((v) => v.id !== 'live-camera-stream')?.id || vids[0]?.id || '';
      setSelectedVideoId(targetId);

      if (targetId) {
        setLoadingFrames(true);
        const frs = await api.getVideoFrames(targetId, { order: 'asc', limit: 200 });
        setFrames(frs);
        setActiveIdx(0);
        void syncAlertsForFrames(frs);
      } else {
        setFrames([]);
        setVideoAlerts([]);
      }
    } catch (err: any) {
      pushToast('error', err.message || 'Failed to load videos');
    } finally {
      setLoadingFrames(false);
    }
  };

  useEffect(() => {
    loadData(undefined, includeLiveArchive);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [includeLiveArchive]);

  useEffect(() => {
    if (!isPlaying || frames.length <= 1) return;
    const timer = window.setInterval(() => {
      setActiveIdx((prev) => (prev + 1) % frames.length);
    }, 950);
    return () => window.clearInterval(timer);
  }, [isPlaying, frames.length]);

  const selectedVideo = videos.find((v) => v.id === selectedVideoId) || null;
  const pinnedFrame = frames[activeIdx] || frames[0] || null;
  const isLiveArchive = selectedVideoId === 'live-camera-stream';

  const objectCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    frames.forEach((f) =>
      f.detections.forEach((d) => {
        counts[d.object_type] = (counts[d.object_type] || 0) + 1;
      })
    );
    return Object.entries(counts).sort((a, b) => b[1] - a[1]);
  }, [frames]);

  const handleVideoSwitch = async (id: string) => {
    setIsPlaying(false);
    setSelectedVideoId(id);
    setLoadingFrames(true);
    try {
      const frs = await api.getVideoFrames(id, { order: 'asc', limit: 200 });
      setFrames(frs);
      setActiveIdx(0);
      void syncAlertsForFrames(frs);
      if (id === 'live-camera-stream') setPlayerMode('sequence');
    } catch (err: any) {
      pushToast('error', err.message || 'Failed to load frames');
    } finally {
      setLoadingFrames(false);
    }
  };

  const runAnalysis = async (videoId: string) => {
    if (!videoId || videoId === 'live-camera-stream') return;
    setIsPlaying(false);
    setProcessing(true);
    try {
      const res = await api.processVideo({
        video_id: videoId,
        location,
        interval_sec: intervalSec,
        confidence_threshold: confidenceThresh,
        simulate_restricted_hour: restrictedHourSim,
      });
      pushToast(
        'success',
        `Analyzed ${res.frames_processed} frames (${res.events_created} events, ${res.alerts_generated} alerts).`
      );
      const vids = await api.getVideos(includeLiveArchive);
      setVideos(vids);
      const ordered = [...res.frames].sort((a, b) => a.frame_number - b.frame_number);
      setFrames(ordered);
      setActiveIdx(0);
      if (Array.isArray(res.alerts)) {
        setVideoAlerts(res.alerts);
      } else {
        void syncAlertsForFrames(ordered);
      }
      window.dispatchEvent(new CustomEvent('droneguard:alerts-updated'));
    } catch (err: any) {
      pushToast('error', err.message || 'Video processing failed');
    } finally {
      setProcessing(false);
    }
  };

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    try {
      const rec = await api.uploadVideo(file);
      pushToast('success', `Uploaded ${rec.filename}. Extracting frames & running YOLOv8...`);
      await loadData(rec.id, includeLiveArchive);
      await runAnalysis(rec.id);
    } catch (err: any) {
      pushToast('error', err.message || 'Upload failed');
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  };

  const handleDeleteVideo = async () => {
    if (!selectedVideo || selectedVideo.id.startsWith('demo-') || isLiveArchive) return;
    try {
      await api.deleteVideo(selectedVideo.id);
      pushToast('info', `Deleted ${selectedVideo.filename}.`);
      setSelectedVideoId('');
      await loadData(undefined, includeLiveArchive);
    } catch (err: any) {
      pushToast('error', err.message || 'Could not delete video');
    }
  };

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.18 }}
      className="space-y-5"
    >
      {/* Header */}
      <div className="flex flex-col gap-3 border-b border-[#272B33] pb-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <span className="font-mono text-[11px] uppercase tracking-widest text-[#E5854B]">
            Optical Analysis Lab
          </span>
          <h1 className="mt-1 text-xl font-semibold tracking-tight text-[#ECEFF4]">
            Video Intelligence
          </h1>
          <p className="text-xs text-[#8B929E]">
            Upload recorded feeds or select demo clips to extract frames with OpenCV, run YOLOv8 +
            tracking, and inspect indexed detections.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-1.5 rounded border border-[#272B33] bg-[#121417] px-2.5 py-2 text-[11px] text-[#8B929E] cursor-pointer">
            <input
              type="checkbox"
              checked={includeLiveArchive}
              onChange={(e) => setIncludeLiveArchive(e.target.checked)}
              className="accent-[#E5854B]"
            />
            Show Live Captures
          </label>

          <label className="inline-flex cursor-pointer items-center gap-2 rounded bg-[#E5854B] px-3.5 py-2 text-xs font-semibold text-[#0B0C0E] hover:bg-[#ea9662]">
            <Upload className="h-3.5 w-3.5" />
            {uploading ? 'Uploading...' : 'Upload & Analyze Video'}
            <input
              type="file"
              accept="video/*"
              onChange={handleUpload}
              className="hidden"
              disabled={uploading || processing}
            />
          </label>
        </div>
      </div>

      {/* Unified Processing Controls */}
      <div className="flex flex-wrap items-end gap-3 rounded-md border border-[#272B33] bg-[#121417] p-4">
        <div className="flex-1 min-w-[220px]">
          <label className="mb-1 block font-mono text-[10px] uppercase text-[#8B929E]">
            Video Source
          </label>
          <select
            value={selectedVideoId}
            onChange={(e) => handleVideoSwitch(e.target.value)}
            className="w-full rounded border border-[#272B33] bg-[#0B0C0E] px-3 py-1.5 text-xs text-[#ECEFF4] focus:border-[#E5854B] focus:outline-none"
          >
            {videos.length === 0 && <option value="">No videos found</option>}
            {videos.map((v) => (
              <option key={v.id} value={v.id}>
                {v.title} ({v.id === 'live-camera-stream' ? 'live archive' : v.status})
              </option>
            ))}
          </select>
        </div>

        <div className="w-44">
          <label className="mb-1 block font-mono text-[10px] uppercase text-[#8B929E]">
            Zone Tag
          </label>
          <select
            value={location}
            onChange={(e) => setLocation(e.target.value)}
            className="w-full rounded border border-[#272B33] bg-[#0B0C0E] px-3 py-1.5 text-xs text-[#ECEFF4] focus:border-[#E5854B] focus:outline-none"
          >
            {(zones.length > 0
              ? zones
              : [
                  { name: 'Main Gate', restricted: true },
                  { name: 'Parking Area', restricted: false },
                  { name: 'Loading Zone', restricted: false },
                  { name: 'Restricted Storage Area', restricted: true },
                ]
            ).map((z) => (
              <option key={z.name} value={z.name}>
                {z.name}
                {z.restricted ? ' (Restricted)' : ''}
              </option>
            ))}
          </select>
        </div>

        <div className="w-28">
          <label className="mb-1 block font-mono text-[10px] uppercase text-[#8B929E]">
            Interval
          </label>
          <select
            value={intervalSec}
            onChange={(e) => setIntervalSec(Number(e.target.value))}
            className="w-full rounded border border-[#272B33] bg-[#0B0C0E] px-2.5 py-1.5 font-mono text-xs text-[#ECEFF4] focus:border-[#E5854B] focus:outline-none"
          >
            <option value={0.5}>0.5s</option>
            <option value={1.0}>1.0s</option>
            <option value={1.5}>1.5s</option>
            <option value={2.0}>2.0s</option>
          </select>
        </div>

        <div className="w-36">
          <label className="mb-1 block font-mono text-[10px] uppercase text-[#8B929E]">
            Min Conf ({Math.round(confidenceThresh * 100)}%)
          </label>
          <input
            type="range"
            min={0.2}
            max={0.75}
            step={0.05}
            value={confidenceThresh}
            onChange={(e) => setConfidenceThresh(Number(e.target.value))}
            className="w-full accent-[#E5854B]"
          />
        </div>

        <label className="flex items-center gap-2 pb-1.5 text-xs text-[#8B929E] cursor-pointer">
          <input
            type="checkbox"
            checked={restrictedHourSim}
            onChange={(e) => setRestrictedHourSim(e.target.checked)}
            className="accent-[#E5854B]"
          />
          Night Mode (23:55)
        </label>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => runAnalysis(selectedVideoId)}
            disabled={processing || !selectedVideoId || isLiveArchive}
            title={
              isLiveArchive
                ? 'Live captures are already indexed frame-by-frame'
                : 'Extract frames and run YOLOv8 detection'
            }
            className="inline-flex items-center gap-2 rounded bg-[#38B583] px-4 py-1.5 text-xs font-semibold text-[#0B0C0E] hover:bg-[#38B583]/90 disabled:opacity-50"
          >
            <Cpu className="h-3.5 w-3.5" />
            {processing ? 'Processing...' : isLiveArchive ? 'Indexed Live' : 'Process Video'}
          </button>

          {selectedVideo && !selectedVideo.id.startsWith('demo-') && !isLiveArchive && (
            <button
              type="button"
              onClick={handleDeleteVideo}
              className="rounded border border-[#272B33] bg-[#0B0C0E] p-1.5 text-[#E05252] hover:border-[#E05252]/60"
              title="Delete uploaded video"
            >
              <Trash2 className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      {/* Studio Split: Video Summary + Contact Sheet (7 cols) + Sequence/Frame Inspector (5 cols) */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <div className="lg:col-span-7 space-y-3">
          {selectedVideo && (
            <div className="rounded-md border border-[#272B33] bg-[#121417] p-4 text-xs space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-semibold text-[#ECEFF4]">
                  <Sparkles className="h-3.5 w-3.5 text-[#38B583]" /> Video Intelligence Summary
                </span>
                <span className="font-mono text-[10px] text-[#8B929E]">
                  {selectedVideo.detector_backend} · {frames.length} indexed frames
                </span>
              </div>
              <p className="text-[#ECEFF4]/90 leading-relaxed">
                {selectedVideo.summary ||
                  (isLiveArchive
                    ? 'Live webcam/RTSP frames indexed automatically via YOLOv8n.'
                    : 'Click Process Video to extract frames and generate summary.')}
              </p>
              {objectCounts.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {objectCounts.map(([cls, cnt]) => (
                    <span
                      key={cls}
                      className="rounded border border-[#272B33] bg-[#0B0C0E] px-2 py-0.5 font-mono text-[10px] text-[#ECEFF4]"
                    >
                      {cls}: <span className="text-[#E5854B]">{cnt}</span>
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}

          {videoAlerts.length > 0 && (
            <div className="rounded-md border border-[#E05252]/40 bg-[#E05252]/5 p-4 text-xs space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-semibold text-[#ECEFF4]">
                  <ShieldAlert className="h-4 w-4 text-[#E05252]" />
                  Triggered Security Alerts ({videoAlerts.length})
                </span>
                <Link to="/alerts" className="font-mono text-[11px] text-[#E5854B] hover:underline">
                  Open Incidents
                </Link>
              </div>
              <div className="space-y-2">
                {videoAlerts.slice(0, 6).map((alert) => (
                  <div
                    key={alert.id}
                    onClick={() => {
                      const targetId =
                        alert.frame_id ||
                        (alert.evidence_json as { frame_ids?: number[] } | undefined)?.frame_ids?.[0];
                      if (targetId) {
                        const foundIdx = frames.findIndex((f) => f.id === targetId);
                        if (foundIdx >= 0) {
                          setIsPlaying(false);
                          setActiveIdx(foundIdx);
                        }
                      }
                    }}
                    className="cursor-pointer rounded border border-[#272B33] bg-[#121417] p-2.5 hover:border-[#E5854B]/60 space-y-1"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-medium text-[#ECEFF4]">{alert.title}</span>
                      <div className="flex items-center gap-1.5">
                        <SeverityBadge severity={alert.severity} />
                        <StatusBadge status={alert.status} />
                      </div>
                    </div>
                    <p className="text-[11px] text-[#8B929E]">{alert.reason}</p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {loadingFrames ? (
            <div className="rounded-md border border-[#272B33] bg-[#121417] p-12 text-center text-xs text-[#8B929E]">
              Loading extracted frames...
            </div>
          ) : frames.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-md border border-dashed border-[#272B33] bg-[#121417] py-14 text-center">
              <Film className="h-7 w-7 text-[#5C6370]" />
              <div className="mt-2 text-xs font-medium text-[#ECEFF4]">No extracted frames</div>
              <p className="mt-1 text-[11px] text-[#8B929E]">
                Click Process Video to extract frames and run object tracking.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {frames.map((frame, idx) => {
                const isPinned = pinnedFrame?.id === frame.id;
                return (
                  <div
                    key={frame.id}
                    onClick={() => {
                      setIsPlaying(false);
                      setActiveIdx(idx);
                    }}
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
                      showBoxes={showBoxes}
                      className="aspect-video w-full"
                    />
                    <div className="mt-2 flex items-center justify-between font-mono text-[10px] text-[#8B929E]">
                      <span className="text-[#E5854B]">FRAME #{frame.frame_number} (ID {frame.id})</span>
                      <span>{new Date(frame.timestamp).toLocaleTimeString()}</span>
                    </div>
                    <p className="mt-1 line-clamp-2 text-xs text-[#ECEFF4]">{frame.description}</p>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Right Sticky Playback & Frame Inspector */}
        <div className="lg:col-span-5">
          <div className="sticky top-28 rounded-md border border-[#272B33] bg-[#121417] p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#272B33] pb-2.5">
              <div>
                <h2 className="text-xs font-semibold uppercase tracking-wider text-[#ECEFF4]">
                  {playerMode === 'video' ? 'Source Clip Player' : `Frame Inspector ${pinnedFrame ? `#${pinnedFrame.id}` : ''}`}
                </h2>
                <p className="text-[11px] text-[#8B929E]">
                  {playerMode === 'video'
                    ? 'Original uploaded video playback'
                    : 'Play analyzed sequence or inspect individual detections'}
                </p>
              </div>
              <div className="flex items-center gap-1.5">
                {!isLiveArchive && selectedVideoId && (
                  <div className="inline-flex rounded border border-[#272B33] bg-[#0B0C0E] p-0.5 font-mono text-[10px]">
                    <button
                      type="button"
                      onClick={() => setPlayerMode('sequence')}
                      className={`rounded-sm px-2 py-0.5 ${
                        playerMode === 'sequence' ? 'bg-[#1A1D22] text-[#E5854B]' : 'text-[#8B929E]'
                      }`}
                    >
                      Frames
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setIsPlaying(false);
                        setPlayerMode('video');
                      }}
                      className={`rounded-sm px-2 py-0.5 ${
                        playerMode === 'video' ? 'bg-[#1A1D22] text-[#E5854B]' : 'text-[#8B929E]'
                      }`}
                    >
                      Video
                    </button>
                  </div>
                )}

                {pinnedFrame && playerMode === 'sequence' && (
                  <button
                    type="button"
                    onClick={() => setModalFrameId(pinnedFrame.id)}
                    className="inline-flex items-center gap-1 rounded border border-[#272B33] bg-[#1A1D22] px-2 py-1 font-mono text-[10px] text-[#E5854B] hover:border-[#E5854B]/60"
                  >
                    <Maximize2 className="h-3 w-3" /> Expand
                  </button>
                )}
              </div>
            </div>

            {playerMode === 'video' && selectedVideoId ? (
              <div className="space-y-2">
                <video
                  key={selectedVideoId}
                  src={`/api/videos/${encodeURIComponent(selectedVideoId)}/stream`}
                  controls
                  className="aspect-video w-full rounded-md border border-[#272B33] bg-[#08090B]"
                />
                <p className="text-[11px] text-[#8B929E]">
                  Note: If a synthetic OpenCV demo clip uses `mp4v` encoding, switch to the{' '}
                  <button
                    type="button"
                    onClick={() => setPlayerMode('sequence')}
                    className="text-[#E5854B] underline"
                  >
                    Frames
                  </button>{' '}
                  player for guaranteed browser playback with live detection boxes.
                </p>
              </div>
            ) : !pinnedFrame ? (
              <div className="py-12 text-center text-xs text-[#8B929E]">No frame selected.</div>
            ) : (
              <div className="space-y-3">
                <FrameOverlayCanvas
                  imageUrl={pinnedFrame.image_url}
                  alt={`Pinned Frame ${pinnedFrame.id}`}
                  detections={pinnedFrame.detections}
                  showBoxes={showBoxes}
                  className="aspect-video w-full"
                />

                {/* Sequence Player Controls */}
                <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-[#272B33] bg-[#0B0C0E] px-2.5 py-2">
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        setIsPlaying(false);
                        setActiveIdx((i) => Math.max(0, i - 1));
                      }}
                      disabled={activeIdx === 0}
                      className="rounded border border-[#272B33] bg-[#121417] p-1 text-[#ECEFF4] disabled:opacity-40"
                      aria-label="Previous frame"
                    >
                      <ChevronLeft className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setIsPlaying((p) => !p)}
                      disabled={frames.length <= 1}
                      className="inline-flex items-center gap-1 rounded bg-[#E5854B] px-2.5 py-1 font-mono text-[10px] font-semibold text-[#0B0C0E] disabled:opacity-40"
                    >
                      {isPlaying ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
                      {isPlaying ? 'Pause' : 'Play'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setIsPlaying(false);
                        setActiveIdx((i) => Math.min(frames.length - 1, i + 1));
                      }}
                      disabled={activeIdx >= frames.length - 1}
                      className="rounded border border-[#272B33] bg-[#121417] p-1 text-[#ECEFF4] disabled:opacity-40"
                      aria-label="Next frame"
                    >
                      <ChevronRight className="h-3.5 w-3.5" />
                    </button>
                    <span className="ml-1.5 font-mono text-[10px] text-[#8B929E]">
                      {activeIdx + 1}/{frames.length}
                    </span>
                  </div>

                  <button
                    type="button"
                    onClick={() => setShowBoxes((v) => !v)}
                    className="inline-flex items-center gap-1 rounded border border-[#272B33] bg-[#121417] px-2 py-1 font-mono text-[10px] text-[#ECEFF4]"
                  >
                    <Eye className="h-3 w-3 text-[#E5854B]" />
                    {showBoxes ? 'Boxes On' : 'Boxes Off'}
                  </button>
                </div>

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
                    <div className="space-y-1.5 max-h-48 overflow-y-auto">
                      {pinnedFrame.detections.map((d) => (
                        <div
                          key={d.id}
                          className="flex items-center justify-between rounded border border-[#272B33] bg-[#0B0C0E] px-2.5 py-1.5 text-xs"
                        >
                          <span>
                            <span className="font-medium capitalize text-[#ECEFF4]">
                              {d.object_type}
                            </span>
                            {d.bounding_box?.color && d.bounding_box.color !== 'unknown' && (
                              <span className="ml-1.5 text-[#8B929E]">({d.bounding_box.color})</span>
                            )}
                            {d.tracking_id && (
                              <span className="ml-2 font-mono text-[#E5854B]">{d.tracking_id}</span>
                            )}
                          </span>
                          <span className="font-mono text-[#38B583]">
                            {Math.round(d.confidence * 100)}%
                          </span>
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
