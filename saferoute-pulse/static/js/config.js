/* ═══════════════════════════════════════════════════════════
   SafeRoute Pulse — Client Configuration
   Edit this file to set your API keys.
   ═══════════════════════════════════════════════════════════ */

window.SAFEROUTE_CONFIG = {

  // ── Google Maps Platform ───────────────────────────────────
  // Enable: Maps JavaScript API, Directions API, Places API,
  //         Roads API, Geocoding API
  MAPS_API_KEY: 'AIzaSyB1UvuHjhyOtoEgZFfNRJzXvzdlwMqgYws',

  // ── Gemini API (Optional) ──────────────────────────────────
  // Get your key from: https://aistudio.google.com/app/apikey
  // Leave blank to use built-in rule-based safety scoring.
  GEMINI_API_KEY: '',

  // ── Gemini model ───────────────────────────────────────────
  GEMINI_MODEL: 'gemini-1.5-flash',

};
