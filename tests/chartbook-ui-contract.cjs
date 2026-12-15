const assert = require('node:assert/strict');
const fs = require('node:fs');

const dashboard = fs.readFileSync('dashboard/index.html', 'utf8');
const locate = fs.readFileSync('dashboard/locate-me.js', 'utf8');
const chartbook = fs.readFileSync('dashboard/chartbook.js', 'utf8');

assert(/src="\/dashboard\/chartbook\.js(?:\?[^" ]+)?"/.test(dashboard), 'dashboard must load shared LogBook client');
assert(dashboard.includes('id="captain-fs-btn"'), 'dashboard must expose fullscreen');
assert(dashboard.includes('body.fishedge-app-fullscreen #combined-menu-btn{ display:none !important; }'), 'dashboard fullscreen must hide both hamburger controls');
assert(dashboard.includes('id="captain-chartbook-tool"'), 'dashboard must expose LogBook');
assert(dashboard.includes('Save to LogBook'), 'dashboard waypoint save must use LogBook');
assert(!dashboard.includes('Saved on this device'), 'dashboard must not advertise browser-only saved storage');
assert(locate.includes("captainTools.querySelector('#captain-fs-btn')"), 'Locate Me must mount relative to fullscreen');
assert(dashboard.includes('href="/planner/">PLANNER</a>'), 'dashboard menu must link to Planner');
assert(dashboard.includes("loadDashboardLogBookItem(item)"), 'dashboard LogBook rows must load records onto the map');
assert(dashboard.includes('const dashboardLoadedLogBookIds = new Set()'), 'dashboard must track loaded LogBook records');
assert(dashboard.includes('unloadDashboardLogBookItem'), 'dashboard LogBook rows must unload records from the map');
for (const record of ['waypoint', 'distance']) {
  const row = dashboard.split("Click to edit this " + record)[1]?.split('const load =')[0] || '';
  assert(row.includes("label.addEventListener('click'") && row.includes("label.addEventListener('keydown'") &&
    row.includes("event.key === 'Enter'") && row.includes("event.key === ' '") &&
    row.split('editDashboardLogBookItem(item)').length >= 3, record + ' must support pointer and keyboard editing');
}
assert(dashboard.includes('async function editDashboardLogBookItem'), 'dashboard LogBook Edit must expose editable fields');
assert(dashboard.includes('await refreshDashboardLogBook()'), 'dashboard Load/Unload must refresh row state');
assert(dashboard.includes('html.fishedge-native-fullscreen #combined-menu-btn'), 'dashboard must hide the hamburger in native fullscreen');
assert(dashboard.includes('z-index:12000'), 'dashboard LogBook editor must be above map panels');
assert(dashboard.includes("LogBook save failed · try again"), 'dashboard editor must recover from save errors');
assert(dashboard.includes('__fishedgeLogBookRefresh'), 'dashboard LogBook refreshes must be coalesced');
assert(dashboard.includes('Number.isFinite(p.chl)'), 'loaded waypoints must tolerate missing sampled values');
assert(dashboard.includes('id="home-link-wrap"><a href="/planner/">PLANNER</a>'), 'dashboard footer must expose Planner and Home buttons');
assert(dashboard.includes('id="combined-page-links"'), 'combined dashboard footer must expose the correct navigation buttons');
assert(!dashboard.includes('id="combined-account-link"'), 'combined dashboard footer must not show the old Account button');
assert(dashboard.includes('gridCache.__bathy_json_url === url'), 'bathymetry cache must be keyed by source URL');
assert(dashboard.includes('Stale bathymetry response ignored'), 'stale region bathymetry responses must be rejected');
assert(chartbook.includes("const TABLE = 'logbook_items'"), 'LogBook client must use the shared account table');
assert(chartbook.includes('stableId'), 'LogBook records must have stable geometry-derived IDs');
console.log('PASS: dashboard and planner share LogBook tool contracts');
