'use strict';

// Project a rectangular road onto a level camera. Width is the apparent width
// at the bottom of the frame. At 200% the whole lower image is a ground plane.
function onRoad(x,y,w,h,horizon,width){
  if(y<horizon||horizon>=h)return false;
  if(width===200)return true;
  return Math.abs(x-w*.5)<w*width*.005*(y-horizon)/(h-horizon);
}

function makeRoad(){
  const canvas=document.createElement('canvas');
  // Half resolution: the reflection is blurred and upscaled, and the smaller
  // canvas cuts the per-frame readback and pixel loop four times.
  canvas.width=256;
  canvas.height=144;
  const ctx=canvas.getContext('2d',{willReadFrequently:true});
  const noise=new Float32Array(256*256);
  let seed=274;
  for(let i=0;i<noise.length;i++){
    seed=seed*16807%2147483647;
    noise[i]=seed/2147483647;
  }
  function field(x,y){
    const i=Math.floor(x),j=Math.floor(y);
    const u=x-i,v=y-j;
    const a=i&255,b=(i+1)&255,c=(j&255)*256,d=((j+1)&255)*256;
    return (1-v)*(noise[c+a]*(1-u)+noise[c+b]*u)+v*(noise[d+a]*(1-u)+noise[d+b]*u);
  }
  let cachedKey;
  // A still background gives the same source pixels every frame. Keep the
  // small readback and only redo it when the scene or video frame changes.
  let cachedSource=null,cachedSourceKey=null;
  const mask=new Float32Array(canvas.width*canvas.height);
  function prepare(line,width){
    const key=line+':'+width;
    if(key===cachedKey)return;
    cachedKey=key;
    const {width:w,height:h}=canvas;
    mask.fill(0);
    for(let j=Math.ceil(line)+1;j<h;j++){
      const depth=h/(j-line);
      for(let i=0;i<w;i++){
        if(!onRoad(i,j,w,h,line,width))continue;
        const u=(i-w*.5)*depth*.018, v=depth*6;
        const n=field(u,v)*.40+field(2.6*u,2.6*v)*.28+
          field(u*8,v*8)*.19+field(u*21,v*21)*.13;
        mask[j*w+i]=Math.min(1,(j-line)/14)*(.27+.64*Math.min(1,Math.max(0,(n-.39)*3)));
      }
    }
  }
  return function surface(target,t,horizon,width,strength,snow=false,sourceKey=null,flash=0){
    if(horizon>=1||strength<=0)return;
    const {width:w,height:h}=canvas;
    const line=horizon*h;
    prepare(line,width);
    let src;
    if(sourceKey!==null&&sourceKey===cachedSourceKey&&cachedSource){
      src=cachedSource;
    }else{
      ctx.drawImage(target.canvas,0,0,w,h);
      src=ctx.getImageData(0,0,w,h);
      if(sourceKey!==null){cachedSource=src;cachedSourceKey=sourceKey;}
    }
    const data=src.data;
    const out=ctx.createImageData(w,h), dst=out.data;
    for(let y=Math.ceil(line)+1;y<h;y++){
      const distance=(y-line)/h;
      const ripple=Math.sin(t*6+y*.85)*.45+Math.sin(t*3.1+y*1.7)*.22;
      const fade=Math.min(1,(y-line)/14);
      // The source above the horizon is finite. Compress distant highlights
      // and fade the reflection toward the nearest part of the road.
      const sky=line*Math.exp(-(y-line)/line);
      for(let x=0;x<w;x++){
        const i=y*w+x;
        if(mask[i]===0)continue;
        const rough=noise[i&65535]-.5;
        if(snow){
          // Patchy cover builds from low spots first. Retain variations
          // from the original light, including shadows across the road.
          const shade=(data[i*4]+2*data[i*4+1]+data[i*4+2])*.25;
          const relative=Math.abs(2*x-w)/(w*width*.01*(y-line)/(h-line));
          const edge=width===200?1:Math.min(1,Math.max(0,(1-relative)*11+rough*.45));
          const luma=130+Math.min(84,shade*1.08)+rough*6+mask[i]*6;
          const amount=Math.min(1,Math.max(0,3.35*strength+mask[i]*.55-1.42+rough*.15));
          dst[i*4]=luma-13;
          dst[i*4+1]=luma;
          dst[i*4+2]=luma+12;
          dst[i*4+3]=255*amount*edge*Math.min(1,(y-line)/14)*(.58+.39*mask[i]);
          continue;
        }
        const raw=Math.min(1,Math.max(0,(mask[i]/fade-.27)/.64));
        // Puddles mirror the scene; damp asphalt keeps more of its own tone.
        const pool=raw*raw*(3-2*raw);
        const source=sky+rough*16+ripple;
        const v=Math.max(0,Math.min(h-1,Math.round(source)));
        const v2=Math.max(0,Math.min(h-1,Math.round(source+2.2)));
        const u=Math.max(0,Math.min(w-1,Math.round(x+rough*5+ripple)));
        const k=4*(v*w+u), k2=4*(v2*w+u);
        const fresnel=(.57-.48*distance)*fade*(.10+.88*pool);
        const shimmer=flash*fade*(.25+.75*pool);
        for(let c=0;c<3;c++){
          // A short vertical average softens the reflection like wet asphalt.
          const reflected=(data[k+c]*.66+data[k2+c]*.34)*(1+shimmer*1.4);
          dst[4*i+c]=data[4*i+c]*.68*(1-fresnel)+reflected*fresnel+shimmer*(c===2?26:20);
        }
        dst[4*i+3]=255*Math.min(1,(y-line)/10);
      }
    }
    ctx.putImageData(out,0,0);
    target.save();
    target.globalAlpha=snow?Math.min(1,strength*1.9):strength;
    target.drawImage(canvas,0,0,target.canvas.width,target.canvas.height);
    target.restore();
  };
}

