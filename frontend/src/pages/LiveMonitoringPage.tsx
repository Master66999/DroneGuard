import React, { useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import {
  Play,
  Pause,
  Square,
  ChevronLeft,
  ChevronRight,
  Eye,
  Compass,
  Radio,
  Camera,
  Link2,
  AlertTriangle,
} from 'lucide-react';
import { api } from '../services/api';
import type { Detection, DroneStatus, VideoFrame } from '../types';
import { FrameOverlayCanvas } from '../components/FrameOverlayCanvas';
import { SeverityBadge } from '../components/SeverityBadge';
import { useToast } from '../components/Toast';

type FeedSource = 'simulated' | 'webcam' | 'rtsp';
type ClassFilter = 'all' | 'person' | 'vehicle' | 'other';

const VEHICLE_CLASSES = new Set(['truck', 'car', 'bus', 'motorcycle', 'bicycle']);

export const LiveMonitoringPage: React.FC = () => {
  const { pushToast } = useToast();
  const [feedSource, setFeedSource] = useState<FeedSource>('simulated');
  const [monStatus, setMonStatus] = useState<'running' | 'paused' | 'stopped'>('stopped');
  const [speed, setSpeed] = useState(1.0);
  const [drone, setDrone] = useState<DroneStatus | null>(null);
  const [frames, setFrames] = useState<VideoFrame[]>([]);
  const [activeIdx, setActiveIdx] = useState(0);
  const [localPlaying, setLocalPlaying] = useState(false);
  const [showBoxes, setShowBoxes] = useState(true);
  const [liveTimestamp, setLiveTimestamp] = useState<string>(new Date().toISOString());
  const [rightTab, setRightTab] = useState<'objects' | 'events' | 'alerts'>('objects');
  const [classFilter, setClassFilter] = useState<ClassFilter>('all');
  const [recentEvents, setRecentEvents] = useState<
    Array<{ id: number; description: string; severity: string; timestamp: string }>
  >([]);
  const [liveAlerts, setLiveAlerts] = useState<Array<{ id: number; title: string; severity: string }>>([]);

  // Live Webcam / RTSP state
  const [cameraLocation, setCameraLocation] = useState('Main Gate');
  const [liveConf, setLiveConf] = useState(0.35);
  const [saveSnapshots, setSaveSnapshots] = useState(true);
  const [webcamActive, setWebcamActive] = useState(false);
  const [webcamDets, setWebcamDets] = useState<Detection[]>([]);
  const [webcamDims, setWebcamDims] = useState({ w: 1280, h: 720 });
  const [webcamDesc, setWebcamDesc] = useState(
    'Click "Start Live Camera" to run live YOLOv8n detection across all 80 object classes.'
  );
  const [inferenceMs, setInferenceMs] = useState<number | null>(null);
  const [streamError, setStreamError] = useState<string | null>(null);

  const [rtspUrl, setRtspUrl] = useState('rtsp://');
  const [useMjpegStream, setUseMjpegStream] = useState(false);
  const [mjpegNonce, setMjpegNonce] = useState<number>(() => Date.now());
  const [rtspImageUrl, setRtspImageUrl] = useState<string | null>(null);
  const [rtspDets, setRtspDets] = useState<Detection[]>([]);
  const [rtspDesc, setRtspDesc] = useState(
    'Enter an RTSP/HTTP stream URL (or local USB camera index 0) and click Connect.'
  );

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const webcamTimerRef = useRef<number | null>(null);
  const inFlightRef = useRef(false);
  const feedSourceRef = useRef<FeedSource>(feedSource);
  feedSourceRef.current = feedSource;
  const liveConfRef = useRef(liveConf);
  liveConfRef.current = liveConf;
  const cameraLocationRef = useRef(cameraLocation);
  cameraLocationRef.current = cameraLocation;
  const saveSnapshotsRef = useRef(saveSnapshots);
  saveSnapshotsRef.current = saveSnapshots;

  const stopWebcam = () => {
    if (webcamTimerRef.current) {
      window.clearInterval(webcamTimerRef.current);
      webcamTimerRef.current = null;
    }
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      mediaStreamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setWebcamActive(false);
    setInferenceMs(null);
  };

  // Load initial simulated frames + monitoring status + open alerts
  useEffect(() => {
    Promise.all([
      api.getMonitoringStatus(),
      api.getVideoFrames(undefined, { excludeLive: true, order: 'asc', limit: 150 }),
      api.getAlerts({ status: 'open' }),
    ])
      .then(([mon, frs, alerts]) => {
        setMonStatus(mon.status as 'running' | 'paused' | 'stopped');
        setSpeed(mon.playback_speed || 1.0);
        setDrone(mon.drone);
        setFrames(frs);
        setLiveAlerts(alerts.slice(0, 6).map((a) => ({ id: a.id, title: a.title, severity: a.severity })));
      })
      .catch((err) => pushToast('error', err.message || 'Failed to load monitoring data'));
  }, [pushToast]);

  // Resilient WebSocket listener with auto-reconnect
  useEffect(() => {
    let closedByCleanup = false;
    let ws: WebSocket | null = null;
    let reconnectTimer: number | null = null;

    const connectWs = () => {
      if (closedByCleanup) return;
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      ws = new WebSocket(`${proto}//${window.location.host}/ws/monitoring`);

      ws.onmessage = (evt) => {
        try {
          const msg = JSON.parse(evt.data);
          if (msg.type === 'status') {
            setMonStatus(msg.status);
            if (msg.playback_speed) setSpeed(msg.playback_speed);
          } else if (msg.type === 'stream_error') {
            setStreamError(msg.error || 'Live stream disconnected');
          } else if (msg.type === 'telemetry_tick') {
            if (msg.drone) setDrone(msg.drone);
            if (msg.timestamp) setLiveTimestamp(msg.timestamp);

            if (msg.mode === 'live_camera' && msg.frame) {
              if (feedSourceRef.current === 'rtsp') {
                setStreamError(null);
                if (msg.frame.image_url) setRtspImageUrl(msg.frame.image_url);
                setRtspDets(msg.frame.detections || []);
                setRtspDesc(msg.frame.description || '');
              }
            } else if (msg.frame && feedSourceRef.current === 'simulated') {
              setFrames((prev) => {
                const found = prev.findIndex((f) => f.id === msg.frame.id);
                if (found >= 0) setActiveIdx(found);
                return prev;
              });
            }

            if (msg.new_event) {
              setRecentEvents((prev) => [msg.new_event, ...prev].slice(0, 12));
            }
            if (msg.new_alerts?.length) {
              setLiveAlerts((prev) => [...msg.new_alerts, ...prev].slice(0, 8));
              pushToast('info', `New alert: ${msg.new_alerts[0].title}`);
            }
          }
        } catch {
          // ignore malformed frames
        }
      };

      ws.onclose = () => {
        if (!closedByCleanup) {
          reconnectTimer = window.setTimeout(connectWs, 2000);
        }
      };
    };

    connectWs();

    return () => {
      closedByCleanup = true;
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      ws?.close();
      stopWebcam();
    };
  }, [pushToast]);

  // Local smooth simulated frame playback when Play is toggled without backend WebSocket loop
  useEffect(() => {
    if (!localPlaying || monStatus === 'running' || feedSource !== 'simulated' || frames.length <= 1) {
      return;
    }
    const ms = Math.max(450, 1400 / Math.max(0.5, speed));
    const timer = window.setInterval(() => {
      setActiveIdx((i) => (i + 1) % frames.length);
    }, ms);
    return () => window.clearInterval(timer);
  }, [localPlaying, monStatus, feedSource, frames.length, speed]);

  const activeFrame = frames[activeIdx] || null;

  const captureAndDetectWebcamFrame = async () => {
    const vid = videoRef.current;
    if (!vid || vid.readyState < 2 || inFlightRef.current) return;
    inFlightRef.current = true;
    const canvas = document.createElement('canvas');
    const w = vid.videoWidth || 1280;
    const h = vid.videoHeight || 720;
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      inFlightRef.current = false;
      return;
    }
    ctx.drawImage(vid, 0, 0, w, h);
    canvas.toBlob(
      async (blob) => {
        if (!blob) {
          inFlightRef.current = false;
          return;
        }
        try {
          const res = await api.ingestLiveFrame(
            blob,
            cameraLocationRef.current,
            liveConfRef.current,
            saveSnapshotsRef.current
          );
          setStreamError(null);
          setWebcamDims({ w: res.width || w, h: res.height || h });
          setWebcamDets(res.frame.detections || []);
          setWebcamDesc(res.frame.description);
          setLiveTimestamp(res.timestamp);
          if (typeof res.inference_ms === 'number') setInferenceMs(res.inference_ms);
          if (res.new_event) {
            setRecentEvents((prev) => [res.new_event!, ...prev].slice(0, 12));
          }
          if (res.new_alerts?.length) {
            setLiveAlerts((prev) => [...res.new_alerts, ...prev].slice(0, 8));
          }
        } catch (err: any) {
          setStreamError(err.message || 'Frame detection failed');
        } finally {
          inFlightRef.current = false;
        }
      },
      'image/jpeg',
      0.85
    );
  };

  const startWebcam = async () => {
    if (!navigator.mediaDevices?.getUserMedia) {
      const msg = 'Browser camera API is unavailable on this origin. Use http://localhost:5173 or HTTPS.';
      setStreamError(msg);
      pushToast('error', msg);
      return;
    }
    setStreamError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 1280 }, height: { ideal: 720 } },
      });
      mediaStreamRef.current = stream;
      setWebcamActive(true);
      window.setTimeout(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          videoRef.current.play().catch(() => {});
        }
      }, 60);
      webcamTimerRef.current = window.setInterval(captureAndDetectWebcamFrame, 650);
      pushToast('success', 'Live webcam connected to YOLOv8n (all 80 object classes active).');
    } catch (err: any) {
      const msg = `Camera permission or hardware error: ${err.message}`;
      setStreamError(msg);
      pushToast('error', msg);
    }
  };

  const handleStart = async (overrideSpeed?: number) => {
    const targetSpeed = overrideSpeed ?? speed;
    try {
      setLocalPlaying(false);
      setStreamError(null);
      const res = await api.startMonitoring(targetSpeed);
      setMonStatus(res.status as 'running');
      if (overrideSpeed === undefined) {
        pushToast('success', 'Simulated drone patrol monitoring started.');
      }
    } catch (err: any) {
      pushToast('error', err.message || 'Failed to start monitoring');
    }
  };

  const handlePause = async () => {
    try {
      setLocalPlaying(false);
      const res = await api.pauseMonitoring();
      setMonStatus(res.status as 'paused');
      pushToast('info', 'Live monitoring paused.');
    } catch (err: any) {
      pushToast('error', err.message || 'Failed to pause monitoring');
    }
  };

  const handleStop = async () => {
    try {
      setLocalPlaying(false);
      setUseMjpegStream(false);
      setStreamError(null);
      const res = await api.stopMonitoring();
      setMonStatus(res.status as 'stopped');
      pushToast('info', 'Monitoring stopped; drone returned to standby.');
    } catch (err: any) {
      pushToast('error', err.message || 'Failed to stop monitoring');
    }
  };

  const handleSpeedChange = (nextSpeed: number) => {
    setSpeed(nextSpeed);
    if (monStatus === 'running' && feedSource === 'simulated') {
      void handleStart(nextSpeed);
    }
  };

  const handleConnectRtsp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rtspUrl.trim()) return;
    setStreamError(null);
    try {
      await api.startLiveStream(rtspUrl.trim(), cameraLocation);
      setMonStatus('running');
      setMjpegNonce(Date.now());
      pushToast('success', `Connected live stream: ${rtspUrl.trim()}`);
    } catch (err: any) {
      const msg = err.message || 'Unable to connect stream';
      setStreamError(msg);
      pushToast('error', msg);
    }
  };

  const rawDetections =
    feedSource === 'webcam'
      ? webcamDets
      : feedSource === 'rtsp'
      ? rtspDets
      : activeFrame?.detections || [];

  const displayedDetections = useMemo(() => {
    if (classFilter === 'all') return rawDetections;
    if (classFilter === 'person') return rawDetections.filter((d) => d.object_type === 'person');
    if (classFilter === 'vehicle') return rawDetections.filter((d) => VEHICLE_CLASSES.has(d.object_type));
    return rawDetections.filter((d) => d.object_type !== 'person' && !VEHICLE_CLASSES.has(d.object_type));
  }, [rawDetections, classFilter]);

  const displayedDescription =
    feedSource === 'webcam'
      ? webcamDesc
      : feedSource === 'rtsp'
      ? rtspDesc
      : activeFrame?.description || 'Start Simulated Patrol or scrub frames to inspect optical telemetry.';

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.18 }}
      className="space-y-4"
    >
      {/* Theatre Header + Feed Source Switcher */}
      <div className="flex flex-col gap-3 border-b border-[#272B33] pb-3 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-xl font-semibold tracking-tight text-[#ECEFF4]">Live Monitoring</h1>
            {feedSource === 'simulated' ? (
              <span className="inline-flex items-center gap-1.5 rounded border border-[#E6B445]/40 bg-[#E6B445]/10 px-2 py-0.5 font-mono text-[10px] uppercase text-[#E6B445]">
                <Radio className="h-3 w-3" /> Simulated Patrol Feed
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 rounded border border-[#38B583]/40 bg-[#38B583]/10 px-2 py-0.5 font-mono text-[10px] uppercase text-[#38B583]">
                <Camera className="h-3 w-3" /> Live Camera · YOLOv8n
                {inferenceMs !== null && ` (${inferenceMs}ms)`}
              </span>
            )}
          </div>
          <p className="text-xs text-[#8B929E]">
            Switch between simulated drone patrol, live browser webcam, or RTSP/IP/USB camera streams.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded border border-[#272B33] bg-[#121417] p-0.5">
            {(
              [
                { id: 'simulated', label: 'Simulated Patrol' },
                { id: 'webcam', label: 'Live Webcam' },
                { id: 'rtsp', label: 'RTSP / IP Stream' },
              ] as const
            ).map((src) => (
              <button
                key={src.id}
                type="button"
                onClick={() => {
                  if (src.id !== 'webcam') stopWebcam();
                  setStreamError(null);
                  setFeedSource(src.id);
                }}
                className={`rounded-sm px-2.5 py-1 text-xs font-medium ${
                  feedSource === src.id
                    ? 'bg-[#1A1D22] text-[#ECEFF4] border border-[#E5854B]/40'
                    : 'text-[#8B929E] hover:text-[#ECEFF4]'
                }`}
              >
                {src.label}
              </button>
            ))}
          </div>

          {feedSource === 'simulated' && (
            <>
              <button
                type="button"
                onClick={() => handleStart()}
                disabled={monStatus === 'running'}
                className="inline-flex items-center gap-1.5 rounded bg-[#38B583] px-3 py-1.5 text-xs font-semibold text-[#0B0C0E] hover:bg-[#38B583]/90 disabled:opacity-50"
              >
                <Play className="h-3.5 w-3.5" /> Start Monitoring
              </button>
              <button
                type="button"
                onClick={handlePause}
                disabled={monStatus !== 'running'}
                className="inline-flex items-center gap-1.5 rounded border border-[#272B33] bg-[#121417] px-3 py-1.5 text-xs font-medium text-[#E6B445] disabled:opacity-50"
              >
                <Pause className="h-3.5 w-3.5" /> Pause
              </button>
              <button
                type="button"
                onClick={handleStop}
                disabled={monStatus === 'stopped'}
                className="inline-flex items-center gap-1.5 rounded border border-[#272B33] bg-[#121417] px-3 py-1.5 text-xs font-medium text-[#E05252] disabled:opacity-50"
              >
                <Square className="h-3.5 w-3.5" /> Stop
              </button>
            </>
          )}

          {feedSource === 'webcam' && (
            <button
              type="button"
              onClick={webcamActive ? stopWebcam : startWebcam}
              className={`inline-flex items-center gap-1.5 rounded px-3 py-1.5 text-xs font-semibold ${
                webcamActive ? 'bg-[#E05252] text-white' : 'bg-[#38B583] text-[#0B0C0E]'
              }`}
            >
              <Camera className="h-3.5 w-3.5" />
              {webcamActive ? 'Stop Live Camera' : 'Start Live Camera'}
            </button>
          )}
        </div>
      </div>

      {streamError && (
        <div className="flex items-center gap-2 rounded-md border border-[#E05252]/40 bg-[#E05252]/10 px-3.5 py-2 text-xs text-[#ECEFF4]">
          <AlertTriangle className="h-4 w-4 shrink-0 text-[#E05252]" />
          <span>{streamError}</span>
        </div>
      )}

      {/* Unified Flight Deck */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <div className="lg:col-span-8 rounded-md border border-[#272B33] bg-[#121417] overflow-hidden">
          <div className="grid grid-cols-3 divide-x divide-[#272B33] border-b border-[#272B33] bg-[#0B0C0E] font-mono text-[11px] sm:grid-cols-6">
            <div className="px-3 py-2">
              <div className="text-[9px] uppercase text-[#5C6370]">Mode</div>
              <div className="mt-0.5 capitalize text-[#ECEFF4]">
                {feedSource === 'webcam'
                  ? webcamActive
                    ? 'live'
                    : 'ready'
                  : localPlaying && monStatus !== 'running'
                  ? 'preview'
                  : monStatus}
              </div>
            </div>
            <div className="px-3 py-2">
              <div className="text-[9px] uppercase text-[#5C6370]">Zone</div>
              <div className="mt-0.5 truncate text-[#E5854B]">
                {feedSource === 'simulated' ? drone?.current_location || 'Main Gate' : cameraLocation}
              </div>
            </div>
            <div className="px-3 py-2">
              <div className="text-[9px] uppercase text-[#5C6370]">Altitude</div>
              <div className="mt-0.5 text-[#ECEFF4]">{drone?.altitude ?? 36} m</div>
            </div>
            <div className="px-3 py-2">
              <div className="text-[9px] uppercase text-[#5C6370]">GPS</div>
              <div className="mt-0.5 truncate text-[#8B929E]">
                {drone ? `${drone.latitude.toFixed(4)}, ${drone.longitude.toFixed(4)}` : '--'}
              </div>
            </div>
            <div className="px-3 py-2">
              <div className="text-[9px] uppercase text-[#5C6370]">Battery</div>
              <div className="mt-0.5 text-[#38B583]">
                {drone?.battery_level.toFixed(1) ?? '98.0'}%
              </div>
            </div>
            <div className="px-3 py-2">
              <div className="text-[9px] uppercase text-[#5C6370]">Clock</div>
              <div className="mt-0.5 text-[#ECEFF4]">
                {new Date(liveTimestamp).toLocaleTimeString()}
              </div>
            </div>
          </div>

          {/* RTSP / Webcam Zone & Sensitivity Bar */}
          {feedSource !== 'simulated' && (
            <div className="flex flex-wrap items-center gap-3 border-b border-[#272B33] bg-[#0B0C0E]/70 px-3 py-2 text-xs">
              <select
                value={cameraLocation}
                onChange={(e) => setCameraLocation(e.target.value)}
                className="rounded border border-[#272B33] bg-[#121417] px-2.5 py-1 text-xs text-[#ECEFF4]"
              >
                <option value="Main Gate">Main Gate</option>
                <option value="Parking Area">Parking Area</option>
                <option value="Loading Zone">Loading Zone</option>
                <option value="Restricted Storage Area">Restricted Storage Area</option>
              </select>

              <div className="flex items-center gap-2 font-mono text-[11px] text-[#8B929E]">
                <span>CONF ({Math.round(liveConf * 100)}%)</span>
                <input
                  type="range"
                  min={0.15}
                  max={0.75}
                  step={0.05}
                  value={liveConf}
                  onChange={(e) => setLiveConf(Number(e.target.value))}
                  className="w-24 accent-[#E5854B]"
                  title="Lower values detect smaller or partially occluded objects"
                />
              </div>

              {feedSource === 'webcam' && (
                <label className="flex items-center gap-1.5 font-mono text-[11px] text-[#8B929E] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={saveSnapshots}
                    onChange={(e) => setSaveSnapshots(e.target.checked)}
                    className="accent-[#E5854B]"
                  />
                  Index Detections
                </label>
              )}

              {feedSource === 'rtsp' && (
                <form onSubmit={handleConnectRtsp} className="flex flex-wrap flex-1 min-w-[240px] gap-1.5">
                  <div className="relative flex-1 min-w-[160px]">
                    <Link2 className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#5C6370]" />
                    <input
                      type="text"
                      value={rtspUrl}
                      onChange={(e) => setRtspUrl(e.target.value)}
                      placeholder="rtsp://user:pass@ip:554/stream or 0 for USB cam"
                      className="w-full rounded border border-[#272B33] bg-[#121417] py-1 pl-8 pr-2 font-mono text-xs text-[#ECEFF4]"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => setRtspUrl('0')}
                    className="rounded border border-[#272B33] bg-[#121417] px-2 py-1 font-mono text-[10px] text-[#8B929E] hover:text-[#ECEFF4]"
                    title="Fill local USB webcam index 0"
                  >
                    USB 0
                  </button>
                  <button
                    type="submit"
                    className="rounded bg-[#E5854B] px-3 py-1 text-xs font-semibold text-[#0B0C0E]"
                  >
                    Connect
                  </button>
                  <button
                    type="button"
                    onClick={handleStop}
                    className="rounded border border-[#272B33] bg-[#121417] px-2.5 py-1 text-xs text-[#E05252]"
                  >
                    Disconnect
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMjpegNonce(Date.now());
                      setUseMjpegStream((v) => !v);
                    }}
                    className={`rounded border px-2.5 py-1 font-mono text-[11px] ${
                      useMjpegStream
                        ? 'border-[#38B583]/60 bg-[#38B583]/15 text-[#38B583]'
                        : 'border-[#272B33] bg-[#121417] text-[#8B929E]'
                    }`}
                  >
                    {useMjpegStream ? 'MJPEG: ON' : 'MJPEG'}
                  </button>
                </form>
              )}
            </div>
          )}

          {/* Optical Player */}
          <div className="relative p-3">
            <div className="mb-2 flex items-center justify-between text-xs text-[#8B929E]">
              <span className="inline-flex items-center gap-1.5 font-mono text-[11px]">
                <Compass className="h-3.5 w-3.5 text-[#E5854B]" />
                {feedSource === 'simulated'
                  ? `${drone?.drone_name || 'Sentinel-01'} · HDG ${drone?.heading ?? 90}° · SPD ${drone?.speed ?? 0} m/s`
                  : `Live Optical Feed · YOLOv8n Detector · ${cameraLocation}`}
              </span>
              <button
                type="button"
                onClick={() => setShowBoxes((v) => !v)}
                className="inline-flex items-center gap-1.5 rounded border border-[#272B33] bg-[#1A1D22] px-2.5 py-1 text-[11px] text-[#ECEFF4]"
              >
                <Eye className="h-3 w-3 text-[#E5854B]" />
                {showBoxes ? 'Overlay On' : 'Overlay Off'}
              </button>
            </div>

            {feedSource === 'webcam' ? (
              <div className="relative flex aspect-video w-full items-center justify-center overflow-hidden rounded-md border border-[#272B33] bg-[#08090B]">
                {!webcamActive ? (
                  <div className="flex flex-col items-center justify-center gap-2 text-xs text-[#8B929E]">
                    <Camera className="h-7 w-7 text-[#5C6370]" />
                    <span>Click "Start Live Camera" above to stream live webcam video into YOLOv8n.</span>
                  </div>
                ) : (
                  <div
                    className="relative max-h-full max-w-full"
                    style={{ aspectRatio: `${webcamDims.w} / ${webcamDims.h}`, width: '100%' }}
                  >
                    <video
                      ref={videoRef}
                      autoPlay
                      playsInline
                      muted
                      className="h-full w-full object-fill"
                    />
                    {showBoxes &&
                      displayedDetections.map((det) => {
                        const { x1, y1, x2, y2 } = det.bounding_box;
                        const isVehicle = VEHICLE_CLASSES.has(det.object_type);
                        const borderColor =
                          det.object_type === 'person' ? '#E5854B' : isVehicle ? '#38B583' : '#7CA7D9';
                        return (
                          <div
                            key={`${det.id}-${det.tracking_id || ''}-${x1}-${y1}`}
                            style={{
                              left: `${Math.max(0, (x1 / webcamDims.w) * 100)}%`,
                              top: `${Math.max(0, (y1 / webcamDims.h) * 100)}%`,
                              width: `${Math.max(1, ((x2 - x1) / webcamDims.w) * 100)}%`,
                              height: `${Math.max(1, ((y2 - y1) / webcamDims.h) * 100)}%`,
                              borderColor,
                            }}
                            className="pointer-events-none absolute border-2"
                          >
                            <span
                              style={{ backgroundColor: borderColor }}
                              className="absolute -top-5 left-0 whitespace-nowrap rounded-sm px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#0B0C0E]"
                            >
                              {det.object_type} {det.tracking_id ? `· ${det.tracking_id}` : ''} (
                              {Math.round(det.confidence * 100)}%)
                            </span>
                          </div>
                        );
                      })}
                  </div>
                )}
              </div>
            ) : feedSource === 'rtsp' ? (
              useMjpegStream ? (
                <div className="relative aspect-video w-full overflow-hidden rounded-md border border-[#272B33] bg-[#08090B]">
                  <img
                    src={`/api/monitoring/mjpeg?t=${mjpegNonce}`}
                    alt="Low-latency annotated MJPEG stream"
                    className="h-full w-full object-contain"
                  />
                  <span className="absolute left-3 top-3 rounded border border-[#38B583]/50 bg-[#0B0C0E]/85 px-2 py-0.5 font-mono text-[10px] text-[#38B583]">
                    LOW-LATENCY MJPEG STREAM
                  </span>
                </div>
              ) : rtspImageUrl ? (
                <FrameOverlayCanvas
                  imageUrl={rtspImageUrl}
                  alt="Live RTSP frame"
                  detections={displayedDetections}
                  showBoxes={showBoxes}
                  className="aspect-video w-full"
                />
              ) : (
                <div className="flex aspect-video w-full flex-col items-center justify-center gap-2 rounded border border-[#272B33] bg-[#08090B] text-xs text-[#8B929E]">
                  <Link2 className="h-7 w-7 text-[#5C6370]" />
                  <span>
                    Enter a drone RTSP/HTTP stream URL (or USB 0) and click Connect, or enable MJPEG
                    during active patrol.
                  </span>
                </div>
              )
            ) : activeFrame ? (
              <FrameOverlayCanvas
                imageUrl={activeFrame.image_url}
                alt={`Simulated frame ${activeFrame.id}`}
                detections={displayedDetections}
                showBoxes={showBoxes}
                className="aspect-video w-full"
              />
            ) : (
              <div className="flex aspect-video w-full items-center justify-center rounded border border-[#272B33] bg-[#08090B] text-xs text-[#8B929E]">
                No simulated patrol frames indexed yet.
              </div>
            )}
          </div>

          {/* Scrubber Dock (Simulated Mode) */}
          {feedSource === 'simulated' && (
            <div className="border-t border-[#272B33] bg-[#0B0C0E] px-4 py-3 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setLocalPlaying(false);
                      setActiveIdx((i) => Math.max(0, i - 1));
                    }}
                    disabled={activeIdx === 0}
                    className="rounded border border-[#272B33] bg-[#121417] p-1 text-[#ECEFF4] disabled:opacity-40"
                    aria-label="Previous frame"
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (monStatus === 'running') {
                        void handlePause();
                      } else {
                        setLocalPlaying((p) => !p);
                      }
                    }}
                    className="rounded border border-[#272B33] bg-[#121417] px-3 py-1 text-xs font-medium text-[#ECEFF4]"
                  >
                    {monStatus === 'running' || localPlaying ? 'Pause' : 'Play'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setLocalPlaying(false);
                      setActiveIdx((i) => Math.min(Math.max(0, frames.length - 1), i + 1));
                    }}
                    disabled={activeIdx >= frames.length - 1}
                    className="rounded border border-[#272B33] bg-[#121417] p-1 text-[#ECEFF4] disabled:opacity-40"
                    aria-label="Next frame"
                  >
                    <ChevronRight className="h-4 w-4" />
                  </button>
                  <span className="ml-2 font-mono text-[11px] text-[#8B929E]">
                    FRAME {frames.length ? activeIdx + 1 : 0}/{frames.length}
                  </span>
                </div>

                <div className="flex items-center gap-1 text-xs">
                  <span className="font-mono text-[10px] text-[#5C6370]">RATE</span>
                  {[0.5, 1.0, 2.0].map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => handleSpeedChange(s)}
                      className={`rounded px-2 py-0.5 font-mono text-[11px] ${
                        speed === s
                          ? 'bg-[#E5854B] font-semibold text-[#0B0C0E]'
                          : 'bg-[#121417] text-[#8B929E] border border-[#272B33]'
                      }`}
                    >
                      {s}x
                    </button>
                  ))}
                </div>
              </div>

              {frames.length > 0 && (
                <input
                  type="range"
                  min={0}
                  max={frames.length - 1}
                  value={activeIdx}
                  onChange={(e) => {
                    setLocalPlaying(false);
                    setActiveIdx(Number(e.target.value));
                  }}
                  className="w-full accent-[#E5854B]"
                  aria-label="Frame timeline"
                />
              )}
            </div>
          )}
        </div>

        {/* Right 4-col Tabbed Intelligence Console */}
        <div className="lg:col-span-4 flex flex-col rounded-md border border-[#272B33] bg-[#121417]">
          <div className="grid grid-cols-3 divide-x divide-[#272B33] border-b border-[#272B33] bg-[#0B0C0E]">
            {(
              [
                { id: 'objects', label: `Objects (${displayedDetections.length})` },
                { id: 'events', label: `Stream (${recentEvents.length})` },
                { id: 'alerts', label: `Alerts (${liveAlerts.length})` },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setRightTab(t.id)}
                className={`py-2.5 text-center font-mono text-[11px] transition-colors ${
                  rightTab === t.id
                    ? 'bg-[#121417] text-[#E5854B] font-semibold'
                    : 'text-[#8B929E] hover:text-[#ECEFF4]'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          <div className="flex-1 p-4 space-y-3 overflow-y-auto max-h-[500px]">
            {rightTab === 'objects' && (
              <>
                <div className="rounded border border-[#272B33] bg-[#0B0C0E] p-3 text-xs leading-relaxed text-[#ECEFF4]">
                  <span className="font-mono text-[10px] uppercase text-[#E5854B]">Observation: </span>
                  {displayedDescription}
                </div>

                <div className="flex flex-wrap gap-1">
                  {(
                    [
                      { id: 'all', label: 'All' },
                      { id: 'person', label: 'People' },
                      { id: 'vehicle', label: 'Vehicles' },
                      { id: 'other', label: 'Small Items' },
                    ] as const
                  ).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setClassFilter(f.id)}
                      className={`rounded border px-2 py-0.5 font-mono text-[10px] ${
                        classFilter === f.id
                          ? 'border-[#E5854B]/60 bg-[#1A1D22] text-[#E5854B]'
                          : 'border-[#272B33] bg-[#0B0C0E] text-[#8B929E]'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>

                {displayedDetections.length === 0 ? (
                  <p className="py-6 text-center text-xs text-[#8B929E]">
                    No tracked entities matching filter in current frame.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {displayedDetections.map((d) => (
                      <div
                        key={`${d.id}-${d.tracking_id || ''}-${d.bounding_box.x1}`}
                        className="flex items-center justify-between rounded border border-[#272B33] bg-[#1A1D22]/60 px-3 py-2 text-xs"
                      >
                        <div>
                          <span className="font-medium capitalize text-[#ECEFF4]">{d.object_type}</span>
                          {d.tracking_id && (
                            <span className="ml-2 font-mono text-[#E5854B]">{d.tracking_id}</span>
                          )}
                        </div>
                        <span className="font-mono text-[#38B583]">
                          {Math.round(d.confidence * 100)}%
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}

            {rightTab === 'events' && (
              <div className="space-y-2">
                {recentEvents.length === 0 ? (
                  <p className="py-6 text-center text-xs text-[#8B929E]">
                    Start Simulated Patrol or Live Camera to stream events.
                  </p>
                ) : (
                  recentEvents.map((ev) => (
                    <div key={ev.id} className="rounded border border-[#272B33] bg-[#0B0C0E] p-2.5 text-xs">
                      <div className="flex items-center justify-between">
                        <SeverityBadge severity={ev.severity} />
                        <span className="font-mono text-[10px] text-[#8B929E]">
                          {new Date(ev.timestamp).toLocaleTimeString()}
                        </span>
                      </div>
                      <p className="mt-1.5 text-[#ECEFF4]">{ev.description}</p>
                    </div>
                  ))
                )}
              </div>
            )}

            {rightTab === 'alerts' && (
              <div className="space-y-2">
                {liveAlerts.length === 0 ? (
                  <p className="py-6 text-center text-xs text-[#8B929E]">No active alerts.</p>
                ) : (
                  liveAlerts.map((a) => (
                    <div
                      key={a.id}
                      className="flex items-center justify-between rounded border border-[#272B33] bg-[#0B0C0E] px-3 py-2 text-xs"
                    >
                      <span className="truncate pr-2 text-[#ECEFF4]">{a.title}</span>
                      <SeverityBadge severity={a.severity} />
                    </div>
                  ))
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </motion.div>
  );
};
