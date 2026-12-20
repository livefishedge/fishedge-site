const highBox=document.getElementById('high-resolution');
const highLayers=new WeakMap();
let depthSources;
function highSample(map,coord){
 const layer=highLayers.get(map);
 if(!layer?.getVisible())return '';
 const grid=layer.getSource().getTileGrid(), z=grid.getZForResolution(map.getView().getResolution());
 const tile=grid.getTileCoordForCoordAndZ(coord,z), [l,,,t]=grid.getTileCoordExtent(tile);
 const size=grid.getResolution(z);
 const sample=layer.samples.get(tile.join('/'))?.((coord[0]-l)/size,(t-coord[1])/size);
 return sample?formatDepth(sample.depthM):'';
}
function createHighLayer(){
 depthSources??=import('/bathy25/depth.js?v=plate1').then(({bathymetry})=>Promise.all(['','/usgs','/cruises','/context'].map(s=>bathymetry('/bathy25'+s))));
 const samples=new Map();
 const source=new ol.source.XYZ({minZoom:6,maxZoom:12,tileSize:512,wrapX:false,transition:0,
  url:'/bathy25/{z}/{x}/{y}.png',
  tileLoadFunction:async tile=>{
   try{
    const [z,x,y]=tile.getTileCoord(), scale=2**Math.max(0,z-10),w=512/scale,left=x%scale*w,top=y%scale*w;
    const layers=await Promise.all((await depthSources).map((load,i)=>i===3?load(Math.min(z,10),Math.floor(x/scale),Math.floor(y/scale)):load(z,x,y)));
    const canvas=document.createElement('canvas');canvas.width=canvas.height=512;
    const ctx=canvas.getContext('2d');ctx.imageSmoothingEnabled=false;
    if(layers[3])ctx.drawImage(layers[3].canvas,left,top,w,w,0,0,512,512);
    for(let i=2;i>=0;i--)if(layers[i])ctx.drawImage(layers[i].canvas,0,0);
    samples.set([z,x,y].join('/'),(u,v)=>layers[0]?.at(u,v)||layers[1]?.at(u,v)||layers[2]?.at(u,v)||layers[3]?.at(left+u/scale,top+v/scale));
    if(samples.size>64)samples.delete(samples.keys().next().value);
    tile.setImage(canvas);
   }catch(e){tile.setState(3);console.error('Depth tile',e)}
  }});
 const layer=new ol.layer.Tile({source,zIndex:14,extent:ol.proj.transformExtent([-76.5,35.5,-71.5,40.5],'EPSG:4326','EPSG:3857')});
 layer.samples=samples;return layer;
}
function syncHigh(map=window._combinedMap){
 const md=REGION_ID==='usec_md';
 highBox.parentElement.style.display=md?'':'none';
 const on=md&&highBox.checked&&chkBathy.checked;
 document.getElementById('high-key').hidden=!on;
 if(!map)return;
 let layer=highLayers.get(map);
 if(on&&!layer){layer=createHighLayer();highLayers.set(map,layer);map.addLayer(layer)}
 layer?.setVisible(on);
 window._combinedSurveyBathyLayer?.setVisible(chkBathy.checked&&!on);
 window._combinedBathyLayer?.setVisible(chkBathy.checked);
 document.getElementById('combined-bathy-legend').style.display=!chkBathy.checked?'none':'';
 document.getElementById('combined-bathy-unit-toggle').style.display='';
}
highBox.onchange=()=>{if(highBox.checked)chkBathy.checked=true;syncHigh()};
document.getElementById('chk-combined-bathy').addEventListener('change',()=>queueMicrotask(()=>syncHigh()));

const tabHigh=document.getElementById('bathy-high-resolution');
function syncTabHigh(){
 const active=currentVar==='bathy'&&REGION_ID==='usec_md';
 tabHigh.parentElement.style.display=active?'flex':'none';
 const on=active&&tabHigh.checked;
 for(const state of [desktopMapState,mobileMapState]){
  const map=state.map;
  if(!map)continue;
  let layer=highLayers.get(map);
  if(on&&!layer){layer=createHighLayer();highLayers.set(map,layer);map.addLayer(layer)}
  layer?.setVisible(on);
  state.surveyBathyLayer?.setVisible(currentVar==='bathy'&&!on);
 }
}
tabHigh.onchange=syncTabHigh;
