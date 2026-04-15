# COmp Workspace

This repository contains two related deliverables for the AegisPath / SafeRoute initiative:

1. `saferoute-pulse`: a working safety-first navigation application (frontend + Flask API backend) integrated with Google Maps services and optional Gemini/Vertex AI analysis.
2. `stitch_inclusive_design_framework_specification`: design research, UX architecture, and multiple high-fidelity UI prototype explorations.

The goal is to combine real routing functionality with inclusive, accessibility-aware design system experimentation.

---

## Table of Contents

- [Workspace Layout](#workspace-layout)
- [Project 1: SafeRoute Pulse](#project-1-saferoute-pulse)
  - [What It Does](#what-it-does)
  - [Architecture](#architecture)
  - [Google Services and AI](#google-services-and-ai)
  - [Backend API](#backend-api)
  - [Configuration and Environment Variables](#configuration-and-environment-variables)
  - [Run Locally](#run-locally)
  - [Testing](#testing)
  - [Deployment](#deployment)
  - [SafeRoute Pulse File Map](#saferoute-pulse-file-map)
- [Project 2: Inclusive Design Framework Specs](#project-2-inclusive-design-framework-specs)
  - [Research and Planning Docs](#research-and-planning-docs)
  - [Prototype Catalog](#prototype-catalog)
  - [Design System Variants](#design-system-variants)
  - [How to Review the Prototypes](#how-to-review-the-prototypes)
- [Suggested Development Workflow](#suggested-development-workflow)
- [Troubleshooting](#troubleshooting)

---

## Workspace Layout

```text
COmp/
├── .env
├── saferoute-pulse/
│   ├── app.yaml
│   ├── config.py
│   ├── firebase.json
│   ├── index.html
│   ├── main.py
│   ├── README.md
│   ├── requirements.txt
│   ├── services/
│   │   ├── ai_service.py
│   │   ├── fallback_service.py
│   │   └── maps_service.py
│   ├── static/
│   │   ├── css/custom.css
│   │   └── js/
│   │       ├── app.js
│   │       ├── config.js
│   │       └── tests.js
│   └── templates/index.html
└── stitch_inclusive_design_framework_specification/
    ├── aegispath_research_report_architecture.md
    ├── design_specification_implementation_plan.md
    ├── aegispath_* and idea_* prototype folders (with code.html files)
    ├── lumina_haven/DESIGN.md
    ├── my_design_system/DESIGN.md
    └── neon_tokyo/DESIGN.md
```

---

## Project 1: SafeRoute Pulse

### What It Does

SafeRoute Pulse is a navigation experience that ranks routes by safety, not only travel time.

Core capabilities include:

- Address search with autocomplete.
- Multi-route generation across travel modes.
- AI-backed or rule-based route safety scoring.
- Weather lookups to contextualize route safety.
- Snap-to-roads refinement.
- Accessibility features (skip links, ARIA live regions, keyboard-first flows, reduced-motion support).
- Graceful fallback behavior when live APIs are unavailable.

### Architecture

SafeRoute Pulse supports both static hosting and API-backed operation.

- Frontend SPA:
  - Entry page: `saferoute-pulse/index.html`
  - Main client logic: `saferoute-pulse/static/js/app.js`
  - Styles: `saferoute-pulse/static/css/custom.css`
  - Browser-based test harness: `saferoute-pulse/static/js/tests.js`

- Backend API (Flask):
  - Server entry: `saferoute-pulse/main.py`
  - Config loader: `saferoute-pulse/config.py`
  - Service adapters:
    - `saferoute-pulse/services/maps_service.py`
    - `saferoute-pulse/services/ai_service.py`
    - `saferoute-pulse/services/fallback_service.py`

The backend normalizes all responses to JSON and provides deterministic fallback outputs for routes and analysis when external dependencies fail.

### Google Services and AI

Integrated services across the project:

- Maps JavaScript API
- Directions / Routes API v2
- Places Autocomplete API
- Geocoding API
- Roads API
- Weather API
- Gemini model support (Gemini API key mode)
- Vertex AI support (Application Default Credentials mode)

AI mode selection in `AIService` follows this order:

1. Vertex AI (when `GOOGLE_CLOUD_PROJECT` is set and Vertex libs are available)
2. Gemini API (when `GEMINI_API_KEY` is set and generative AI libs are available)
3. Rule-based fallback (always available)

### Backend API

`saferoute-pulse/main.py` exposes:

- `GET /`: serves the app frontend (`index.html`)
- `GET /health`: service health and mode
- `GET /api/autocomplete?q=...`: place/address suggestions
- `POST /api/geocode`: resolve address to lat/lng
- `POST /api/routes`: get route alternatives
- `POST /api/analyze`: safety analysis for candidate routes
- `POST /api/weather`: current weather at a coordinate
- `POST /api/roads/snap`: snap a path to nearby road geometry

Common error format:

```json
{"error": "message"}
```

### Configuration and Environment Variables

`saferoute-pulse/config.py` loads from local `.env` and parent `.env`.

Important variables:

- `GOOGLE_MAPS_API_KEY`
- `GOOGLE_CLOUD_PROJECT`
- `GOOGLE_CLOUD_LOCATION` (default: `us-central1`)
- `GEMINI_API_KEY`
- `GEMINI_MODEL` (default: `gemini-1.5-flash`)
- `SECRET_KEY`
- `DEBUG`
- `PORT` (default: `8080`)

Frontend key injection for static mode is done in:

- `saferoute-pulse/static/js/config.js`

### Run Locally

From `saferoute-pulse`:

1. Install dependencies:

```bash
pip install -r requirements.txt
```

2. Run Flask backend:

```bash
python main.py
```

3. Open app:

- `http://localhost:8080`

Static-only option (frontend hosting without Flask endpoints):

```bash
python -m http.server 8080
```

In static-only mode, behavior depends on frontend service usage and available hosted APIs.

### Testing

Python tests:

```bash
python -m pytest
```

Browser test suite (no external test runner required):

- Open: `index.html?tests=1`
- Check browser console output and optional `#test-output` rendering

`static/js/tests.js` validates utility logic, score/label mappings, route analysis structure, and UI helper behavior.

### Deployment

Two deployment paths are included:

1. Firebase Hosting:

- Config: `saferoute-pulse/firebase.json`
- SPA rewrite to `index.html`
- Security/cache headers configured for static assets and pages

2. Google App Engine:

- Config: `saferoute-pulse/app.yaml`
- Static-serving handlers and secure headers
- Skip rules exclude backend/python internals from static deployment payload

### SafeRoute Pulse File Map

```text
saferoute-pulse/
├── main.py                    # Flask app factory + API routes
├── config.py                  # Env loading and runtime config
├── requirements.txt           # Python dependencies
├── app.yaml                   # App Engine static deployment config
├── firebase.json              # Firebase hosting config
├── index.html                 # Main SPA shell (root-served)
├── templates/index.html       # Flask-template version of index shell
├── services/
│   ├── maps_service.py        # Maps, Routes, Places, Roads, Weather wrappers
│   ├── ai_service.py          # Vertex/Gemini/rule-based analysis pipeline
│   └── fallback_service.py    # Deterministic offline-safe route/analysis payloads
└── static/
    ├── css/custom.css         # Comfort/security visual system styles
    └── js/
        ├── app.js             # Modules: map, geolocation, navigation, UI, safety
        ├── config.js          # Frontend API key config object
        └── tests.js           # Browser unit tests (inline harness)
```

---

## Project 2: Inclusive Design Framework Specs

This folder captures the design research and prototype system around AegisPath UI/UX direction.

### Research and Planning Docs

- `aegispath_research_report_architecture.md`
  - Frames the urban "safety-uncertainty" problem.
  - Defines geospatial + agentic architecture concepts.
  - Covers resilience strategies and implementation sprint framing.

- `design_specification_implementation_plan.md`
  - Contrasts Idea A (simple/accessibility-first) and Idea B (complex/data-dense).
  - Documents IA strategy, component needs, and implementation stack recommendations.

### Prototype Catalog

Primary prototype folders with `code.html` pages:

- `aegispath_commuter_preferences`
- `aegispath_commuter_profile_comfort`
- `aegispath_emergency_hud`
- `aegispath_emergency_hud_comfort`
- `aegispath_navigation_dashboard`
- `aegispath_navigation_dashboard_comfort`
- `aegispath_safety_intelligence`
- `aegispath_safety_intelligence_comfort`
- `idea_a_landing_page`
- `idea_a_simple_dashboard`
- `idea_b_analytics_dashboard`
- `idea_b_detailed_report_view`

These files are static HTML concept implementations (primarily Tailwind CDN + custom tokenization and component treatment).

### Design System Variants

Three additional style-system references are included:

- `lumina_haven/DESIGN.md`
  - "Guided Sanctuary" concept, tonal depth, glass/gradient language, no-line rule.
- `my_design_system/DESIGN.md`
  - Light expressive palette using unified Inter typography.
- `neon_tokyo/DESIGN.md`
  - Retro-futurist dark + neon accent system with glow-based elevation.

### How to Review the Prototypes

Open any `code.html` directly in a browser, or run a local static server from repo root:

```bash
python -m http.server 8000
```

Then browse to paths such as:

- `http://localhost:8000/stitch_inclusive_design_framework_specification/aegispath_navigation_dashboard/code.html`
- `http://localhost:8000/stitch_inclusive_design_framework_specification/idea_b_detailed_report_view/code.html`

---

## Suggested Development Workflow

1. Iterate route and safety logic in `saferoute-pulse/services` and `saferoute-pulse/static/js/app.js`.
2. Validate behavior with browser tests (`?tests=1`) and `pytest`.
3. Evolve UX and visual language in the design-spec prototypes.
4. Port validated design patterns from `stitch_inclusive_design_framework_specification` into the production app.
5. Deploy static or hybrid backend path depending on required runtime features.

---

## Troubleshooting

- Missing maps features or empty responses:
  - Verify `GOOGLE_MAPS_API_KEY` and enabled APIs in Google Cloud.

- AI analysis always falls back:
  - Confirm either Vertex config (`GOOGLE_CLOUD_PROJECT` + auth) or `GEMINI_API_KEY`.

- Geolocation errors in browser:
  - Use `localhost` or HTTPS (secure context required).
  - Check browser site permissions.

- App works but data is generic:
  - This usually indicates fallback service mode due to upstream API failure.

- Frontend static server runs but backend APIs are unavailable:
  - Run `python main.py` in `saferoute-pulse` and use backend-served app URL.

---

## Notes

- The subproject `saferoute-pulse/README.md` remains the focused app-level reference.
- This top-level README is the workspace-wide guide covering both implementation and design artifacts.
