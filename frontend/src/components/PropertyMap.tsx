import React, { useEffect, useRef } from 'react';
import {
  LeafletMap,
  TileLayer,
  Circle,
  CircleMarker,
  Marker,
  Polyline,
  Polygon,
  DivIcon,
  LayerGroup,
} from 'leaflet';
import 'leaflet/styles.css';
import type { CustomGeofence, DroneStatus, TelemetryPoint, ZoneConfig } from '../types';

export interface OsmFeatureMarker {
  id: number;
  kind: string;
  label: string;
  latitude: number;
  longitude: number;
}

interface Props {
  zones: ZoneConfig[];
  geofences?: CustomGeofence[];
  drone?: DroneStatus | null;
  telemetry?: TelemetryPoint[];
  osmFeatures?: OsmFeatureMarker[];
  tileMode?: 'dark' | 'osm';
  heightClass?: string;
  showRoute?: boolean;
  showZones?: boolean;
  followDrone?: boolean;
  centerTrigger?: number;
  drawingMode?: boolean;
  draftPoints?: [number, number][];
  onAddDraftPoint?: (pt: [number, number]) => void;
  onDispatchZone?: (zoneName: string) => void;
}

const droneIcon = new DivIcon({
  className: 'custom-drone-marker',
  html: `<div style="width:18px;height:18px;border-radius:9999px;background:#E5854B;border:3px solid #0B0C0E;box-shadow:0 0 0 2px #E5854B;"></div>`,
  iconSize: [18, 18],
  iconAnchor: [9, 9],
});

