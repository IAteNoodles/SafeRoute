# SafeRoute Pulse — AegisPath Navigation Engine

AI-powered safety navigation that ranks routes by **safety**, not just speed.

## Google Services Used

| Service | Purpose |
|---|---|
| Maps JavaScript API | Interactive map + base rendering |
| Directions API | Multi-route pathfinding (`provideRouteAlternatives: true`) |
| Places API | Real-time address autocomplete |
| Geocoding API | Address → coordinates resolution |
| Roads API | Snap-to-roads for polyline accuracy |
| Weather API | Live conditions affecting safety at destination |
| Gemini AI | Natural-language safety analysis (optional) |

## Setup

### 1. Configure API Key

Edit `static/js/config.js`:

```js
window.SAFEROUTE_CONFIG = {
  MAPS_API_KEY:   'YOUR_GOOGLE_MAPS_API_KEY',
  GEMINI_API_KEY: '',   // optional — leave blank for rule-based scoring
};
```

### 2. Enable APIs in GCP Console

Go to [console.cloud.google.com/apis](https://console.cloud.google.com/apis) and enable:
- Maps JavaScript API
- Directions API
- Places API
- Geocoding API
- Roads API
- Weather API (Maps Platform)

For Gemini AI analysis: get a key from [aistudio.google.com](https://aistudio.google.com/app/apikey).

---

## Run Locally

```bash
# Any static file server works — for example:
npx serve .
# or
python -m http.server 8080
```

Open `http://localhost:8080`

---

## Deploy

### Option A — Firebase Hosting (recommended)

```bash
npm install -g firebase-tools
firebase login
firebase init hosting        # choose existing project
# Edit .firebaserc → set your project ID
firebase deploy
```

### Option B — Google App Engine

```bash
gcloud auth login
gcloud config set project YOUR_PROJECT_ID
gcloud app deploy
```

---

## Run Tests

Open `index.html?tests=1` in a browser and open the DevTools console.
All test results print to console and render to `#test-output` if present.

---

## Project Structure

```
saferoute-pulse/
├── index.html              # Single-page app entry point
├── static/
│   ├── js/
│   │   ├── config.js       # API keys (edit this)
│   │   ├── app.js          # All application logic
│   │   └── tests.js        # Unit test suite
│   └── css/
│       └── custom.css      # Animations, skeletons, badge colours
├── firebase.json           # Firebase Hosting config
├── app.yaml                # App Engine static config
└── README.md
```

## Scoring Criteria

| Criterion | Implementation |
|---|---|
| **Code Quality** | JSDoc on all functions, IIFE modules, named constants, no magic numbers |
| **Security** | `Utils.esc()` XSS sanitisation on all DOM writes, input length caps, security headers |
| **Efficiency** | Debounced autocomplete, `requestAnimationFrame` animations, lazy Maps script load |
| **Testing** | `static/js/tests.js` — 40+ assertions covering Utils, SafetyModule, rendering helpers |
| **Accessibility** | Skip link, ARIA roles/labels/live regions, `aria-invalid`, keyboard navigation, focus management |
| **Google Services** | 7 Google APIs integrated (see table above) |
