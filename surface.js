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
  const roughArr=new Float64Array(canvas.width*canvas.height);
  const rough16=new Float64Array(canvas.width*canvas.height);
  const rough5=new Float64Array(canvas.width*canvas.height);
  const baseArr=new Float64Array(canvas.width*canvas.height);
  const poolArr=new Float64Array(canvas.width*canvas.height);
  const shCoefArr=new Float64Array(canvas.width*canvas.height);
  const rows=new Array(canvas.height);
  const out=ctx.createImageData(canvas.width,canvas.height);
  function prepare(line,width){
    const key=line+':'+width;
    if(key===cachedKey)return;
    cachedKey=key;
    const {width:w,height:h}=canvas;
    mask.fill(0);
    out.data.fill(0);
    for(let j=Math.ceil(line)+1;j<h;j++){
      const depth=h/(j-line);
      const fade=Math.min(1,(j-line)/14), distance=(j-line)/h;
      const xs=[];
      for(let i=0;i<w;i++){
        if(!onRoad(i,j,w,h,line,width))continue;
        const u=(i-w*.5)*depth*.018, v=depth*6;
        const n=field(u,v)*.40+field(2.6*u,2.6*v)*.28+
          field(u*8,v*8)*.19+field(u*21,v*21)*.13;
        const m=Math.min(1,(j-line)/14)*(.27+.64*Math.min(1,Math.max(0,(n-.39)*3)));
        const idx=j*w+i;
        mask[idx]=m;
        if(m===0)continue;
        xs.push(i);
        const rough=noise[idx&65535]-.5;
        roughArr[idx]=rough;
        rough16[idx]=rough*16;
        rough5[idx]=rough*5;
        const raw=Math.min(1,Math.max(0,(m/fade-.27)/.64));
        const pool=raw*raw*(3-2*raw);
        baseArr[idx]=(.57-.48*distance)*fade;
        poolArr[idx]=.10+.88*pool;
        shCoefArr[idx]=.25+.75*pool;
      }
      rows[j]=xs.length?Int16Array.from(xs):null;
    }
  }
  return function surface(target,t,horizon,width,strength,snow=false,sourceKey=null,flash=0,boltX=null){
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
    const dst=out.data;
    for(let y=Math.ceil(line)+1;y<h;y++){
      const xs=rows[y];
      if(!xs)continue;
      const ripple=Math.sin(t*6+y*.85)*.45+Math.sin(t*3.1+y*1.7)*.22;
      const fade=Math.min(1,(y-line)/14);
      // The source above the horizon is finite. Compress distant highlights
      // and fade the reflection toward the nearest part of the road.
      const sky=line*Math.exp(-(y-line)/line);
      const fadeFlash=flash*fade;
      const alphaWet=255*Math.min(1,(y-line)/10);
      for(let n=0;n<xs.length;n++){
        const x=xs[n], i=y*w+x;
        const rough=roughArr[i];
        if(snow){
          // Patchy cover builds from low spots first. Retain variations
          // from the original light, including shadows across the road.
          const shade=(data[i*4]+2*data[i*4+1]+data[i*4+2])*.25;
          const relative=Math.abs(2*x-w)/(w*width*.01*(y-line)/(h-line));
          const edge=width===200?1:Math.min(1,Math.max(0,(1-relative)*11+rough*.45));
          // Tyres pack the snow into darker slush lines along the lanes.
          const rutA=(relative-.4)/.1,rutB=(relative-.73)/.085;
          const ruts=(.82*Math.exp(-rutA*rutA)+.68*Math.exp(-rutB*rutB))*(.72+.56*(rough+.5));
          const glint=rough>.43?Math.pow((rough-.43)/.07,2)*(16+24*mask[i]):0;
          const luma=122+Math.min(84,shade*1.08)+rough*6+mask[i]*22-ruts*38+glint;
          const amount=Math.min(1,Math.max(0,3.35*strength+mask[i]*.55-1.42+rough*.15-ruts*.44));
          dst[i*4]=luma-13-5*ruts;
          dst[i*4+1]=luma-1*ruts;
          dst[i*4+2]=luma+12+3*ruts;
          dst[i*4+3]=255*amount*edge*Math.min(1,(y-line)/14)*(.58+.39*mask[i]);
          continue;
        }
        // Puddles mirror the scene; damp asphalt keeps more of its own tone.
        const source=sky+rough16[i]+ripple;
        const v=Math.max(0,Math.min(h-1,Math.round(source)));
        const v2=Math.max(0,Math.min(h-1,Math.round(source+2.2)));
        const u=Math.max(0,Math.min(w-1,Math.round(x+rough5[i]+ripple)));
        const v3=Math.max(0,Math.min(h-1,Math.round(source+5.2)));
        const k=4*(v*w+u), k2=4*(v2*w+u), k3=4*(v3*w+u);
        const fresnel=baseArr[i]*poolArr[i];
        const shimmer=fadeFlash*shCoefArr[i];
        // Bright sky and foliage above the road stretch into vertical specular
        // streaks on the wet surface, strongest in the puddles.
        const streak=Math.max(0,data[k3+1]-142)/113*poolArr[i]*(.55+.35*Math.sin(y*.63+x*.11+rough*5));
        // The discharge reflects as a rippled column at the strike position,
        // strongest in puddles and fading toward the near road.
        const boltCol=boltX!==null&&flash>0?Math.exp(-(((x-boltX*w)/(w*.12))**2)):0;
        const boltRef=boltCol*flash*(.45+.55*poolArr[i])*(1-.35*(y-line)/(h-line))*(.82+.18*Math.sin(y*.9+t*7+x*.2));
        for(let c=0;c<3;c++){
          // A short vertical average softens the reflection like wet asphalt.
          const reflected=(data[k+c]*.66+data[k2+c]*.34)*(1+shimmer*1.4);
          dst[4*i+c]=data[i*4+c]*.68*(1-fresnel)+reflected*fresnel+shimmer*(c===2?26:20)+streak*72+boltRef*(c===2?150:125);
        }
        dst[4*i+3]=alphaWet;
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
