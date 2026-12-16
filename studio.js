'use strict';
const $=s=>document.querySelector(s), canvas=$('canvas'), ctx=canvas.getContext('2d');
const video=document.createElement('video'), scenery=document.createElement('canvas');
video.playsInline=true;
let seed=73;
function random(){
  seed=seed*16807%2147483647;
  return seed/2147483647;
}
// Cache a layered landscape for the built-in clip.
scenery.width=1280; scenery.height=720;
const g=scenery.getContext('2d');
const sky=g.createLinearGradient(0,0,0,720);
sky.addColorStop(0,'#405971');sky.addColorStop(.52,'#c8d7d5');sky.addColorStop(1,'#759399');
g.fillStyle=sky;g.fillRect(0,0,1280,720);
for(let layer=0;layer<7;layer++){
  g.fillStyle=['#879da9','#728c9b','#5f7786','#465f70','#304857','#1b3341','#0e222d'][layer];
  let noise=0;
  for(let x=0;x<1280;x++){
    noise=noise*.99+random()*4-2;
    const y=238+layer*72+80*Math.sin(x/220+layer*2)+24*Math.cos(x/68+layer)+noise;
    g.fillRect(x,y,1,720);
    const h=random()**3*layer**2*4;
    for(let j=0;j<h;j+=2){
      const r=(random()+.45)*j*.14;
      g.fillRect(x-r,y-h+j,2*r,3);
    }
  }
}
const particles=Array.from({length:5000},()=>Array.from({length:5},random));
const optics=makeOptics();
const cloud=Array.from({length:9500},()=>Array.from({length:6},random));
const realism=$('#realism');
$('#physics').onchange=()=>{if($('#physics').checked && +realism.value===0){realism.value=100;$('#level').value='100%'}draw()};
realism.oninput=()=>{$('#level').value=realism.value+'%';draw()};
let useBridge=false;
let snow=false, original=false, running=false, pos=0, from=0, to=10, lengthSec=10, last=0, recorder;
const controls=[['密度',0,100],['風速',-100,100],['落下速度',10,200],['粒の大きさ',10,200],['不透明度',0,100],['被写界深度のぼけ',0,100],['霞',0,100],['地平線 ％（100で地面なし）',10,100],['露光時間 ms',.1,40],['風の乱れ',0,150],['レンズの水滴',0,100],['ピント位置 m',.5,20]];
const sliders=controls.map(([title,min,max],index)=>{
  const label=document.createElement('label');
  label.innerHTML='<span class="row">'+title+'<output></output></span><input type="range" min="'+min+'" max="'+max+'">';
  $(index>=8?'#opticalControls':'#controls').append(label);
  const input=label.querySelector('input');
  if(index===8||index===11)input.step='.1';
  input.oninput=()=>{label.querySelector('output').value=input.value;draw()};
  return input;
});
let eyeMode=false;
function opticalVisibility(){
  $('#snowLens').hidden=!snow;
  for(const i of [8,9,10,11]){
    const hidden=snow?(i===9||i===10):(eyeMode&&i!==9);
    sliders[i].parentNode.style.display=hidden?'none':'block';
  }
}
function selectView(eye){
  eyeMode=eye;
  $('#lensPresets').style.display=eye?'none':'flex';
  $('#eye').classList.toggle('active',eye);
  $('#camera').classList.toggle('active',!eye);
  $('#viewHint').textContent=eye?'背景の明暗と粒の動きに応じて残像を調整':'短い露光で粒を、長い露光で雨筋を強調';
  opticalVisibility();
  draw();
}
$('#eye').onclick=()=>selectView(true);
$('#camera').onclick=()=>selectView(false);
function setShutter(ms){
  sliders[8].value=ms;
  sliders[8].oninput();
}
$('#freeze').onclick=()=>setShutter(.2);
$('#trail').onclick=()=>setShutter(16);
const coherence=$('#coherence');
function setCoherence(value){
  coherence.value=value;
  $('#coherenceValue').value=coherence.value+'%';
}
coherence.oninput=()=>{setCoherence(coherence.value);draw()};
const variation=$('#variation');
variation.oninput=()=>{$('#variationValue').value=variation.value+'%';draw()};
function preset(isSnow){
  $('#dry').checked=false;
  $('#baseWeather').hidden=false;
  snow=isSnow;
  opticalVisibility();
  setCoherence(0);
  $('#runoffRow').style.display=snow?'none':'block';
  $('#wetGround').style.display=snow?'none':'block';
  $('#snowGround').hidden=!snow;
  $('#snowGround').style.display=snow?'block':'none';
  if(snow){
    cover.value=useBridge?68:0;
    $('#coverValue').value=cover.value+'%';
  }
  $('#rainView').hidden=snow;
  $('#variationRow').style.display=snow?'none':'block';
  const defaults=snow?[49,12,92,88,92,62,26,100,16]:[68,-36,112,98,68,32,18,100,16];
  defaults.push(85,0,4.8);
  if(useBridge)defaults[7]=33;
  sliders.forEach((s,i)=>s.value=defaults[i]);
  sliders.forEach(s=>s.parentNode.querySelector('output').value=s.value);
  draw();
}
// Preserve the user's ground plane while changing the rain and camera.
function rainPreset(values,groups,sharedWind=0){
  setCoherence(sharedWind);
  const ground=sliders[7].value;
  sliders.forEach((s,i)=>{
    s.value=i===7?ground:values[i];
    s.parentNode.querySelector('output').value=s.value;
  });
  variation.value=groups;
  $('#variationValue').value=groups+'%';
  realism.value=100;
  $('#level').value='100%';
  selectView(false);
}
$('#steady').onclick=()=>rainPreset([82,-13,107,96,76,15,12,null,20,22,0,6],45);
$('#squall').onclick=()=>rainPreset([89,-64,141,54,95,0,38,null,26,150,0,4],97);
$('#front').onclick=()=>rainPreset([86,-65,109,75,84,26,26,null,13,107,0,5],68,87);
const wrap=x=>x-Math.floor(x);
// Soft optical discs for out-of-focus flakes. Reuse across frames.
const discs=Array.from({length:8},(_,i)=>{
  const tile=document.createElement('canvas');
  tile.width=tile.height=64;
  const pen=tile.getContext('2d'), glow=pen.createRadialGradient(32,32,0,32,32,32);
  glow.addColorStop(0,'white');
  glow.addColorStop(.32+i*.065,'#eff7ffcf');
  glow.addColorStop(1,'#e3f2ff00');
  pen.fillStyle=glow;pen.fillRect(0,0,64,64);
  return tile;
});
function lightning(w,h,t,horizon,glowOnly=false,pen=ctx){
  const cloudy=$('#phenomenon').value==='clouds'&&+$('#fxGain').value>0;
  const {event,age,light,fraction}=stormEvent(t,cloudy?+$('#fxX').value*.01:.73);
  if(!light)return;
  const x=w*fraction;
  pen.save();
  pen.globalCompositeOperation='screen';
  const glow=pen.createRadialGradient(x,0,0,x,0,w*.85);
  glow.addColorStop(0,'#e5eaff');glow.addColorStop(1,'#586db4');
  pen.globalAlpha=.68*light;pen.fillStyle=glow;pen.fillRect(0,0,w,h);
  if(glowOnly){pen.restore();return}
  let k=event*53+1;
  function fork(x,y,len,drift,depth){
    pen.moveTo(x,y);
    for(let i=0;i<38;i++){
      const [a,b,c]=particles[k++%5000];
      x+=(a-.5+drift)*len*.11;y+=len/38;
      pen.lineTo(x,y);
      if(depth&&b<.13&&i<29){
        fork(x,y,len*.22,c-.5,depth-1);pen.moveTo(x,y);
      }
    }
  }
  const start=cloudy?Math.min(.16,horizon*.4):0;
  pen.beginPath();fork(x,h*start,h*(horizon-start),.06,2);
  pen.globalAlpha=Math.exp(-age*8);
  pen.strokeStyle='#ecfaff';pen.shadowColor='#9cbfff';
  pen.shadowBlur=h*.018;pen.lineWidth=h*.002;pen.stroke();
  pen.restore();
}
function splashes(w,h,t,horizon,count,alpha){
  ctx.strokeStyle='#dbedff';
  for(let i=0;i<count*5;i++){
    const [a,b,c]=particles[i];
    const clock=t*(2+c)+a, phase=wrap(clock);
    if(phase>.55)continue;
    const [u,v]=particles[(i+Math.floor(clock)*341)%5000];
    const x=w*u,y=h*(horizon+(1-horizon)*v);
    const r=h/720*(.25+v)*(.5+b), p=phase/.55;
    ctx.globalAlpha=alpha*(1-p)*.57;
    ctx.lineWidth=Math.max(.4,r*.7);
    ctx.beginPath();
    ctx.ellipse(x,y,9*r*p,1.8*r*p,0,0,Math.PI*2);
    for(let j=-1;j<=1;j++){
      const dx=j*p*r*6, dy=-r*24*p*(1-p)*(1-.4*Math.abs(j));
      ctx.moveTo(x+dx,y+dy);ctx.lineTo(x+dx+.4,y+dy+r*1.5);
    }
    ctx.stroke();
  }
}
const foreground=foregroundEditor(canvas,draw,()=>{stop();compare(false)});
const reflectRoad=makeRoad();
const wet=$('#wet'),cover=$('#cover'),roadWidth=$('#roadWidth');
function roadSettings(){
  $('#coverValue').value=cover.value+'%';
  $('#wetValue').value=wet.value+'%';
  $('#widthValue').value=roadWidth.value==='200'?'全面':roadWidth.value+'%';
  draw();
}
cover.oninput=wet.oninput=roadWidth.oninput=roadSettings;
let lastPrecipitation;
function showPrecipitation(){
  const density=+sliders[0].value;
  const wind=Math.abs(+sliders[1].value);
  const active=$('#dry').checked?'':snow?(wind>=65&&density>=80?'whiteout':'snow'):
    (density>=95&&+sliders[2].value>=120?'heavy':'rain');
  if(lastPrecipitation===active)return;
  for(const kind of ['rain','snow','heavy','whiteout']){
    const control=$('#'+kind);
    control.classList.toggle('active',active===kind);
    control.setAttribute('aria-pressed',String(active===kind));
  }
  lastPrecipitation=active;
}
function draw(){
  showPrecipitation();
  const w=canvas.width,h=canvas.height,t=pos;
  ctx.globalAlpha=1;
  ctx.drawImage(video.readyState>=2?video:scenery,0,0,w,h);
  if(original)return;
  const dry=$('#dry').checked;
  const fx=$('#phenomenon').value;
  const strength=+$('#fxGain').value/100,center=+$('#fxX').value/100;
  const attached=fx==='ice'&&$('#attachedIce').checked;
  const pendants=attached?{strength,center,wind:+sliders[1].value}:null;
  const mixed=fx==='hail'||fx==='sleet';
  const iceOptions=mixed?{hail:fx==='hail',gain:strength,center,temperature:+$('#temperature').value,
    elasticity:$('#bounce').value*.01,wind:sliders[1].value*.036,
    shutter:eyeMode&&!dry&&!snow?9:+sliders[8].value,ground:+sliders[7].value}:null;
  const skyLayer=['arc','clouds','slide','cyclone','dust'].includes(fx)&&strength>0;
  if(!dry||mixed||skyLayer||attached)foreground.capture();
  if(skyLayer)weatherLayer(ctx,fx,t,strength,center);
  if(dry){
    if($('#bolt').checked)lightning(w,h,t,.72);
    if(mixed||skyLayer||attached)foreground.composite(ctx,(near,far)=>{if(mixed)mixedWeather(ctx,t,iceOptions,near,far)},
      {t,pendants,dry:true,fogAlpha:0,fog:'#000',bolt:$('#bolt').checked,horizon:.72});
    if(!attached&&['ice','frost'].includes(fx))weatherLayer(ctx,fx,t,strength,center);
    foreground.guide(ctx);return;
  }
  const settings=sliders.map(s=>+s.value);
  if(eyeMode&&!snow){settings[8]=9;settings[10]=0;settings[11]=5}
  const [density,wind,speed,size,opacity,blur,mist,ground,shutter]=settings;
  const blend=realism.value/100;
  const clumps=snow?0:variation.value/100;
  const horizon=ground/100;
  const surfaceWet=wet.value*.01, widthPercent=+roadWidth.value;
  $('#groundHint').hidden=ground<100;
  reflectRoad(ctx,t,horizon,widthPercent,snow?cover.value*.01:surfaceWet,snow);
  const fog=ctx.createLinearGradient(0,0,0,h);
  fog.addColorStop(0,'#aec2d6aa');fog.addColorStop(horizon,'#c4d5e7');fog.addColorStop(1,'#a4bed733');
  const fogAlpha=mist/100*(1-.34*blend);
  ctx.globalAlpha=fogAlpha;ctx.fillStyle=fog;ctx.fillRect(0,0,w,h);
  if($('#bolt').checked)lightning(w,h,t,horizon);
  const scale=h/720;
  ctx.lineCap='round';ctx.strokeStyle='#e2f2ff';
  for(let i=0;i<density*50 && blend<1;i++){
    const [a,b,c,d,e]=particles[i], z=.26+2.3*c**5;
    const vy=z*(.68+.61*d)*speed*(snow?.86:9);
    const phase=e*33, angle=t*(1.1+d)+phase;
    const gust=wind*2.2*(t+.19*Math.sin(t*1.7+c)+.05*Math.sin(t*3.2));
    const dx=z*(gust+(snow?29:2)*Math.sin(angle)+(snow?12:1)*Math.sin(t*3+phase));
    const x=wrap(a+dx*scale/(w+160*scale))*(w+160*scale)-80*scale;
    const y=wrap(b+(vy*t+(snow?6*z*Math.cos(angle):0))/900)*(h+180*scale)-90*scale;
    // Perspective projection onto an optional horizontal ground plane.
    if(ground<100 && y>h*(horizon+z*.91))continue;
    const r=scale*size*.01*z*(.55+e), defocus=blur*.045*Math.max(0,z-1);
    ctx.globalAlpha=(1-blend)*opacity*.01*(.23+.30*z)/(1+defocus*.57);
    if(snow){
      const radius=r*(1.65+defocus*.51), flutter=.8+.20*Math.sin(3*angle);
      ctx.setTransform(Math.cos(angle),Math.sin(angle),-Math.sin(angle),Math.cos(angle),x,y);
      ctx.drawImage(discs[Math.min(7,Math.floor(defocus*2))],-radius,-radius*flutter,2*radius,2*radius*flutter);
      ctx.resetTransform();
    }else{
      const exposure=shutter/1000*scale;
      const vx=z*wind*2.2*(1+.323*Math.cos(t*1.7+c)+.16*Math.cos(t*3.2));
      const width=Math.max(.38,r*(.48+defocus*.19));
      ctx.globalAlpha*=(.5+.46*e)/(1+.25*defocus);
      const sx=vx*exposure,sy=vy*exposure;
      ctx.lineWidth=width;
      ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(x+sx,y+sy);ctx.stroke();
      if(width>1){
        ctx.globalAlpha*=.38;
        ctx.lineWidth=width*1.9;
        ctx.beginPath();ctx.moveTo(x+sx*.15,y+sy*.15);ctx.lineTo(x+sx*.85,y+sy*.85);ctx.stroke();
      }
    }
  }
  if(!snow&&ground<100&&speed>0)splashes(w,h,t,horizon,density,(1-blend)*opacity/100);
  const particlesVisible=blend>0 || clumps;
  const light=!snow && particlesVisible?sampleLight(ctx,optics):null;
  foreground.composite(ctx,(near,far)=>{
    if(particlesVisible)atmosphere(ctx,t,snow,settings,blend,optics,cloud,clumps,
      eyeMode,widthPercent,surfaceWet,coherence.value*.01,near,far,light,$('#physics').checked);
    if(mixed)mixedWeather(ctx,t,iceOptions,near,far);
  },{t,pendants,settings,snow,cloud,blend,physics:$('#physics').checked,coherence:coherence.value*.01,fogAlpha,fog,horizon,bolt:$('#bolt').checked});
  if(!attached&&['ice','frost'].includes(fx))weatherLayer(ctx,fx,t,strength,center);
  if(!snow)wetLens(ctx,t,optics,cloud,settings[10]*.01,wind);
  foreground.guide(ctx);
}
const stamp=n=>Math.floor(n/60)+':'+(n%60).toFixed(2).padStart(5,'0');
function refresh(){
  $('#seek').max=lengthSec;$('#seek').value=pos;
  $('time').textContent=stamp(pos);
  $('#duration').value='/ '+stamp(lengthSec);
  $('#range').textContent=stamp(from)+' – '+stamp(to);
  $('#info').textContent=canvas.width+' × '+canvas.height;
  $('#play').textContent=running?'Ⅱ 停止':'▶ 再生';
  draw();
}
function seek(n){
  pos=n;
  if(video.src)video.currentTime=frameTime(n,video.duration);
  refresh();
}
let frame,trackingActive=false;
function stop(){
  cancelAnimationFrame(frame);
  running=false;video.pause();
  if(recorder?.state==='recording')recorder.stop();
  refresh();
}
function tick(now){
  if(!running)return;
  pos=video.src?video.currentTime:pos+(now-last)/1000;
  last=now;
  if(pos>=to||video.ended){pos=to;stop();return}
  refresh();frame=requestAnimationFrame(tick);
}
async function play(){
  if(pos>=to-.001||pos<from)seek(from);
  if(video.src)await video.play();
  running=true;last=performance.now();frame=requestAnimationFrame(tick);
}
$('#play').onclick=()=>running?stop():play();
$('#seek').oninput=e=>{stop();seek(+e.target.value)};
$('#start').onclick=()=>{if(pos<to)from=pos;refresh()};
$('#end').onclick=()=>{if(pos>from)to=pos;refresh()};
$('#all').onclick=()=>{from=0;to=lengthSec;refresh()};
$('#rain').onclick=()=>preset(false);
$('#snow').onclick=()=>preset(true);
$('#reset').onclick=()=>{setLayer();$('#bolt').checked=false;if(!snow){variation.value=55;variation.oninput()}preset(snow)};
function compare(value){
  original=value;$('#compare').textContent=value?'効果に戻る':'原画を見る';draw();
}
$('#compare').onclick=()=>compare(!original);
video.onseeked=()=>{if(!trackingActive)draw()};
video.onloadeddata=()=>{
  canvas.width=video.videoWidth;canvas.height=video.videoHeight;
  lengthSec=to=video.duration;pos=from=0;
  // Some Chromium decoders have metadata but no drawable surface at time 0.
  // Seek inside the first frame before the first render and tracking pass.
  video.currentTime=Math.min(.001,lengthSec/2);
  refresh();
};
video.onerror=()=>{stop();$('#msg').textContent='この動画を再生できません。形式を確認してください。'};
let mediaRequest=0;
function switchSource(src,label){
  stop();
  if(video.src.startsWith('blob:'))URL.revokeObjectURL(video.src);
  foreground.load([]);
  useBridge=false;
  $('#scene').textContent='橋の写真で試す';
  cover.value=0;wet.value=0;roadWidth.value=200;
  sliders[7].value=100;
  sliders[7].oninput();
  syncLayer();
  roadSettings();
  $('#name').textContent=label;$('#msg').textContent='';
  video.src=src;
}
$('#file').onchange=e=>{
  const f=e.target.files[0];if(!f)return;
  mediaRequest++;
  switchSource(URL.createObjectURL(f),f.name);
  e.target.value='';
};
$('#cabin').onclick=()=>openGondola(false);
$('#swing').onclick=()=>openGondola(true);
$('#crossing').onclick=()=>openGondola(true,true);
async function openGondola(swing,crossing=false){
  const name=crossing?'crossing':swing?'swing':'alpine';
  const request=++mediaRequest;
  stop();lock(true);
  try{
    // Static development servers may not support byte-range seeks. A local
    // blob keeps sample tracking identical to the user's file-import path.
    const [response,media]=await Promise.all([
      fetch(name+(snow?'-snow.json':'-rain.json')),fetch('samples/'+name+'.mp4')
    ]);
    if(!media.ok)throw new Error('サンプル動画を開けませんでした。');
    if(!response.ok)throw new Error('設定を開けませんでした。');
    const data=await response.json();
    if(mediaRequest!==request)return;
    switchSource(URL.createObjectURL(await media.blob()),crossing?'ゴンドラ ／ すれ違い':swing?'ゴンドラ ／ 回転追従':'ゴンドラ ／ 追従サンプル');
    await new Promise((resolve,reject)=>{
      const timeout=setTimeout(failed,20000);
      function cleanup(){
        clearTimeout(timeout);
        video.removeEventListener('loadeddata',ready);
        video.removeEventListener('error',failed);
      }
      function ready(){cleanup();resolve()}
      function failed(){cleanup();reject(new Error('サンプル動画を開けませんでした。'))}
      video.addEventListener('loadeddata',ready);
      video.addEventListener('error',failed);
    });
    if(mediaRequest!==request)return;
    applyWeatherProfile(data);
    $('#rotateTrack').checked=swing;
    $('#excludeNear').checked=true;
    $('#maskPanel').open=true;
    $('#msg').textContent=crossing?'奥の赤い車体を選択中です。「輪郭を表示」で手前に隠れる部分を紫の破線で確認できます。':'追従設定を読み込みました。「輪郭を表示」で動きを確認できます。';
  }catch(error){$('#msg').textContent=error.message}
  finally{lock(false)}
};
let audio, destination;
function lock(value){
  document.querySelectorAll('button,input,select').forEach(el=>el.disabled=value);
}
$('#save').onclick=async()=>{
  foreground.cancel();$('#guide').checked=false;stop();lock(true);compare(false);
  const msg=$('#msg');
  msg.textContent='書き出し中です。タブを開いたままにしてください。';
  try{
    if(video.src){
      if(!audio){
        audio=new AudioContext();
        const source=audio.createMediaElementSource(video);
        destination=audio.createMediaStreamDestination();
        source.connect(destination);source.connect(audio.destination);
      }
      await audio.resume();
      seek(from);
      if(video.seeking)await new Promise(resolve=>video.addEventListener('seeked',resolve,{once:true}));
    }else seek(from);
    const stream=canvas.captureStream(30);
    if(destination)stream.addTrack(destination.stream.getAudioTracks()[0]);
    recorder=new MediaRecorder(stream,{mimeType:'video/webm',videoBitsPerSecond:16000000});
    const chunks=[];
    recorder.ondataavailable=e=>chunks.push(e.data);
    recorder.onstop=()=>{
      stream.getVideoTracks()[0].stop();
      const link=document.createElement('a');
      link.href=URL.createObjectURL(new Blob(chunks,{type:'video/webm'}));
      link.download=(snow?'Snow':'Rain')+'.webm';link.click();
      setTimeout(()=>URL.revokeObjectURL(link.href),60000);
      lock(false);msg.textContent='書き出し完了';
    };
    recorder.start();draw();await play();
  }catch(error){
    stop();lock(false);msg.textContent='書き出し失敗 '+error.message;
  }
};
$('#bolt').onchange=draw;
for(const [name,index] of [['mixedWind',1],['mixedShutter',8],['mixedGround',7]]){
  const control=$('#'+name);
  control.oninput=()=>{
    sliders[index].value=control.value;
    syncLayer();sliders[index].oninput();
  };
}
for(const id of ['dry','phenomenon','fxGain','fxX','temperature','bounce','sunHeight','attachedIce','slope','releaseHeight'])$('#'+id).oninput=()=>{syncLayer();draw()};
$('#heavy').onclick=()=>{preset(false);rainPreset([98,-46,139,123,93,24,41,null,15,136,36,5],96,72)};
$('#whiteout').onclick=()=>{
  preset(true);
  [96,-88,145,83,90,58,75,+sliders[7].value,21,145,0,4].forEach((v,i)=>{
    sliders[i].value=v;sliders[i].parentNode.querySelector('output').value=v;
  });
  realism.value=100;$('#level').value='100%';draw();
};
preset(false);selectView(false);refresh();
document.querySelectorAll('[data-clip]').forEach(button=>{
  button.onclick=()=>{
    const player=$('#example');
    const clip=button.dataset.clip;
    const files={steady:'steady-v2',squall:'squall-v2',glass:'lens-v2',rain:'real-rain',groups:'rain-groups',snow:'real-snow',storm:'final-storm'};
    player.src='samples/'+(files[clip]||clip)+'.mp4';
    player.hidden=false;
    player.play();
  };
});

