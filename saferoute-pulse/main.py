"""
SafeRoute Pulse — AegisPath Navigation Engine
Flask backend API

Endpoints
---------
GET  /                   Serve the static frontend (index.html)
GET  /health             Service health check
GET  /api/autocomplete   Places autocomplete (query param: q)
POST /api/geocode        Address → lat/lng
POST /api/routes         Multi-route pathfinding (Routes API v2)
POST /api/analyze        AI safety analysis (Gemini → rule-based fallback)
POST /api/weather        Current weather at a coordinate (Weather API)
POST /api/roads/snap     Snap coordinates to road segments (Roads API)

All endpoints return JSON.  Errors always include {"error": "message"}.
"""

from __future__ import annotations

import logging
import os
from http import HTTPStatus
from typing import Any

from flask import Flask, Response, jsonify, render_template, request
from flask_cors import CORS

from config import Config
from services.ai_service import AIService
from services.fallback_service import FallbackService
from services.maps_service import MapsService, MapsServiceError

# ── Logging ──────────────────────────────────────────────────────────────────

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)-8s %(name)s – %(message)s",
    datefmt="%Y-%m-%dT%H:%M:%S",
)
logger = logging.getLogger(__name__)

# Attach Google Cloud Logging when running on GCP
try:
    import google.cloud.logging as gcp_logging  # type: ignore
    gcp_logging.Client().setup_logging()
    logger.info("Google Cloud Logging attached.")
except Exception:
    pass  # Local or non-GCP environment — standard logging used


# ── Application factory ───────────────────────────────────────────────────────

