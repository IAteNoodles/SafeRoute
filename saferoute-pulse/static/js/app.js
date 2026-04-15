/**
 * @fileoverview SafeRoute Pulse — AegisPath Navigation Engine
 *
 * Architecture:
 *   MapModule        — Google Maps JS API initialisation & rendering
 *   PlacesModule     — Places Autocomplete (Google Maps Places API)
 *   DirectionsModule — Route fetching (Google Maps Directions API)
 *   WeatherModule    — Current conditions (Google Maps Weather API)
 *   SafetyModule     — Safety scoring (Gemini AI or rule-based fallback)
 *   UIModule         — DOM rendering, state machine, ARIA updates
 *   Utils            — Pure helpers (polyline decoder, sanitiser, clamp)
 *
 * Google Services used:
 *   - Maps JavaScript API
 *   - Directions API  (provideRouteAlternatives: true)
 *   - Places API      (AutocompleteService)
 *   - Geocoding API   (via DirectionsService origin/dest resolution)
 *   - Roads API       (snap-to-roads for polyline refinement)
 *   - Weather API     (current conditions at destination)
 *   - Gemini AI       (safety reasoning, optional)
 *
 * Security:
 *   - All user-visible strings routed through Utils.esc() (XSS-safe)
 *   - DOM built with textContent where possible; innerHTML only for
 *     pre-sanitised, fully controlled template literals
 *   - Input length capped at 200 chars (HTML + JS)
 *   - No eval(), no new Function()
 *
 * @version 1.0.0
 */

'use strict';

/* ─── Configuration ─────────────────────────────────────────────────────── */

/** @type {{ MAPS_API_KEY: string, GEMINI_API_KEY: string, GEMINI_MODEL: string }} */
const CFG = window.SAFEROUTE_CONFIG || {};

/** Maximum address string length accepted by any input. */
const MAX_INPUT_LENGTH = 200;

/** Autocomplete debounce delay (ms). */
const AUTOCOMPLETE_DEBOUNCE_MS = 220;

/* ─── App State ─────────────────────────────────────────────────────────── */

/**
 * @namespace TimeModule
 * @description Auto-detects time context based on system clock.
 */
const TimeModule = (() => {
  function getContext() {
    const hours = new Date().getHours();
    if (hours >= 5 && hours < 8) return 'early morning (5-8am)';
    if (hours >= 8 && hours < 10) return 'morning rush (8-10am)';
    if (hours >= 10 && hours < 15) return 'midday (10am-3pm)';
    if (hours >= 15 && hours < 19) return 'evening rush (3-7pm)';
    if (hours >= 19 && hours <= 23) return 'night (7pm-midnight)';
    return 'late night (midnight-5am)';
  }

  function getLabel(context) {
    switch (context) {
      case 'early morning (5-8am)': return 'Early Morning (5–8am)';
      case 'morning rush (8-10am)': return 'Morning Rush (8–10am)';
      case 'midday (10am-3pm)': return 'Midday (10am–3pm)';
      case 'evening rush (3-7pm)': return 'Evening Rush (3–7pm)';
      case 'night (7pm-midnight)': return 'Night (7pm–midnight)';
      case 'late night (midnight-5am)': return 'Late Night (midnight–5am)';
      default: return 'Current time';
    }
  }

  function updateBadge() {
    const ctx = getContext();
    const lbl = getLabel(ctx);
    const badgeTxt = document.getElementById('time-badge-text');
    if (badgeTxt) badgeTxt.textContent = lbl;
    return ctx;
  }

  return { getContext, updateBadge };
})();

/**
 * @namespace GeolocationModule
 * @description Handles geolocation logic and filling origin/destination input.
 */
const GeolocationModule = (() => {
  const GEO_OPTIONS = {
    enableHighAccuracy: true,
    timeout: 15000,
    maximumAge: 0,
  };

  /** @returns {Promise<'granted'|'prompt'|'denied'|'unknown'>} */
  async function getPermissionState() {
    try {
      if (!navigator.permissions?.query) return 'unknown';
      const perm = await navigator.permissions.query({ name: 'geolocation' });
      return perm.state;
    } catch {
      return 'unknown';
    }
  }

  /** @returns {Promise<void>} */
  async function waitForMapServices() {
    if (AppState.geocoder && AppState.map) return;
    const start = Date.now();
    while (Date.now() - start < 8000) {
      if (AppState.geocoder && AppState.map) return;
      await new Promise((resolve) => setTimeout(resolve, 120));
    }
    throw new Error('Map services are still loading. Please try again in a moment.');
  }

  /** @param {GeolocationPositionError|Error} err */
  function humanGeoError(err) {
    if (window.location.protocol === 'file:') {
      return 'Geolocation is blocked on file:// pages. Open the app via localhost or HTTPS.';
    }
    if (!window.isSecureContext) {
      return 'Location requires a secure context (HTTPS).';
    }
    if (typeof err?.code === 'number') {
      if (err.code === 1) return 'Location permission denied. Allow location access in your browser site settings and try again.';
      if (err.code === 2) return 'Location unavailable right now. Turn on device location/GPS and try again.';
      if (err.code === 3) return 'Location request timed out. Move to an open area and retry.';
    }
    return 'Could not determine your location. Please check browser and OS location permissions.';
  }

  /** @returns {Promise<GeolocationPosition>} */
  async function getCurrentPosition() {
    if (!navigator.geolocation) {
      throw new Error('Geolocation is not supported by this browser.');
    }

    const perm = await getPermissionState();
    if (perm === 'denied') {
      throw new Error('Location permission denied. Enable location for this site and retry.');
    }

    return new Promise((resolve, reject) => {
      navigator.geolocation.getCurrentPosition(resolve, reject, GEO_OPTIONS);
    });
  }

  /**
   * @param {(pos: GeolocationPosition) => void} onSuccess
   * @param {(err: GeolocationPositionError) => void} onError
   * @returns {number|null}
   */
  function watchPosition(onSuccess, onError) {
    if (!navigator.geolocation) return null;
    return navigator.geolocation.watchPosition(onSuccess, onError, GEO_OPTIONS);
  }

  /** @param {number|null} watchId */
  function clearWatch(watchId) {
    if (watchId == null || !navigator.geolocation) return;
    navigator.geolocation.clearWatch(watchId);
  }

  function attachGeoListener(btnId, textId, inputId) {
    const btn = document.getElementById(btnId);
    if (!btn) return;

    btn.addEventListener('click', async () => {
      const geoText = document.getElementById(textId);
      const oldTxt = geoText?.textContent || 'Use my location';
      if (geoText) geoText.textContent = 'Locating...';

      try {
        const pos = await getCurrentPosition();
        const latLng = { lat: pos.coords.latitude, lng: pos.coords.longitude };

        AppState.currentUserLocation = latLng;
        await waitForMapServices();
        const res = await AppState.geocoder.geocode({ location: latLng });

        if (res.results[0]) {
          const inputEl = document.getElementById(inputId);
          if (inputEl) inputEl.value = res.results[0].formatted_address;
          MapModule.upsertLiveLocation(latLng, pos.coords.accuracy || 0);
          AppState.map?.panTo(latLng);
        } else {
          alert('Could not resolve your location address.');
        }
      } catch (err) {
        console.error('Geo error', err);
        alert(humanGeoError(err));
      } finally {
        if (geoText) geoText.textContent = oldTxt;
      }
    });
  }

  function setup() {
    attachGeoListener('geo-btn', 'geo-btn-text', 'origin-input');
    attachGeoListener('geo-btn-dest', 'geo-btn-dest-text', 'destination-input');
  }

  return {
    setup,
    getCurrentPosition,
    watchPosition,
    clearWatch,
    humanGeoError,
  };
})();

/**
 * @namespace LiveTrackingModule
 * @description Watches user location and updates map/navigation in real time.
 */
const LiveTrackingModule = (() => {
  let watchId = null;

  /** @param {(pos: GeolocationPosition) => void} onPosition */
  function start(onPosition) {
    if (watchId != null) return;

    watchId = GeolocationModule.watchPosition(
      (pos) => {
        const latLng = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        AppState.currentUserLocation = latLng;
        AppState.lastKnownAccuracy = pos.coords.accuracy ?? null;
        MapModule.upsertLiveLocation(latLng, pos.coords.accuracy || 0);
        if (typeof onPosition === 'function') onPosition(pos);
      },
      (err) => {
        console.warn('[LiveTracking] Geolocation watch error:', err);
      },
    );
  }

  function stop() {
    GeolocationModule.clearWatch(watchId);
    watchId = null;
    MapModule.clearLiveLocation();
  }

  function isActive() {
    return watchId != null;
  }

  return { start, stop, isActive };
})();

/**
 * @namespace NavigationModule
 * @description In-app turn-by-turn navigation.
 */