const mountains=document.createElement('canvas');
mountains.width=1280;mountains.height=720;
mountains.getContext('2d').drawImage(scenery,0,0);
const bridge=new Image();
bridge.src='samples/bridge.jpg';
async function openLandscape(bridgeView,winter=false){
  const request=++mediaRequest;
  stop();lock(true);
  try{
    if(bridgeView)await bridge.decode();
    let profile;
    if(winter){
      const response=await fetch('bridge-snow.json');
      if(!response.ok)throw new Error('雪の設定を開けませんでした。');
      profile=await response.json();
    }
    if(request!==mediaRequest)return;
    if(video.src){
      const src=video.src;
      video.removeAttribute('src');video.load();
      if(src.startsWith('blob:'))URL.revokeObjectURL(src);
      canvas.width=scenery.width;canvas.height=scenery.height;
    }
    pos=from=0;lengthSec=to=10;
    $('#msg').textContent='';
    foreground.load([]);
    setLandscape(bridgeView);
    if(profile)applyWeatherProfile(profile);
    compare(false);
    refresh();
  }catch(error){$('#msg').textContent=error.message}
  finally{lock(false)}
}
$('#scene').onclick=()=>openLandscape(!useBridge);
$('#winter').onclick=()=>openLandscape(true,true);
function setLandscape(bridgeView){
  useBridge=bridgeView;
  if(useBridge){
    g.filter='saturate(29%) brightness(72%) contrast(115%)';
    g.drawImage(bridge,0,328,1024,576,0,0,1280,720);
    g.filter='none';
    g.fillStyle='#102c5070';g.fillRect(0,0,1280,720);
  }else g.drawImage(mountains,0,0);
  $('#scene').textContent=useBridge?'山脈に戻す':'橋の写真で試す';
  $('#name').textContent=useBridge?'サンプル風景　／　湖上の橋':'サンプル風景　／　霧の山脈';
  cover.value=wet.value=useBridge?68:0;
  roadWidth.value=useBridge?94:200;
  sliders[7].value=useBridge?33:100;
  roadSettings();
  sliders[7].oninput();
  syncLayer();
};