def create_app(cfg: type[Config] = Config) -> Flask:
    """Create and configure the Flask application.

    Args:
        cfg: Configuration class.  Defaults to :class:`Config`.

    Returns:
        Configured Flask app instance.
    """
    app = Flask(__name__, static_folder="static", template_folder="templates")
    app.config.from_object(cfg)
    CORS(app, resources={r"/api/*": {"origins": "*"}})

    # Services ─────────────────────────────────────────────────────────────
    maps     = MapsService(api_key=cfg.GOOGLE_MAPS_API_KEY)
    ai       = AIService(
        project_id=cfg.GOOGLE_CLOUD_PROJECT,
        location=cfg.GOOGLE_CLOUD_LOCATION,
        model_name=cfg.GEMINI_MODEL,
        gemini_api_key=cfg.GEMINI_API_KEY,
    )
    fallback = FallbackService()

    # ── HTML ─────────────────────────────────────────────────────────────

    @app.route("/")
    def index() -> Response:
        """Serve the single-page application."""
        from flask import send_from_directory
        return send_from_directory(os.path.dirname(os.path.abspath(__file__)), "index.html")

    # ── Health ────────────────────────────────────────────────────────────

    @app.route("/health")
    def health() -> Response:
        """Return service health information."""
        return _ok({
            "status":   "healthy",
            "version":  "1.0.0",
            "ai_mode":  ai.mode,
            "maps_key": bool(cfg.GOOGLE_MAPS_API_KEY and cfg.GOOGLE_MAPS_API_KEY != "YOUR_GOOGLE_MAPS_API_KEY"),
        })

    # ── Autocomplete ─────────────────────────────────────────────────────

    @app.route("/api/autocomplete")
    def autocomplete() -> Response:
        """Return Places Autocomplete predictions for a query string.

        Query params:
            q (str): Partial address or place name (min 2 chars).
        """
        q = request.args.get("q", "").strip()[:200]
        if len(q) < 2:
            return _ok({"predictions": []})
        try:
            preds = maps.autocomplete(q)
            return _ok({"predictions": preds})
        except MapsServiceError as exc:
            logger.warning("Autocomplete error: %s", exc)
            return _ok({"predictions": [], "warning": str(exc)})
        except Exception as exc:  # noqa: BLE001
            logger.error("Autocomplete unexpected error: %s", exc, exc_info=True)
            return _ok({"predictions": []})

    # ── Geocode ───────────────────────────────────────────────────────────

    @app.route("/api/geocode", methods=["POST"])
    def geocode() -> Response:
        """Geocode a single address string to lat/lng.

        Request body (JSON):
            address (str): Human-readable address or place name.
        """
        body    = _json_body()
        address = _require_str(body, "address", max_len=200)
        if address is None:
            return _err("address is required", HTTPStatus.BAD_REQUEST)
        try:
            result = maps.geocode(address)
            return _ok(result)
        except MapsServiceError as exc:
            return _err(str(exc), HTTPStatus.UNPROCESSABLE_ENTITY)
        except Exception as exc:  # noqa: BLE001
            logger.error("Geocode error: %s", exc, exc_info=True)
            return _err("Geocoding failed. Please try again.", HTTPStatus.INTERNAL_SERVER_ERROR)

    # ── Routes ────────────────────────────────────────────────────────────

    @app.route("/api/routes", methods=["POST"])
    def get_routes() -> Response:
        """Fetch up to 3 alternative routes via Routes API v2.

        Request body (JSON):
            origin      (dict):  {"lat": float, "lng": float}
            destination (dict):  {"lat": float, "lng": float}
            mode        (str):   WALK | DRIVE | BICYCLE | TRANSIT
        """
        body        = _json_body()
        origin      = body.get("origin")
        destination = body.get("destination")
        mode        = str(body.get("mode", "WALK")).upper()[:10]

        if not _valid_location(origin):
            return _err("origin must be {lat, lng}", HTTPStatus.BAD_REQUEST)
        if not _valid_location(destination):
            return _err("destination must be {lat, lng}", HTTPStatus.BAD_REQUEST)

        try:
            routes = maps.get_routes(origin, destination, mode)
            return _ok({"routes": routes, "source": "live"})
        except MapsServiceError as exc:
            logger.warning("Routes API error (%s), using fallback: %s", mode, exc)
            routes = fallback.get_routes()
            return _ok({"routes": routes, "source": "fallback", "warning": str(exc)})
        except Exception as exc:  # noqa: BLE001
            logger.error("Routes unexpected error: %s", exc, exc_info=True)
            routes = fallback.get_routes()
            return _ok({"routes": routes, "source": "fallback"})

    # ── Safety Analysis ───────────────────────────────────────────────────

    @app.route("/api/analyze", methods=["POST"])
    def analyze() -> Response:
        """Run AI safety analysis over a list of routes.

        Request body (JSON):
            routes      (list[dict]): Normalised routes from /api/routes.
            origin      (str):        Plain-text origin label.
            destination (str):        Plain-text destination label.
            time_of_day (str):        Optional time context.
        """
        body        = _json_body()
        routes      = body.get("routes")
        origin      = str(body.get("origin",      ""))[:200]
        destination = str(body.get("destination", ""))[:200]
        time_of_day = str(body.get("time_of_day", ""))[:100]

        if not isinstance(routes, list) or not routes:
            return _err("routes must be a non-empty list", HTTPStatus.BAD_REQUEST)

        try:
            analysis = ai.analyze_route_safety(routes, origin, destination, time_of_day)
            return _ok({"analysis": analysis, "source": "ai"})
        except Exception as exc:  # noqa: BLE001
            logger.warning("AI analysis error, using fallback: %s", exc)
            analysis = fallback.get_analysis(routes)
            return _ok({"analysis": analysis, "source": "fallback", "warning": str(exc)})

    # ── Weather ───────────────────────────────────────────────────────────

    @app.route("/api/weather", methods=["POST"])
    def weather() -> Response:
        """Fetch current weather conditions for a coordinate.

        Request body (JSON):
            lat (float)
            lng (float)
        """
        body = _json_body()
        try:
            lat = float(body["lat"])
            lng = float(body["lng"])
        except (KeyError, TypeError, ValueError):
            return _err("lat and lng (numbers) are required", HTTPStatus.BAD_REQUEST)

        try:
            data = maps.get_weather(lat, lng)
            return _ok({"weather": data, "source": "live"})
        except MapsServiceError as exc:
            logger.warning("Weather API error: %s", exc)
            return _ok({"weather": None, "source": "unavailable", "warning": str(exc)})
        except Exception as exc:  # noqa: BLE001
            logger.error("Weather unexpected error: %s", exc, exc_info=True)
            return _ok({"weather": None, "source": "error"})

    # ── Roads — Snap to Roads ─────────────────────────────────────────────

    @app.route("/api/roads/snap", methods=["POST"])
    def snap_roads() -> Response:
        """Snap a list of coordinates to the nearest road segments.

        Request body (JSON):
            path (list[{lat, lng}]): Up to 100 coordinate pairs.
        """
        body = _json_body()
        path = body.get("path", [])

        if not isinstance(path, list) or not path:
            return _err("path must be a non-empty list of {lat, lng}", HTTPStatus.BAD_REQUEST)

        # Validate and clamp to 100 points (Roads API limit)
        safe_path = [p for p in path if _valid_location(p)][:100]
        if not safe_path:
            return _err("path contains no valid {lat, lng} objects", HTTPStatus.BAD_REQUEST)

        try:
            snapped = maps.snap_to_roads(safe_path)
            return _ok({"snapped": snapped})
        except MapsServiceError as exc:
            logger.warning("Roads snap error: %s", exc)
            return _ok({"snapped": safe_path, "warning": str(exc)})
        except Exception as exc:  # noqa: BLE001
            logger.error("Roads unexpected error: %s", exc, exc_info=True)
            return _ok({"snapped": [], "error": "snap failed"})

    # ── Error handlers ────────────────────────────────────────────────────

    @app.errorhandler(404)
    def not_found(_e: Exception) -> Response:
        return _err("Not found", HTTPStatus.NOT_FOUND)

    @app.errorhandler(405)
    def method_not_allowed(_e: Exception) -> Response:
        return _err("Method not allowed", HTTPStatus.METHOD_NOT_ALLOWED)

    @app.errorhandler(500)
    def internal_error(exc: Exception) -> Response:
        logger.error("Unhandled 500: %s", exc, exc_info=True)
        return _err("Internal server error", HTTPStatus.INTERNAL_SERVER_ERROR)

    return app