const NavigationModule = (() => {
  let currentSteps = [];
  let currentStepIdx = 0;
  let active = false;
  let distanceToNextMeters = null;
  let lastAutoAdvanceAt = 0;
  let lastWeatherRefreshAt = 0;

  /** @param {google.maps.DirectionsStep|undefined} step */
  function getStepEndLatLng(step) {
    const end = step?.end_location;
    if (!end) return null;
    if (typeof end.lat === 'function' && typeof end.lng === 'function') {
      return new google.maps.LatLng(end.lat(), end.lng());
    }
    if (typeof end.lat === 'number' && typeof end.lng === 'number') {
      return new google.maps.LatLng(end.lat, end.lng);
    }
    return null;
  }

  /**
   * @param {GeolocationPosition} pos
   */
  function handleLivePosition(pos) {
    if (!active) return;
    const step = currentSteps[currentStepIdx];
    if (!step || !google.maps.geometry?.spherical) return;

    const now = Date.now();
    const user = new google.maps.LatLng(pos.coords.latitude, pos.coords.longitude);
    const end = getStepEndLatLng(step);
    if (!end) return;

    distanceToNextMeters = Math.round(google.maps.geometry.spherical.computeDistanceBetween(user, end));
    renderStep();

    if (distanceToNextMeters <= 30 && now - lastAutoAdvanceAt > 2500) {
      lastAutoAdvanceAt = now;
      if (currentStepIdx < currentSteps.length - 1) {
        currentStepIdx++;
        distanceToNextMeters = null;
        renderStep();
      } else {
        stop();
        return;
      }
    }

    // Refresh weather during active navigation every 2 minutes.
    if (now - lastWeatherRefreshAt > 120000) {
      lastWeatherRefreshAt = now;
      WeatherModule.fetchConditions(pos.coords.latitude, pos.coords.longitude)
        .then((wx) => {
          if (!wx) return;
          const score = AppState.currentAnalysis?.routes?.[0]?.safety_score ?? 75;
          WeatherModule.renderPanel(wx, score);
        })
        .catch(() => {});
    }
  }

  function init(routeId) {
    const route = AppState.currentRoutes.find(r => r.id === routeId) || AppState.currentRoutes[0];
    if (!route || !route._stepsData || route._stepsData.length === 0) {
      alert('No detailed step data available for this route.');
      return;
    }
    currentSteps = route._stepsData;
    currentStepIdx = 0;
    active = true;
    distanceToNextMeters = null;
    lastAutoAdvanceAt = 0;
    lastWeatherRefreshAt = 0;

    // Show panel
    const panel = document.getElementById('navigation-panel');
    if (panel) panel.classList.remove('hidden');

    LiveTrackingModule.start(handleLivePosition);
    renderStep();
  }

  function renderStep() {
    const step = currentSteps[currentStepIdx];
    if (!step) {
      stop();
      return;
    }
    const inst = document.getElementById('nav-instruction');
    const mets = document.getElementById('nav-metrics');
    
    // Strip HTML from instruction
    const tempDiv = document.createElement('div');
    tempDiv.innerHTML = step.instructions || '';
    if (inst) inst.textContent = tempDiv.textContent || tempDiv.innerText || 'Continue tracking...';
    const liveDistance = Number.isFinite(distanceToNextMeters)
      ? ` · ${distanceToNextMeters}m to next turn`
      : '';
    if (mets) {
      mets.textContent =
        `Step ${currentStepIdx + 1} of ${currentSteps.length} · ${step.distance?.text || ''} (${step.duration?.text || ''})` +
        `${liveDistance}`;
    }

    const prev = document.getElementById('nav-prev-btn');
    const next = document.getElementById('nav-next-btn');
    if (prev) prev.disabled = currentStepIdx === 0;
    if (next) next.textContent = currentStepIdx === currentSteps.length - 1 ? 'Finish' : 'Next';
  }

  function next() {
    if (!active) return;
    if (currentStepIdx < currentSteps.length - 1) {
      currentStepIdx++;
      renderStep();
    } else {
      stop();
    }
  }

  function prev() {
    if (!active) return;
    if (currentStepIdx > 0) {
      currentStepIdx--;
      renderStep();
    }
  }

  function stop() {
    active = false;
    distanceToNextMeters = null;
    LiveTrackingModule.stop();
    const panel = document.getElementById('navigation-panel');
    if (panel) panel.classList.add('hidden');
  }
  
  function setup() {
    document.getElementById('nav-prev-btn')?.addEventListener('click', prev);
    document.getElementById('nav-next-btn')?.addEventListener('click', next);
    document.getElementById('nav-stop-btn')?.addEventListener('click', stop);
  }

  return { init, stop, setup };
})();

/**
 * @namespace SOSModule
 * @description SOS emergency handling (Contacts, Nearest Police).
 */
const SOSModule = (() => {
  let isSetup = false;

  function setContact(name, phone) {
    localStorage.setItem('sos-contact-name', name);
    localStorage.setItem('sos-contact-phone', phone);
    updateContactUI();
  }

  function getContact() {
    return {
      name: localStorage.getItem('sos-contact-name') || '',
      phone: localStorage.getItem('sos-contact-phone') || ''
    };
  }

  function updateContactUI() {
    const contact = getContact();
    const nameEl = document.getElementById('sos-contact-name');
    const callBtn = document.getElementById('sos-contact-call');
    const smsBtn = document.getElementById('sos-contact-sms');

    if (nameEl) nameEl.textContent = contact.name || 'Not Set';
    if (callBtn) {
      if (contact.phone) {
         callBtn.href = `tel:${contact.phone}`;
         callBtn.style.opacity = '1';
         callBtn.style.pointerEvents = 'auto';
      } else {
         callBtn.href = '#';
         callBtn.style.opacity = '0.5';
         callBtn.style.pointerEvents = 'none';
      }
    }
    if (smsBtn) {
      if (contact.phone) {
         smsBtn.href = `sms:${contact.phone}?body=${encodeURIComponent("Emergency! I feel unsafe on my current route.")}`;
         smsBtn.style.opacity = '1';
         smsBtn.style.pointerEvents = 'auto';
      } else {
         smsBtn.href = '#';
         smsBtn.style.opacity = '0.5';
         smsBtn.style.pointerEvents = 'none';
      }
    }
  }

  function openSOSModal() {
    document.getElementById('sos-modal')?.classList.remove('hidden');
    findNearestPolice();
  }

  function closeSOSModal() {
    document.getElementById('sos-modal')?.classList.add('hidden');
  }

  function openContactModal() {
    const c = getContact();
    document.getElementById('contact-name-input').value = c.name;
    document.getElementById('contact-phone-input').value = c.phone;
    document.getElementById('contact-modal')?.classList.remove('hidden');
    document.getElementById('sos-modal')?.classList.add('hidden');
  }

  function closeContactModal() {
    document.getElementById('contact-modal')?.classList.add('hidden');
  }

  async function findNearestPolice() {
    const loading = document.getElementById('sos-police-loading');
    const content = document.getElementById('sos-police-content');
    const nameEl = document.getElementById('sos-police-name');
    const addrEl = document.getElementById('sos-police-address');
    const callBtn = document.getElementById('sos-police-call');

    if (loading) loading.classList.remove('hidden');
    if (content) content.classList.add('hidden');

    try {
      const pos = await GeolocationModule.getCurrentPosition();
      const loc = new google.maps.LatLng(pos.coords.latitude, pos.coords.longitude);
      
      const service = new google.maps.places.PlacesService(AppState.map || document.createElement('div'));
      
      service.nearbySearch({
        location: loc,
        radius: 5000,
        type: ['police']
      }, (results, status) => {
        if (status === google.maps.places.PlacesServiceStatus.OK && results[0]) {
          const place = results[0];
          service.getDetails({
            placeId: place.place_id,
            fields: ['name', 'formatted_phone_number', 'vicinity']
          }, (det, detStatus) => {
            if (detStatus === google.maps.places.PlacesServiceStatus.OK) {
              if (nameEl) nameEl.textContent = det.name;
              if (addrEl) addrEl.textContent = det.vicinity;
              if (callBtn && det.formatted_phone_number) {
                 callBtn.href = `tel:${det.formatted_phone_number}`;
                 callBtn.style.display = 'flex';
              } else if (callBtn) {
                 callBtn.style.display = 'none';
              }
              if (loading) loading.classList.add('hidden');
              if (content) content.classList.remove('hidden');
            } else {
              if (loading) loading.textContent = 'Could not get police details.';
            }
          });
        } else {
           if (loading) loading.textContent = 'No police stations found nearby.';
        }
      });
    } catch (err) {
      if (loading) loading.textContent = GeolocationModule.humanGeoError(err);
    }
  }
  
  function updateSOSButtonStyle(safetyScore) {
    const sosFab = document.getElementById('sos-fab');
    if (!sosFab) return;
    sosFab.classList.remove('hidden');
    if (safetyScore !== undefined && safetyScore < 55) {
      // Pulse effectively
      sosFab.classList.add('animate-pulse');
      sosFab.style.transform = 'scale(1.1)';
    } else {
      sosFab.classList.remove('animate-pulse');
      sosFab.style.transform = 'scale(1)';
    }
  }

  function setup() {
    if (isSetup) return;
    isSetup = true;

    updateContactUI();

    document.getElementById('sos-fab')?.addEventListener('click', openSOSModal);
    document.getElementById('sos-close-btn')?.addEventListener('click', closeSOSModal);
    document.getElementById('sos-edit-contact-btn')?.addEventListener('click', openContactModal);
    document.getElementById('contact-close-btn')?.addEventListener('click', closeContactModal);

    const contactForm = document.getElementById('contact-form');
    if (contactForm) {
      contactForm.addEventListener('submit', (e) => {
        e.preventDefault();
        const n = document.getElementById('contact-name-input').value.trim();
        const p = document.getElementById('contact-phone-input').value.trim();
        setContact(n, p);
        closeContactModal();
        openSOSModal();
      });
    }
  }

  return { setup, updateSOSButtonStyle };
})();

/**
 * Global mutable application state.
 * All mutations go through the modules below — never written directly in callbacks.
 */
