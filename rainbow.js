'use strict';

// Angular scattering around the antisolar ray. The primary has red outside,
// the secondary has red inside; the band between them receives less light.
function bowRay(angle){
  const primary=angle<46;
  const phase=primary?(angle-40.1)/2.25:(53.5-angle)/3.35;
  const colors=[[140,96,229],[82,127,248],[81,198,240],[110,222,149],
    [246,236,115],[255,164,101],[253,98,83]];
  const index=Math.min(6,Math.max(0,phase*6));
  const lo=Math.min(5,Math.floor(index)),f=index-lo;
  const edge=Math.max(0,-phase,phase-1);
  const weight=(primary?.46:.144)*Math.exp(-20*edge*edge);
  const light=angle<40.1?.082*Math.exp((angle-40.1)/7):0;
  const dim=angle>42.35&&angle<50.15?.135*Math.sin(Math.PI*(angle-42.35)/7.8):0;
  const rgb=colors[lo].map((v,i)=>weight*(v+(colors[lo+1][i]-v)*f)+light*220);
  return {rgb,dim};
}
let rainbowCache;
function rainbowLayer(ctx,w,center,altitude,gain,ground){
  const horizon=ground===100?476:7.2*ground;
  const key=[w,center,altitude,horizon].join('/');
  if(rainbowCache?.key!==key){
    const color=document.createElement('canvas'),shadow=document.createElement('canvas');
    const height=Math.min(720,Math.round(1600*720/w)),width=Math.round(w*height/720);
    color.width=shadow.width=width;color.height=shadow.height=height;
    const light=color.getContext('2d'),shade=shadow.getContext('2d');
    const pixels=light.createImageData(width,height),band=shade.createImageData(width,height);
    const lut=Array.from({length:6001},(_,i)=>bowRay(i*.01));
    const angle=altitude*Math.PI/180,azimuth=Math.atan((center-.5)*w/680);
    const ax=Math.sin(azimuth)*Math.cos(angle),ay=Math.sin(angle),az=Math.cos(azimuth)*Math.cos(angle);
    for(let j=0;j<height;j++){
      const y=(j+.5)*720/height-horizon;
      const fade=Math.max(0,Math.min(1,(9-y)/55));
      if(!fade)break;
      for(let i=0;i<width;i++){
        const x=(i+.5-width*.5)*720/height;
        const cosine=(ax*x+ay*y+az*680)/Math.sqrt(x*x+y*y+680*680);
        if(cosine<.5)continue;
        const entry=lut[Math.round(Math.acos(Math.min(1,cosine))*18000/Math.PI)];
        const k=4*(j*width+i);
        for(let ch=0;ch<3;ch++)pixels.data[k+ch]=entry.rgb[ch];
        pixels.data[k+3]=255*fade;band.data[k+3]=255*entry.dim*fade;
      }
    }
    light.putImageData(pixels,0,0);shade.putImageData(band,0,0);
    rainbowCache={key,color,shadow};
  }
  ctx.globalAlpha=gain;
  ctx.drawImage(rainbowCache.shadow,0,0,w,720);
  ctx.globalCompositeOperation='screen';
  ctx.drawImage(rainbowCache.color,0,0,w,720);
}
