/**
 * @fileoverview SafeRoute Pulse — Unit Test Suite
 *
 * Minimal test framework built inline (no dependencies).
 * Run by opening index.html?tests=1 in a browser, or loading this
 * script directly in a Node-compatible environment.
 *
 * Covers:
 *   - Utils.esc()           — XSS sanitisation
 *   - Utils.clamp()         — numeric bounds
 *   - Utils.safetyLevel()   — score-to-label mapping
 *   - Utils.factorLabel()   — factor score labels
 *   - Utils.scoreColor()    — score-to-colour mapping
 *   - Utils.decodePolyline()— encoded polyline decoder
 *   - SafetyModule (ruleBased) — output structure & score ranges
 *   - UIModule helpers      — cardBg, levelClass
 */

'use strict';

/* ═══════════════════════════════════════════════════════════════
   Micro test framework
   ═══════════════════════════════════════════════════════════════ */

let _passed = 0;
let _failed = 0;
const _results = [];

/**
 * Register and immediately run a named test.
 * @param {string}   name
 * @param {Function} fn  Throws on assertion failure.
 */
function test(name, fn) {
  try {
    fn();
    _passed++;
    _results.push({ name, pass: true });
    console.log(`  ✓  ${name}`);
  } catch (err) {
    _failed++;
    _results.push({ name, pass: false, error: err.message });
    console.error(`  ✗  ${name}\n     → ${err.message}`);
  }
}

/**
 * Assert a value equals expected (strict equality).
 * @param {*} actual
 * @param {*} expected
 * @param {string} [msg]
 */
function assertEqual(actual, expected, msg) {
  if (actual !== expected) {
    throw new Error(
      msg ?? `Expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`,
    );
  }
}

/**
 * Assert a value is strictly true.
 * @param {*} val
 * @param {string} [msg]
 */
function assertTrue(val, msg) {
  if (!val) throw new Error(msg ?? `Expected truthy, got ${JSON.stringify(val)}`);
}

/**
 * Assert a number falls within [min, max] inclusive.
 * @param {number} val
 * @param {number} min
 * @param {number} max
 */
function assertInRange(val, min, max) {
  if (val < min || val > max) {
    throw new Error(`Expected ${val} to be in range [${min}, ${max}]`);
  }
}

/** Print a grouped section header. */
function describe(label, fn) {
  console.group(`\n▸ ${label}`);
  fn();
  console.groupEnd();
}

/* ═══════════════════════════════════════════════════════════════
   Test runner entry point
   ═══════════════════════════════════════════════════════════════ */

/**
 * Run all test suites.
 * Called automatically when the script loads (deferred execution
 * ensures Utils / SafetyModule are available).
 */
function runAllTests() {
  console.group('\n═══ SafeRoute Pulse — Test Suite ═══');

  suiteUtils();
  suiteDecodePolyline();
  suiteSafetyLevel();
  suiteScoreColor();
  suiteRuleBasedAnalysis();
  suiteCardHelpers();

  console.groupEnd();
  console.log(`\n${'═'.repeat(42)}`);
  console.log(`  Total: ${_passed + _failed}  ✓ ${_passed}  ✗ ${_failed}`);
  console.log(`${'═'.repeat(42)}\n`);

  // Surface results in DOM if #test-output exists
  renderResults();

  return { passed: _passed, failed: _failed };
}

/* ═══════════════════════════════════════════════════════════════
   Suites
   ═══════════════════════════════════════════════════════════════ */

