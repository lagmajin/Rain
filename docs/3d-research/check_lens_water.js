// Deterministic seek, collision, wind, trails and volume-proxy accounting.
const assert=require('node:assert/strict');
const {createLensWater,createLensCondensation}=require('./rain-lens-water.js');
const pair=createLensWater({births:false,initial:[
  {x:.6,y:.8,r:.02},{x:.6,y:.77,r:.02}
]});
const before=pair.state();
const joined=pair.seek(1/60);
assert.equal(joined.drops.length,1);
assert.equal(joined.merges,1);
const balance=s=>s.created-s.exited-s.live-s.pending-s.film-s.evaporated-s.expired-s.discarded;
assert(Math.abs(balance(joined))<1e-15);
assert(Math.abs(joined.live+joined.pending+joined.film+joined.evaporated-before.live)<1e-15);
assert.equal(joined.renderDrops.length,2);
assert(Math.abs(joined.renderDrops.reduce((sum,d)=>sum+d.r**3,0)-joined.live)<1e-15);
assert.equal(pair.seek(.25).renderDrops.length,1);
const base={births:false,initial:[{x:.5,y:.8,r:.02}]};
const calm=createLensWater({...base,windAt:()=>0}).seek(2);
const windy=createLensWater({...base,windAt:()=>10}).seek(2);
assert(windy.drops[0].x>calm.drops[0].x+.01);
assert(windy.drops[0].y<.8 && windy.trails.length>0);
assert(windy.drops[0].stretch>1.1);
assert(windy.film>0 && windy.live<windy.created);
assert(Math.abs(balance(windy))<1e-15);
const depositTest=createLensWater({...base,windAt:()=>0});
const deposited=depositTest.seek(2),later=depositTest.seek(20);
assert(deposited.film>0 && later.evaporated>0 && later.expired>0 && Math.abs(balance(later))<1e-14);
const film=[{x0:.48,y0:.68,x1:.52,y1:.68,width:.003,volume:.000004}];
const collector=createLensWater({births:false,initial:[{x:.5,y:.8,r:.02}],initialFilm:film});
const collected=collector.seek(5);
assert(collected.reclaimed>0 && collected.recoveries>0 && Math.abs(balance(collected))<1e-14);
assert(collected.trails.every(t=>t.volume>=0));
collector.seek(1);assert.deepEqual(collector.seek(5),collected);
const miss=createLensWater({births:false,initial:[{x:1,y:.8,r:.02}],initialFilm:film}).seek(5);
assert.equal(miss.reclaimed,0);
const pinned=createLensWater({births:false,initial:[{x:.5,y:.68,r:.008}],initialFilm:film}).seek(5);
assert.equal(pinned.reclaimed,0);
const rain=createLensWater({windAt:t=>3+(t>3&&t<6?8:0)});
const first=rain.seek(12);
assert(first.merges>0 && first.trails.length>0);
assert(first.trails.some(t=>t.age>10));
assert(first.trails.some(t=>t.age>6 && first.events.some(e=>e.time>t.born)));
assert(first.drops.every(d=>Number.isFinite(d.stretch+d.wobble)));
assert(Math.abs(balance(first))<1e-12);
rain.seek(2);
assert.deepEqual(rain.seek(12),first);
const long=rain.seek(90);
assert(Math.abs(balance(long))<1e-12);
assert(long.drops.every(d=>Number.isFinite(d.x+d.y+d.vx+d.vy+d.r)));
const fog=createLensCondensation({forcingAt:t=>({rain:t<3?0:1,spray:t>=3&&t<6?1:0})});
const fogBefore=fog.seek(3),fogEarly=fog.seek(3.1),fogWet=fog.seek(6),fogAfter=fog.seek(8);
assert(fogEarly>fogBefore && fogEarly<.2 && fogWet>fogEarly && fogAfter<fogWet);
fog.seek(1);assert.equal(fog.seek(8),fogAfter);
console.log({merges:first.merges,trails:first.trails.length,
  xWindDelta:windy.drops[0].x-calm.drops[0].x,
  film:first.film,evaporated:first.evaporated,reclaimed:first.reclaimed,balance:balance(first),fogBefore,fogEarly,fogWet,fogAfter});
const directHits=createLensWater({initial:[],impactAt:()=>30,windAt:()=>-6});
const fresh=directHits.seek(.45);
assert(fresh.drops.some(d=>d.y>.05&&d.y<.95));
assert(Math.abs(balance(fresh))<1e-12);
directHits.seek(0);
assert.deepEqual(directHits.seek(.45),fresh);

const {createLensTracker}=require('./rain-lens-water.js');
const tracker=createLensTracker({aspect:2,distance:.1,weather:{NEAR:1},
  camera:{eye:[0,0,0],fwd:[0,0,1],right:[-1,0,0],up:[0,1,0],tanH:1},
  precipitation:{stepHz:120,diameters:[2],param:[0]}});
const hit=tracker.intersect([0,0,.2],[.1,.1,0]);
assert.deepEqual(hit,{x:.75,y:.75,f:.5});
assert.equal(tracker.intersect([0,0,0],[0,0,.2]),null);
assert.equal(tracker.intersect([1,0,.2],[1,0,0]),null);

// A fast oblique impact makes a fan. It must split the original sphere.
const splash=createLensWater({initial:[],births:false,contacts:i=>i===1?
  [{x:.6,y:.7,r:.02,vx:.07,vy:-.11,diameter:4,normal:6}]:[]});
const fan=splash.seek(1/60);
assert(fan.drops.length>1);
assert(Math.abs(fan.live-.02**3)<1e-16);
assert(Math.abs(balance(splash.seek(4)))<1e-16);
assert.deepEqual(splash.seek(1/60),fan);
