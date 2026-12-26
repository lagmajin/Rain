const assert=require('node:assert/strict');
const {createWindFragments}=require('./rain-debris.js');
function mulberry(seed){
  let a=seed>>>0;
  return ()=>{a=(a+0x6D2B79F5)>>>0;let t=Math.imul(a^(a>>>15),1|a);
    t=(t+Math.imul(t^(t>>>7),61|t))^t;return((t^(t>>>14))>>>0)/4294967296;};
}
for(const vx of [-8,8]){
  const options={mulberry,windAt:t=>({vx,vz:0,x:t*vx,z:0}),amount:1.3};
  const emitter=createWindFragments(options);
  const first=emitter.sample(2);
  const seen=new Set();
  for(let n=0;n<70;n++){
    const {data,counts}=emitter.sample(n/10);
    assert(data.every(Number.isFinite));
    assert.equal(data.length%21,0);
    for(const k in counts)if(counts[k])seen.add(k);
  }
  assert.equal(seen.size,4);
  assert.deepEqual(emitter.sample(2),first);
  assert.equal(createWindFragments({...options,amount:0}).sample(2).data.length,0);
  const onlyGrass=createWindFragments({...options,kinds:['grass']}).sample(2);
  assert(onlyGrass.counts.grass>0 && !onlyGrass.counts.leaf && !onlyGrass.counts.twig && !onlyGrass.counts.fleck);
}
console.log('wind-only fragments: both directions, types, replay, off passed');