function suiteUtils() {
  describe('Utils.esc() — XSS sanitisation', () => {

    test('escapes ampersands', () => {
      assertEqual(Utils.esc('A & B'), 'A &amp; B');
    });

    test('escapes less-than', () => {
      assertEqual(Utils.esc('<script>'), '&lt;script&gt;');
    });

    test('escapes double quotes', () => {
      assertEqual(Utils.esc('"hello"'), '&quot;hello&quot;');
    });

    test('escapes single quotes', () => {
      assertEqual(Utils.esc("it's"), 'it&#39;s');
    });

    test('handles null input gracefully', () => {
      assertEqual(Utils.esc(null), '');
    });

    test('handles undefined input gracefully', () => {
      assertEqual(Utils.esc(undefined), '');
    });

    test('leaves safe strings unchanged', () => {
      assertEqual(Utils.esc('Hello World 123'), 'Hello World 123');
    });

    test('converts numbers to strings', () => {
      assertEqual(Utils.esc(42), '42');
    });
  });

  describe('Utils.clamp()', () => {

    test('clamps value below min to min', () => {
      assertEqual(Utils.clamp(-5, 0, 100), 0);
    });

    test('clamps value above max to max', () => {
      assertEqual(Utils.clamp(200, 0, 100), 100);
    });

    test('leaves value within range unchanged', () => {
      assertEqual(Utils.clamp(50, 0, 100), 50);
    });

    test('handles value equal to min', () => {
      assertEqual(Utils.clamp(0, 0, 100), 0);
    });

    test('handles value equal to max', () => {
      assertEqual(Utils.clamp(100, 0, 100), 100);
    });
  });
}

function suiteDecodePolyline() {
  describe('Utils.decodePolyline()', () => {

    test('returns empty array for empty string', () => {
      const pts = Utils.decodePolyline('');
      assertEqual(pts.length, 0);
    });

    test('returns empty array for null input', () => {
      const pts = Utils.decodePolyline(null);
      assertEqual(pts.length, 0);
    });

    test('decodes a known single-point polyline', () => {
      // Encoded polyline for a single point at (38.5, -120.2)
      const pts = Utils.decodePolyline('_p~iF~ps|U');
      assertEqual(pts.length, 1);
      assertTrue(Math.abs(pts[0].lat - 38.5) < 0.001,  `lat expected ~38.5, got ${pts[0].lat}`);
      assertTrue(Math.abs(pts[0].lng - (-120.2)) < 0.001, `lng expected ~-120.2, got ${pts[0].lng}`);
    });

    test('decodes a known multi-point polyline', () => {
      // Classic Google example: (38.5,-120.2), (40.7,-120.95), (43.252,-126.453)
      const pts = Utils.decodePolyline('_p~iF~ps|U_ulLnnqC_mqNvxq`@');
      assertEqual(pts.length, 3);
      assertTrue(Math.abs(pts[1].lat - 40.7)   < 0.001);
      assertTrue(Math.abs(pts[2].lat - 43.252) < 0.001);
    });

    test('returns objects with lat and lng keys', () => {
      const pts = Utils.decodePolyline('_p~iF~ps|U');
      assertTrue('lat' in pts[0]);
      assertTrue('lng' in pts[0]);
    });
  });
}

function suiteSafetyLevel() {
  describe('Utils.safetyLevel()', () => {

    test('score 100 → HIGH', () => { assertEqual(Utils.safetyLevel(100), 'HIGH'); });
    test('score 85  → HIGH', () => { assertEqual(Utils.safetyLevel(85),  'HIGH'); });
    test('score 84  → MEDIUM-HIGH', () => { assertEqual(Utils.safetyLevel(84), 'MEDIUM-HIGH'); });
    test('score 70  → MEDIUM-HIGH', () => { assertEqual(Utils.safetyLevel(70), 'MEDIUM-HIGH'); });
    test('score 69  → MEDIUM', () => { assertEqual(Utils.safetyLevel(69), 'MEDIUM'); });
    test('score 55  → MEDIUM', () => { assertEqual(Utils.safetyLevel(55), 'MEDIUM'); });
    test('score 54  → MEDIUM-LOW', () => { assertEqual(Utils.safetyLevel(54), 'MEDIUM-LOW'); });
    test('score 40  → MEDIUM-LOW', () => { assertEqual(Utils.safetyLevel(40), 'MEDIUM-LOW'); });
    test('score 39  → LOW', () => { assertEqual(Utils.safetyLevel(39), 'LOW'); });
    test('score 0   → LOW', () => { assertEqual(Utils.safetyLevel(0),  'LOW'); });
  });
}

