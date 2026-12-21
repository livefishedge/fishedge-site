const stops=[0,25,60,150,500,1500,5000],colors=[[183,246,219],[71,209,198],[24,155,183],[37,94,154],[65,60,128],[46,32,81],[20,14,48]];
// Optional browser layer. Call only when enabled. Pass AbortSignal on viewport change.
export async function bathymetry(base, signal) {
 const r=await fetch(base+'/manifest.json?v=tracks1',{signal});
 if(!r.ok)throw Error('Bathymetry index '+r.status);
 const meta=await r.json();
 const keys=new Set(Object.entries(meta.levels).flatMap(([z,l])=>l.tiles.map(([x,y])=>[z,x,y].join('/'))));
 return async function load(z,x,y,signal){
  const key=[z,x,y].join('/');
  if(!keys.has(key))return null;
  const r=await fetch(base+'/'+key+'.png'+(meta.swathMask?'?v=tracks1':meta.transition?'?v=seam2':''),{signal});
  if(!r.ok)throw Error('Depth tile '+r.status);
  const b=await createImageBitmap(await r.blob(),{colorSpaceConversion:'none'});
  const c=document.createElement('canvas'); c.width=c.height=meta.size;
  const ctx=c.getContext('2d');ctx.drawImage(b,0,0);b.close();
  const img=ctx.getImageData(0,0,c.width,c.height),a=img.data;
  const q=new Uint16Array(a.length/4),kind=new Uint8Array(q.length);
  const contrast=meta.swathMask&&z<=10?new Float32Array(q.length):null;
  for(let i=0;i<q.length;i++){
   const j=i*4;kind[i]=meta.swathMask?a[j+2]&15:a[j+2];const hide=meta.swathMask?a[j+2]>>4:0;q[i]=256*a[j]+a[j+1];
   if(!kind[i]){a[j+3]=0;continue}
   const depth=(q[i]-2048)/10;
   let k=1;while(k<6&&depth>stops[k])k++;
   const f=Math.max(0,Math.min(1,(depth-stops[k-1])/(stops[k]-stops[k-1])));
   for(let ch=0;ch<3;ch++)a[j+ch]=Math.floor(colors[k-1][ch]*(1-f)+colors[k][ch]*f);
   // Suppress only excess illumination, never survey coverage.
   a[j+3]=255;
   if(contrast)contrast[i]=1-.55*hide/15;
  }
  // Shade RGB only. Never differentiate coarse context or across survey IDs.
  const context=/\/context\/?$/.test(base);
  if(!context||z<=10){
   const lat=Math.atan(Math.sinh(Math.PI*(1-2*(y+.5)/2**z)));
   const metres=40075016.686*Math.cos(lat)/(meta.size*2**z);
   // At regional scales match broad slopes across swath boundaries.
   // Avoid enhancing sub-grid texture in the upscaled background.
   const gain=context ? (z===10 ? .24 : .38) : z>=11 ? 1 : z===10 ? .58 : .45;
   relief(a,q,kind,meta.size,metres,!!meta.transition,gain,contrast);
  }
  ctx.putImageData(img,0,0);
  return {canvas:c,kind,at(u,v){
   if(u<0||v<0||u>=c.width||v>=c.height)return null;
   const i=Math.floor(v)*c.width+Math.floor(u);
   return kind[i]?{depthM:(q[i]-2048)/10,support:meta.B[kind[i]],overview:z<12}:null;
  }};
 };
}

// Separable five-tap slope estimate. One-sided windows at tile boundaries
// keep the shading continuous on a plane without loading adjacent tiles.
function relief(rgba,q,kind,n,metres,blue,gain=1,contrast=null){
 const smooth=new Float32Array(q.length),dx=new Float32Array(q.length);
 for(let y=0;y<n;y++)for(let x=0;x<n;x++){
  const i=y*n+x,k=kind[i];
  if(!k||(blue&&k===3))continue;
  const j=y*n+Math.max(2,Math.min(n-3,x));
  if(kind[j-2]!==k||kind[j-1]!==k||kind[j]!==k||kind[j+1]!==k||kind[j+2]!==k)continue;
  smooth[i]=(q[j-2]+4*q[j-1]+6*q[j]+4*q[j+1]+q[j+2])/16;
  dx[i]=(q[j+2]-q[j-2]+2*(q[j+1]-q[j-1]))/8;
 }
 for(let y=0;y<n;y++)for(let x=0;x<n;x++){
  const i=y*n+x,j=Math.max(2,Math.min(n-3,y))*n+x,k=kind[i];
  if(!smooth[i]||!smooth[j-2*n]||!smooth[j-n]||!smooth[j]||!smooth[j+n]||!smooth[j+2*n])continue;
  if(kind[j-2*n]!==k||kind[j-n]!==k||kind[j]!==k||kind[j+n]!==k||kind[j+2*n]!==k)continue;
  const east=(dx[j-2*n]+4*dx[j-n]+6*dx[j]+4*dx[j+n]+dx[j+2*n])/16;
  const south=(smooth[j+2*n]-smooth[j-2*n]+2*(smooth[j+n]-smooth[j-n]))/8;
  const light=gain*(contrast?contrast[i]:1)*Math.max(-.56,Math.min(.58,1.4*(.85*east+.53*south)/(10*metres)));
  for(let c=i*4;c<i*4+3;c++)rgba[c]=rgba[c]*(1+light)+48*Math.max(0,light);
 }
}

// Survey-first only over NOAA interpolated/transition cells; preserve NOAA measured.
export function composeSurveyPriority(base, survey, cruise, background) {
 const result=document.createElement('canvas');result.width=result.height=512;
 const ctx=result.getContext('2d');
 if(background)ctx.drawImage(background.canvas,0,0);
 if(cruise)ctx.drawImage(cruise.canvas,0,0);
 if(survey)ctx.drawImage(survey.canvas,0,0);
 if(base){
  const c=document.createElement('canvas');c.width=c.height=512;const b=c.getContext('2d');b.drawImage(base.canvas,0,0);
  const image=b.getImageData(0,0,512,512);
  if(cruise)for(let i=0;i<base.kind.length;i++)if((base.kind[i]===2||base.kind[i]===3)&&cruise.kind[i])image.data[4*i+3]=0;
  b.putImageData(image,0,0);ctx.drawImage(c,0,0);
 }
 return {canvas:result,at(u,v){
  const i=Math.floor(v)*512+Math.floor(u);const b=base?.at(u,v),c=cruise?.at(u,v);
  return ((base?.kind[i]===2||base?.kind[i]===3)&&c)?(survey?.at(u,v)||c):(b||survey?.at(u,v)||c||background?.at(u,v));
 }};
}
