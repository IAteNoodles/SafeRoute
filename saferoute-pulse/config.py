import os
from dotenv import load_dotenv

# Load .env from project directory, then parent directory
load_dotenv()
load_dotenv(dotenv_path=os.path.join(os.path.dirname(__file__), '..', '.env'), override=False)


class Config:
    # ─────────────────────────────────────────────────────────────
    # GOOGLE MAPS PLATFORM
    # Enable in GCP Console: Maps JavaScript API, Geocoding API,
    # Routes API, Roads API, Places API, Distance Matrix API
    # ─────────────────────────────────────────────────────────────
    GOOGLE_MAPS_API_KEY = (
        os.environ.get("GOOGLE_MAPS_API_KEY")
        or os.environ.get("google_maps_api_key")
        or "YOUR_GOOGLE_MAPS_API_KEY"
    )

    # ─────────────────────────────────────────────────────────────
    # VERTEX AI / GEMINI
    # Option A – Vertex AI (uses Application Default Credentials)
    #   Set GOOGLE_CLOUD_PROJECT and run: gcloud auth application-default login
    # Option B – Gemini API key (AI Studio)
    #   Set GEMINI_API_KEY from https://aistudio.google.com/app/apikey
    # ─────────────────────────────────────────────────────────────
    GOOGLE_CLOUD_PROJECT  = os.environ.get("GOOGLE_CLOUD_PROJECT", "")
    GOOGLE_CLOUD_LOCATION = os.environ.get("GOOGLE_CLOUD_LOCATION", "us-central1")
    GEMINI_API_KEY        = os.environ.get("GEMINI_API_KEY", "")
    GEMINI_MODEL          = os.environ.get("GEMINI_MODEL", "gemini-1.5-flash")

    # ─────────────────────────────────────────────────────────────
    # FLASK
    # ─────────────────────────────────────────────────────────────
    SECRET_KEY = os.environ.get("SECRET_KEY", "saferoute-dev-key-CHANGE-IN-PROD")
    DEBUG      = os.environ.get("DEBUG", "False").lower() == "true"
    PORT       = int(os.environ.get("PORT", 8080))