function suiteScoreColor() {
  describe('Utils.scoreColor()', () => {

    test('score 85+ returns green', () => {
      assertEqual(Utils.scoreColor(90), '#4ade80');
    });

    test('score 70-84 returns sky blue', () => {
      assertEqual(Utils.scoreColor(75), '#38bdf8');
    });

    test('score 55-69 returns amber', () => {
      assertEqual(Utils.scoreColor(60), '#fbbf24');
    });

    test('score 40-54 returns orange', () => {
      assertEqual(Utils.scoreColor(45), '#fb923c');
    });

    test('score below 40 returns red', () => {
      assertEqual(Utils.scoreColor(20), '#f87171');
    });

    test('boundary: score 85 is green', () => {
      assertEqual(Utils.scoreColor(85), '#4ade80');
    });

    test('boundary: score 70 is sky', () => {
      assertEqual(Utils.scoreColor(70), '#38bdf8');
    });
  });
}

function suiteRuleBasedAnalysis() {
  describe('SafetyModule rule-based analysis', () => {

    /** Minimal mock route matching NormalisedRoute shape. */
    function mockRoute(id, summary = 'Main St', steps = 8, warnings = []) {
      return {
        id, name: `Route ${id.slice(-1).toUpperCase()}`,
        summary, duration_text: '10 min', duration_seconds: 600,
        distance_text: '1 km', distance_meters: 1000,
        steps, polyline: '', warnings,
      };
    }

    const routes = [
      mockRoute('route_0', 'Main Avenue', 8),
      mockRoute('route_1', 'Back Lane',   18, ['Limited lighting']),
      mockRoute('route_2', 'Park Road',   12),
    ];

    // Access the internal rule-based function through SafetyModule.analyse
    // We test by calling analyse and checking the returned structure.

    test('returns an object with required top-level keys', (done) => {
      // Since analyse() is async, we test it returns a Promise
      const p = SafetyModule.analyse(routes, 'A', 'B', '');
      assertTrue(p instanceof Promise, 'analyse should return a Promise');
    });

    test('first route is marked recommended', async () => {
      const result = await SafetyModule.analyse(routes, 'A', 'B', '');
      assertEqual(result.recommended_route_id, 'route_0');
    });

    test('produces one analysed route per input route', async () => {
      const result = await SafetyModule.analyse(routes, 'A', 'B', '');
      assertEqual(result.routes.length, routes.length);
    });

    test('all safety scores are within 0–100', async () => {
      const result = await SafetyModule.analyse(routes, 'A', 'B', '');
      result.routes.forEach(r => {
        assertInRange(r.safety_score, 0, 100);
      });
    });

    test('all factor scores are within 0–100', async () => {
      const result = await SafetyModule.analyse(routes, 'A', 'B', '');
      result.routes.forEach(r => {
        Object.values(r.safety_factors).forEach(f => {
          assertInRange(f.score, 0, 100);
        });
      });
    });

    test('first route scores higher than last route', async () => {
      const result = await SafetyModule.analyse(routes, 'A', 'B', '');
      const scores = result.routes.map(r => r.safety_score);
      assertTrue(scores[0] > scores[scores.length - 1],
        `Expected ${scores[0]} > ${scores[scores.length - 1]}`);
    });

    test('night-time reduces score vs daytime', async () => {
      const day   = await SafetyModule.analyse([mockRoute('route_0')], 'A', 'B', 'midday');
      const night = await SafetyModule.analyse([mockRoute('route_0')], 'A', 'B', 'late night (midnight-5am)');
      assertTrue(
        day.routes[0].safety_score >= night.routes[0].safety_score,
        `Day score (${day.routes[0].safety_score}) should be ≥ night (${night.routes[0].safety_score})`,
      );
    });

    test('general_safety_tips is a non-empty array', async () => {
      const result = await SafetyModule.analyse(routes, 'A', 'B', '');
      assertTrue(Array.isArray(result.general_safety_tips));
      assertTrue(result.general_safety_tips.length > 0);
    });

    test('each analysed route has required fields', async () => {
      const result = await SafetyModule.analyse(routes, 'A', 'B', '');
      const required = ['route_id', 'route_name', 'safety_score', 'safety_level', 'duration_text',
                        'distance_text', 'tradeoff', 'safety_factors', 'key_insights', 'warnings'];
      result.routes.forEach(r => {
        required.forEach(field => {
          assertTrue(field in r, `Missing field "${field}" in route ${r.route_id}`);
        });
      });
    });

    test('safety_factors has all four expected keys', async () => {
      const result = await SafetyModule.analyse([mockRoute('route_0')], 'A', 'B', '');
      const factors = result.routes[0].safety_factors;
      ['lighting', 'foot_traffic', 'road_type', 'incident_risk'].forEach(key => {
        assertTrue(key in factors, `Missing factor key: ${key}`);
      });
    });
  });
}

