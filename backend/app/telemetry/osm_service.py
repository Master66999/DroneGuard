"""OpenStreetMap (Nominatim & Overpass) JSON API integration for DroneGuard AI."""

from __future__ import annotations

from typing import Any

import httpx


OSM_HEADERS = {
    "Accept": "application/json",
    "User-Agent": "DroneGuard-AI/1.0 (Autonomous Drone Security Platform)",
}

NOMINATIM_BASE = "https://nominatim.openstreetmap.org"
OVERPASS_URLS = [
    "https://overpass-api.de/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
    "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
]


async def osm_search_location(query: str, limit: int = 5) -> dict[str, Any]:
    """Search real-world addresses/places via OpenStreetMap Nominatim JSON API."""
    params = {
        "q": query,
        "format": "jsonv2",
        "addressdetails": 1,
        "limit": limit,
    }
    try:
        async with httpx.AsyncClient(timeout=12.0, headers=OSM_HEADERS) as client:
            resp = await client.get(f"{NOMINATIM_BASE}/search", params=params)
            if resp.status_code == 200:
                items = resp.json()
                results = [
                    {
                        "place_id": item.get("place_id"),
                        "display_name": item.get("display_name"),
                        "latitude": float(item["lat"]),
                        "longitude": float(item["lon"]),
                        "type": item.get("type"),
                        "category": item.get("category"),
                    }
                    for item in items
                ]
                return {"source": "openstreetmap-nominatim", "query": query, "results": results}
            return {
                "source": "openstreetmap-nominatim",
                "query": query,
                "results": [],
                "error": f"OSM Nominatim returned HTTP {resp.status_code}",
            }
    except Exception as exc:
        return {
            "source": "openstreetmap-nominatim",
            "query": query,
            "results": [],
            "error": str(exc),
        }


async def osm_reverse_geocode(lat: float, lon: float) -> dict[str, Any]:
    """Reverse-geocode GPS coordinates to an OpenStreetMap address."""
    params = {"lat": lat, "lon": lon, "format": "jsonv2", "addressdetails": 1}
    try:
        async with httpx.AsyncClient(timeout=12.0, headers=OSM_HEADERS) as client:
            resp = await client.get(f"{NOMINATIM_BASE}/reverse", params=params)
            if resp.status_code == 200:
                data = resp.json()
                return {
                    "source": "openstreetmap-nominatim",
                    "latitude": lat,
                    "longitude": lon,
                    "display_name": data.get("display_name", "Unknown OSM location"),
                    "address": data.get("address", {}),
                }
            return {
                "source": "openstreetmap-nominatim",
                "latitude": lat,
                "longitude": lon,
                "display_name": f"Coordinates {lat:.5f}, {lon:.5f}",
                "error": f"HTTP {resp.status_code}",
            }
    except Exception as exc:
        return {
            "source": "openstreetmap-nominatim",
            "latitude": lat,
            "longitude": lon,
            "display_name": f"Coordinates {lat:.5f}, {lon:.5f}",
            "error": str(exc),
        }


async def osm_nearby_features(lat: float, lon: float, radius_m: int = 250) -> dict[str, Any]:
    """Fetch nearby buildings, gates, roads, and parking from OpenStreetMap Overpass JSON API."""
    query = (
        f"[out:json][timeout:10];"
        f"("
        f'way["building"](around:{radius_m},{lat},{lon});'
        f'way["highway"](around:{radius_m},{lat},{lon});'
        f'node["barrier"](around:{radius_m},{lat},{lon});'
        f'way["amenity"="parking"](around:{radius_m},{lat},{lon});'
        f");"
        f"out center 25;"
    )
    last_error = "No Overpass mirror responded"
    async with httpx.AsyncClient(timeout=12.0, headers=OSM_HEADERS) as client:
        for url in OVERPASS_URLS:
            try:
                resp = await client.post(url, data={"data": query})
                if resp.status_code == 200:
                    elements = resp.json().get("elements", [])
                    features = []
                    for el in elements:
                        center = el.get("center") or (
                            {"lat": el["lat"], "lon": el["lon"]}
                            if "lat" in el and "lon" in el
                            else None
                        )
                        if not center:
                            continue
                        tags = el.get("tags", {})
                        kind = (
                            "building"
                            if "building" in tags
                            else ("road" if "highway" in tags else ("barrier" if "barrier" in tags else "parking"))
                        )
                        label = tags.get("name") or tags.get("highway") or tags.get("barrier") or kind
                        features.append(
                            {
                                "id": el.get("id"),
                                "kind": kind,
                                "label": str(label),
                                "latitude": float(center["lat"]),
                                "longitude": float(center["lon"]),
                                "tags": tags,
                            }
                        )
                    return {
                        "source": "openstreetmap-overpass",
                        "count": len(features),
                        "features": features,
                    }
                last_error = f"HTTP {resp.status_code}"
            except Exception as exc:
                last_error = str(exc)
    return {"source": "openstreetmap-overpass", "count": 0, "features": [], "error": last_error}
