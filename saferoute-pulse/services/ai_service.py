"""
AI Safety Analysis service.

Detection order
---------------
1. Vertex AI  — if GOOGLE_CLOUD_PROJECT is set and google-cloud-aiplatform installed.
2. Gemini API — if GEMINI_API_KEY is set and google-generativeai installed.
3. Rule-based — deterministic fallback; always available, no key required.
"""

from __future__ import annotations

import json
import logging
from typing import Any

logger = logging.getLogger(__name__)

# ── Type aliases ──────────────────────────────────────────────────────────────
NormalisedRoute = dict[str, Any]
SafetyAnalysis  = dict[str, Any]


class AIService:
    """Wrapper that resolves the best available AI backend at runtime.

    Args:
        project_id:     Google Cloud project ID (for Vertex AI).
        location:       Vertex AI region (e.g. ``"us-central1"``).
        model_name:     Gemini model ID.
        gemini_api_key: Key for the Google Generative AI REST API.
    """

    _MODE_VERTEX     = "vertex"
    _MODE_GEMINI     = "gemini"
    _MODE_RULE_BASED = "rule_based"

    def __init__(
        self,
        project_id:     str = "",
        location:       str = "us-central1",
        model_name:     str = "gemini-1.5-flash",
        gemini_api_key: str = "",
    ) -> None:
        self._project_id     = project_id
        self._location       = location
        self._model_name     = model_name
        self._gemini_api_key = gemini_api_key
        self._model          = None  # lazy-initialised

        self.mode = self._detect_mode()
        logger.info("AIService initialised — mode: %s", self.mode)

    # ── Public API ────────────────────────────────────────────────────────────

    def analyze_route_safety(
        self,
        routes:      list[NormalisedRoute],
        origin:      str,
        destination: str,
        time_of_day: str = "",
    ) -> SafetyAnalysis:
        """Analyse route safety and return a structured result.

        Tries the configured AI backend and falls back to rule-based scoring
        if the AI call fails or is not configured.

        Args:
            routes:      List of normalised route dicts from the Maps service.
            origin:      Plain-text origin label (for AI context).
            destination: Plain-text destination label (for AI context).
            time_of_day: Optional time string affecting safety heuristics.

        Returns:
            A :data:`SafetyAnalysis` dict.
        """
        if self.mode == self._MODE_RULE_BASED:
            return self._rule_based(routes, time_of_day)

        prompt = self._build_prompt(routes, origin, destination, time_of_day)
        try:
            raw = self._call_model(prompt)
            return self._parse_json(raw, routes, time_of_day)
        except Exception as exc:  # noqa: BLE001
            logger.warning("AI model call failed (%s); falling back to rule-based.", exc)
            return self._rule_based(routes, time_of_day)

    # ── Mode detection ────────────────────────────────────────────────────────

    def _detect_mode(self) -> str:
        if self._project_id and self._project_id not in ("", "YOUR_PROJECT_ID"):
            try:
                import vertexai  # noqa: F401
                return self._MODE_VERTEX
            except ImportError:
                logger.info("google-cloud-aiplatform not installed; trying Gemini API.")

        if self._gemini_api_key and self._gemini_api_key not in ("", "YOUR_GEMINI_API_KEY"):
            try:
                import google.generativeai  # noqa: F401
                return self._MODE_GEMINI
            except ImportError:
                logger.info("google-generativeai not installed; using rule-based.")

        return self._MODE_RULE_BASED

    # ── Model lazy-init ───────────────────────────────────────────────────────

    def _get_model(self) -> Any:
        if self._model is not None:
            return self._model

        if self.mode == self._MODE_VERTEX:
            import vertexai
            from vertexai.generative_models import GenerativeModel
            vertexai.init(project=self._project_id, location=self._location)
            self._model = GenerativeModel(self._model_name)

        elif self.mode == self._MODE_GEMINI:
            import google.generativeai as genai
            genai.configure(api_key=self._gemini_api_key)
            self._model = genai.GenerativeModel(self._model_name)

        return self._model

    # ── Model invocation ──────────────────────────────────────────────────────

    def _call_model(self, prompt: str) -> str:
        """Call the configured model and return the raw response text."""
        model = self._get_model()

        if self.mode == self._MODE_VERTEX:
            from vertexai.generative_models import GenerationConfig
            resp = model.generate_content(
                prompt,
                generation_config=GenerationConfig(
                    temperature=0.2,
                    max_output_tokens=2048,
                    response_mime_type="application/json",
                ),
            )
        else:
            resp = model.generate_content(prompt)

        return resp.text

    # ── Prompt builder ────────────────────────────────────────────────────────

    @staticmethod
    def _build_prompt(
        routes:      list[NormalisedRoute],
        origin:      str,
        destination: str,
        time_of_day: str,
    ) -> str:
        route_blocks = "\n".join(
            f"  {r.get('name', f'Route {i}')}: "
            f"{r.get('duration_text','?')}, {r.get('distance_text','?')}, "
            f"via {r.get('description', 'unspecified')}"
            + (f" [warning: {', '.join(r['warnings'])}]" if r.get("warnings") else "")
            for i, r in enumerate(routes)
        )
        time_ctx = f" at {time_of_day}" if time_of_day else ""

        return f"""You are AegisPath, an urban safety AI. Analyse these routes from \
"{origin}" to "{destination}"{time_ctx}:

{route_blocks}

Consider: street lighting, pedestrian density, road type, transit proximity, and \
historical incident patterns for the area.

Respond ONLY with valid JSON matching this exact schema:
{{
  "recommended_route_id": "route_0",
  "overall_summary": "1-2 sentence safety recommendation",
  "routes": [{{
    "route_id": "route_0",
    "route_name": "Route A",
    "safety_score": 85,
    "safety_level": "HIGH",
    "duration_text": "14 min",
    "distance_text": "1.2 km",
    "tradeoff": "Short tradeoff note",
    "safety_factors": {{
      "lighting":      {{"score": 88, "label": "Good",   "detail": "Well-lit main road"}},
      "foot_traffic":  {{"score": 82, "label": "Active", "detail": "Commercial zone"}},
      "road_type":     {{"score": 85, "label": "Safe",   "detail": "Main arterial road"}},
      "incident_risk": {{"score": 80, "label": "Low",    "detail": "Low historical risk"}}
    }},
    "key_insights": ["Insight 1", "Insight 2"],
    "warnings": [],
    "is_recommended": true
  }}],
  "general_safety_tips": ["Tip 1", "Tip 2", "Tip 3"]
}}

Score bands: 85-100 HIGH | 70-84 MEDIUM-HIGH | 55-69 MEDIUM | 40-54 MEDIUM-LOW | 0-39 LOW"""

    # ── JSON parsing ──────────────────────────────────────────────────────────

    def _parse_json(
        self,
        raw: str,
        routes: list[NormalisedRoute],
        time_of_day: str,
    ) -> SafetyAnalysis:
        """Parse and validate the model JSON response.

        Falls back to rule-based if parsing fails.
        """
        text = raw.strip()
        # Strip markdown fences if present
        for fence in ("```json", "```"):
            if text.startswith(fence):
                text = text[len(fence):]
        if text.endswith("```"):
            text = text[:-3]

        try:
            result = json.loads(text.strip())
            # Minimal structural validation
            if not isinstance(result.get("routes"), list):
                raise ValueError("'routes' is not a list")
            return result
        except (json.JSONDecodeError, ValueError) as exc:
            logger.warning("JSON parse failed (%s); using rule-based.", exc)
            return self._rule_based(routes, time_of_day)

    # ── Rule-based fallback ───────────────────────────────────────────────────

    def _rule_based(
        self,
        routes:      list[NormalisedRoute],
        time_of_day: str,
    ) -> SafetyAnalysis:
        """Deterministic safety scoring — no external dependencies.

        Uses route index, step count, summary keywords, and time-of-day
        heuristics to produce per-route safety scores and factor breakdowns.
        """
        td       = (time_of_day or "").lower()
        is_night = any(w in td for w in ("night", "late", "midnight", "1am", "2am", "3am", "4am"))
        is_rush  = any(w in td for w in ("rush", "7am", "8am", "9am", "5pm", "6pm"))

        analysed = [
            self._score_route(r, i, is_night, is_rush)
            for i, r in enumerate(routes)
        ]

        rec_name = analysed[0]["route_name"] if analysed else "Route A"
        rec_id   = routes[0].get("id", "route_0") if routes else "route_0"

        tips = [
            "Stay on well-lit, busy streets wherever possible",
            "Keep your phone charged and share your live location with a trusted contact",
            "Trust your instincts — if a stretch feels unsafe, take the next main street",
        ]
        if is_night:
            tips.append("At night, walk facing traffic and stay near open businesses or transit stops")
        if is_rush:
            tips.append("Rush-hour foot traffic naturally improves street safety")

        return {
            "recommended_route_id": rec_id,
            "overall_summary": (
                f"{rec_name} is recommended for its "
                f"{'strong' if (analysed[0]['safety_score'] if analysed else 0) >= 80 else 'better'} safety profile."
                + (" Exercise extra caution on this night-time route." if is_night else "")
            ),
            "routes":              analysed,
            "general_safety_tips": tips,
        }

    def _score_route(
        self,
        r:        NormalisedRoute,
        idx:      int,
        is_night: bool,
        is_rush:  bool,
    ) -> dict[str, Any]:
        """Compute a single route's safety scores."""
        summary  = (r.get("description") or r.get("summary") or "").lower()
        is_main  = any(w in summary for w in ("ave", "blvd", "main", "broadway", "market", "high"))
        is_alley = any(w in summary for w in ("alley", "lane", "back", "mews", "court"))
        steps    = r.get("steps") or len(r.get("legs", [{}])[0].get("steps", []) if r.get("legs") else [])

        base = 88 - idx * 9
        score = self._clamp(
            base
            - (6 if (is_night and idx == 0) else 16 if is_night else 0)
            - (6 if steps > 20 else 3 if steps > 12 else 0)
            + (4 if is_main  else 0)
            - (6 if is_alley else 0)
            - len(r.get("warnings", [])) * 4,
            32, 95,
        )

        lighting     = self._clamp(score + (4 if idx == 0 else -6) - (14 if is_night else 0), 28, 95)
        foot_traffic = self._clamp(score - 3 + (8 if is_rush else 0) - idx * 4 - (10 if is_night else 0), 28, 95)
        road_type    = self._clamp(score + 3 - idx * 5 + (4 if is_main else 0), 30, 97)
        incident     = self._clamp(score - 2 - idx * 6 - (5 if is_night else 0), 28, 95)

        level = self._level(score)

        if idx == 0:
            tradeoff = "Recommended safest option"
        elif is_night:
            tradeoff = f"Alternative — review night-time lighting ({r.get('duration_text', '?')})"
        else:
            tradeoff = f"Alternative — {r.get('duration_text', '?')}"

        insights = []
        if idx == 0:    insights.append("Best overall safety profile of available routes")
        if is_main:     insights.append("Follows a main road — better lighting and natural surveillance")
        if is_rush:     insights.append("Rush-hour activity provides safety in numbers")
        if is_night:    insights.append("Night-time route — prioritise well-lit sections")
        if steps and steps < 8: insights.append("Simple, direct path with minimal turns")

        return {
            "route_id":      r.get("id",   f"route_{idx}"),
            "route_name":    r.get("name", f"Route {chr(65 + idx)}"),
            "safety_score":  score,
            "safety_level":  level,
            "duration_text": r.get("duration_text", "—"),
            "distance_text": r.get("distance_text", "—"),
            "tradeoff":      tradeoff,
            "safety_factors": {
                "lighting":      {"score": lighting,     "label": self._factor_label(lighting),     "detail": self._lighting_detail(lighting, is_night)},
                "foot_traffic":  {"score": foot_traffic, "label": self._factor_label(foot_traffic), "detail": "Busy commuter route" if is_rush else ("Active pedestrian zone" if foot_traffic >= 75 else "Light foot traffic")},
                "road_type":     {"score": road_type,    "label": "Main Road" if is_main else ("Safe Road" if road_type >= 78 else "Side Street"), "detail": "Main arterial" if idx == 0 else "Side road alternative"},
                "incident_risk": {"score": incident,     "label": "Low" if incident >= 80 else ("Moderate" if incident >= 65 else "Higher"), "detail": ("Low night-time risk" if incident >= 72 else "Elevated risk at night") if is_night else ("Low historical incidents" if incident >= 78 else "Some incident history")},
            },
            "key_insights":   insights[:4],
            "warnings":       r.get("warnings", []),
            "is_recommended": idx == 0,
        }

    @staticmethod
    def _clamp(v: int | float, lo: int, hi: int) -> int:
        return max(lo, min(hi, int(round(v))))

    @staticmethod
    def _level(score: int) -> str:
        if score >= 85: return "HIGH"
        if score >= 70: return "MEDIUM-HIGH"
        if score >= 55: return "MEDIUM"
        if score >= 40: return "MEDIUM-LOW"
        return "LOW"

    @staticmethod
    def _factor_label(score: int) -> str:
        if score >= 85: return "Excellent"
        if score >= 72: return "Good"
        if score >= 58: return "Fair"
        return "Poor"

    @staticmethod
    def _lighting_detail(score: int, night: bool) -> str:
        if night:
            return "Adequate night lighting" if score >= 72 else "Limited lighting — stay alert"
        return "Well-lit throughout" if score >= 80 else "Adequate street lighting"
