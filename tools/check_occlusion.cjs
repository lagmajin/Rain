'use strict';
const assert=require('node:assert/strict');
const {TextureTracker,validIntervals,inInterval,editIntervals,bridgeHidden}=require('../tracking.js');

for(const bad of [null,4,[[NaN,1]],[[0,Infinity]],[[1,1]],[[0,1],[1,2]],[[2,3],[0,1]],[[0,2],[1,3]],[[0,1,2]]]){
  assert.equal(validIntervals(bad),false);
}
assert.equal(validIntervals(undefined),true);
assert.deepEqual(editIntervals([[1,2],[3,4]],2,3),[[1,4]]);
assert.deepEqual(editIntervals([[1,4]],2,3,false),[[1,2],[3,4]]);
assert.equal(inInterval([[1,2]],1),true);
assert.equal(inInterval([[1,2]],2),false);

let seed=4242;
const rand=()=>{seed=seed*16807%2147483647;return seed/2147483647};
let ranges=[];
const model=Array(200).fill(false);
for(let i=0;i<10000;i++){
  const a=Math.floor(rand()*200),b=a+1+Math.floor(rand()*(200-a));
  const add=rand()<.5;
  const changed=editIntervals(ranges,a,b,add);
  assert.ok(validIntervals(changed));
  model.fill(add,a,b);
  for(let j=0;j<200;j++)assert.equal(inInterval(changed,j),model[j]);
  ranges=changed;
}
const keys=[0,1,2,5,6,7].map(i=>[i/15,i/100,0,1,i]);
const filled=bridgeHidden(keys,1/15,3);
assert.equal(filled.length,8);
assert.deepEqual(filled[2],keys[2]);
assert.deepEqual(filled[5],keys[3]);
assert.ok(Math.abs(filled[3][1]-.03)<1e-8);

const w=180,h=120;
const pixels=Uint8Array.from({length:w*h},()=>20+rand()*200);
const outline=[[.25,.25],[.75,.25],[.75,.75],[.25,.75]];
const tracker=new TextureTracker(pixels,w,h,outline,{rotate:true});
const partial=pixels.slice();
partial.blocked=new Uint8Array(w*h);
for(let i=0;i<w*h;i++){
  if(i%w>92){
    partial.blocked[i]=1;
    partial[i]=255;
  }
}
const before=tracker.template.slice();
const match=tracker.step(partial);
assert.ok(match&&match.coverage<.6&&match.confidence>.99);
assert.deepEqual(tracker.template,before);
partial.blocked.fill(1);
assert.equal(tracker.step(partial),null);
assert.deepEqual(tracker.template,before);
assert.ok(tracker.step(pixels).confidence>.99);
console.log('Interval edits, gap interpolation, partial and full occlusion passed');
