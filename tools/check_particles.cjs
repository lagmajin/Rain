const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
vm.runInThisContext(fs.readFileSync(__dirname+'/../particles.js','utf8'));
const still={x:0,y:0,z:0,vx:0,vy:0,vz:0};
advanceParticle(still,.01,0,8,0,0,0,0,5,false);
assert(still.vy>.097 && still.vy<.099);
advanceParticle(still,30,0,8,0,0,0,0,5,false);
assert(Math.abs(still.vy-8)<1e-10);
function crosswind(fall){
  const p={x:0,y:0,z:0,vx:0,vy:fall,vz:0};
  advanceParticle(p,.1,0,fall,3,0,0,0,5,false);
  return p.vx;
}
assert(crosswind(1)>crosswind(8));
for(const snow of [false,true]){
  const get=(id,time,wind)=>simulateParticle(id,-.47,time,1.2,snow?.8:6,wind,1,.6,1.3,4,snow);
  const times=[2,.02,.25,.251,1,4,3,3.555,0];
  for(const [i,time] of times.entries()){
    const current=get(0,time,2);
    assert.deepEqual(current,get(i+1,time,2));
    get(0,time,-1);
    assert.deepEqual(current,get(0,time,2));
    assert(Object.values(current).every(Number.isFinite));
  }
}
console.log('Gravity, terminal speed, wind response, seek and invalidation passed');