export const PropertyMap: React.FC<Props> = ({
  zones,
  geofences = [],
  drone,
  telemetry = [],
  osmFeatures = [],
  tileMode = 'dark',
  heightClass = 'h-72',
  showRoute = true,
  showZones = true,
  followDrone = true,
  centerTrigger = 0,
  drawingMode = false,
  draftPoints = [],
  onAddDraftPoint,
  onDispatchZone,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<LeafletMap | null>(null);
  const tileLayerRef = useRef<TileLayer | null>(null);
  const zonesLayerRef = useRef<LayerGroup | null>(null);
  const geofenceLayerRef = useRef<LayerGroup | null>(null);
  const osmLayerRef = useRef<LayerGroup | null>(null);
  const routeLayerRef = useRef<LayerGroup | null>(null);
  const droneMarkerRef = useRef<Marker | null>(null);
  const onDispatchRef = useRef(onDispatchZone);
  onDispatchRef.current = onDispatchZone;
  const drawingModeRef = useRef(drawingMode);
  drawingModeRef.current = drawingMode;
  const onAddDraftRef = useRef(onAddDraftPoint);
  onAddDraftRef.current = onAddDraftPoint;

  const centerLat = drone?.latitude || zones[0]?.latitude || 37.7685;
  const centerLon = drone?.longitude || zones[0]?.longitude || -122.3892;

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = new LeafletMap(containerRef.current, {
      center: [centerLat, centerLon],
      zoom: 17,
      scrollWheelZoom: true,
    });

    const zonesGroup = new LayerGroup().addTo(map);
    const gfGroup = new LayerGroup().addTo(map);
    const osmGroup = new LayerGroup().addTo(map);
    const routeGroup = new LayerGroup().addTo(map);

    map.on('click', (evt: any) => {
      if (drawingModeRef.current && onAddDraftRef.current && evt?.latlng) {
        onAddDraftRef.current([
          Number(evt.latlng.lat.toFixed(6)),
          Number(evt.latlng.lng.toFixed(6)),
        ]);
      }
    });

    mapRef.current = map;
    zonesLayerRef.current = zonesGroup;
    geofenceLayerRef.current = gfGroup;
    osmLayerRef.current = osmGroup;
    routeLayerRef.current = routeGroup;

    return () => {
      map.remove();
      mapRef.current = null;
      tileLayerRef.current = null;
      zonesLayerRef.current = null;
      geofenceLayerRef.current = null;
      osmLayerRef.current = null;
      routeLayerRef.current = null;
      droneMarkerRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (tileLayerRef.current) {
      map.removeLayer(tileLayerRef.current);
    }
    const layer =
      tileMode === 'osm'
        ? new TileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
            maxZoom: 19,
            attribution: '&copy; OpenStreetMap contributors',
          })
        : new TileLayer('https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png', {
            maxZoom: 19,
            attribution: '&copy; OpenStreetMap &copy; CARTO',
          });
    layer.addTo(map);
    tileLayerRef.current = layer;
  }, [tileMode]);

  useEffect(() => {
    const group = zonesLayerRef.current;
    if (!group) return;
    group.clearLayers();
    if (!showZones) return;

    zones.forEach((z) => {
      const circle = new Circle([z.latitude, z.longitude], {
        radius: z.radius_m,
        color: z.restricted ? '#E05252' : '#38B583',
        fillColor: z.restricted ? '#E05252' : '#38B583',
        fillOpacity: 0.14,
        weight: 1.8,
      });

      const wrapper = document.createElement('div');
      wrapper.className = 'text-xs space-y-1.5';
      const titleEl = document.createElement('div');
      titleEl.className = 'font-semibold';
      titleEl.textContent = z.name;
      const typeEl = document.createElement('div');
      typeEl.className = 'text-[#8B929E]';
      typeEl.textContent = z.restricted ? 'Restricted Zone' : 'Standard Zone';
      const descEl = document.createElement('div');
      descEl.textContent = z.description;
      wrapper.append(titleEl, typeEl, descEl);

      if (onDispatchRef.current) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'mt-1 rounded bg-[#E5854B] px-2.5 py-1 text-[11px] font-semibold text-[#0B0C0E]';
        btn.textContent = 'Dispatch Drone Here';
        btn.onclick = () => onDispatchRef.current?.(z.name);
        wrapper.appendChild(btn);
      }

      circle.bindPopup(wrapper);
      circle.addTo(group);
    });
  }, [zones, showZones]);

  // Render Saved & Draft Custom Polygon Geofences
  useEffect(() => {
    const group = geofenceLayerRef.current;
    if (!group) return;
    group.clearLayers();

    geofences.forEach((gf) => {
      if (gf.points && gf.points.length >= 3) {
        const poly = new Polygon(gf.points, {
          color: gf.restricted ? '#E05252' : '#E6B445',
          fillColor: gf.restricted ? '#E05252' : '#E6B445',
          fillOpacity: 0.22,
          weight: 2,
          dashArray: '4 4',
        });
        poly.bindPopup(
          `<div class="text-xs"><div class="font-semibold">${gf.name}</div><div class="text-[#8B929E]">Custom Polygon Geofence (${gf.points.length} vertices)</div></div>`
        );
        poly.addTo(group);
      }
    });

    if (draftPoints.length > 0) {
      draftPoints.forEach((pt) => {
        new CircleMarker(pt, {
          radius: 4.5,
          color: '#E6B445',
          fillColor: '#E6B445',
          fillOpacity: 1,
          weight: 1,
        }).addTo(group);
      });
      if (draftPoints.length >= 2) {
        new Polyline(draftPoints, {
          color: '#E6B445',
          weight: 2,
          dashArray: '4 4',
        }).addTo(group);
      }
      if (draftPoints.length >= 3) {
        new Polygon(draftPoints, {
          color: '#E6B445',
          fillColor: '#E6B445',
          fillOpacity: 0.18,
          weight: 2,
        }).addTo(group);
      }
    }
  }, [geofences, draftPoints]);

  useEffect(() => {
    const group = osmLayerRef.current;
    if (!group) return;
    group.clearLayers();

    osmFeatures.forEach((feat) => {
      const marker = new CircleMarker([feat.latitude, feat.longitude], {
        radius: 4.5,
        color: '#E6B445',
        fillColor: '#E6B445',
        fillOpacity: 0.8,
        weight: 1,
      });
      marker.bindPopup(
        `<div class="text-xs"><div class="font-semibold capitalize">${feat.kind}: ${feat.label}</div><div class="text-[#8B929E]">Source: OpenStreetMap Overpass</div></div>`
      );
      marker.addTo(group);
    });
  }, [osmFeatures]);

  useEffect(() => {
    const group = routeLayerRef.current;
    if (!group) return;
    group.clearLayers();
    if (!showRoute) return;

    const recent = telemetry.slice(-40);
    const coords: [number, number][] = recent.map((t) => [t.latitude, t.longitude]);
    if (coords.length > 1) {
      new Polyline(coords, {
        color: '#E5854B',
        weight: 2.5,
        dashArray: '5 5',
        opacity: 0.9,
      }).addTo(group);
    }

    recent.forEach((pt) => {
      const dot = new CircleMarker([pt.latitude, pt.longitude], {
        radius: 3.5,
        color: '#E5854B',
        fillColor: '#E5854B',
        fillOpacity: 0.85,
        weight: 1,
      });
      dot.bindPopup(
        `<div class="text-xs space-y-0.5"><div class="font-semibold">${pt.location}</div><div>Time: ${new Date(
          pt.timestamp
        ).toLocaleTimeString()}</div><div>Alt: ${pt.altitude}m · Speed: ${pt.speed} m/s · Bat: ${
          pt.battery_level
        }%</div></div>`
      );
      dot.addTo(group);
    });
  }, [telemetry, showRoute]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !drone) return;

    if (!droneMarkerRef.current) {
      droneMarkerRef.current = new Marker([drone.latitude, drone.longitude], { icon: droneIcon }).addTo(
        map
      );
    } else {
      droneMarkerRef.current.setLatLng([drone.latitude, drone.longitude]);
    }

    droneMarkerRef.current.bindPopup(
      `<div class="text-xs space-y-0.5"><div class="font-semibold">${drone.drone_name}</div><div>Location: ${drone.current_location}</div><div>Alt: ${drone.altitude}m · Speed: ${drone.speed} m/s · Battery: ${drone.battery_level}%</div></div>`
    );

    if (followDrone) {
      map.panTo([drone.latitude, drone.longitude], { animate: true, duration: 0.5 });
    }
  }, [drone, followDrone]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || centerTrigger === 0) return;
    map.setView([centerLat, centerLon], 17, { animate: true });
  }, [centerTrigger]);

  return (
    <div
      className={`relative overflow-hidden rounded-md border bg-[#08090B] ${
        drawingMode ? 'border-[#E6B445] cursor-crosshair' : 'border-[#272B33]'
      } ${heightClass}`}
    >
      <div ref={containerRef} className="h-full w-full z-0" />

      <div className="pointer-events-none absolute bottom-2.5 left-2.5 z-[400] flex flex-wrap items-center gap-3 rounded border border-[#272B33] bg-[#0B0C0E]/92 px-2.5 py-1 font-mono text-[10px] text-[#8B929E]">
        <span className="flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full bg-[#E05252]" /> Restricted
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full bg-[#38B583]" /> Standard
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full bg-[#E5854B]" /> Drone Route
        </span>
        {geofences.length > 0 && (
          <span className="flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-[#E6B445]" /> Geofences ({geofences.length})
          </span>
        )}
        {osmFeatures.length > 0 && (
          <span className="flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-[#7CA7D9]" /> OSM ({osmFeatures.length})
          </span>
        )}
      </div>
    </div>
  );
};