const AppState = {
  /** @type {google.maps.Map|null} */
  map: null,
  /** @type {google.maps.DirectionsService|null} */
  directionsService: null,
  /** @type {google.maps.DirectionsRenderer|null} */
  directionsRenderer: null,
  /** @type {google.maps.Geocoder|null} */
  geocoder: null,
  /** @type {google.maps.Polyline[]} */
  polylines: [],
  /** @type {google.maps.Marker[]} */
  markers: [],
  /** @type {google.maps.TrafficLayer|null} */
  trafficLayer: null,
  /** @type {google.maps.Marker|null} */
  liveLocationMarker: null,
  /** @type {google.maps.Circle|null} */
  liveAccuracyCircle: null,
  /** @type {{ lat: number, lng: number }|null} */
  currentUserLocation: null,
  /** @type {number|null} */
  lastKnownAccuracy: null,
  /** Current travel mode string for Directions API. */
  travelMode: 'WALKING',
  /** Raw DirectionsResult routes (normalised). */
  currentRoutes: /** @type {NormalisedRoute[]} */ ([]),
  /** Last safety analysis result. */
  currentAnalysis: /** @type {SafetyAnalysis|null} */ (null),
  /** Text of the last origin query. */
  originText: '',
  /** Text of the last destination query. */
  destText: '',
};

/* ─── Type Definitions (JSDoc) ──────────────────────────────────────────── */

/**
 * @typedef {Object} NormalisedRoute
 * @property {string}   id
 * @property {string}   name
 * @property {string}   summary
 * @property {string}   duration_text
 * @property {number}   duration_seconds
 * @property {string}   distance_text
 * @property {number}   distance_meters
 * @property {number}   steps
 * @property {string}   polyline
 * @property {string[]} warnings
 */

/**
 * @typedef {Object} SafetyFactor
 * @property {number} score   0–100
 * @property {string} label
 * @property {string} detail
 */

/**
 * @typedef {Object} AnalysedRoute
 * @property {string}  route_id
 * @property {string}  route_name
 * @property {number}  safety_score
 * @property {string}  safety_level
 * @property {string}  duration_text
 * @property {string}  distance_text
 * @property {string}  tradeoff
 * @property {{ lighting: SafetyFactor, foot_traffic: SafetyFactor, road_type: SafetyFactor, incident_risk: SafetyFactor }} safety_factors
 * @property {string[]} key_insights
 * @property {string[]} warnings
 * @property {boolean}  is_recommended
 */

/**
 * @typedef {Object} SafetyAnalysis
 * @property {string}         recommended_route_id
 * @property {string}         overall_summary
 * @property {AnalysedRoute[]} routes
 * @property {string[]}       general_safety_tips
 * @property {string}         [_source]
 */

/* ═══════════════════════════════════════════════════════════════════════════
   MapModule
   ═══════════════════════════════════════════════════════════════════════════ */

/**
 * @namespace MapModule
 * @description Handles Google Maps initialisation, route rendering, and markers.
 */
const MapModule = (() => {

  /**
   * Initialise the Google Map after the JS API loads.
   * Called by window.initMap (Maps API callback).
   */
  function init() {
    const mapEl = document.getElementById('map');
    if (!mapEl) return;

    AppState.map = new google.maps.Map(mapEl, {
      center:            { lat: 40.7128, lng: -74.006 },
      zoom:              13,
      disableDefaultUI:  false, // Show standard UI controls
      zoomControl:       true,
      mapTypeControl:    true,
      streetViewControl: true, // Enable street view
      fullscreenControl: true,
      gestureHandling:   'cooperative',
      clickableIcons:    true, // Enable POI clicks like normal Google Maps
    });

    AppState.directionsService = new google.maps.DirectionsService();
    AppState.geocoder           = new google.maps.Geocoder();
    AppState.trafficLayer       = new google.maps.TrafficLayer();
    AppState.trafficLayer.setMap(AppState.map);
    
    // Core interactivity setup to make it exactly "like google maps"
    AppState.directionsRenderer = new google.maps.DirectionsRenderer({
      map: AppState.map,
      panel: null,
      suppressMarkers: false, 
      draggable: true, // Allow user to drag around waypoints if they want
    });

    AppState.directionsRenderer.addListener('routeindex_changed', () => {
      const idx = AppState.directionsRenderer?.getRouteIndex();
      console.info('[SafeRoute Pulse] route alternative selected:', idx);
    });
  }

  /**
   * Render using standard Google Maps DirectionsRenderer.
   * @param {NormalisedRoute[]} routes
   * @param {{ lat: number, lng: number }} originLatLng
   * @param {{ lat: number, lng: number }} destLatLng
   * @param {google.maps.DirectionsResult} rawResult
   */
  function renderRoutes(routes, originLatLng, destLatLng, rawResult) {
    clearMap();
    if (rawResult && AppState.directionsRenderer) {
      AppState.directionsRenderer.setDirections(rawResult);
    }
  }

  /**
   * Highlight the recommended route via DirectionsRenderer index
   * @param {string} recId  route_id of the recommended route
   * @param {NormalisedRoute[]} routes
   */
  function highlightRecommended(recId, routes) {
    const recIdx = routes.findIndex(r => r.id === recId);
    if (AppState.directionsRenderer && recIdx !== -1) {
      AppState.directionsRenderer.setRouteIndex(recIdx);
    }
  }

  /** Remove all polylines and markers from the map. */
  function clearMap() {
    if (AppState.directionsRenderer) {
      AppState.directionsRenderer.set('directions', null);
    }
    AppState.polylines.forEach(p => p.setMap(null));
    AppState.markers.forEach(m => m.setMap(null));
    AppState.polylines = [];
    AppState.markers   = [];
  }

  /**
   * Render/update the user's real-time location marker on map.
   * @param {{ lat: number, lng: number }} latLng
   * @param {number} accuracyMeters
   */
  function upsertLiveLocation(latLng, accuracyMeters) {
    if (!AppState.map || !latLng) return;

    if (!AppState.liveLocationMarker) {
      AppState.liveLocationMarker = new google.maps.Marker({
        map: AppState.map,
        position: latLng,
        zIndex: 100,
        title: 'Your current location',
        icon: {
          path: google.maps.SymbolPath.CIRCLE,
          scale: 7,
          fillColor: '#3b82f6',
          fillOpacity: 1,
          strokeColor: '#ffffff',
          strokeWeight: 2,
        },
      });
    } else {
      AppState.liveLocationMarker.setPosition(latLng);
    }

    if (!AppState.liveAccuracyCircle) {
      AppState.liveAccuracyCircle = new google.maps.Circle({
        map: AppState.map,
        center: latLng,
        radius: Math.max(accuracyMeters || 0, 0),
        strokeColor: '#60a5fa',
        strokeOpacity: 0.6,
        strokeWeight: 1,
        fillColor: '#60a5fa',
        fillOpacity: 0.12,
        zIndex: 20,
      });
    } else {
      AppState.liveAccuracyCircle.setCenter(latLng);
      AppState.liveAccuracyCircle.setRadius(Math.max(accuracyMeters || 0, 0));
    }
  }

  /** Remove live location marker and accuracy circle from map. */
  function clearLiveLocation() {
    AppState.liveLocationMarker?.setMap(null);
    AppState.liveAccuracyCircle?.setMap(null);
    AppState.liveLocationMarker = null;
    AppState.liveAccuracyCircle = null;
  }

  /** Hide the "enter a route" overlay over the map. */
  function hideOverlay() {
    const ov = document.getElementById('map-overlay');
    if (!ov) return;
    ov.style.opacity    = '0';
    ov.style.transition = 'opacity 0.3s ease';
    setTimeout(() => { ov.classList.add('hidden'); ov.style.opacity = ''; }, 320);
  }

  return {
    init,
    renderRoutes,
    highlightRecommended,
    clearMap,
    upsertLiveLocation,
    clearLiveLocation,
    hideOverlay,
  };
})();

/* ═══════════════════════════════════════════════════════════════════════════
   PlacesModule
   ═══════════════════════════════════════════════════════════════════════════ */

/**
 * @namespace PlacesModule
 * @description Google Places Autocomplete for origin and destination inputs.
 */
const PlacesModule = (() => {

  /**
   * Wire up Places AutocompleteService to both search inputs.
   * Called after Maps API is ready.
   */
  function setup() {
    [
      { inputId: 'origin-input',      dropId: 'origin-suggestions'      },
      { inputId: 'destination-input', dropId: 'destination-suggestions' },
    ].forEach(({ inputId, dropId }) => {
      const input = document.getElementById(inputId);
      const drop  = document.getElementById(dropId);
      if (!input || !drop) return;
      attachAutocomplete(input, drop);
    });

    // Close any open dropdown when the user clicks outside an input wrapper
    document.addEventListener('click', (e) => {
      if (!e.target.closest('.input-wrapper')) {
        closeAll();
      }
    });
  }

  /**
   * Attach AutocompleteService to one input / dropdown pair.
   * @param {HTMLInputElement} input
   * @param {HTMLElement}      drop
   */
  function attachAutocomplete(input, drop) {
    const svc = new google.maps.places.AutocompleteService();
    let timer;

    input.addEventListener('input', () => {
      clearTimeout(timer);
      const q = input.value.trim().slice(0, MAX_INPUT_LENGTH);
      if (q.length < 2) { close(drop); return; }

      timer = setTimeout(() => {
        svc.getPlacePredictions(
          { input: q, types: ['geocode', 'establishment'] },
          (preds, status) => {
            if (status !== google.maps.places.PlacesServiceStatus.OK || !preds?.length) {
              close(drop); return;
            }
            open(drop, preds.slice(0, 5), input);
          },
        );
      }, AUTOCOMPLETE_DEBOUNCE_MS);
    });

    input.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') close(drop);
    });
  }

  /**
   * Render predictions inside the dropdown element.
   * Uses Utils.esc() on all user-facing strings before inserting to DOM.
   * @param {HTMLElement} drop
   * @param {google.maps.places.AutocompletePrediction[]} preds
   * @param {HTMLInputElement} input
   */
  function open(drop, preds, input) {
    drop.innerHTML = preds.map(p => {
      const main = Utils.esc(p.structured_formatting?.main_text ?? p.description);
      const sub  = Utils.esc(p.structured_formatting?.secondary_text ?? '');
      const desc = Utils.esc(p.description);
      return `
        <div class="autocomplete-item" tabindex="0" role="option"
             aria-label="${desc}" data-desc="${desc}">
          <span class="material-symbols-outlined" style="color:#2dd4bf;font-size:14px;margin-top:2px;flex-shrink:0" aria-hidden="true">location_on</span>
          <div style="min-width:0">
            <p style="font-size:0.875rem;font-weight:500;color:#e2e8f0" class="truncate">${main}</p>
            <p style="font-size:0.75rem;color:#94a3b8" class="truncate">${sub}</p>
          </div>
        </div>`;
    }).join('');
    drop.classList.remove('hidden');

    drop.querySelectorAll('.autocomplete-item').forEach(item => {
      const pick = () => {
        input.value = item.dataset.desc;
        close(drop);
        input.dispatchEvent(new Event('change'));
      };
      item.addEventListener('click', pick);
      item.addEventListener('keydown', (e) => { if (e.key === 'Enter') pick(); });
    });
  }

  /** @param {HTMLElement} drop */
  function close(drop) { drop?.classList.add('hidden'); }

  function closeAll() {
    close(document.getElementById('origin-suggestions'));
    close(document.getElementById('destination-suggestions'));
  }

  return { setup, closeAll };
})();

