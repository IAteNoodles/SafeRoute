"""
Hardcoded fallback data — used when live Google Maps APIs are unreachable.
The UI must never break; this data keeps it alive.
"""
import logging

logger = logging.getLogger(__name__)

# Static "safety anchor" routes for demo/offline mode
FALLBACK_ROUTES = [
    {
        "id":               "route_0",
        "name":             "Route A",
        "polyline":         "",
        "duration_seconds": 900,
        "duration_text":    "15 min",
        "distance_meters":  1350,
        "distance_text":    "1.4 km",
        "description":      "Via Main Street",
        "warnings":         [],
        "legs":             [],
    },
    {
        "id":               "route_1",
        "name":             "Route B",
        "polyline":         "",
        "duration_seconds": 720,
        "duration_text":    "12 min",
        "distance_meters":  980,
        "distance_text":    "0.98 km",
        "description":      "Via Central Avenue",
        "warnings":         ["Some sections have limited street lighting"],
        "legs":             [],
    },
    {
        "id":               "route_2",
        "name":             "Route C",
        "polyline":         "",
        "duration_seconds": 1080,
        "duration_text":    "18 min",
        "distance_meters":  1600,
        "distance_text":    "1.6 km",
        "description":      "Via Park Road",
        "warnings":         [],
        "legs":             [],
    },
]

FALLBACK_ANALYSIS = {
    "recommended_route_id": "route_0",
    "overall_summary": (
        "Route A is recommended — it follows well-lit main streets with "
        "consistent pedestrian activity, making it the safest option for this journey."
    ),
    "routes": [
        {
            "route_id":      "route_0",
            "route_name":    "Route A",
            "safety_score":  86,
            "safety_level":  "HIGH",
            "duration_text": "15 min",
            "distance_text": "1.4 km",
            "tradeoff":      "3 min longer — significantly safer",
            "safety_factors": {
                "lighting":      {"score": 90, "label": "Excellent", "detail": "Full street lighting on all segments"},
                "foot_traffic":  {"score": 85, "label": "Active",    "detail": "Commercial zone, busy throughout the day"},
                "road_type":     {"score": 88, "label": "Safe",      "detail": "Main arterial road with wide footpaths"},
                "incident_risk": {"score": 82, "label": "Low",       "detail": "Low historical incident rate"},
            },
            "key_insights": [
                "Well-lit commercial streets with active businesses",
                "High pedestrian visibility during most hours",
                "Multiple transit stops and emergency services nearby",
            ],
            "warnings":       [],
            "is_recommended": True,
        },
        {
            "route_id":      "route_1",
            "route_name":    "Route B",
            "safety_score":  66,
            "safety_level":  "MEDIUM",
            "duration_text": "12 min",
            "distance_text": "0.98 km",
            "tradeoff":      "Faster but passes through quieter side streets",
            "safety_factors": {
                "lighting":      {"score": 58, "label": "Fair",     "detail": "Some dark gaps between street lights"},
                "foot_traffic":  {"score": 65, "label": "Low",      "detail": "Mostly residential, quiet evenings"},
                "road_type":     {"score": 70, "label": "Standard", "detail": "Side streets, narrower footpaths"},
                "incident_risk": {"score": 68, "label": "Moderate", "detail": "Mixed residential/commercial zone"},
            },
            "key_insights": [
                "Shorter path but through quieter streets",
                "Reduced lighting in residential sections",
                "Exercise extra caution after dark",
            ],
            "warnings":       ["Some sections have limited street lighting"],
            "is_recommended": False,
        },
        {
            "route_id":      "route_2",
            "route_name":    "Route C",
            "safety_score":  79,
            "safety_level":  "MEDIUM-HIGH",
            "duration_text": "18 min",
            "distance_text": "1.6 km",
            "tradeoff":      "Longest route — scenic park path with good lighting",
            "safety_factors": {
                "lighting":      {"score": 82, "label": "Good",   "detail": "Park path has regular lighting"},
                "foot_traffic":  {"score": 75, "label": "Moderate","detail": "Park users during daylight, quieter at night"},
                "road_type":     {"score": 80, "label": "Safe",   "detail": "Dedicated pedestrian path"},
                "incident_risk": {"score": 78, "label": "Low",    "detail": "Low incident rate in park areas"},
            },
            "key_insights": [
                "Dedicated pedestrian footpath through park",
                "Good daytime safety — reduced foot traffic at night",
                "Scenic, low-traffic option",
            ],
            "warnings":       [],
            "is_recommended": False,
        },
    ],
    "general_safety_tips": [
        "Stick to well-lit, busy streets especially after dark",
        "Keep your phone charged and share your live location",
        "Trust your instincts — if a route feels wrong, take an alternative",
        "Note emergency service locations along your route",
        "Avoid using headphones at full volume in unfamiliar areas",
    ],
}


class FallbackService:
    def get_routes(self, _origin=None, _destination=None) -> list:
        logger.info("[Fallback] Serving hardcoded routes")
        return list(FALLBACK_ROUTES)

    def get_analysis(self, routes: list = None) -> dict:
        logger.info("[Fallback] Serving hardcoded safety analysis")
        analysis = {k: v for k, v in FALLBACK_ANALYSIS.items()}

        # Patch IDs / names from actual routes if provided
        if routes:
            patched = []
            for i, ra in enumerate(analysis["routes"]):
                entry = dict(ra)
                if i < len(routes):
                    entry["route_id"]      = routes[i].get("id",   entry["route_id"])
                    entry["route_name"]    = routes[i].get("name", entry["route_name"])
                    entry["duration_text"] = routes[i].get("duration_text", entry["duration_text"])
                    entry["distance_text"] = routes[i].get("distance_text", entry["distance_text"])
                    entry["warnings"]      = routes[i].get("warnings", entry["warnings"])
                patched.append(entry)
            analysis["routes"] = patched
            if routes:
                analysis["recommended_route_id"] = routes[0].get("id", "route_0")

        return analysis
