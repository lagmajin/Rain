// Deterministic, license-independent tests for the core tracking functions.
'use strict';
const assert=require('node:assert/strict');
const {wideSearch,TextureTracker,maskPose,moveOutline,stabilizeMotion,validKeys}=require('../tracking.js');

assert.equal(validKeys([[0,0,0,1],[.1,.3,.2,.9]]),true);
for(const bad of [[[.2,0,0,1],[.1,0,0,1]],[[0,0,NaN,1]],[[0,0,0,0]],[[0,0,0,1,181]]]){
  assert.equal(validKeys(bad),false);
}
const straight=Array.from({length:31},(_,n)=>[n/30,n/90,-n/120,1+n/60]);
const polygon=[[.2,.3],[.5,.3],[.5,.6],[.2,.6]];
const reduced=stabilizeMotion(straight,polygon,320,180);
assert.equal(reduced.length,2);
assert.deepEqual(maskPose(reduced,-1),straight[0]);
assert.deepEqual(maskPose(reduced,2),straight.at(-1));
assert.equal(maskPose(reduced,.5)[3],1.25);
assert.deepEqual(moveOutline(polygon,[0,0,0,1]),polygon);
const W=320,H=180;

function test(seed,options={},rapid=false){
  let state=seed;
  const rnd=()=>{state=(state*16807)%2147483647;return state/2147483647};
  const speed=1.4+rnd()*1.5;
  const width=32+rnd()*50,height=24+rnd()*42;
  const contrast=.55+.42*rnd(),phase=rnd()*5,frequency=4+rnd()*7;
  const zoom=rnd()*.007-.0025;
  const bg=Uint8Array.from({length:W*H},()=>25+75*rnd());
  const picture=new Uint8Array(bg.length);
  function frame(t){
    const x=rapid?160+85*Math.sin(t*speed*.072+phase):61+t*speed+4*Math.sin(t*.18+phase);
    const y=90+26*Math.sin(t*.068+phase);
    const s=1+zoom*t;
    picture.set(bg);
    for(let j=Math.ceil(y-s*height/2);j<y+s*height/2;j++){
      for(let i=Math.ceil(x-s*width/2);i<x+s*width/2;i++){
        const u=(i-x)/(width*s),v=(j-y)/(height*s);
        const l=127+contrast*(60*Math.sin(u*frequency+phase)+42*Math.cos(13*v)+
          29*Math.cos(u*18-v*7))+18*Math.sin(t*.13);
        picture[j*W+i]=Math.min(255,Math.max(0,l+rnd()*10-5));
      }
    }
    return {x,y,s};
  }
  const origin=frame(0);
  const outline=[[-1,-1],[1,-1],[1,1],[-1,1]].map(([i,j])=>
    [(origin.x+i*width/2)/W,(origin.y+j*height/2)/H]);
  const tracker=new TextureTracker(picture,W,H,outline,options);
  let max=0,total=0;
  const keys=[[0,0,0,1]];
  const reference=[];
  for(let t=1;t<=60;t++){
    const truth=frame(t);
    const result=tracker.step(picture);
    if(!result)return {lost:true,max:Infinity,mean:Infinity};
    keys.push([t/15,result.dx,result.dy,result.scale]);
    reference.push(truth);
  }
  const stable=stabilizeMotion(keys,outline,W,H);
  for(let t=1;t<=60;t++){
    const [,dx,dy,s]=maskPose(stable,t/15);
    const truth=reference[t-1];
    const err=Math.hypot(dx*W+origin.x-truth.x,dy*H+origin.y-truth.y)
      +Math.abs(s-truth.s)*Math.hypot(width,height)/2;
    max=Math.max(max,err);total+=err;
  }
  assert.equal(tracker.step(new Uint8Array(W*H)),null);
  return {lost:false,max,mean:total/60};
}
module.exports={test};
if(require.main===module){
  const count=Number(process.argv[2]||16);
  if(process.argv.includes('--rapid')){
    for(const options of [{},wideSearch]){
      const trials=Array.from({length:count},(_,i)=>test(7000+i*987,options,true));
      console.log({wide:options===wideSearch,count,lost:trials.filter(t=>t.lost).length,
        belowTwoPixels:trials.filter(t=>t.mean<2).length});
    }
    process.exit(0);
  }
  const cases=Array.from({length:count},(_,i)=>test(9327+i*349));
  const errors=cases.map(c=>c.mean).sort((a,b)=>a-b);
  const lost=cases.filter(c=>c.lost).length;
  const median=errors[Math.floor(count*.5)],p95=errors[Math.floor(count*.95)];
  console.log({count,lost,median,p95,worst:Math.max(...cases.map(c=>c.max))});
  assert.equal(lost,0);
  assert.ok(median<2 && p95<4,'Tracking error exceeds synthetic fixture tolerance');
}