/* ═══════════════════════════════════════════════════════════════════════════
   DirectionsModule
   ═══════════════════════════════════════════════════════════════════════════ */

/**
 * @namespace DirectionsModule
 * @description Fetches routes via Google Maps Directions API (client-side).
 */
const DirectionsModule = (() => {

  /**
   * Build a fallback sequence for travel modes.
   * @param {string} preferredMode
   * @returns {string[]}
   */
  function modeSequence(preferredMode) {
    const base = (preferredMode || 'WALKING').toUpperCase();
    const fallbackByMode = {
      BICYCLING: ['DRIVING', 'WALKING'],
      TRANSIT: ['DRIVING', 'WALKING'],
      WALKING: ['DRIVING'],
      DRIVING: ['WALKING'],
    };
    const seq = [base, ...(fallbackByMode[base] || [])];
    return seq.filter((mode, idx) => seq.indexOf(mode) === idx);
  }

  /**
   * Request one directions attempt for a given mode.
   * @param {string} origin
   * @param {string} destination
   * @param {string} mode
   * @returns {Promise<{ result: google.maps.DirectionsResult|null, status: string, mode: string }>}
   */
  function requestOnce(origin, destination, mode) {
    return new Promise((resolve) => {
      AppState.directionsService.route(
        {
          origin,
          destination,
          travelMode: mode,
          provideRouteAlternatives: true,
          unitSystem: google.maps.UnitSystem.METRIC,
        },
        (result, status) => {
          resolve({ result: result || null, status, mode });
        },
      );
    });
  }

  /**
   * Request routes from the DirectionsService.
   * @param {string} origin
   * @param {string} destination
   * @param {string} travelMode  One of google.maps.TravelMode values
   * @returns {Promise<google.maps.DirectionsResult>}
   */
  async function getRoutes(origin, destination, travelMode) {
    if (!AppState.directionsService) {
      throw new Error('Maps not ready. Please wait a moment and try again.');
    }

    const seq = modeSequence(travelMode);
    let lastStatus = 'UNKNOWN_ERROR';

    for (const mode of seq) {
      const attempt = await requestOnce(origin, destination, mode);
      if (attempt.status === google.maps.DirectionsStatus.OK && attempt.result) {
        attempt.result._requestedTravelMode = (travelMode || 'WALKING').toUpperCase();
        attempt.result._usedTravelMode = mode;
        return attempt.result;
      }

      lastStatus = attempt.status || lastStatus;
      const canFallback =
        lastStatus === google.maps.DirectionsStatus.ZERO_RESULTS ||
        lastStatus === google.maps.DirectionsStatus.NOT_FOUND;

      if (!canFallback) break;
    }

    throw new Error(`Directions failed (${lastStatus}). Check locations and try again.`);
  }

  /**
   * Normalise a raw DirectionsRoute into the app's NormalisedRoute shape.
   * @param {google.maps.DirectionsRoute} r
   * @param {number} index
   * @returns {NormalisedRoute}
   */
  function normalise(r, index) {
    const leg = r.legs[0] || {};
    return {
      id:               `route_${index}`,
      name:             `Route ${String.fromCharCode(65 + index)}`,
      summary:          r.summary || '',
      duration_text:    leg.duration?.text    ?? '—',
      duration_seconds: leg.duration?.value   ?? 0,
      distance_text:    leg.distance?.text    ?? '—',
      distance_meters:  leg.distance?.value   ?? 0,
      steps:            leg.steps?.length     ?? 0,
      polyline:         r.overview_polyline?.points ?? '',
      warnings:         r.warnings ?? [],
      _stepsData:       leg.steps ?? [],
      /** Store start/end for map marker placement. */
      _startLocation:   leg.start_location,
      _endLocation:     leg.end_location,
    };
  }

  return { getRoutes, normalise };
})();

/* ═══════════════════════════════════════════════════════════════════════════
   WeatherModule
   ═══════════════════════════════════════════════════════════════════════════ */

/**
 * @namespace WeatherModule
 * @description Fetches current conditions via Google Maps Weather API.
 */
const WeatherModule = (() => {

  const WEATHER_BASE = 'https://weather.googleapis.com/v1/currentConditions:lookup';
  const WEATHER_FORECAST_BASE = 'https://weather.googleapis.com/v1/forecast/days:lookup';

  /**
   * Fetch JSON safely and return null on transport/API errors.
   * @param {string} url
   * @returns {Promise<any|null>}
   */
  async function fetchJson(url) {
    try {
      const res = await fetch(url);
      if (!res.ok) return null;
      return await res.json();
    } catch {
      return null;
    }
  }

  /**
   * Fetch current weather for a lat/lng point.
   * @param {number} lat
   * @param {number} lng
   * @returns {Promise<{ current: any|null, forecast: any|null }|null>}
   */
  async function fetchConditions(lat, lng) {
    const key = CFG.MAPS_API_KEY;
    if (!key) return null;
    const currentUrl = `${WEATHER_BASE}?key=${encodeURIComponent(key)}&location.latitude=${lat}&location.longitude=${lng}`;
    const forecastUrl = `${WEATHER_FORECAST_BASE}?key=${encodeURIComponent(key)}&location.latitude=${lat}&location.longitude=${lng}&days=2`;

    const [current, forecast] = await Promise.all([
      fetchJson(currentUrl),
      fetchJson(forecastUrl),
    ]);

    if (!current && !forecast) return null;
    return { current, forecast };
  }

  /**
   * Extract a human-readable weather description from bundle or legacy payloads.
   * @param {object|null} data
   * @returns {string}
   */
  function getDescription(data) {
    const current = data?.current ?? data;
    const cond = current?.currentConditions ?? current;
    return cond?.weatherCondition?.description?.text
      ?? cond?.weatherCondition?.type
      ?? 'Unknown';
  }

  /**
   * Compute weather risk metadata used by both UI and safety scoring.
   * @param {object|null} data
   * @returns {{ penalty: number, level: 'normal'|'elevated'|'severe', guidance: string }}
   */
  function getRiskMeta(data) {
    const description = getDescription(data);
    const forecastBlob = JSON.stringify(data?.forecast ?? '').toLowerCase();
    const wxBlob = `${description} ${forecastBlob}`.toLowerCase();

    if (/(storm|thunder|hail|tornado|cyclone|hurricane)/i.test(wxBlob)) {
      return {
        penalty: 18,
        level: 'severe',
        guidance: 'Storm signals detected in forecast. Delay non-essential travel and stay on main roads if you must move.',
      };
    }
    if (/(rain|snow|fog|mist|smoke|dust)/i.test(wxBlob)) {
      return {
        penalty: 10,
        level: 'elevated',
        guidance: 'Forecast indicates reduced visibility or slippery conditions. Prioritise lit primary roads and add extra travel time.',
      };
    }
    return {
      penalty: 0,
      level: 'normal',
      guidance: 'Forecast looks stable for the current route window.',
    };
  }

  /**
   * Render weather data into the #weather-panel element.
   * @param {object|null} data  Raw Weather API response
   * @param {number}      safetyScore  Overall safety score to adjust for conditions
   */
  function renderPanel(data, safetyScore) {
    const panel = document.getElementById('weather-panel');
    if (!panel) return;

    if (!data) {
      panel.classList.add('hidden');
      return;
    }

    const current     = data.current ?? data;
    const cond        = current?.currentConditions ?? current;
    const temp        = cond.temperature?.degrees != null
                        ? `${Math.round(cond.temperature.degrees)}°${cond.temperature.unit === 'CELSIUS' ? 'C' : 'F'}`
                        : null;
    const description = getDescription(data);
    const riskMeta    = getRiskMeta(data);
    const icon        = riskMeta.level === 'severe'
      ? 'thunderstorm'
      : riskMeta.level === 'elevated'
        ? 'cloudy_snowing'
        : /cloud/i.test(description)
          ? 'cloudy'
          : 'wb_sunny';
    const color       = riskMeta.level === 'severe'
      ? '#f87171'
      : riskMeta.level === 'elevated'
        ? '#fbbf24'
        : '#2dd4bf';
    const levelText   = riskMeta.level === 'severe'
      ? 'High weather risk'
      : riskMeta.level === 'elevated'
        ? 'Elevated weather risk'
        : 'Low weather risk';
    const safetyHint  = safetyScore < 60
      ? 'Combined route and weather risk is elevated.'
      : 'Weather and route profile are currently manageable.';

    panel.classList.remove('hidden');
    panel.innerHTML = `
      <div class="flex items-center gap-3">
        <span class="material-symbols-outlined icon-fill" style="font-size:22px;color:${Utils.esc(color)}" aria-hidden="true">${Utils.esc(icon)}</span>
        <div style="min-width:0">
          <p style="font-size:0.875rem;font-weight:600;color:#e2e8f0">${Utils.esc(description)}${temp ? ' · ' + Utils.esc(temp) : ''}</p>
          <p style="font-size:0.75rem;color:#94a3b8">${Utils.esc(levelText)} · ${Utils.esc(riskMeta.guidance)}</p>
          <p style="font-size:0.72rem;color:#64748b;margin-top:2px">${Utils.esc(safetyHint)}</p>
        </div>
      </div>`;
  }

  return { fetchConditions, getRiskMeta, renderPanel };
})();

