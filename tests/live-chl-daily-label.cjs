const fs=require('fs'),assert=require('assert');
const html=fs.readFileSync('dashboard/index.html','utf8');
assert.equal((html.match(/meta.composite_type === "daily"/g)||[]).length,2);
assert(html.includes('window._combinedLiveChlData?.composite_type === meta.composite_type'));
assert(!html.includes('meta.running_scan_count'));
console.log('PASS daily labels on fresh and cached paths; composite-type invalidation');
