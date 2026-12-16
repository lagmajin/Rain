'use strict';
// Replay the same shot in random order, checking geometry and alpha before
// Canvas can silently discard non-finite values.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const root=path.resolve(__dirname,'..');
const sandbox=vm.createContext({});
for(const file of ['tracking','rain','atmosphere','surface','contact']){
  vm.runInContext(fs.readFileSync(path.join(root,file+'.js'),'utf8'),sandbox);
}
let seed=8976;
function random(){
  seed=(Math.imul(seed,1664525)+1013904223)>>>0;
  return seed/4294967296;
}
const cloud=Array.from({length:9500},()=>Array.from({length:6},random));
const profile=JSON.parse(fs.readFileSync(path.join(root,'alpine-rain.json')));
const shape=profile.foreground[0];
function draw(weather,subject=shape){
  let depth=0;
  const commands=[];
  const ctx={
    canvas:{width:1920,height:1080},
    save(){depth++},restore(){depth--},
    set globalAlpha(a){assert.ok(a>=0&&a<=1);commands.push(a)}
  };
  for(const name of ['translate','rotate','beginPath','moveTo','lineTo','ellipse','stroke','fill','closePath']){
    ctx[name]=(...args)=>{
      assert.ok(args.every(Number.isFinite));
      commands.push(name,...args);
    };
  }
  const vertices=sandbox.moveOutline(subject.points,sandbox.maskPose(subject.keys,weather.t),1920,1080);
  sandbox.precipitationContact(ctx,subject,vertices,weather);
  sandbox.roofRunoff(ctx,subject,weather);
  assert.equal(depth,0);
  return commands;
}
const count=Number(process.argv[2]||100);
for(let n=0;n<count;n++){
  const settings=profile.settings.slice();
  settings[1]=Math.round(200*random()-100);
  settings[2]=Math.round(200*random()+1);
  const weather={t:random()*10,snow:n%2===0,settings,cloud,blend:random(),coherence:random()};
  const upright={...shape,points:[[.2,.3],[.8,.3],[.8,.7],[.2,.7]],keys:[[0,0,0,1,90]]};
  assert.equal(draw(weather,upright).includes('fill'),false);
  const tilted={...shape,runoff:100,keys:[[0,0,0,1,13],[10,.2,.1,1.1,-10]]};
  const moving=draw(weather,tilted);
  assert.deepEqual(draw(weather,tilted),moving);
  if(weather.snow)assert.ok(moving.includes('rotate')&&moving.includes('fill'));
  const a=draw(weather);
  draw({...weather,t:0});
  assert.deepEqual(draw(weather),a);
  assert.equal(draw(weather,{...shape,contact:0}).length,0);
  assert.equal(draw(weather,{...shape,points:[[.3,.3],[.3,.4],[.3,.6]]}).length,0);
  if(weather.snow)assert.ok(a.includes('fill'));
}
console.log(count,'contact frames passed');
