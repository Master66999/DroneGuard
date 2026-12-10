"""Telemetry Processing Agent & Flight Path Simulator."""

from __future__ import annotations

import math
from datetime import datetime, timedelta, timezone
from typing import Optional

from sqlalchemy import func
from sqlalchemy.orm import Session

from app.models.models import Drone, Telemetry


DEFAULT_ZONES = [
    {
        "id": "main-gate",
        "name": "Main Gate",
        "restricted": True,
        "latitude": 37.76885,
        "longitude": -122.39045,
        "radius_m": 45,
        "description": "Primary perimeter entry checkpoint and vehicle access gate",
    },
    {
        "id": "parking-area",
        "name": "Parking Area",
        "restricted": False,
        "latitude": 37.76915,
        "longitude": -122.38865,
        "radius_m": 60,
        "description": "Staff and authorized visitor vehicle parking bay",
    },
    {
        "id": "loading-zone",
        "name": "Loading Zone",
        "restricted": False,
        "latitude": 37.76805,
        "longitude": -122.38795,
        "radius_m": 55,
        "description": "Warehouse freight bays 1-4 and logistics staging area",
    },
    {
        "id": "restricted-storage",
        "name": "Restricted Storage Area",
        "restricted": True,
        "latitude": 37.76765,
        "longitude": -122.38965,
        "radius_m": 50,
        "description": "High-value inventory vault and bonded storage yard",
    },
]

PATROL_WAYPOINTS = [
    ("Main Gate", 37.76885, -122.39045, 34.0),
    ("Parking Area", 37.76915, -122.38865, 38.5),
    ("Loading Zone", 37.76805, -122.38795, 36.0),
    ("Restricted Storage Area", 37.76765, -122.38965, 40.0),
]


def _bearing_deg(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Compute compass bearing in degrees between two GPS points."""
    phi1, phi2 = math.radians(lat1), math.radians(lat2)
    dlon = math.radians(lon2 - lon1)
    y = math.sin(dlon) * math.cos(phi2)
    x = math.cos(phi1) * math.sin(phi2) - math.sin(phi1) * math.cos(phi2) * math.cos(dlon)
    return (math.degrees(math.atan2(y, x)) + 360.0) % 360.0


def find_nearest_telemetry(
    db: Session,
    drone_id: int,
    target_time: datetime,
    max_delta_sec: int = 900,
) -> Optional[Telemetry]:
    """Correlate a timestamped video frame with the nearest drone telemetry sample."""
    if target_time.tzinfo is None:
        target_time = target_time.replace(tzinfo=timezone.utc)

    window_start = target_time - timedelta(seconds=max_delta_sec)
    window_end = target_time + timedelta(seconds=max_delta_sec)

    candidates = (
        db.query(Telemetry)
        .filter(
            Telemetry.drone_id == drone_id,
            Telemetry.timestamp >= window_start,
            Telemetry.timestamp <= window_end,
        )
        .all()
    )
    if not candidates:
        return (
            db.query(Telemetry)
            .filter(Telemetry.drone_id == drone_id)
            .order_by(func.abs(func.julianday(Telemetry.timestamp) - func.julianday(target_time)))
            .first()
        )

    def _diff(row: Telemetry) -> float:
        ts = row.timestamp
        if ts.tzinfo is None:
            ts = ts.replace(tzinfo=timezone.utc)
        return abs((ts - target_time).total_seconds())

    return min(candidates, key=_diff)


def generate_telemetry_for_location(
    location_name: str,
    timestamp: datetime,
    battery_level: float = 88.0,
    speed: float = 4.8,
    flight_status: str = "patrolling",
    step_idx: int = 0,
    zones: Optional[list[dict]] = None,
) -> dict:
    """Create a realistic timestamped telemetry point near a named zone."""
    zone_list = zones or DEFAULT_ZONES
    zone = next((z for z in zone_list if z["name"].lower() == location_name.lower()), zone_list[0])
    angle = (step_idx * 35) % 360
    rad = math.radians(angle)
    lat = round(zone["latitude"] + math.sin(rad) * 0.00012, 6)
    lon = round(zone["longitude"] + math.cos(rad) * 0.00014, 6)
    alt = round(34.0 + 3.5 * math.sin(rad), 1)
    heading = round((angle + 90) % 360, 1)
    return {
        "timestamp": timestamp,
        "latitude": lat,
        "longitude": lon,
        "altitude": alt,
        "speed": round(speed, 2),
        "heading": heading,
        "battery_level": round(max(5.0, min(100.0, battery_level)), 1),
        "flight_status": flight_status,
        "location": zone["name"],
    }


def advance_patrol_telemetry(
    db: Session,
    drone: Drone,
    step_index: int,
    zones: Optional[list[dict]] = None,
) -> Telemetry:
    """Advance the active drone along the perimeter patrol path and persist a telemetry sample."""
    waypoints = (
        [(z["name"], z["latitude"], z["longitude"], 36.0 + (i % 3) * 2.0) for i, z in enumerate(zones)]
        if zones
        else PATROL_WAYPOINTS
    )
    seg_len = 8
    wp_idx = (step_index // seg_len) % len(waypoints)
    next_wp_idx = (wp_idx + 1) % len(waypoints)
    t = (step_index % seg_len) / float(seg_len)

    loc_a, lat_a, lon_a, alt_a = waypoints[wp_idx]
    loc_b, lat_b, lon_b, alt_b = waypoints[next_wp_idx]

    lat = round(lat_a + (lat_b - lat_a) * t, 6)
    lon = round(lon_a + (lon_b - lon_a) * t, 6)
    alt = round(alt_a + (alt_b - alt_a) * t + 0.8 * math.sin(step_index * 0.6), 1)
    heading = round(_bearing_deg(lat_a, lon_a, lat_b, lon_b), 1)
    speed = round(5.2 + 1.1 * math.cos(step_index * 0.4), 2)
    location = loc_a if t < 0.5 else loc_b
    new_battery = round(max(12.0, drone.battery_level - 0.15), 1)

    now = datetime.now(timezone.utc)
    record = Telemetry(
        drone_id=drone.id,
        timestamp=now,
        latitude=lat,
        longitude=lon,
        altitude=alt,
        speed=speed,
        heading=heading,
        battery_level=new_battery,
        flight_status="patrolling",
        location=location,
    )
    db.add(record)

    drone.latitude = lat
    drone.longitude = lon
    drone.altitude = alt
    drone.speed = speed
    drone.heading = heading
    drone.battery_level = new_battery
    drone.current_location = location
    drone.status = "patrolling"
    db.flush()
    return record
