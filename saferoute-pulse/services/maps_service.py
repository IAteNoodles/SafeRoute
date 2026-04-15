"""
Google Maps Platform service wrapper.

APIs covered
------------
- Geocoding API          geocode()
- Places Autocomplete API  autocomplete()
- Routes API v2          get_routes()
- Roads API              snap_to_roads(), get_speed_limits()
- Distance Matrix API    distance_matrix()
- Weather API            get_weather()
"""

from __future__ import annotations

import logging
from typing import Any

import requests
from requests import HTTPError, RequestException, Timeout

logger = logging.getLogger(__name__)

# ── API base URLs ─────────────────────────────────────────────────────────────

_GEOCODING_URL     = "https://maps.googleapis.com/maps/api/geocode/json"
_ROUTES_URL        = "https://routes.googleapis.com/directions/v2:computeRoutes"
_ROADS_SNAP_URL    = "https://roads.googleapis.com/v1/snapToRoads"
_ROADS_SPEED_URL   = "https://roads.googleapis.com/v1/speedLimits"
_PLACES_AC_URL     = "https://maps.googleapis.com/maps/api/place/autocomplete/json"
_DIST_MATRIX_URL   = "https://maps.googleapis.com/maps/api/distancematrix/json"
_WEATHER_URL       = "https://weather.googleapis.com/v1/currentConditions:lookup"

# ── Custom exception ──────────────────────────────────────────────────────────

class MapsServiceError(Exception):
    """Raised when a Maps Platform API call fails in an expected way."""


# ── Service class ─────────────────────────────────────────────────────────────