/* ═══════════════════════════════════════════════════════════════════════════
   SafetyModule
   ═══════════════════════════════════════════════════════════════════════════ */

/**
 * @namespace SafetyModule
 * @description Route safety analysis — Gemini AI or rule-based fallback.
 */
const SafetyModule = (() => {

  const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';

  /**
   * Analyse routes for safety.
   * Attempts Gemini API first; falls back to rule-based scoring on failure or no key.
   * @param {NormalisedRoute[]} routes
   * @param {string} origin
   * @param {string} destination
   * @param {string} timeOfDay
   * @param {object|null} weatherData
   * @returns {Promise<SafetyAnalysis>}
   */
  async function analyse(routes, origin, destination, timeOfDay, weatherData) {
    if (CFG.GEMINI_API_KEY) {
      try {
        const result = await callGemini(routes, origin, destination, timeOfDay, weatherData);
        result._source = 'ai';
        return result;
      } catch (err) {
        console.warn('[SafetyModule] Gemini failed, using rule-based:', err.message);
      }
    }
    const result = ruleBased(routes, origin, destination, timeOfDay, weatherData);
    result._source = 'rule-based';
    return result;
  }

  /**
   * Call Gemini generativelanguage API directly from the browser.
   * @param {NormalisedRoute[]} routes
   * @param {string} origin
   * @param {string} destination
   * @param {string} timeOfDay
   * @param {object|null} weatherData
   * @returns {Promise<SafetyAnalysis>}
   */
  async function callGemini(routes, origin, destination, timeOfDay, weatherData) {
    const model    = CFG.GEMINI_MODEL || 'gemini-1.5-flash';
    const endpoint = `${GEMINI_BASE}/${model}:generateContent?key=${encodeURIComponent(CFG.GEMINI_API_KEY)}`;

    const routeBlocks = routes.map(r =>
      `${r.name} (via ${r.summary || 'direct'}): ` +
      `${r.duration_text}, ${r.distance_text}, ${r.steps} navigation steps` +
      (r.warnings.length ? ` [${r.warnings.join('; ')}]` : ''),
    ).join('\n');

    const timeCtx = timeOfDay ? ` at ${timeOfDay}` : '';
    let weatherCtx = '';
    if (weatherData) {
      const current = weatherData.current ?? weatherData;
      const cond = current?.currentConditions ?? current;
      const desc = cond?.weatherCondition?.description?.text ?? cond?.weatherCondition?.type ?? 'Unknown';
      const wx = WeatherModule.getRiskMeta(weatherData);
      weatherCtx = `\nCurrent arriving weather: ${desc}. Weather risk level: ${wx.level}. Forecast guidance: ${wx.guidance}. Include weather impact analysis in the route recommendation.`;
    }
    const prompt  = buildGeminiPrompt(routeBlocks, origin, destination, timeCtx + weatherCtx);

    const res = await fetch(endpoint, {
      method:  'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents:         [{ parts: [{ text: prompt }] }],
        generationConfig: { temperature: 0.2, maxOutputTokens: 2048 },
      }),
    });

    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      throw new Error(`Gemini HTTP ${res.status}: ${errBody.slice(0, 120)}`);
    }

    const data = await res.json();
    let raw = data.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
    raw = raw.trim()
             .replace(/^```json\s*/i, '')
             .replace(/^```\s*/,      '')
             .replace(/\s*```$/,      '')
             .trim();
    return JSON.parse(raw);
  }

  /**
   * Build the Gemini prompt string.
   * @param {string} routeBlocks
   * @param {string} origin
   * @param {string} destination
   * @param {string} timeCtx
   * @returns {string}
   */
  function buildGeminiPrompt(routeBlocks, origin, destination, timeCtx) {
    return `You are AegisPath, an urban safety AI. Analyse these routes from "${origin}" to "${destination}"${timeCtx}:

${routeBlocks}

Consider: street lighting, pedestrian density, road type, proximity to transit, and historical incident patterns.

Respond ONLY with valid JSON matching this schema:
{
  "recommended_route_id": "route_0",
  "overall_summary": "1-2 sentence safety recommendation",
  "routes": [{
    "route_id": "route_0",
    "route_name": "Route A",
    "safety_score": 85,
    "safety_level": "HIGH",
    "duration_text": "14 min",
    "distance_text": "1.2 km",
    "tradeoff": "tradeoff note",
    "safety_factors": {
      "lighting":      {"score": 88, "label": "Good",   "detail": "Well-lit main road"},
      "foot_traffic":  {"score": 82, "label": "Active", "detail": "Commercial zone"},
      "road_type":     {"score": 85, "label": "Safe",   "detail": "Main arterial"},
      "incident_risk": {"score": 80, "label": "Low",    "detail": "Low historical risk"}
    },
    "key_insights": ["Insight 1", "Insight 2"],
    "warnings": [],
    "is_recommended": true
  }],
  "general_safety_tips": ["Tip 1", "Tip 2"]
}

Score bands: 85-100 HIGH | 70-84 MEDIUM-HIGH | 55-69 MEDIUM | 40-54 MEDIUM-LOW | 0-39 LOW`;
  }

  /**
   * Rule-based safety scoring — runs entirely in the browser, no API key required.
   * Uses route index, step count, summary keywords, and time-of-day heuristics.
   * @param {NormalisedRoute[]} routes
   * @param {string} _origin       (unused, kept for API symmetry)
   * @param {string} _destination  (unused, kept for API symmetry)
   * @param {string} timeOfDay
   * @param {object|null} weatherData
   * @returns {SafetyAnalysis}
   */
  function ruleBased(routes, _origin, _destination, timeOfDay, weatherData) {
    const td      = (timeOfDay || '').toLowerCase();
    const isNight = /night|late|midnight|1am|2am|3am|4am/i.test(td);
    const isRush  = /rush|7am|8am|9am|5pm|6pm/i.test(td);
    const wx      = WeatherModule.getRiskMeta(weatherData);

    const analysed = routes.map((r, idx) => scoreRoute(r, idx, isNight, isRush, wx.penalty));

    return {
      recommended_route_id: routes[0]?.id ?? 'route_0',
      overall_summary:
        `${analysed[0]?.route_name ?? 'Route A'} is recommended for its ` +
        `${analysed[0]?.safety_score >= 80 ? 'strong' : 'better'} safety profile.` +
        (isNight ? ' Exercise extra caution on this night-time route.' : '') +
        (wx.level !== 'normal' ? ` Weather advisory: ${wx.guidance}` : ''),
      routes:              analysed,
      general_safety_tips: buildTips(isNight, isRush, wx),
    };
  }

  /**
   * Score a single route with rule-based heuristics.
   * @param {NormalisedRoute} r
   * @param {number} idx
   * @param {boolean} isNight
   * @param {boolean} isRush
   * @param {number} weatherPenalty
   * @returns {AnalysedRoute}
   */
  function scoreRoute(r, idx, isNight, isRush, weatherPenalty) {
    const isMain    = /ave|blvd|main|broadway|market|high st/i.test(r.summary);
    const isAlley   = /alley|lane|back|mews|court/i.test(r.summary);

    const base  = 88 - idx * 9;
    const score = Utils.clamp(
      base
      - (isNight  ? (idx === 0 ? 6 : 16) : 0)
      - weatherPenalty
      - (r.steps > 20 ? 6 : r.steps > 12 ? 3 : 0)
      + (isMain  ?  4 : 0)
      - (isAlley ?  6 : 0)
      - (r.warnings.length * 4),
      32, 95,
    );

    const lighting    = Utils.clamp(score + (idx === 0 ? 4 : -6) - (isNight ? 14 : 0) - Math.round(weatherPenalty * 0.5), 28, 95);
    const footTraffic = Utils.clamp(score - 3 + (isRush ? 8 : 0) - idx * 4 - (isNight ? 10 : 0), 28, 95);
    const roadType    = Utils.clamp(score + 3 - idx * 5 + (isMain ? 4 : 0), 30, 97);
    const incident    = Utils.clamp(score - 2 - idx * 6 - (isNight ? 5 : 0) - Math.round(weatherPenalty * 0.4), 28, 95);

    return {
      route_id:      r.id,
      route_name:    r.name,
      safety_score:  score,
      safety_level:  Utils.safetyLevel(score),
      duration_text: r.duration_text,
      distance_text: r.distance_text,
      tradeoff:      buildTradeoff(r, idx, isNight),
      safety_factors: {
        lighting:      { score: lighting,    label: Utils.factorLabel(lighting),    detail: lightingDetail(lighting, isNight)     },
        foot_traffic:  { score: footTraffic, label: Utils.factorLabel(footTraffic), detail: footTrafficDetail(footTraffic, isRush) },
        road_type:     { score: roadType,    label: roadTypeLabel(roadType, r.summary), detail: roadTypeDetail(r.summary, idx)    },
        incident_risk: { score: incident,    label: incidentLabel(incident),        detail: incidentDetail(incident, isNight)     },
      },
      key_insights:  buildInsights(r, idx, isNight, isRush, isMain),
      warnings:      r.warnings,
      is_recommended: idx === 0,
    };
  }

  /* ── Detail helpers ────────────────────────────────────────────────────── */

  /** @param {number} s @param {boolean} night @returns {string} */
  function lightingDetail(s, night) {
    if (night) return s >= 72 ? 'Adequate night lighting on this route' : 'Limited lighting — stay alert';
    return s >= 80 ? 'Well-lit throughout' : 'Adequate street lighting';
  }

  /** @param {number} s @param {boolean} rush @returns {string} */
  function footTrafficDetail(s, rush) {
    return rush ? 'Busy commuter route' : s >= 75 ? 'Active pedestrian zone' : 'Light foot traffic';
  }

  /** @param {number} s @param {string} summary @returns {string} */
  function roadTypeLabel(s, summary) {
    if (/ave|blvd|main|broadway/i.test(summary)) return 'Main Road';
    if (/highway|motorway/i.test(summary))        return 'Highway';
    return s >= 78 ? 'Safe Road' : s >= 60 ? 'Standard' : 'Side Street';
  }

  /** @param {string} summary @param {number} idx @returns {string} */
  function roadTypeDetail(summary, idx) {
    if (idx === 0) return 'Main arterial — typically better observed';
    if (/alley|back|lane/i.test(summary)) return 'Back street — less visible';
    return 'Secondary road';
  }

  /** @param {number} s @returns {string} */
  function incidentLabel(s) { return s >= 80 ? 'Low' : s >= 65 ? 'Moderate' : 'Higher'; }

  /** @param {number} s @param {boolean} night @returns {string} */
  function incidentDetail(s, night) {
    return night
      ? (s >= 72 ? 'Low night-time risk' : 'Elevated risk at night')
      : (s >= 78 ? 'Low historical incidents' : 'Some incident history in area');
  }

  /** @param {NormalisedRoute} r @param {number} idx @param {boolean} night @returns {string} */
  function buildTradeoff(r, idx, night) {
    if (idx === 0) return 'Recommended safest option';
    return night ? `Alternative — review night-time lighting (${r.duration_text})` : `Alternative — ${r.duration_text}`;
  }

  /**
   * Build a list of route-specific insights.
   * @param {NormalisedRoute} r
   * @param {number} idx
   * @param {boolean} isNight
   * @param {boolean} isRush
   * @param {boolean} isMain
   * @returns {string[]}
   */
  function buildInsights(r, idx, isNight, isRush, isMain) {
    const out = [];
    if (idx === 0)    out.push('Best overall safety profile of available routes');
    if (isMain)       out.push('Follows a main road — better lighting and visibility');
    if (isRush)       out.push('Higher activity during rush hour improves natural safety');
    if (isNight)      out.push('Night-time route — prioritise lit sections');
    if (r.steps < 8)  out.push('Simple, direct path with minimal turns');
    return out.slice(0, 4);
  }

  /**
   * @param {boolean} isNight
   * @param {boolean} isRush
   * @param {{ level: 'normal'|'elevated'|'severe', guidance: string }} wx
   * @returns {string[]}
   */
  function buildTips(isNight, isRush, wx) {
    const tips = [
      'Stay on well-lit, busy streets wherever possible',
      'Keep your phone charged and share your live location with a trusted contact',
      'Trust your instincts — if a stretch feels unsafe, take the next main street',
    ];
    if (isNight) tips.push('At night, walk facing oncoming traffic and stay near open businesses');
    if (isRush)  tips.push('Higher foot traffic during rush hour — use this to your advantage');
    if (wx.level !== 'normal') tips.push(wx.guidance);
    tips.push('Note the locations of transit stops in case you need a quick exit');
    return tips;
  }

  return { analyse };
})();

/* ═══════════════════════════════════════════════════════════════════════════
   UIModule
   ═══════════════════════════════════════════════════════════════════════════ */

/**
 * @namespace UIModule
 * @description DOM rendering for results, state transitions, and ARIA updates.
 * All strings from external data pass through Utils.esc() before entering innerHTML.
 */
const UIModule = (() => {

  /**
   * Switch the visible UI panel.
   * @param {'idle'|'loading'|'results'|'error'} name
   */
  function showState(name) {
    ['idle', 'loading', 'results', 'error'].forEach(s => {
      document.getElementById(`state-${s}`)?.classList.toggle('hidden', s !== name);
    });

    const btn  = document.getElementById('search-btn');
    const text = document.getElementById('search-btn-text');
    const spin = document.getElementById('search-btn-spinner');
    const isLoading = name === 'loading';

    if (btn)  { btn.disabled = isLoading; btn.setAttribute('aria-busy', String(isLoading)); }
    if (text) text.textContent = isLoading ? 'Analysing…' : 'Find Safest Route';
    if (spin) spin.classList.toggle('hidden', !isLoading);

    // Announce to screen readers
    const live = document.getElementById('live-region');
    if (live) {
      const messages = {
        loading: 'Calculating safest routes. Please wait.',
        results: 'Route analysis complete. Results are now displayed.',
        error:   'An error occurred loading routes. Please try again.',
        idle:    '',
      };
      live.textContent = messages[name] ?? '';
    }
  }

  /**
   * Update the header status indicator.
   * @param {'safe'|'loading'|'error'} type
   * @param {string} text
   */
  function setStatus(type, text) {
    const dot  = document.getElementById('status-dot');
    const span = document.getElementById('status-text');
    const colors = { safe: '#2dd4bf', loading: '#fbbf24', error: '#f87171' };
    const animate = type === 'loading' ? 'animate-pulse' : '';

    if (dot) {
      dot.style.background = colors[type] ?? colors.safe;
      dot.className = `w-2 h-2 rounded-full ${animate}`;
    }
    if (span) span.textContent = text;
  }

  /**
   * Render all results into #results-content.
   * @param {SafetyAnalysis}    analysis
   * @param {NormalisedRoute[]} routes
   * @param {string}            source  'ai' | 'rule-based' | 'fallback'
   */
  function renderResults(analysis, routes, source) {
    const container = document.getElementById('results-content');
    if (!container) return;

    const analysed    = analysis.routes ?? [];
    const recId       = analysis.recommended_route_id;
    const recommended = analysed.find(r => r.route_id === recId) ?? analysed[0];
    const alternatives= analysed.filter(r => r.route_id !== recommended?.route_id);

    // Build HTML — all user-visible data sanitised via Utils.esc()
    container.innerHTML = [
      renderSourceBadge(source),
      renderSummaryBanner(analysis.overall_summary),
      recommended ? renderRecommendedCard(recommended) : '',
      alternatives.length ? renderAltGrid(alternatives) : '',
      renderTipsPanel(analysis.general_safety_tips ?? []),
    ].join('');

    // Animate score bars after paint — starts at 0%, animates to actual score
    requestAnimationFrame(() => {
      container.querySelectorAll('.score-bar-fill[data-score]').forEach(bar => {
        bar.style.width = `${bar.dataset.score}%`;
      });
    });

    // Move keyboard focus to results heading for accessibility
    const heading = container.querySelector('h2, [role="heading"]');
    if (heading) { heading.setAttribute('tabindex', '-1'); heading.focus(); }
  }

  /* ── Sub-renderers ──────────────────────────────────────────────────────── */

  /** @param {string} source @returns {string} */
  function renderSourceBadge(source) {
    const isAI   = source === 'ai';
    const icon   = isAI ? 'auto_awesome' : 'offline_bolt';
    const color  = isAI ? '#2dd4bf' : '#94a3b8';
    const label  = isAI
      ? 'AI-powered analysis via Gemini'
      : source === 'rule-based'
        ? 'Rule-based safety estimate'
        : 'Offline fallback estimate';
    return `<p class="flex items-center gap-1.5 mb-3" style="font-size:0.75rem;color:#64748b">
      <span class="material-symbols-outlined" style="font-size:14px;color:${color}" aria-hidden="true">${icon}</span>
      ${Utils.esc(label)}
    </p>`;
  }

  /** @param {string} summary @returns {string} */
  function renderSummaryBanner(summary) {
    if (!summary) return '';
    return `<div class="rounded-2xl px-4 py-3.5 mb-4" role="note" aria-label="Safety summary"
                 style="background:rgba(20,184,166,0.06);border:1px solid rgba(20,184,166,0.22)">
      <div class="flex gap-3 items-start">
        <span class="material-symbols-outlined icon-fill flex-shrink-0 mt-0.5" style="font-size:20px;color:#2dd4bf" aria-hidden="true">shield</span>
        <p style="font-size:0.875rem;color:#e2e8f0;line-height:1.6">${Utils.esc(summary)}</p>
      </div>
    </div>`;
  }

  /** @param {AnalysedRoute} r @returns {string} */
  function renderRecommendedCard(r) {
    const sc    = r.safety_score ?? 0;
    const color = Utils.scoreColor(sc);
    const bg    = Utils.cardBg(r.safety_level);

    const factorsHtml = Object.entries(r.safety_factors ?? {}).map(([key, f]) => {
      const iconMap  = { lighting: 'light_mode', foot_traffic: 'group', road_type: 'road', incident_risk: 'local_police' };
      const labelMap = { lighting: 'Lighting',   foot_traffic: 'Activity', road_type: 'Road Type', incident_risk: 'Risk Level' };
      const fc = Utils.scoreColor(f.score ?? 70);
      return `<div class="rounded-xl p-3" style="background:rgba(255,255,255,0.04);border:1px solid rgba(255,255,255,0.07)">
        <div class="flex items-center gap-1.5 mb-1">
          <span class="material-symbols-outlined" style="font-size:14px;color:${fc}" aria-hidden="true">${Utils.esc(iconMap[key] ?? 'info')}</span>
          <span style="font-size:0.7rem;color:#94a3b8">${Utils.esc(labelMap[key] ?? key)}</span>
        </div>
        <p style="font-size:0.875rem;font-weight:600;color:#e2e8f0">${Utils.esc(f.label ?? '—')}</p>
        <div class="score-bar-track mt-1.5" style="height:3px" role="progressbar" aria-valuenow="${f.score}" aria-valuemin="0" aria-valuemax="100" aria-label="${Utils.esc(labelMap[key] ?? key)} score: ${f.score} out of 100">
          <div class="score-bar-fill" data-score="${f.score ?? 0}" style="background:${fc};width:0"></div>
        </div>
        <p style="font-size:0.7rem;color:#64748b;margin-top:4px;line-height:1.4">${Utils.esc(f.detail ?? '')}</p>
      </div>`;
    }).join('');

    const insightsHtml = (r.key_insights ?? []).map(ins =>
      `<li class="flex gap-2" style="font-size:0.875rem;color:#cbd5e1">
         <span class="material-symbols-outlined icon-fill flex-shrink-0 mt-0.5" style="font-size:16px;color:#2dd4bf" aria-hidden="true">check_circle</span>
         ${Utils.esc(ins)}
       </li>`,
    ).join('');

    const warningsHtml = (r.warnings ?? []).map(w =>
      `<li class="flex gap-2" style="font-size:0.875rem;color:#fde68a">
         <span class="material-symbols-outlined icon-fill flex-shrink-0 mt-0.5" style="font-size:16px;color:#fbbf24" aria-hidden="true">warning</span>
         ${Utils.esc(w)}
       </li>`,
    ).join('');

    return `
      <article class="rounded-3xl p-5 mb-4 glow-teal ${bg}" aria-label="Recommended route: ${Utils.esc(r.route_name)}">
        <header class="flex items-start justify-between mb-4">
          <div>
            <div class="flex items-center gap-2 mb-1">
              <span class="material-symbols-outlined icon-fill" style="font-size:14px;color:#2dd4bf" aria-hidden="true">verified</span>
              <span style="font-size:0.7rem;font-weight:700;letter-spacing:0.1em;color:#2dd4bf;text-transform:uppercase">Recommended</span>
            </div>
            <h2 class="headline font-bold" style="font-size:1.2rem;color:#f0f9ff">${Utils.esc(r.route_name)}</h2>
            <p style="font-size:0.875rem;color:#94a3b8;margin-top:2px">${Utils.esc(r.duration_text)} · ${Utils.esc(r.distance_text)}</p>
          </div>
          <div class="text-right flex-shrink-0" style="margin-left:16px">
            <div class="headline font-black" style="font-size:2rem;color:${color};line-height:1" aria-label="Safety score: ${sc} out of 100">${sc}</div>
            <div style="font-size:0.7rem;color:#64748b;margin-bottom:4px">/ 100</div>
            <span class="inline-block rounded-full px-2.5 py-0.5 font-semibold ${Utils.levelClass(r.safety_level)}" style="font-size:0.7rem">
              ${Utils.esc((r.safety_level ?? '—').replace('-', '\u2011'))}
            </span>
          </div>
        </header>

        <div class="score-bar-track mb-1" role="progressbar" aria-valuenow="${sc}" aria-valuemin="0" aria-valuemax="100" aria-label="Overall safety score: ${sc} out of 100">
          <div class="score-bar-fill" data-score="${sc}" style="background:${color};width:0"></div>
        </div>
        ${r.tradeoff ? `<p style="font-size:0.75rem;color:#94a3b8;margin-top:6px;margin-bottom:12px">${Utils.esc(r.tradeoff)}</p>` : ''}

        <div class="grid grid-cols-2 gap-2 mt-3" role="list" aria-label="Safety factors">${factorsHtml}</div>

        ${insightsHtml || warningsHtml
          ? `<ul class="space-y-2 mt-4" aria-label="Route insights">${insightsHtml}${warningsHtml}</ul>`
          : ''}
          
        <button onclick="NavigationModule.init('${Utils.esc(r.route_id)}')" class="w-full mt-4 flex items-center justify-center gap-2 py-3 rounded-xl font-bold transition-all duration-200 focus:outline-none" style="background:#14b8a6;color:#042f2e;font-size:0.875rem">
          <span class="material-symbols-outlined" style="font-size:18px">navigation</span>
          Start Navigation
        </button>
      </article>`;
  }

  /** @param {AnalysedRoute[]} alts @returns {string} */
  function renderAltGrid(alts) {
    const cards = alts.map(r => {
      const sc = r.safety_score ?? 0;
      const c  = Utils.scoreColor(sc);
      return `
        <article class="rounded-2xl p-4 transition-base hover:border-white/20"
                 style="background:rgba(22,40,64,0.6);border:1px solid rgba(255,255,255,0.08)"
                 aria-label="${Utils.esc(r.route_name)}: safety score ${sc}">
          <div class="flex items-start justify-between">
            <div style="min-width:0">
              <p style="font-size:0.875rem;font-weight:600;color:#e2e8f0">${Utils.esc(r.route_name)}</p>
              <p style="font-size:0.75rem;color:#94a3b8;margin-top:2px">${Utils.esc(r.duration_text)} · ${Utils.esc(r.distance_text)}</p>
            </div>
            <div class="text-right flex-shrink-0" style="margin-left:8px">
              <span class="headline font-bold" style="font-size:1.1rem;color:${c}" aria-label="Score: ${sc}">${sc}</span>
              <span style="font-size:0.7rem;color:#64748b">/100</span>
            </div>
          </div>
          <div class="score-bar-track mt-3 mb-2" style="height:4px" role="progressbar" aria-valuenow="${sc}" aria-valuemin="0" aria-valuemax="100">
            <div class="score-bar-fill" data-score="${sc}" style="background:${c};width:0"></div>
          </div>
          <p style="font-size:0.75rem;color:#94a3b8">${Utils.esc(r.tradeoff ?? '')}</p>
          ${r.warnings?.length
            ? `<p class="flex items-center gap-1 mt-1.5" style="font-size:0.75rem;color:#fbbf24">
                 <span class="material-symbols-outlined icon-fill" style="font-size:13px" aria-hidden="true">warning</span>
                 ${Utils.esc(r.warnings[0])}
               </p>`
            : ''}
        </article>`;
    }).join('');

    return `<div class="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-4" role="list" aria-label="Alternative routes">${cards}</div>`;
  }

  /** @param {string[]} tips @returns {string} */
  function renderTipsPanel(tips) {
    if (!tips.length) return '';
    const items = tips.map(t =>
      `<li class="flex gap-2" style="font-size:0.875rem;color:#cbd5e1;line-height:1.5">
         <span class="material-symbols-outlined icon-fill flex-shrink-0 mt-0.5" style="font-size:16px;color:#64748b" aria-hidden="true">info</span>
         ${Utils.esc(t)}
       </li>`,
    ).join('');

    return `<section class="rounded-2xl p-5" aria-label="Safety tips"
                     style="background:rgba(255,255,255,0.03);border:1px solid rgba(255,255,255,0.08)">
      <h3 class="headline font-bold flex items-center gap-2 mb-3" style="font-size:0.875rem;color:#cbd5e1">
        <span class="material-symbols-outlined icon-fill" style="font-size:16px;color:#2dd4bf" aria-hidden="true">tips_and_updates</span>
        Safety Tips
      </h3>
      <ul class="space-y-2.5" aria-label="General safety tips">${items}</ul>
    </section>`;
  }

  /** Mark an input as invalid briefly (visual + ARIA). @param {string} id */
  function invalidInput(id) {
    const el = document.getElementById(id);
    if (!el) return;
    el.setAttribute('aria-invalid', 'true');
    el.style.borderColor = 'rgba(248,113,113,0.6)';
    el.focus();
    setTimeout(() => {
      el.style.borderColor = '';
      el.removeAttribute('aria-invalid');
    }, 2500);
  }

  return { showState, setStatus, renderResults, invalidInput };
})();

/* ═══════════════════════════════════════════════════════════════════════════
   Utils
   ═══════════════════════════════════════════════════════════════════════════ */

/**
 * @namespace Utils
 * @description Pure, side-effect-free helper functions.
 */
const Utils = (() => {

  /**
   * Escape a value for safe insertion into HTML.
   * Prevents XSS when building innerHTML template strings.
   * @param {*} val
   * @returns {string}
   */
  function esc(val) {
    return String(val ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  /**
   * Clamp a number between min and max (inclusive).
   * @param {number} v
   * @param {number} min
   * @param {number} max
   * @returns {number}
   */
  function clamp(v, min, max) {
    return Math.max(min, Math.min(max, v));
  }

  /**
   * Map a safety score (0–100) to a human-readable safety level string.
   * @param {number} score
   * @returns {string}
   */
  function safetyLevel(score) {
    if (score >= 85) return 'HIGH';
    if (score >= 70) return 'MEDIUM-HIGH';
    if (score >= 55) return 'MEDIUM';
    if (score >= 40) return 'MEDIUM-LOW';
    return 'LOW';
  }

  /**
   * Map a factor score (0–100) to a label string.
   * @param {number} score
   * @returns {string}
   */
  function factorLabel(score) {
    if (score >= 85) return 'Excellent';
    if (score >= 72) return 'Good';
    if (score >= 58) return 'Fair';
    if (score >= 42) return 'Poor';
    return 'Low';
  }

  /**
   * Map a safety score to its corresponding accent colour.
   * @param {number} score
   * @returns {string} CSS colour string
   */
  function scoreColor(score) {
    if (score >= 85) return '#4ade80'; // green-400
    if (score >= 70) return '#38bdf8'; // sky-400
    if (score >= 55) return '#fbbf24'; // amber-400
    if (score >= 40) return '#fb923c'; // orange-400
    return '#f87171';                  // red-400
  }

  /**
   * Return Tailwind-compatible card border/background classes for a safety level.
   * @param {string} level
   * @returns {string}
   */
  function cardBg(level) {
    const l = (level ?? '').toLowerCase();
    if (l === 'high')        return 'border-teal-500/25  bg-teal-500/5';
    if (l === 'medium-high') return 'border-sky-500/25   bg-sky-500/5';
    if (l === 'medium')      return 'border-amber-500/25 bg-amber-500/4';
    return 'border-white/10 bg-white/3';
  }

  /**
   * Return CSS class names for a safety level badge.
   * @param {string} level
   * @returns {string}
   */
  function levelClass(level) {
    const l = (level ?? '').toLowerCase();
    if (l === 'high')        return 'badge-high';
    if (l === 'medium-high') return 'badge-medium-high';
    if (l === 'medium')      return 'badge-medium';
    if (l === 'medium-low')  return 'badge-medium-low';
    return 'badge-low';
  }

  /**
   * Decode a Google Maps encoded polyline string into an array of LatLng points.
   * Algorithm: https://developers.google.com/maps/documentation/utilities/polylinealgorithm
   * @param {string} encoded
   * @returns {{ lat: number, lng: number }[]}
   */
  function decodePolyline(encoded) {
    if (!encoded) return [];
    const pts = [];
    let i = 0, lat = 0, lng = 0;
    while (i < encoded.length) {
      let b, sh = 0, res = 0;
      do { b = encoded.charCodeAt(i++) - 63; res |= (b & 0x1f) << sh; sh += 5; } while (b >= 0x20);
      lat += (res & 1) ? ~(res >> 1) : (res >> 1);
      sh = 0; res = 0;
      do { b = encoded.charCodeAt(i++) - 63; res |= (b & 0x1f) << sh; sh += 5; } while (b >= 0x20);
      lng += (res & 1) ? ~(res >> 1) : (res >> 1);
      pts.push({ lat: lat / 1e5, lng: lng / 1e5 });
    }
    return pts;
  }

  return { esc, clamp, safetyLevel, factorLabel, scoreColor, cardBg, levelClass, decodePolyline };
})();

/* ═══════════════════════════════════════════════════════════════════════════
   Bootstrap — wired after DOM + Maps API are both ready
   ═══════════════════════════════════════════════════════════════════════════ */

/**
 * Google Maps JS API callback — called automatically after the script loads.
 * Initialises map and all Google Maps–dependent modules.
 */
window.initMap = function initMap() {
  MapModule.init();
  PlacesModule.setup();
  console.info('[SafeRoute Pulse] ✓ Google Maps ready');
};

/** Wire up non-Maps DOM events (safe to run on DOMContentLoaded). */
document.addEventListener('DOMContentLoaded', () => {
  setupModeButtons();
  document.getElementById('search-form')?.addEventListener('submit', handleSearch);
  document.getElementById('retry-btn')?.addEventListener('click', () => UIModule.showState('idle'));

  TimeModule.updateBadge();
  GeolocationModule.setup();
  NavigationModule.setup();
  SOSModule.setup();

  UIModule.showState('idle');

  // Dynamically load the Maps script after reading config
  loadMapsScript();
});

/** Inject the Maps JS API script tag using the key from config.js. */
function loadMapsScript() {
  if (window.google?.maps) { window.initMap(); return; } // already loaded
  const key = CFG.MAPS_API_KEY || '';
  const s   = document.createElement('script');
  s.src     = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(key)}&callback=initMap&libraries=places,geometry&loading=async`;
  s.async   = true;
  s.defer   = true;
  s.onerror = () => {
    console.error('[SafeRoute Pulse] Maps script failed to load. Verify MAPS_API_KEY in config.js');
    UIModule.setStatus('error', 'Maps unavailable');
  };
  document.head.appendChild(s);
}

