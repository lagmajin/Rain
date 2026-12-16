// Generated rotating texture with known pixel coordinates. No footage required.
'use strict';
const assert=require('node:assert/strict');
const {TextureTracker,moveOutline,maskPose,validKeys,stabilizeMotion}=require('../tracking.js');
const box=[[.25,.25],[.75,.25],[.75,.75],[.25,.75]];
const upright=[0,0,0,1],tilted=[1,0,0,1,90];
assert.ok(validKeys([upright,tilted]));
assert.equal(maskPose([upright,tilted],.5)[4],45);
assert.equal(maskPose([tilted,[2,0,0,1]],1.5)[4],45);
assert.ok(moveOutline(box,tilted,200,100)[0].every((v,i)=>Math.abs(v-[.625,0][i])<1e-12));
assert.ok(moveOutline(box,tilted,100,200)[0].every((v,i)=>Math.abs(v-[1,.375][i])<1e-12));
assert.ok(!validKeys([[0,0,0,1,181]]));
assert.ok(!validKeys([[0,0,0,1,NaN]]));
const wave=Array.from({length:60},(_,i)=>[i/15,0,0,1,12*Math.sin(i*.2)]);
const smooth=stabilizeMotion(wave,box,320,180);
assert.ok(smooth.length>5);
assert.ok(Math.abs(maskPose(smooth,8/15)[4]-wave[8][4])<.15);

function run(seed){
  const rand=()=>{seed=seed*16807%2147483647;return seed/2147483647};
  const [w,h]=rand()<.5?[180,320]:[320,180];
  const size=40+rand()*38;
  const points=box.map(([x,y])=>[.5+(x-.5)*size*2/w,.5+(y-.5)*size*1.4/h]);
  const rate=1.2+rand()*2,angle=9+rand()*13,phase=rand()*6.28;
  const pixels=new Uint8Array(w*h);
  const background=Uint8Array.from(pixels,()=>45+35*rand());
  function render(t){
    const a=angle*Math.sin(rate*t);
    const c=Math.cos(a*Math.PI/180),s=Math.sin(a*Math.PI/180);
    const dx=17*(Math.sin(phase+t)-Math.sin(phase)),dy=17*Math.sin(t*1.3);
    const scale=1+.16*Math.sin(t*1.47);
    pixels.set(background);
    for(let y=0;y<h;y++)for(let x=0;x<w;x++){
      const u=x+.5-w/2-dx,v=y+.5-h/2-dy;
      const i=(c*u+s*v)/(size*scale),j=(c*v-s*u)/(size*scale);
      if(Math.abs(i)>.5||Math.abs(j)>.35)continue;
      pixels[y*w+x]=119+47*Math.cos(i*13+phase)+39*Math.sin(j*14)+34*Math.cos(12*i-18*j)+rand()*7;
    }
    return [t,dx/w,dy/h,scale,a];
  }
  render(0);
  const tracker=new TextureTracker(pixels,w,h,points,{rotate:true});
  const errors=[];
  for(let n=1;n<=60;n++){
    const expected=moveOutline(points,render(n/15),w,h);
    const p=tracker.step(pixels);
    if(!p)return Infinity;
    const actual=moveOutline(points,[n/15,p.dx,p.dy,p.scale,p.angle*180/Math.PI],w,h);
    actual.forEach(([x,y],i)=>errors.push(Math.hypot((x-expected[i][0])*w,(y-expected[i][1])*h)));
  }
  return errors.sort((a,b)=>a-b)[Math.floor(.95*errors.length)];
}
const count=Number(process.argv[2]||12);
const results=Array.from({length:count},(_,i)=>run(93827+257371*i)).sort((a,b)=>a-b);
const lost=results.filter(r=>!Number.isFinite(r)).length;
const median=results[Math.floor(count*.5)],p95=results[Math.floor(count*.95)];
console.log({count,lost,median,p95,worst:results.at(-1)});
assert.ok(median<1.5 && p95<3 && !lost);