class MapsService:
    """Thin, testable wrapper around the Google Maps Platform REST APIs.

    All methods raise :exc:`MapsServiceError` for known API failures.
    Network / timeout errors propagate as :exc:`requests.RequestException`.

    Args:
        api_key:         Google Maps Platform API key.
        default_timeout: Default HTTP timeout in seconds.
    """

    def __init__(self, api_key: str, default_timeout: int = 10) -> None:
        if not api_key:
            logger.warning("MapsService initialised with an empty API key.")
        self._key    = api_key
        self._timeout = default_timeout
        self._session = requests.Session()
        self._session.headers.update({"Accept": "application/json"})

    # ── Geocoding API ─────────────────────────────────────────────────────────

    def geocode(self, address: str) -> dict[str, Any]:
        """Convert a human-readable address to a lat/lng coordinate.

        Args:
            address: Street address or place name.

        Returns:
            ``{"lat": float, "lng": float, "formatted_address": str, "place_id": str}``

        Raises:
            MapsServiceError: If the API returns a non-OK status or no results.
        """
        data = self._get(_GEOCODING_URL, {"address": address, "key": self._key})
        if data.get("status") != "OK" or not data.get("results"):
            raise MapsServiceError(
                f"Geocoding failed for '{address}' — status: {data.get('status')}"
            )
        result = data["results"][0]
        loc    = result["geometry"]["location"]
        return {
            "lat":               loc["lat"],
            "lng":               loc["lng"],
            "formatted_address": result.get("formatted_address", address),
            "place_id":          result.get("place_id", ""),
        }

    # ── Places Autocomplete API ───────────────────────────────────────────────

    def autocomplete(self, query: str, session_token: str = "") -> list[dict[str, str]]:
        """Return up to 5 place predictions for a partial query string.

        Args:
            query:         Partial address or place name (≥ 2 chars recommended).
            session_token: Optional billing session token.

        Returns:
            List of ``{"place_id", "description", "main_text", "secondary_text"}``.
        """
        params: dict[str, Any] = {
            "input": query,
            "key":   self._key,
            "types": "geocode|establishment",
        }
        if session_token:
            params["sessiontoken"] = session_token

        data = self._get(_PLACES_AC_URL, params)
        predictions = []
        for pred in data.get("predictions", [])[:5]:
            sf = pred.get("structured_formatting", {})
            predictions.append({
                "place_id":       pred["place_id"],
                "description":    pred["description"],
                "main_text":      sf.get("main_text", pred["description"]),
                "secondary_text": sf.get("secondary_text", ""),
            })
        return predictions

    # ── Routes API v2 ─────────────────────────────────────────────────────────

    def get_routes(
        self,
        origin:      dict[str, Any],
        destination: dict[str, Any],
        travel_mode: str = "WALK",
    ) -> list[dict[str, Any]]:
        """Fetch up to 3 alternative routes via Routes API v2.

        Args:
            origin:      ``{"lat": float, "lng": float}``
            destination: ``{"lat": float, "lng": float}``
            travel_mode: One of WALK, DRIVE, BICYCLE, TRANSIT.

        Returns:
            List of normalised route dicts.

        Raises:
            MapsServiceError: If the API returns an error.
        """
        payload = {
            "origin":                   self._waypoint(origin),
            "destination":              self._waypoint(destination),
            "travelMode":               travel_mode,
            "routingPreference":        "TRAFFIC_AWARE_OPTIMAL" if travel_mode == "DRIVE" else "TRAFFIC_UNAWARE",
            "computeAlternativeRoutes": True,
            "languageCode":             "en-US",
            "units":                    "METRIC",
        }
        headers = {
            "Content-Type":     "application/json",
            "X-Goog-Api-Key":   self._key,
            "X-Goog-FieldMask": (
                "routes.duration,routes.distanceMeters,"
                "routes.polyline.encodedPolyline,"
                "routes.description,routes.warnings,"
                "routes.localizedValues,"
                "routes.legs.steps.navigationInstruction,"
                "routes.legs.steps.distanceMeters,"
                "routes.legs.steps.staticDuration"
            ),
        }
        resp = self._session.post(
            _ROUTES_URL,
            json=payload,
            headers=headers,
            timeout=self._timeout,
        )
        self._raise_for_status(resp, "Routes API")
        data   = resp.json()
        routes = []

        for i, rt in enumerate(data.get("routes", [])):
            lv      = rt.get("localizedValues", {})
            dur_str = rt.get("duration", "0s")
            dur_s   = int(dur_str.rstrip("s") or 0) if dur_str.endswith("s") else 0
            dist_m  = rt.get("distanceMeters", 0)

            routes.append({
                "id":               f"route_{i}",
                "name":             f"Route {chr(65 + i)}",
                "polyline":         rt.get("polyline", {}).get("encodedPolyline", ""),
                "duration_seconds": dur_s,
                "duration_text":    lv.get("duration", {}).get("text") or self._fmt_duration(dur_s),
                "distance_meters":  dist_m,
                "distance_text":    lv.get("distance", {}).get("text") or self._fmt_distance(dist_m),
                "description":      rt.get("description", ""),
                "warnings":         rt.get("warnings", []),
                "legs":             self._process_legs(rt.get("legs", [])),
            })

        return routes

    # ── Roads API — Snap to Roads ─────────────────────────────────────────────

    def snap_to_roads(
        self,
        path: list[dict[str, float]],
        interpolate: bool = False,
    ) -> list[dict[str, Any]]:
        """Snap a list of coordinates to the nearest road segment.

        Args:
            path:        List of ``{"lat": float, "lng": float}`` dicts (max 100).
            interpolate: If True, the API inserts extra snapped points.

        Returns:
            List of snapped ``{"lat", "lng", "placeId", "originalIndex"}`` dicts.
        """
        path_str = "|".join(f"{p['lat']},{p['lng']}" for p in path[:100])
        data = self._get(_ROADS_SNAP_URL, {
            "path":        path_str,
            "interpolate": str(interpolate).lower(),
            "key":         self._key,
        })
        return [
            {
                "lat":           pt["location"]["latitude"],
                "lng":           pt["location"]["longitude"],
                "placeId":       pt.get("placeId", ""),
                "originalIndex": pt.get("originalIndex"),
            }
            for pt in data.get("snappedPoints", [])
        ]

    # ── Roads API — Speed Limits ──────────────────────────────────────────────

    def get_speed_limits(self, place_ids: list[str]) -> list[dict[str, Any]]:
        """Return speed-limit data for up to 100 road segments.

        Args:
            place_ids: List of Roads API place IDs.

        Returns:
            Raw ``speedLimits`` list from the Roads API response.
        """
        data = self._get(_ROADS_SPEED_URL, {
            "placeId": place_ids[:100],
            "key":     self._key,
        })
        return data.get("speedLimits", [])

    # ── Distance Matrix API ───────────────────────────────────────────────────

    def distance_matrix(
        self,
        origins:      list[dict[str, float]],
        destinations: list[dict[str, float]],
        mode:         str = "walking",
    ) -> dict[str, Any]:
        """Compare multiple origin→destination pairs.

        Args:
            origins:      List of ``{"lat", "lng"}`` dicts.
            destinations: List of ``{"lat", "lng"}`` dicts.
            mode:         walking | driving | bicycling | transit

        Returns:
            Raw Distance Matrix API response dict.
        """
        return self._get(_DIST_MATRIX_URL, {
            "origins":      "|".join(f"{o['lat']},{o['lng']}" for o in origins),
            "destinations": "|".join(f"{d['lat']},{d['lng']}" for d in destinations),
            "mode":         mode.lower(),
            "key":          self._key,
        })

    # ── Weather API ───────────────────────────────────────────────────────────

    def get_weather(self, lat: float, lng: float) -> dict[str, Any]:
        """Return current weather conditions for a location.

        Args:
            lat: Latitude.
            lng: Longitude.

        Returns:
            Raw Weather API ``currentConditions`` dict.

        Raises:
            MapsServiceError: If the API returns an error status.
        """
        data = self._get(_WEATHER_URL, {
            "location.latitude":  lat,
            "location.longitude": lng,
            "key":                self._key,
        })
        return data

    # ── Private helpers ───────────────────────────────────────────────────────

    def _get(self, url: str, params: dict[str, Any]) -> dict[str, Any]:
        """Execute an authenticated GET request and return parsed JSON.

        Raises:
            MapsServiceError: On non-2xx responses.
            RequestException: On network/timeout errors (propagates).
        """
        try:
            resp = self._session.get(url, params=params, timeout=self._timeout)
        except Timeout:
            raise MapsServiceError(f"Request timed out: {url}")
        except RequestException as exc:
            raise MapsServiceError(f"Network error: {exc}") from exc

        self._raise_for_status(resp, url)
        return resp.json()

    @staticmethod
    def _raise_for_status(resp: requests.Response, label: str) -> None:
        """Raise MapsServiceError for non-2xx HTTP responses."""
        try:
            resp.raise_for_status()
        except HTTPError as exc:
            raise MapsServiceError(
                f"{label} returned HTTP {resp.status_code}: {resp.text[:200]}"
            ) from exc

    @staticmethod
    def _waypoint(loc: dict[str, Any]) -> dict[str, Any]:
        """Build a Routes API waypoint from a lat/lng dict."""
        return {
            "location": {
                "latLng": {
                    "latitude":  float(loc["lat"]),
                    "longitude": float(loc["lng"]),
                }
            }
        }

    @staticmethod
    def _fmt_duration(seconds: int) -> str:
        if seconds < 60:
            return f"{seconds} sec"
        m = seconds // 60
        return f"{m} min" if m < 60 else f"{m // 60}h {m % 60}m"

    @staticmethod
    def _fmt_distance(meters: int) -> str:
        return f"{meters} m" if meters < 1000 else f"{meters / 1000:.1f} km"

    @staticmethod
    def _process_legs(legs: list[dict[str, Any]]) -> list[dict[str, Any]]:
        processed = []
        for leg in legs:
            steps = [
                {
                    "instruction":     step.get("navigationInstruction", {}).get("instructions", ""),
                    "distance_meters": step.get("distanceMeters", 0),
                    "duration":        step.get("staticDuration", ""),
                }
                for step in leg.get("steps", [])
            ]
            processed.append({
                "distance_meters": leg.get("distanceMeters", 0),
                "steps":           steps,
            })
        return processed