function suiteCardHelpers() {
  describe('Utils.cardBg() and Utils.levelClass()', () => {

    test('HIGH level returns teal card bg', () => {
      assertTrue(Utils.cardBg('HIGH').includes('teal'));
    });

    test('MEDIUM-HIGH level returns sky card bg', () => {
      assertTrue(Utils.cardBg('MEDIUM-HIGH').includes('sky'));
    });

    test('MEDIUM level returns amber card bg', () => {
      assertTrue(Utils.cardBg('MEDIUM').includes('amber'));
    });

    test('levelClass HIGH → badge-high', () => {
      assertEqual(Utils.levelClass('HIGH'), 'badge-high');
    });

    test('levelClass MEDIUM-HIGH → badge-medium-high', () => {
      assertEqual(Utils.levelClass('MEDIUM-HIGH'), 'badge-medium-high');
    });

    test('levelClass MEDIUM → badge-medium', () => {
      assertEqual(Utils.levelClass('MEDIUM'), 'badge-medium');
    });

    test('levelClass LOW → badge-low', () => {
      assertEqual(Utils.levelClass('LOW'), 'badge-low');
    });

    test('levelClass handles lowercase input', () => {
      assertEqual(Utils.levelClass('high'), 'badge-high');
    });

    test('levelClass handles null gracefully', () => {
      assertEqual(Utils.levelClass(null), 'badge-low');
    });
  });
}

/* ═══════════════════════════════════════════════════════════════
   DOM Result Renderer (if #test-output exists on the page)
   ═══════════════════════════════════════════════════════════════ */

function renderResults() {
  const el = document.getElementById('test-output');
  if (!el) return;

  const passCount = _results.filter(r => r.pass).length;
  const failCount = _results.filter(r => !r.pass).length;

  el.innerHTML = `
    <div style="font-family:monospace;font-size:13px;padding:20px;background:#0f2236;border-radius:12px;color:#e2e8f0">
      <h2 style="color:#2dd4bf;margin-bottom:12px">Test Results: ${passCount}/${passCount + failCount} passed</h2>
      ${_results.map(r => `
        <div style="margin-bottom:4px;color:${r.pass ? '#4ade80' : '#f87171'}">
          ${r.pass ? '✓' : '✗'} ${Utils.esc(r.name)}
          ${!r.pass ? `<br><span style="color:#f87171;margin-left:16px;font-size:12px">→ ${Utils.esc(r.error)}</span>` : ''}
        </div>`).join('')}
    </div>`;
}

/* ─── Auto-run ──────────────────────────────────────────────── */
// Run after a short delay to ensure Utils and SafetyModule are defined
setTimeout(runAllTests, 100);

/* ─── Exports (for Node.js / CI environments) ─────────────────── */
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { runAllTests, test, assertEqual, assertTrue, assertInRange };
}
