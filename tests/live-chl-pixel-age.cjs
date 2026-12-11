const fs=require('fs'),vm=require('vm'),assert=require('assert');
const html=fs.readFileSync('dashboard/index.html','utf8');
const helpers=html.slice(html.indexOf('function formatLiveChlPixelAge('),html.indexOf('function sampleRasterValueAt('));
const ctx={formatChlValue:v=>v+' mg/m³'};vm.createContext(ctx);vm.runInContext(helpers,ctx);
const now=1800000000000, t=now/1000-2.25*3600, sample={value:.24,row:1,col:0};
const d={effective_observation_time_unix_s:[[now/1000],[t]]};
assert.equal(ctx.formatLiveChlPixelAge(d,sample,now),'Age: 2.3 hr');
assert.equal(ctx.formatLiveChlPixelAge(d,sample,now+3600000),'Age: 3.3 hr');
for(const stamp of [null,undefined,NaN,Infinity,-1,now/1000+1]){
 assert.equal(ctx.formatLiveChlPixelAge({effective_observation_time_unix_s:[[stamp]]},{...sample,row:0},now),'Age: unavailable');
}
assert.equal(ctx.formatLiveChlReadout(null,d,now),null);
assert(ctx.formatLiveChlReadout(sample,d,now).includes('Age: 2.3 hr'));
assert(html.includes('return formatLiveChlReadout(sample, window._combinedLiveChlData)'));
assert(html.includes('parts.push(formatLiveChlReadout(liveSample, window._combinedLiveChlData))'));
console.log('PASS per-pixel row/col; decimal hours; overnight aging; unknown/future; hover+tap wiring');