function impactSpray(ctx,x,y,pixels,elapsed,mm,wind,opacity,wet,seed){
  const energy=Math.min(1,mm/3.6);
  const age=elapsed/.15;
  const r=pixels*(.045+.11*energy)*age;
  const size=ctx.canvas.height/720;
  if(wet && seed>.42){
    // A wet surface shows a bright crown and an expanding ripple ring.
    ctx.globalAlpha=opacity*wet*(1-age)**2*.7;
    ctx.lineWidth=size*.85;
    ctx.beginPath();
    ctx.ellipse(x,y,r,r*Math.min(.72,pixels*.0017),0,0,Math.PI*2);
    ctx.stroke();
    if(age<.5){
      ctx.globalAlpha=opacity*wet*(1-age*2)*.85;
      ctx.fillStyle='#e3f2ff';
      ctx.beginPath();
      ctx.ellipse(x,y,r*.42,r*.16,0,0,Math.PI*2);
      ctx.fill();
    }
    if(age>.22){
      const q=(age-.22)/.78;
      ctx.globalAlpha=opacity*wet*(1-q)*.34;
      ctx.beginPath();
      ctx.ellipse(x,y,r*1.55,r*Math.min(.72,pixels*.0017)*1.55,0,0,Math.PI*2);
      ctx.stroke();
    }
  }
  ctx.globalAlpha=opacity*energy*(1-age)*.78;
  ctx.lineWidth=size;
  ctx.beginPath();
  const count=2+Math.floor(energy*4);
  for(let j=0;j<count;j++){
    const phase=seed*47+j*2.4;
    const rise=.36+.6*energy+.22*Math.sin(phase*3);
    const h=elapsed*(rise-4.905*elapsed);
    if(h<0)continue;
    const dx=x+r*Math.cos(phase)+pixels*wind*elapsed*.09;
    const dy=y-pixels*h+r*.12*Math.sin(phase);
    ctx.moveTo(dx,dy);
    ctx.lineTo(dx-size*.52*Math.cos(phase),dy+size*(rise-9.81*elapsed)*1.7);
  }
  ctx.stroke();
}
