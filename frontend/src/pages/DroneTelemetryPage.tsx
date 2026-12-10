import React, { useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import {
  BatteryCharging,
  RefreshCw,
  Play,
  Pause,
  Square,
  StepForward,
  Home,
  Crosshair,
  Route,
  Layers,
  Navigation,
  Globe,
  Search,
  MapPin,
  Pentagon,
  Trash2,
  AlertTriangle,
} from 'lucide-react';
import {
  ResponsiveContainer,
  LineChart,
  Line,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
} from 'recharts';
import { api } from '../services/api';
import type { CustomGeofence, DroneStatus, TelemetryPoint, ZoneConfig } from '../types';
import { PropertyMap, type OsmFeatureMarker } from '../components/PropertyMap';
import { useToast } from '../components/Toast';

export const DroneTelemetryPage: React.FC = () => {
  const { pushToast } = useToast();
  const [drone, setDrone] = useState<DroneStatus | null>(null);
  const [fleet, setFleet] = useState<DroneStatus[]>([]);
  const [zones, setZones] = useState<ZoneConfig[]>([]);
  const [geofences, setGeofences] = useState<CustomGeofence[]>([]);
  const [telemetry, setTelemetry] = useState<TelemetryPoint[]>([]);
  const [monStatus, setMonStatus] = useState<'running' | 'paused' | 'stopped'>('stopped');
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);

  const [showRoute, setShowRoute] = useState(true);
  const [showZones, setShowZones] = useState(true);
  const [followDrone, setFollowDrone] = useState(true);
  const [tileMode, setTileMode] = useState<'dark' | 'osm'>('osm');
  const [centerTrigger, setCenterTrigger] = useState(0);
  const [chartTab, setChartTab] = useState<'altitude' | 'battery' | 'speed'>('altitude');

  // Polygon Geofence Drawing State
  const [drawingMode, setDrawingMode] = useState(false);
  const [draftPoints, setDraftPoints] = useState<[number, number][]>([]);
  const [geofenceName, setGeofenceName] = useState('Custom Perimeter Zone');

  // OpenStreetMap Nominatim + Overpass State
  const [osmQuery, setOsmQuery] = useState('');
  const [osmResults, setOsmResults] = useState<
    Array<{ place_id: number; display_name: string; latitude: number; longitude: number }>
  >([]);
  const [osmAddress, setOsmAddress] = useState<string>('');
  const [osmFeatures, setOsmFeatures] = useState<OsmFeatureMarker[]>([]);

  const wsRef = useRef<WebSocket | null>(null);

  const loadTelemetry = async (selectedDroneId?: number) => {
    try {
      const data = await api.getTelemetry(100, selectedDroneId);
      setDrone(data.drone);
      if (data.fleet) setFleet(data.fleet);
      setZones(data.zones);
      if (data.geofences) setGeofences(data.geofences);
      setTelemetry(data.telemetry);
      setMonStatus((data.monitoring_status as 'running' | 'paused' | 'stopped') || 'stopped');
    } catch (err: any) {
      pushToast('error', err.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadTelemetry();
    const timer = setInterval(() => loadTelemetry(), 5000);

    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${proto}//${window.location.host}/ws/monitoring`);
    wsRef.current = ws;

    ws.onmessage = (evt) => {
      try {
        const msg = JSON.parse(evt.data);
        if (msg.type === 'status') {
          setMonStatus(msg.status);
        } else if (msg.type === 'telemetry_tick' && msg.drone) {
          setDrone(msg.drone);
          setMonStatus(msg.status || 'running');
          setTelemetry((prev) => [
            ...prev.slice(-99),
            {
              id: Date.now(),
              drone_id: msg.drone.id,
              timestamp: msg.timestamp,
              latitude: msg.drone.latitude,
              longitude: msg.drone.longitude,
              altitude: msg.drone.altitude,
              speed: msg.drone.speed,
              heading: msg.drone.heading,
              battery_level: msg.drone.battery_level,
              flight_status: msg.drone.status,
              location: msg.drone.current_location,
            },
          ]);
        }
      } catch {
        // ignore
      }
    };

    return () => {
      clearInterval(timer);
      ws.close();
    };
  }, []);

  const handleStartPatrol = async () => {
    setBusyAction('start');
    try {
      const res = await api.startMonitoring(1.0);
      setMonStatus(res.status as 'running');
      pushToast('success', 'Autonomous perimeter patrol started.');
      await loadTelemetry();
    } catch (err: any) {
      pushToast('error', err.message);
    } finally {
      setBusyAction(null);
    }
  };

  const handlePausePatrol = async () => {
    setBusyAction('pause');
    try {
      const res = await api.pauseMonitoring();
      setMonStatus(res.status as 'paused');
      pushToast('info', 'Drone patrol paused.');
    } catch (err: any) {
      pushToast('error', err.message);
    } finally {
      setBusyAction(null);
    }
  };

  const handleStopPatrol = async () => {
    setBusyAction('stop');
    try {
      const res = await api.stopMonitoring();
      setMonStatus(res.status as 'stopped');
      pushToast('info', 'Patrol stopped; drone holding position.');
      await loadTelemetry();
    } catch (err: any) {
      pushToast('error', err.message);
    } finally {
      setBusyAction(null);
    }
  };

  const handleStepOrDispatch = async (targetZone?: string) => {
    setBusyAction(targetZone ? `zone-${targetZone}` : 'step');
    try {
      const res = await api.simulateTelemetryStep(targetZone);
      setDrone(res.drone);
      setTelemetry((prev) => [...prev.slice(-99), res.telemetry]);
      setCenterTrigger((c) => c + 1);
      pushToast(
        'success',
        targetZone
          ? `Dispatched ${res.drone.drone_name} to ${targetZone}.`
          : `Advanced patrol waypoint to ${res.telemetry.location}.`
      );
    } catch (err: any) {
      pushToast('error', err.message);
    } finally {
      setBusyAction(null);
    }
  };

  const handleReturnHome = async () => {
    setBusyAction('rth');
    try {
      const res = await api.returnDroneHome();
      setDrone(res.drone);
      setMonStatus('stopped');
      setTelemetry((prev) => [...prev.slice(-99), res.telemetry]);
      setCenterTrigger((c) => c + 1);
      pushToast('info', 'Return-to-Home executed: docked at Main Gate.');
    } catch (err: any) {
      pushToast('error', err.message);
    } finally {
      setBusyAction(null);
    }
  };

  const handleRecharge = async () => {
    setBusyAction('recharge');
    try {
      const res = await api.rechargeDrone();
      setDrone(res.drone);
      setTelemetry((prev) => [...prev.slice(-99), res.telemetry]);
      pushToast('success', 'Battery recharged to 98%.');
    } catch (err: any) {
      pushToast('error', err.message);
    } finally {
      setBusyAction(null);
    }
  };

  const handleActivateFleetUnit = async (droneId: number) => {
    setBusyAction(`activate-${droneId}`);
    try {
      const unit = await api.activateDrone(droneId);
      pushToast('success', `Promoted ${unit.drone_name} as active primary patrol unit.`);
      await loadTelemetry(unit.id);
    } catch (err: any) {
      pushToast('error', err.message);
    } finally {
      setBusyAction(null);
    }
  };

  const handleSimulateLowBatteryHandoff = async () => {
    if (!drone) return;
    setBusyAction('handoff');
    try {
      const res = await api.simulateLowBatteryHandoff(drone.id);
      pushToast(
        'info',
        res.promoted_drone
          ? `Low battery triggered on ${res.low_battery_drone.drone_name}; handed off to ${res.promoted_drone.drone_name}!`
          : `Low battery warning triggered (${res.alerts_created} alert).`
      );
      await loadTelemetry();
    } catch (err: any) {
      pushToast('error', err.message);
    } finally {
      setBusyAction(null);
    }
  };

  const handleSaveGeofence = async () => {
    if (draftPoints.length < 3) {
      pushToast('error', 'Click at least 3 points on the map to form a polygon geofence.');
      return;
    }
    setBusyAction('save-gf');
    try {
      const next: CustomGeofence = {
        id: `gf-${Date.now()}`,
        name: geofenceName.trim() || 'Custom Restricted Zone',
        restricted: true,
        points: draftPoints,
      };
      const updatedList = [...geofences, next];
      await api.updateSettings({ geofences_json: updatedList });
      setGeofences(updatedList);
      setDraftPoints([]);
      setDrawingMode(false);
      pushToast('success', `Saved restricted geofence "${next.name}".`);
    } catch (err: any) {
      pushToast('error', err.message);
    } finally {
      setBusyAction(null);
    }
  };

  const handleDeleteGeofence = async (id: string) => {
    try {
      const updatedList = geofences.filter((g) => g.id !== id);
      await api.updateSettings({ geofences_json: updatedList });
      setGeofences(updatedList);
      pushToast('info', 'Geofence removed.');
    } catch (err: any) {
      pushToast('error', err.message);
    }
  };

  const handleOsmSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!osmQuery.trim()) return;
    setBusyAction('osm-search');
    try {
      const res = await api.searchOsm(osmQuery.trim());
      if (res.error) pushToast('error', res.error);
      else if (res.results.length === 0) pushToast('info', 'No OpenStreetMap places matched.');
      setOsmResults(res.results);
    } catch (err: any) {
      pushToast('error', err.message);
    } finally {
      setBusyAction(null);
    }
  };

  const handleRelocateToOsm = async (lat: number, lon: number, label: string) => {
    setBusyAction('osm-relocate');
    try {
      const res = await api.relocateToOsm(lat, lon, label);
      setDrone(res.drone);
      setZones(res.zones);
      setTelemetry((prev) => [...prev.slice(-99), res.telemetry]);
      setOsmResults([]);
      setOsmAddress(label);
      setOsmFeatures([]);
      setCenterTrigger((c) => c + 1);
      pushToast('success', `Relocated monitoring perimeter to ${label.split(',')[0]}.`);
    } catch (err: any) {
      pushToast('error', err.message);
    } finally {
      setBusyAction(null);
    }
  };

  const handleReverseGeocode = async () => {
    if (!drone) return;
    setBusyAction('osm-reverse');
    try {
      const res = await api.reverseOsm(drone.latitude, drone.longitude);
      setOsmAddress(res.display_name);
      pushToast('info', `OSM Address: ${res.display_name}`);
    } catch (err: any) {
      pushToast('error', err.message);
    } finally {
      setBusyAction(null);
    }
  };

  const handleLoadOsmFeatures = async () => {
    if (!drone) return;
    setBusyAction('osm-nearby');
    try {
      const res = await api.nearbyOsm(drone.latitude, drone.longitude, 300);
      if (res.error) pushToast('error', res.error);
      else {
        setOsmFeatures(res.features);
        pushToast('success', `Loaded ${res.count} OpenStreetMap perimeter features.`);
      }
    } catch (err: any) {
      pushToast('error', err.message);
    } finally {
      setBusyAction(null);
    }
  };

  const chartData = telemetry.map((t) => ({
    time: new Date(t.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    altitude: t.altitude,
    battery: t.battery_level,
    speed: t.speed,
  }));

  const chartMeta = {
    altitude: { label: 'Altitude (m)', color: '#E5854B' },
    battery: { label: 'Battery (%)', color: '#38B583' },
    speed: { label: 'Speed (m/s)', color: '#E6B445' },
  }[chartTab];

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
            Avionics, Fleet & Geofences
          </span>
          <h1 className="mt-1 text-xl font-semibold tracking-tight text-[#ECEFF4]">
            Drone Telemetry & Flight Map
          </h1>
          <p className="text-xs text-[#8B929E]">
            Multi-drone fleet handoff, custom Leaflet 2.0 polygon geofences, and OpenStreetMap geolocation.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={handleSimulateLowBatteryHandoff}
            disabled={busyAction !== null}
            className="inline-flex items-center gap-1.5 rounded border border-[#E6B445]/40 bg-[#121417] px-3 py-1.5 text-xs font-medium text-[#E6B445] hover:bg-[#1A1D22]"
          >
            <AlertTriangle className="h-3.5 w-3.5" /> Test Low-Battery Handoff
          </button>
          <button
            onClick={() => loadTelemetry()}
            className="inline-flex items-center gap-1.5 rounded border border-[#272B33] bg-[#121417] px-3 py-1.5 text-xs font-medium text-[#ECEFF4] hover:border-[#E5854B]/50"
          >
            <RefreshCw className="h-3.5 w-3.5 text-[#E5854B]" /> Refresh
          </button>
        </div>
      </div>

      {/* Multi-Drone Fleet Strip */}
      {fleet.length > 0 && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {fleet.map((unit) => {
            const isPrimary = unit.role === 'primary' || unit.id === drone?.id;
            return (
              <div
                key={unit.id}
                className={`flex items-center justify-between rounded-md border px-4 py-2.5 text-xs ${
                  isPrimary
                    ? 'border-[#E5854B]/60 bg-[#1A1D22]'
                    : 'border-[#272B33] bg-[#121417]'
                }`}
              >
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-[#ECEFF4]">{unit.drone_name}</span>
                    <span className="rounded border border-[#272B33] bg-[#0B0C0E] px-1.5 py-0.5 font-mono text-[10px] uppercase text-[#E5854B]">
                      {unit.role || 'primary'}
                    </span>
                  </div>
                  <div className="mt-0.5 font-mono text-[11px] text-[#8B929E]">
                    {unit.status.toUpperCase()} · {unit.current_location} · BAT {unit.battery_level.toFixed(1)}%
                  </div>
                </div>
                {!isPrimary ? (
                  <button
                    onClick={() => handleActivateFleetUnit(unit.id)}
                    disabled={busyAction !== null}
                    className="rounded bg-[#38B583] px-3 py-1 text-[11px] font-semibold text-[#0B0C0E]"
                  >
                    Activate Unit
                  </button>
                ) : (
                  <span className="font-mono text-[10px] text-[#38B583]">ACTIVE LEAD</span>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* 7 / 5 Split Flight Deck */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <div className="lg:col-span-7 rounded-md border border-[#272B33] bg-[#121417] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-semibold text-[#ECEFF4]">Simulated Position & Flight Route</h2>
                <span className="rounded border border-[#272B33] bg-[#0B0C0E] px-2 py-0.5 font-mono text-[10px] uppercase text-[#38B583]">
                  {monStatus}
                </span>
              </div>
              {osmAddress && (
                <p className="mt-0.5 text-[11px] text-[#8B929E] truncate max-w-lg">OSM: {osmAddress}</p>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                onClick={handleStartPatrol}
                disabled={monStatus === 'running' || busyAction !== null}
                className="inline-flex items-center gap-1 rounded bg-[#38B583] px-2.5 py-1 text-xs font-semibold text-[#0B0C0E] disabled:opacity-50"
              >
                <Play className="h-3 w-3" /> Start Patrol
              </button>
              <button
                onClick={handlePausePatrol}
                disabled={monStatus !== 'running' || busyAction !== null}
                className="inline-flex items-center gap-1 rounded border border-[#272B33] bg-[#1A1D22] px-2.5 py-1 text-xs text-[#E6B445] disabled:opacity-50"
              >
                <Pause className="h-3 w-3" /> Pause
              </button>
              <button
                onClick={handleStopPatrol}
                disabled={monStatus === 'stopped' || busyAction !== null}
                className="inline-flex items-center gap-1 rounded border border-[#272B33] bg-[#1A1D22] px-2.5 py-1 text-xs text-[#E05252] disabled:opacity-50"
              >
                <Square className="h-3 w-3" /> Stop
              </button>
              <button
                onClick={() => handleStepOrDispatch()}
                disabled={busyAction !== null}
                className="inline-flex items-center gap-1 rounded bg-[#E5854B] px-2.5 py-1 text-xs font-semibold text-[#0B0C0E] disabled:opacity-50"
              >
                <StepForward className="h-3 w-3" /> Step
              </button>
              <button
                onClick={handleReturnHome}
                disabled={busyAction !== null}
                className="inline-flex items-center gap-1 rounded border border-[#272B33] bg-[#1A1D22] px-2.5 py-1 text-xs text-[#ECEFF4] disabled:opacity-50"
              >
                <Home className="h-3 w-3 text-[#E5854B]" /> RTH
              </button>
              <button
                onClick={handleRecharge}
                disabled={busyAction !== null}
                className="inline-flex items-center gap-1 rounded border border-[#272B33] bg-[#1A1D22] px-2.5 py-1 text-xs text-[#38B583] disabled:opacity-50"
              >
                <BatteryCharging className="h-3 w-3" /> Recharge
              </button>
            </div>
          </div>

          {/* OpenStreetMap Search & Geofence Drawing Bar */}
          <div className="rounded border border-[#272B33] bg-[#0B0C0E] p-2.5 space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <form onSubmit={handleOsmSearch} className="flex flex-1 min-w-[200px] gap-1.5">
                <div className="relative flex-1">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#5C6370]" />
                  <input
                    type="text"
                    value={osmQuery}
                    onChange={(e) => setOsmQuery(e.target.value)}
                    placeholder="Search OpenStreetMap location..."
                    className="w-full rounded border border-[#272B33] bg-[#121417] py-1 pl-8 pr-2 text-xs text-[#ECEFF4] placeholder-[#5C6370] focus:border-[#E5854B] focus:outline-none"
                  />
                </div>
                <button
                  type="submit"
                  disabled={busyAction !== null || !osmQuery.trim()}
                  className="rounded bg-[#E5854B] px-2.5 py-1 text-xs font-semibold text-[#0B0C0E] disabled:opacity-50"
                >
                  OSM Search
                </button>
              </form>

              <button
                onClick={() => setTileMode((m) => (m === 'osm' ? 'dark' : 'osm'))}
                className="inline-flex items-center gap-1 rounded border border-[#272B33] bg-[#121417] px-2 py-1 text-[11px] text-[#ECEFF4]"
              >
                <Globe className="h-3 w-3 text-[#E5854B]" /> {tileMode === 'osm' ? 'OSM' : 'Dark'}
              </button>
              <button
                onClick={handleReverseGeocode}
                disabled={busyAction !== null}
                className="inline-flex items-center gap-1 rounded border border-[#272B33] bg-[#121417] px-2 py-1 text-[11px] text-[#ECEFF4]"
              >
                <MapPin className="h-3 w-3 text-[#38B583]" /> Reverse
              </button>
              <button
                onClick={handleLoadOsmFeatures}
                disabled={busyAction !== null}
                className="inline-flex items-center gap-1 rounded border border-[#272B33] bg-[#121417] px-2 py-1 text-[11px] text-[#ECEFF4]"
              >
                <Layers className="h-3 w-3 text-[#E6B445]" /> OSM Features
              </button>
              <button
                onClick={() => {
                  setDrawingMode((v) => !v);
                  setDraftPoints([]);
                }}
                className={`inline-flex items-center gap-1 rounded border px-2 py-1 text-[11px] ${
                  drawingMode
                    ? 'border-[#E6B445] bg-[#E6B445]/15 text-[#E6B445]'
                    : 'border-[#272B33] bg-[#121417] text-[#ECEFF4]'
                }`}
              >
                <Pentagon className="h-3 w-3" /> {drawingMode ? 'Cancel Draw' : 'Draw Geofence'}
              </button>
            </div>

            {drawingMode && (
              <div className="flex flex-wrap items-center gap-2 border-t border-[#272B33] pt-2 text-xs">
                <input
                  type="text"
                  value={geofenceName}
                  onChange={(e) => setGeofenceName(e.target.value)}
                  className="rounded border border-[#272B33] bg-[#121417] px-2.5 py-1 text-xs text-[#ECEFF4]"
                  placeholder="Geofence name"
                />
                <span className="font-mono text-[10px] text-[#E6B445]">
                  Click map to place vertices ({draftPoints.length} placed)
                </span>
                <button
                  type="button"
                  onClick={handleSaveGeofence}
                  disabled={draftPoints.length < 3 || busyAction !== null}
                  className="rounded bg-[#E6B445] px-2.5 py-1 text-xs font-semibold text-[#0B0C0E] disabled:opacity-40"
                >
                  Save Geofence
                </button>
              </div>
            )}

            {osmResults.length > 0 && (
              <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                {osmResults.map((item) => (
                  <button
                    key={item.place_id}
                    type="button"
                    onClick={() => handleRelocateToOsm(item.latitude, item.longitude, item.display_name)}
                    className="flex items-center justify-between rounded border border-[#272B33] bg-[#121417] px-2.5 py-1.5 text-left text-[11px] hover:border-[#E5854B]"
                  >
                    <span className="truncate pr-2 text-[#ECEFF4]">{item.display_name}</span>
                    <span className="font-mono text-[10px] text-[#E5854B]">Move</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          {!loading && (
            <PropertyMap
              zones={zones}
              geofences={geofences}
              drone={drone}
              telemetry={telemetry}
              osmFeatures={osmFeatures}
              tileMode={tileMode}
              heightClass="h-[360px]"
              showRoute={showRoute}
              showZones={showZones}
              followDrone={followDrone}
              centerTrigger={centerTrigger}
              drawingMode={drawingMode}
              draftPoints={draftPoints}
              onAddDraftPoint={(pt) => setDraftPoints((prev) => [...prev, pt])}
              onDispatchZone={(zoneName) => handleStepOrDispatch(zoneName)}
            />
          )}

          {/* Zone Dispatch + Viewport Controls */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#272B33] pt-3 text-xs">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="inline-flex items-center gap-1 font-mono text-[10px] uppercase text-[#8B929E]">
                <Navigation className="h-3 w-3 text-[#E5854B]" /> Dispatch:
              </span>
              {zones.map((z) => (
                <button
                  key={z.id}
                  onClick={() => handleStepOrDispatch(z.name)}
                  disabled={busyAction !== null}
                  className={`rounded border px-2 py-0.5 text-[11px] ${
                    drone?.current_location === z.name
                      ? 'border-[#E5854B] bg-[#E5854B]/15 text-[#E5854B]'
                      : 'border-[#272B33] bg-[#0B0C0E] text-[#ECEFF4] hover:border-[#E5854B]/50'
                  }`}
                >
                  {z.name}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                onClick={() => setFollowDrone((v) => !v)}
                className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] ${
                  followDrone
                    ? 'border-[#38B583]/50 bg-[#38B583]/10 text-[#38B583]'
                    : 'border-[#272B33] bg-[#0B0C0E] text-[#8B929E]'
                }`}
              >
                <Crosshair className="h-3 w-3" /> Follow
              </button>
              <button
                onClick={() => setCenterTrigger((c) => c + 1)}
                className="inline-flex items-center gap-1 rounded border border-[#272B33] bg-[#0B0C0E] px-2 py-0.5 text-[11px] text-[#ECEFF4]"
              >
                Center
              </button>
              <button
                onClick={() => setShowRoute((v) => !v)}
                className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] ${
                  showRoute
                    ? 'border-[#E5854B]/50 bg-[#E5854B]/10 text-[#E5854B]'
                    : 'border-[#272B33] bg-[#0B0C0E] text-[#8B929E]'
                }`}
              >
                <Route className="h-3 w-3" /> Route
              </button>
              <button
                onClick={() => setShowZones((v) => !v)}
                className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] ${
                  showZones
                    ? 'border-[#38B583]/50 bg-[#38B583]/10 text-[#38B583]'
                    : 'border-[#272B33] bg-[#0B0C0E] text-[#8B929E]'
                }`}
              >
                <Layers className="h-3 w-3" /> Zones
              </button>
            </div>
          </div>

          {geofences.length > 0 && (
            <div className="flex flex-wrap gap-2 border-t border-[#272B33] pt-2.5 text-xs">
              {geofences.map((gf) => (
                <span
                  key={gf.id}
                  className="inline-flex items-center gap-2 rounded border border-[#E6B445]/40 bg-[#0B0C0E] px-2.5 py-1 text-[11px] text-[#ECEFF4]"
                >
                  {gf.name} ({gf.points.length} pts)
                  <button
                    onClick={() => handleDeleteGeofence(gf.id)}
                    className="text-[#E05252] hover:opacity-80"
                    title="Delete geofence"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>

        {/* Right 5 Cols: Avionics Readouts + Chart + Waypoint Log */}
        <div className="lg:col-span-5 space-y-4">
          <div className="grid grid-cols-2 divide-x divide-y divide-[#272B33] rounded-md border border-[#272B33] bg-[#121417] sm:grid-cols-4">
            {[
              { label: 'LAT', value: drone ? drone.latitude.toFixed(5) : '--' },
              { label: 'LON', value: drone ? drone.longitude.toFixed(5) : '--' },
              { label: 'ALT', value: drone ? `${drone.altitude.toFixed(1)}m` : '--' },
              { label: 'SPD', value: drone ? `${drone.speed.toFixed(1)}m/s` : '--' },
              { label: 'HDG', value: drone ? `${drone.heading.toFixed(0)}°` : '--' },
              { label: 'BAT', value: drone ? `${drone.battery_level.toFixed(1)}%` : '--' },
              { label: 'MODE', value: drone ? drone.status.toUpperCase() : '--' },
              { label: 'ZONE', value: drone ? drone.current_location : '--' },
            ].map((m) => (
              <div key={m.label} className="p-3">
                <div className="font-mono text-[10px] text-[#5C6370]">{m.label}</div>
                <div className="mt-1 truncate font-mono text-xs font-semibold text-[#ECEFF4]">{m.value}</div>
              </div>
            ))}
          </div>

          <div className="rounded-md border border-[#272B33] bg-[#121417] p-4 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[#ECEFF4]">Telemetry Curve</span>
              <div className="inline-flex rounded border border-[#272B33] bg-[#0B0C0E] p-0.5">
                {(['altitude', 'battery', 'speed'] as const).map((tab) => (
                  <button
                    key={tab}
                    onClick={() => setChartTab(tab)}
                    className={`rounded-sm px-2 py-0.5 font-mono text-[10px] uppercase ${
                      chartTab === tab ? 'bg-[#1A1D22] text-[#E5854B]' : 'text-[#8B929E]'
                    }`}
                  >
                    {tab}
                  </button>
                ))}
              </div>
            </div>
            <div className="h-44">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={chartData}>
                  <CartesianGrid stroke="#272B33" strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="time" stroke="#8B929E" fontSize={10} />
                  <YAxis stroke="#8B929E" fontSize={10} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#121417',
                      borderColor: '#272B33',
                      borderRadius: '6px',
                      fontSize: '11px',
                    }}
                  />
                  <Line
                    type="monotone"
                    dataKey={chartTab}
                    name={chartMeta.label}
                    stroke={chartMeta.color}
                    strokeWidth={2}
                    dot={false}
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="rounded-md border border-[#272B33] bg-[#121417] p-4">
            <div className="mb-2.5 flex items-center justify-between">
              <span className="text-xs font-semibold text-[#ECEFF4]">Recent Waypoint Samples</span>
              <span className="font-mono text-[10px] text-[#8B929E]">{telemetry.length} total</span>
            </div>
            <div className="max-h-48 overflow-y-auto divide-y divide-[#272B33] text-[11px] font-mono">
              {telemetry.slice(-8).reverse().map((t) => (
                <div key={t.id} className="flex items-center justify-between py-1.5">
                  <span className="text-[#ECEFF4]">{t.location}</span>
                  <span className="text-[#8B929E]">{t.altitude}m · {t.battery_level}%</span>
                  <span className="text-[#5C6370]">{new Date(t.timestamp).toLocaleTimeString()}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </motion.div>
  );
};
