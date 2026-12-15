const assert = require('node:assert/strict');
const fs = require('node:fs');

const html = fs.readFileSync('dashboard/index.html', 'utf8');

/*
 * Contract: a product toggle must gate the PIXELS, not just the panel.
 *
 * Regression guard for the 2026-12-09 incident: the Chlorophyll toggle was
 * left unchecked by default, but renderCombinedMode() still built and added
 * the standard CHL raster unconditionally (zIndex 10, visible by default).
 * Latest Chlorophyll then painted on top (zIndex 11), so BOTH products rendered
 * even though only Latest Chlorophyll was checked.
 */

// ── Defaults ────────────────────────────────────────────────────────────────
assert(
  html.includes('<input type="checkbox" id="chk-combined-chl">'),
  'Chlorophyll (#chk-combined-chl) must default to unchecked'
);
assert(
  html.includes('<input type="checkbox" id="chk-combined-live-chl" checked>'),
  'Latest Chlorophyll (#chk-combined-live-chl) must default to checked'
);

// ── The standard CHL raster is gated on its own toggle ──────────────────────
const renderStart = html.indexOf('async function renderCombinedMode()');
assert(renderStart > 0, 'renderCombinedMode() not found in dashboard/index.html');
const renderEnd = html.indexOf('async function combinedChlRenderSelected()');
assert(renderEnd > renderStart, 'combinedChlRenderSelected() not found after renderCombinedMode()');
const renderBody = html.slice(renderStart, renderEnd);

const chlBlockStart = renderBody.indexOf('const chlFrames = framesByVar.chl || [];');
assert(chlBlockStart > 0, 'standard CHL block not found in renderCombinedMode()');
const chlBlock = renderBody.slice(chlBlockStart, chlBlockStart + 4000);

assert(
  chlBlock.includes('const chlEnabled = !!chkChl?.checked;'),
  'standard CHL layer must be gated on #chk-combined-chl'
);
assert(
  chlBlock.includes('if (chlEnabled && chlFrames.length) {'),
  'standard CHL raster must not be fetched/built/added when its toggle is off'
);
assert(
  !/if \(chlFrames\.length\) \{/.test(chlBlock),
  'ungated `if (chlFrames.length)` would render standard CHL regardless of the toggle'
);
assert(
  chlBlock.includes('window._combinedChlLayer = null;') &&
    chlBlock.includes('window._combinedChlData = null;'),
  'a disabled standard CHL must clear its layer reference and sample data'
);

// ── Live CHL: an unchecked product must never paint ─────────────────────────
assert(
  html.includes('window._combinedLiveChlLayer?.setVisible(false);'),
  'Live CHL layer must be hidden when its toggle is off'
);
assert(
  html.includes('Latest Chlorophyll: showing last good frame'),
  'Live CHL refresh failure must keep the checkbox and the map in agreement'
);

// ── Live CHL is applied once the combined map is ready ───────────────────────
const liveApply = renderBody.indexOf('if (chkLiveChl?.checked) await setLiveChlVisibility(true);');
assert(liveApply > 0, 'renderCombinedMode() must apply the Live CHL default when the map is ready');

// ── The cursor readout follows what is actually visible ─────────────────────
assert(
  html.includes('if (window._combinedLiveChlLayer?.getVisible()) {'),
  'cursor readout must sample Live CHL when the live layer is visible'
);
assert(
  html.includes('if (window._combinedChlLayer?.getVisible()) {'),
  'cursor readout must sample standard CHL only when that layer is visible'
);

console.log('combined-chl-toggle-contract: OK');
