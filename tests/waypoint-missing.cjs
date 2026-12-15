const assert = require('node:assert/strict');
const html = require('node:fs').readFileSync('dashboard/index.html','utf8');
const writers = html.slice(html.indexOf('function waypointsToGPX'), html.indexOf('function loadWaypointsFromURL'));
const api = Function('window', "const REGION_ID='usec_md';" + writers + ';return [waypointsToGPX,waypointsToCSV,waypointsToGeoJSON,waypointsToKML,buildShareURL]')({location:{href:'https://example.org/dashboard/'}});
for (const write of api) {
  const out = write([{lat:38,lon:-75}]);
  assert.ok(out);
  assert.doesNotMatch(out,/undefined|NaN/);
}
assert.match(api[0]([{lat:38,lon:-75,chl:0}]), /CHL:0.00mg/);
