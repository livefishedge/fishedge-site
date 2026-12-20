const stops=[0,25,60,150,500,1500,5000],colors=[[183,246,219],[71,209,198],[24,155,183],[37,94,154],[65,60,128],[46,32,81],[20,14,48]];
// Optional browser layer. Call only when enabled. Pass AbortSignal on viewport change.
export async function bathymetry(base, signal) {
 const r=await fetch(base+'/manifest.json?v=seam2',{signal});
 if(!r.ok)throw Error('Bathymetry index '+r.status);
 const meta=await r.json();
 const keys=new Set(Object.entries(meta.levels).flatMap(([z,l])=>l.tiles.map(([x,y])=>[z,x,y].join('/'))));
 return async function load(z,x,y,signal){
  const key=[z,x,y].join('/');
  if(!keys.has(key))return null;
  const r=await fetch(base+'/'+key+'.png'+(meta.transition?'?v=seam2':''),{signal});
  if(!r.ok)throw Error('Depth tile '+r.status);
  const b=await createImageBitmap(await r.blob(),{colorSpaceConversion:'none'});
  const c=document.createElement('canvas'); c.width=c.height=meta.size;
  const ctx=c.getContext('2d');ctx.drawImage(b,0,0);b.close();
  const img=ctx.getImageData(0,0,c.width,c.height),a=img.data;
  const q=new Uint16Array(a.length/4),kind=new Uint8Array(q.length);
  for(let i=0;i<q.length;i++){
   const j=i*4;kind[i]=a[j+2];q[i]=256*a[j]+a[j+1];
   if(!kind[i]){a[j+3]=0;continue}
   const depth=(q[i]-2048)/10;
   let k=1;while(k<6&&depth>stops[k])k++;
   const f=Math.max(0,Math.min(1,(depth-stops[k-1])/(stops[k]-stops[k-1])));
   for(let ch=0;ch<3;ch++)a[j+ch]=Math.floor(colors[k-1][ch]*(1-f)+colors[k][ch]*f);
   a[j+3]=255;
  }
  ctx.putImageData(img,0,0);
  return {canvas:c,at(u,v){
   if(u<0||v<0||u>=c.width||v>=c.height)return null;
   const i=Math.floor(v)*c.width+Math.floor(u);
   return kind[i]?{depthM:(q[i]-2048)/10,support:meta.B[kind[i]],overview:z<12}:null;
  }};
 };
}