/* ─── Mode Buttons ─────────────────────────────────────────────────────── */

/** Wire up the travel-mode toggle buttons. */
function setupModeButtons() {
  document.querySelectorAll('.mode-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      // Map data-mode → Google Maps TravelMode string
      const modeMap = { WALKING: 'WALKING', DRIVE: 'DRIVING', BICYCLE: 'BICYCLING', TRANSIT: 'TRANSIT' };
      AppState.travelMode = modeMap[btn.dataset.mode] ?? 'WALKING';
      syncModeButtons(AppState.travelMode);
    });
  });

  syncModeButtons(AppState.travelMode);
}

/**
 * Keep mode button state aligned with the actual active travel mode.
 * @param {string} mode
 */
function syncModeButtons(mode) {
  const travelToUi = { WALKING: 'WALKING', DRIVING: 'DRIVE', BICYCLING: 'BICYCLE', TRANSIT: 'TRANSIT' };
  const target = travelToUi[(mode || 'WALKING').toUpperCase()] || 'WALKING';

  document.querySelectorAll('.mode-btn').forEach((btn) => {
    const active = btn.dataset.mode === target;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', String(active));
  });
}

/* ─── Search Handler ────────────────────────────────────────────────────── */

/**
 * Main search flow: validation → directions → weather → safety analysis → render.
 * @param {SubmitEvent} e
 */
