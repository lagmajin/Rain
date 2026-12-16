'use strict';
const vm=require('node:vm'),fs=require('node:fs'),assert=require('node:assert/strict');
for(const file of ['mixed','storm'])
  vm.runInThisContext(fs.readFileSync(__dirname+'/../'+file+'.js','utf8'));
for(const speed of [7,11,15]){
  for(const rebound of [.1,.24,.55]){
    const h=6.9;
    const path=verticalPath(speed,h,rebound);
    let incoming=path.impact;
    assert(incoming<speed&&incoming>.85*speed);
    assert(Math.abs(flightSample(path,path.hit-1e-7).y-h)<2e-6);
    for(const hop of path.hops){
      const start=flightSample(path,hop.start+1e-9);
      const apex=flightSample(path,hop.start+hop.apex);
      const end=flightSample(path,hop.start+hop.span-1e-9);
      assert(Math.abs(start.vy+incoming*rebound)<1e-6);
      assert(Math.abs(apex.vy)<1e-8);
      assert(h-apex.y<start.vy**2/19.62+1e-10);
      assert(Math.abs(end.y-h)<1e-6&&end.vy<-start.vy);
      incoming=end.vy;
    }
    assert.equal(flightSample(path,path.duration+1e-6),null);
    for(const t of [.03,path.hit+.01]){
      const dt=.00001;
      const a=(flightSample(path,t+dt).vy-flightSample(path,t-dt).vy)/(2*dt);
      const v=flightSample(path,t).vy;
      assert(Math.abs(a-9.81*(1-v*Math.abs(v)/(speed*speed)))<1e-5);
    }
  }
}
const inert=verticalPath(8,8,0);
assert.equal(flightSample(inert,inert.hit+.01),null);
for(const tau of [.08,.25,1.5]){
  const t=.25,dt=1e-4;
  const pos=u=>windIntegral(u,tau,2,.31);
  const v=(pos(t+dt)-pos(t-dt))/(2*dt);
  const a=(pos(t+dt)+pos(t-dt)-2*pos(t))/(dt*dt);
  assert(Math.abs(a-(Math.sin(2*t+.31)-v)/tau)<1e-6);
}
for(let i=0;i<100;i++){
  const seed=i/100;
  assert.equal(meltFraction(-2,seed),0);
  assert.equal(meltFraction(3,seed),1);
  let last=0;
  for(let k=-20;k<=30;k++){
    const f=meltFraction(k/10,seed);
    assert(f>=last&&f<=1);
    last=f;
  }
  assert(Math.abs(cloudField(seed,.3,123)-cloudField(seed+1,.3,123))<1e-10);
}
for(let k=0;k<500;k++){
  const input=5*k+1.65+.65*Math.sin(k*4.72);
  const flash=stormEvent(input+.001,.5);
  assert(flash.light>.99);
  assert(flash.fraction>=.06&&flash.fraction<=.94);
  assert.equal(stormEvent(input-.001,.5).light,0);
  assert.equal(stormEvent(input+1.41,.5).light,0);
}
console.log('Three rebounds, energy loss, wet-bulb blend, seamless noise and 500 flashes passed');
vm.runInThisContext(fs.readFileSync(__dirname+'/../rainbow.js','utf8'));
const primaryRed=bowRay(42.35),secondaryRed=bowRay(50.15);
assert(primaryRed.rgb[0]>primaryRed.rgb[2]&&secondaryRed.rgb[0]>secondaryRed.rgb[2]);
assert(primaryRed.rgb[0]>secondaryRed.rgb[0]);
assert(bowRay(46).dim>.1&&bowRay(39).dim===0);
for(let i=0;i<1000;i++){
  const time=i/60;
  assert(sandTravel(time,60,.8)<sandTravel(time+1/60,60,.8));
  assert.equal(sandTravel(time,-60,.8),-sandTravel(time,60,.8));
}
console.log('Rainbow ordering, dark band and reversible sand transport passed');
for(const file of ['tracking','winter'])
  vm.runInThisContext(fs.readFileSync(__dirname+'/../'+file+'.js','utf8'));
const shape={depth:2,points:[[.2,.1],[.6,.1],[.6,.5],[.2,.5]],keys:[[0,0,0,1,0],[1,.1,.2,2,90]]};
assert.equal(lowerLip(shape.points,.5,1000,500),.5);
assert.equal(lowerLip(shape.points,.7,1000,500),null);
const tip=icicleTip(shape,{u:.4,v:.5,cx:.4,cy:.3,length:.15,bend:0},1,1000,500);
assert(tip.x<300&&Math.abs(tip.y-250)<.00001&&tip.pixels===580);
console.log('Attachment, rotation, scale and lower-edge exclusion passed');
assert.equal(avalancheMotion(5,10,.4).distance,0);
for(const t of [1,3,5,7]){
  const slope=avalancheMotion(t,39,.33);
  assert(slope.distance>avalancheMotion(t,28,.33).distance);
  const advance=avalancheMotion(t+.0001,39,.33);
  assert(Math.abs((advance.distance-slope.distance)*1e4-slope.speed)<.001);
}
console.log('Avalanche static friction, slope response and velocity passed');
