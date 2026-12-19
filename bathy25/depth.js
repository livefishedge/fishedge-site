// Optional browser layer. Call only when enabled. Pass AbortSignal on viewport change.
export async function bathymetry(base, signal) {
 const r=await fetch(base+'/manifest.json',{signal});
 if(!r.ok)throw Error('Bathymetry index '+r.status);
 const meta=await r.json();
 const keys=new Set(Object.entries(meta.levels).flatMap(([z,l])=>l.tiles.map(([x,y])=>[z,x,y].join('/'))));
 return async function load(z,x,y,signal){
  const key=[z,x,y].join('/');
  if(!keys.has(key))return null;
  const r=await fetch(base+'/'+key+'.png',{signal});
  if(!r.ok)throw Error('Depth tile '+r.status);
  const b=await createImageBitmap(await r.blob(),{colorSpaceConversion:'none'});
  const c=document.createElement('canvas'); c.width=c.height=meta.size;
  const ctx=c.getContext('2d');ctx.drawImage(b,0,0);b.close();
  const img=ctx.getImageData(0,0,c.width,c.height),a=img.data;
  const q=new Uint16Array(a.length/4),kind=new Uint8Array(q.length);
  for(let i=0;i<q.length;i++){
   const j=i*4;kind[i]=a[j+2];q[i]=256*a[j]+a[j+1];
   if(!kind[i]){a[j+3]=0;continue}
   const t=Math.min(1,Math.log1p(Math.max(0,(q[i]-2048)/10))/Math.log(4501));
   a[j]=Math.round(133*(1-t)+5);a[j+1]=Math.round(213*(1-t)+25);a[j+2]=Math.round(135*(1-t)+85);
   a[j+3]=kind[i]===1?235:185;
  }
  ctx.putImageData(img,0,0);
  return {canvas:c,at(u,v){
   if(u<0||v<0||u>=c.width||v>=c.height)return null;
   const i=Math.floor(v)*c.width+Math.floor(u);
   return kind[i]?{depthM:(q[i]-2048)/10,support:meta.B[kind[i]],overview:z<12}:null;
  }};
 };
}