async function handleSearch(e) {
  e.preventDefault();

  const originEl = document.getElementById('origin-input');
  const destEl   = document.getElementById('destination-input');
  const originText = (originEl?.value ?? '').trim().slice(0, MAX_INPUT_LENGTH);
  const destText   = (destEl?.value   ?? '').trim().slice(0, MAX_INPUT_LENGTH);

  if (!originText) { UIModule.invalidInput('origin-input');      return; }
  if (!destText)   { UIModule.invalidInput('destination-input'); return; }

  AppState.originText = originText;
  AppState.destText   = destText;
  PlacesModule.closeAll();
  UIModule.showState('loading');
  UIModule.setStatus('loading', 'Calculating…');
  let weatherData = null;

  try {
    // ── 1. Fetch directions ──────────────────────────────────────────
    const travelMode  = AppState.travelMode;
    const dirResult   = await DirectionsModule.getRoutes(originText, destText, travelMode);
    const requestedMode = (dirResult._requestedTravelMode || travelMode || 'WALKING').toUpperCase();
    const usedMode      = (dirResult._usedTravelMode || travelMode || 'WALKING').toUpperCase();

    if (usedMode !== requestedMode) {
      AppState.travelMode = usedMode;
      syncModeButtons(usedMode);
      const labels = { WALKING: 'walking', DRIVING: 'driving', BICYCLING: 'cycling', TRANSIT: 'transit' };
      UIModule.setStatus('loading', `No ${labels[requestedMode] || requestedMode.toLowerCase()} route found; showing ${labels[usedMode] || usedMode.toLowerCase()} route.`);
    }

    const rawRoutes   = dirResult.routes ?? [];

    if (!rawRoutes.length) throw new Error('No routes found for these locations.');

    const routes      = rawRoutes.map((r, i) => DirectionsModule.normalise(r, i));
    AppState.currentRoutes = routes;

    // ── 2. Render routes on map immediately ─────────────────────────
    const firstLeg    = rawRoutes[0]?.legs?.[0];
    const originLatLng= firstLeg?.start_location ? { lat: firstLeg.start_location.lat(), lng: firstLeg.start_location.lng() } : null;
    const destLatLng  = firstLeg?.end_location   ? { lat: firstLeg.end_location.lat(),   lng: firstLeg.end_location.lng()   } : null;

    MapModule.renderRoutes(routes, originLatLng, destLatLng, dirResult);
    MapModule.hideOverlay();

    // ── 3. Fetch weather (non-blocking — failure is safe) ────────────
    weatherData = destLatLng
      ? await WeatherModule.fetchConditions(destLatLng.lat, destLatLng.lng)
      : null;

    // ── 4. Safety analysis (Gemini or rule-based) ────────────────────
    const timeOfDay  = TimeModule.updateBadge() ?? '';
    const analysis   = await SafetyModule.analyse(routes, originText, destText, timeOfDay, weatherData);
    AppState.currentAnalysis = analysis;

    // ── 5. Render everything ─────────────────────────────────────────
    UIModule.renderResults(analysis, routes, analysis._source ?? 'rule-based');
    WeatherModule.renderPanel(weatherData, analysis.routes?.[0]?.safety_score ?? 75);
    UIModule.showState('results');
    MapModule.highlightRecommended(analysis.recommended_route_id, routes);
    SOSModule.updateSOSButtonStyle(analysis.routes?.[0]?.safety_score);
    UIModule.setStatus('safe', 'Analysis complete');

  } catch (err) {
    console.error('[SafeRoute Pulse] Search error:', err);

    // If we got routes but safety analysis failed, show fallback analysis
    if (AppState.currentRoutes.length) {
      const fallback = SafetyModule.analyse(
        AppState.currentRoutes,
        AppState.originText,
        AppState.destText,
        TimeModule.updateBadge() ?? '',
        weatherData,
      );
      fallback.then(a => {
        a._source = 'fallback';
        UIModule.renderResults(a, AppState.currentRoutes, 'fallback');
        UIModule.showState('results');
        MapModule.highlightRecommended(a.recommended_route_id, AppState.currentRoutes);
        SOSModule.updateSOSButtonStyle(a.routes?.[0]?.safety_score);
        UIModule.setStatus('safe', 'Offline estimate');
      }).catch(() => {});
      return;
    }

    UIModule.showState('error');
    const errEl = document.getElementById('error-message');
    // Never display raw error objects — only safe string messages
    if (errEl) errEl.textContent = err instanceof Error ? err.message : 'Could not load routes. Please try again.';
    UIModule.setStatus('error', 'Error');
  }
}
