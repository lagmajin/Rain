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

const {createFragmentDynamics,fragmentTypes}=require('./wind-fragments.js');
function setup(obstacles=[],depth=0){
  return createFragmentDynamics({mulberry,obstacles,supply:particles=>particles.map(
    ()=>({air:[-7,0,0],bed:.03,depth,current:[-.15,.02]}))});
}
const flow=setup();
const film=flow.spawn('film',0,2,3,0,0,0,42);
const tin=flow.spawn('can',0,2,3,0,0,0,42);
flow.step(0,1/30);
assert(film.vx<tin.vx && tin.mass>film.mass);
const trunk=setup([{trunk:true,x:0,z:3,h:6,r:.21}]);
trunk.spawn('leaf',.31,1,3,-7,0,0,11);
trunk.step(0,1/30);
assert(trunk.stats.tree>0);
const wall=setup([{min:[-.1,0,2],max:[.1,3,4]}]);
wall.spawn('paper',.23,1,3,-7,0,0,31);
wall.step(0,1/30);
assert(wall.stats.wall>0);
const wet=setup([],.02);
for(const kind of Object.keys(fragmentTypes))wet.spawn(kind,0,.06,3,0,-1,0,9);
for(let i=0;i<30;i++)wet.step(i/30,1/30);
assert(wet.stats.water>=11 && wet.stats.ground>0 && wet.stats.drift>1);
const snap=wet.snapshot();
wet.step(1,1/30);
const after=wet.sample(1);
assert(after.data.every(Number.isFinite));
wet.restore(snap);
wet.step(1,1/30);
assert.deepEqual(wet.sample(1),after);
console.log('mass, trunk, wall, puddle drift, deposition and replay passed');

const branch={a:[0,2,2],b:[0,2,4],radius:.06};
let gust=0,waterFlux=0;
const caught=createFragmentDynamics({mulberry,canopy:[branch],supply:ps=>ps.map(()=>({
  air:[gust,0,0],bed:0,depth:0,current:[0,0],waterFlux
}))});
const leaf=caught.spawn('leaf',0,2,3,0,0,0,33);
caught.step(0,1/30);
assert.equal(leaf.mode,'caught');
assert.equal(leaf.mass,leaf.dryMass);
branch.a[0]=branch.b[0]=.025;
waterFlux=.028;
for(let i=1;i<=30;i++)caught.step(i/30,1/30);
assert.equal(leaf.mode,'caught');
assert.equal(leaf.x,.025);
assert(leaf.mass>leaf.dryMass);
const saved=caught.snapshot();
gust=-10;
for(let i=31;i<61;i++)caught.step(i/30,1/30);
assert.equal(leaf.mode,'air');
assert(leaf.vx<0 && caught.stats.released===1);
const replay=caught.snapshot();
caught.restore(saved);for(let i=31;i<61;i++)caught.step(i/30,1/30);
assert.deepEqual(caught.snapshot(),replay);
waterFlux=100;
caught.step(32/30,1/30);
assert(caught.stats.peakMassRatio<=1+leaf.retention+1e-9);
console.log('dry hold, moving anchor, soaking, gust release, replay and saturation passed');
