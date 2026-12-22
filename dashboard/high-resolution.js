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
 depthSources??=import('/bathy25/depth.js?v=20261222-relief').then(({bathymetry,composeSurveyPriority})=>Promise.all(['','/usgs','/cruises-full-dev','/context','/gmrt-baltimore-dev','/ex1106-baltimore-dev'].map(s=>bathymetry('/bathy25'+s))).then(loaders=>({loaders,composeSurveyPriority})));
 const samples=new Map();
 const source=new ol.source.XYZ({minZoom:6,maxZoom:12,tileSize:512,wrapX:false,transition:0,
  url:'/bathy25/{z}/{x}/{y}.png',
  tileLoadFunction:async tile=>{
   try{
    const [z,x,y]=tile.getTileCoord(), scale=2**Math.max(0,z-10),w=512/scale,left=x%scale*w,top=y%scale*w;
    const {loaders,composeSurveyPriority}=await depthSources;
    const layers=await Promise.all(loaders.map((load,i)=>(i===3||i===4)?load(Math.min(z,10),Math.floor(x/scale),Math.floor(y/scale)):load(z,x,y)));
    const expand=(tile)=>{if(!tile)return null;const canvas=document.createElement('canvas');canvas.width=canvas.height=512;const ctx=canvas.getContext('2d');ctx.imageSmoothingEnabled=false;ctx.drawImage(tile.canvas,left,top,w,w,0,0,512,512);return {canvas,at:(u,v)=>tile.at(left+u/scale,top+v/scale)}};
    const composite=composeSurveyPriority(layers[0],layers[1],layers[2],expand(layers[3]),expand(layers[4]),layers[5]);
    const canvas=composite.canvas;
    samples.set([z,x,y].join('/'),composite.at);
    if(samples.size>64)samples.delete(samples.keys().next().value);
    tile.setImage(canvas);
   }catch(e){tile.setState(3);console.error('Depth tile',e)}
  }});
 const layer=new ol.layer.Tile({source,zIndex:14,extent:ol.proj.transformExtent([-76.5,35.5,-71.5,40.5],'EPSG:4326','EPSG:3857')});
 layer.samples=samples;return layer;
}
const tabHigh=document.getElementById('bathy-high-resolution');
function depthControls(prefix,masterId,high,sync){
 const master=document.getElementById(masterId), regular=document.getElementById(prefix+'-regular'), contour=document.getElementById(prefix+'-contour');
 high.onchange=regular.onchange=()=>sync();
 master.onchange=contour.onchange=()=>sync();
 return {master,contour,update(){
  const md=REGION_ID==='usec_md';
  if(!md){high.checked=false;regular.checked=true}
  high.disabled=!md||!master.checked;
  regular.disabled=!md||!master.checked;
  contour.disabled=!master.checked;
  return master.checked&&md&&high.checked;
 }};
}
const capDepth=depthControls('cap-depth','chk-combined-bathy',highBox,()=>syncHigh());
const tabDepth=depthControls('tab-depth','tab-bathy',tabHigh,syncTabHigh);
function showDepthTiles(map,on){
 let layer=highLayers.get(map);
 if(on&&!layer){layer=createHighLayer();highLayers.set(map,layer);map.addLayer(layer)}
 layer?.setVisible(on);
}
function syncHigh(map=window._combinedMap){
 const on=capDepth.update(), lines=capDepth.master.checked&&capDepth.contour.checked;
 document.getElementById('high-key').hidden=!on;
 document.getElementById('combined-bathy-legend').style.display=lines?'':'none';
 if(!map)return;
 showDepthTiles(map,on);
 window._combinedSurveyBathyLayer?.setVisible(capDepth.master.checked&&!on);
 window._combinedBathyLayer?.setVisible(lines);
 if(lines&&window._bathyData) scheduleCombinedBathyContourUpdate(map);
}
function syncTabHigh(){
 const active=currentVar==='bathy';
 document.getElementById('tab-depth-panel').style.display=active?'block':'none';
 const on=active&&tabDepth.update(), enabled=active&&tabDepth.master.checked;
 for(const state of [desktopMapState,mobileMapState]){
  const map=state.map;
  if(!map)continue;
  showDepthTiles(map,on);
  if(active)state.imageLayer?.setVisible(enabled&&!on);
  state.surveyBathyLayer?.setVisible(enabled&&!on);
  const lines=enabled&&tabDepth.contour.checked;
  state.bathyContourLayer?.setVisible(lines);
  if(lines&&state.bathyContourLayer&&state.depthGrid?.depth) scheduleBathyContourUpdate(state,map,state.depthGrid,state.bathyContourLayer);
 }
}