# ── Private helpers ───────────────────────────────────────────────────────────

def _json_body() -> dict[str, Any]:
    """Return the parsed JSON request body, or {} on failure."""
    return request.get_json(silent=True, force=True) or {}


def _require_str(body: dict, key: str, max_len: int = 500) -> str | None:
    """Extract and validate a non-empty string field from a dict."""
    val = body.get(key)
    if not isinstance(val, str) or not val.strip():
        return None
    return val.strip()[:max_len]


def _valid_location(loc: Any) -> bool:
    """Return True if *loc* is a dict with numeric lat and lng keys."""
    if not isinstance(loc, dict):
        return False
    try:
        float(loc["lat"])
        float(loc["lng"])
        return True
    except (KeyError, TypeError, ValueError):
        return False


def _ok(data: dict[str, Any], status: int = HTTPStatus.OK) -> Response:
    """Return a JSON 200 response."""
    return jsonify(data), status


def _err(message: str, status: int = HTTPStatus.INTERNAL_SERVER_ERROR) -> Response:
    """Return a JSON error response with a consistent shape."""
    return jsonify({"error": message}), status


# ── Entry point ───────────────────────────────────────────────────────────────

app = create_app()

if __name__ == "__main__":
    port = int(os.environ.get("PORT", Config.PORT))
    debug = Config.DEBUG
    logger.info("Starting SafeRoute Pulse on port %d (debug=%s)", port, debug)
    app.run(host="0.0.0.0", port=port, debug=debug)
