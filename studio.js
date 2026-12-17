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
let useBridge=false, sceneVersion=0, flashLight=0;
let snow=false, original=false, running=false, pos=0, from=0, to=10, lengthSec=10, last=0, recorder;
let fx='', strength=0, center=0, stormTone=0;
const controls=[['密度',0,100],['風速',-100,100],['落下速度',10,200],['粒の大きさ',10,200],['不透明度',0,100],['被写界深度のぼけ',0,100],['霞',0,100],['地平線 ％（100で地面なし）',10,100],['露光時間 ms',.1,40],['風の乱れ',0,150],['レンズの水滴',0,100],['ピント位置 m',.5,20]];
const sliders=controls.map(([title,min,max],index)=>{
  const label=document.createElement('label');
  label.innerHTML='<span class="row">'+title+'<output></output></span><input type="range" min="'+min+'" max="'+max+'">';
  $(index>=8?'#opticalControls':'#controls').append(label);
  const input=label.querySelector('input');
  if(index===8||index===11)input.step='.1';
  input.oninput=()=>{label.querySelector('output').value=input.value;markPreset(null);draw()};
  return input;
});
let chosenPreset=null;
function markPreset(id){
  if(chosenPreset)chosenPreset.classList.remove('active');
  chosenPreset=id?$('#'+id):null;
  if(chosenPreset)chosenPreset.classList.add('active');
}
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
$('#droplets').onclick=()=>{sliders[10].value=55;sliders[10].oninput()};
const shake=$('#shake'), shakeBuffer=document.createElement('canvas');
shake.oninput=()=>{$('#shakeValue').value=shake.value+'%';draw()};
const coherence=$('#coherence');
function setCoherence(value){
  coherence.value=value;
  $('#coherenceValue').value=coherence.value+'%';
}
coherence.oninput=()=>{setCoherence(coherence.value);draw()};
const variation=$('#variation');
variation.oninput=()=>{$('#variationValue').value=variation.value+'%';draw()};
function preset(isSnow){
  markPreset(null);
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
function rainPreset(values,groups,sharedWind=0,style=null){
  markPreset(style);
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
$('#steady').onclick=()=>rainPreset([82,-13,107,96,76,15,12,null,20,22,0,6],45,0,'steady');
$('#squall').onclick=()=>rainPreset([89,-64,141,54,95,0,38,null,26,150,0,4],97,0,'squall');
$('#front').onclick=()=>rainPreset([86,-65,109,75,84,26,26,null,13,107,0,5],68,87,'front');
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
function lightning(w,h,t,horizon,glowOnly=false,pen=ctx,wet=0,roadWidth=200){
  const cloudy=$('#phenomenon').value==='clouds'&&+$('#fxGain').value>0;
  const {event,age,light,fraction}=stormEvent(t,cloudy?+$('#fxX').value*.01:.73);
  if(!light)return;
  if(light>flashLight)flashLight=light;
  const flicker=1+.3*Math.exp(-age*9)*Math.sin(age*140);
  const x=w*fraction;
  pen.save();
  pen.globalCompositeOperation='screen';
  // Light falls off from the bolt into the sky. Keep the corners dark so the
  // flash reads as a bright source instead of a uniform pale veil.
  const glow=pen.createRadialGradient(x,0,0,x,0,w*.74);
  glow.addColorStop(0,'rgba(238,243,255,1)');
  glow.addColorStop(.26,'rgba(190,204,255,.78)');
  glow.addColorStop(.58,'rgba(110,130,212,.30)');
  glow.addColorStop(1,'rgba(56,72,138,0)');
  pen.globalAlpha=Math.min(1,.28*light*flicker);pen.fillStyle=glow;pen.fillRect(0,0,w,h);
  const core=pen.createRadialGradient(x,0,0,x,0,w*.27);
  core.addColorStop(0,'rgba(255,255,255,.95)');
  core.addColorStop(.35,'rgba(214,228,255,.55)');
  core.addColorStop(1,'rgba(140,166,246,0)');
  pen.globalAlpha=Math.min(1,.20*light*flicker);pen.fillStyle=core;pen.fillRect(0,0,w,h*.72);
  // The strike also lights the terrain, foliage and mist near the horizon.
  const groundGlow=pen.createRadialGradient(x,horizon*h,0,x,horizon*h,w*.65);
  groundGlow.addColorStop(0,'rgba(214,230,255,.9)');
  groundGlow.addColorStop(.35,'rgba(160,186,255,.42)');
  groundGlow.addColorStop(1,'rgba(90,116,200,0)');
  pen.globalAlpha=Math.min(1,.34*light*flicker);pen.fillStyle=groundGlow;pen.fillRect(0,0,w,h);
  // The flash also lights the suspended mist and rain volume.
  if(typeof mistBankStorm!=='undefined'&&mistBankStorm){
    pen.globalAlpha=Math.min(.28,light*flicker*.22);
    pen.drawImage(mistBankStorm,0,h*.08,w,h*.84);
  }
  if(glowOnly){pen.restore();return}
  let k=event*53+1;
  const rnd=()=>particles[k++%5000][0];
  const channels=[];
  // Channels fall mostly downward with jagged kinks. Each one can throw off
  // thinner, dimmer forks that leave its current point at an angle.
  function bolt(x0,y0,angle,length,width,depth,alpha){
    const steps=Math.max(4,Math.round(length/(h*.024)));
    const seg=length/steps,pts=[[x0,y0]];
    let px=x0,py=y0,a=angle;
    const forks=[];
    for(let i=0;i<steps;i++){
      a+=(rnd()-.5)*(depth?.62:.34);
      a*=.88;
      px+=Math.sin(a)*seg*(.65+rnd()*.7);
      py+=Math.cos(a)*seg*.82;
      pts.push([px,py]);
      if(depth&&i>2&&rnd()<(i<steps*.55?.17:.08)){
        forks.push([px,py,a+(rnd()<.5?-1:1)*(.4+rnd()*.55),
          length*(.2+rnd()*.32),width*(.4+rnd()*.3),alpha*(.5+rnd()*.25)]);
      }
    }
    channels.push({pts,width,alpha});
    for(const f of forks)bolt(f[0],f[1],f[2],f[3],f[4],depth-1,f[5]);
  }
  const start=cloudy?Math.min(.16,horizon*.4):0;
  bolt(x,h*start,(rnd()-.5)*.36,h*(horizon-start)-h*.02,h*.0034,3,1);
  // A real return stroke flickers as the channel re-ignites. The pulse is a
  // pure function of the flash age, so seeking reproduces it exactly.
  const fade=Math.exp(-age*8)*flicker;
  pen.lineCap='round';pen.lineJoin='round';
  // A bright pool of light where the main channel meets the ground.
  const tip=channels[0].pts[channels[0].pts.length-1],pool=w*.16;
  const strike=pen.createRadialGradient(tip[0],tip[1],0,tip[0],tip[1],pool);
  strike.addColorStop(0,'rgba(246,251,255,.92)');
  strike.addColorStop(.34,'rgba(170,196,255,.48)');
  strike.addColorStop(1,'rgba(90,116,200,0)');
  pen.globalAlpha=Math.min(1,fade*.52);pen.fillStyle=strike;
  pen.fillRect(tip[0]-pool,tip[1]-pool,pool*2,pool*2);
  // The wet road mirrors the discharge as a rippled vertical streak.
  if(wet>0&&horizon<1){
    const topY=horizon*h,bottomY=topY+(h-topY)*.92,cx=tip[0],steps=14;
    const bloom=pen.createLinearGradient(0,topY,0,bottomY);
    bloom.addColorStop(0,'rgba(216,232,255,.6)');
    bloom.addColorStop(.26,'rgba(168,192,250,.32)');
    bloom.addColorStop(.64,'rgba(122,150,222,.13)');
    bloom.addColorStop(1,'rgba(110,135,210,0)');
    pen.fillStyle=bloom;
    pen.beginPath();
    for(let i=0;i<=steps;i++){
      const f=i/steps,y=topY+(bottomY-topY)*f,edge=
        w*roadWidth*.005*f*.15+.5+(Math.sin(y*.09+t*6)*.014+Math.sin(y*.21-t*4)*.007)*w*f;
      pen.lineTo(cx+edge,y);
    }
    for(let i=steps;i>=0;i--){
      const f=i/steps,y=topY+(bottomY-topY)*f,edge=
        w*roadWidth*.005*f*.15+.5+(Math.sin(y*.09+t*6)*.014+Math.sin(y*.21-t*4)*.007)*w*f;
      pen.lineTo(cx-edge,y);
    }
    pen.closePath();
    pen.globalAlpha=Math.min(1,fade*.55*wet);
    pen.fill();
  }
  channels.sort((a,b)=>a.width-b.width);
  // Thin forks first, so the main channel stays on top. A wide blue halo sits
  // behind a narrow hot white core, like an overexposed discharge in air.
  pen.strokeStyle='#dcebff';pen.shadowColor='#7fa8ff';pen.shadowBlur=h*.028;
  for(const c of channels){
    pen.beginPath();
    pen.moveTo(c.pts[0][0],c.pts[0][1]);
    for(let i=1;i<c.pts.length;i++)pen.lineTo(c.pts[i][0],c.pts[i][1]);
    pen.globalAlpha=Math.min(1,fade*c.alpha*.28);
    pen.lineWidth=c.width*3.2;
    pen.stroke();
  }
  pen.strokeStyle='#f6fbff';pen.shadowColor='#cfe3ff';pen.shadowBlur=h*.009;
  for(const c of channels){
    pen.beginPath();
    pen.moveTo(c.pts[0][0],c.pts[0][1]);
    for(let i=1;i<c.pts.length;i++)pen.lineTo(c.pts[i][0],c.pts[i][1]);
    pen.globalAlpha=Math.min(1,fade*c.alpha);
    pen.lineWidth=c.width;
    pen.stroke();
  }
  pen.restore();
}
function splashes(w,h,t,horizon,count,alpha,wet=0){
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
    if(wet>0){
      // A wet surface answers with a second, slower ripple ring.
      const q=Math.max(0,(p-.18)/.82);
      if(q>0){
        ctx.globalAlpha=alpha*wet*(1-q)*.4;
        ctx.lineWidth=Math.max(.35,r*.5);
        ctx.beginPath();
        ctx.ellipse(x,y,13*r*q,2.4*r*q,0,0,Math.PI*2);
        ctx.stroke();
      }
    }
  }
}
// Raindrops striking the wet road open short-lived ripple rings that shrink
// with distance, so the road surface reads as water rather than a still mirror.
function roadRipples(w,h,t,horizon,widthPercent,density,wet,amount){
  if(horizon>=1||wet<=0||amount<=0||density<=0)return;
  const top=horizon*h, span=h-top, unit=h/720;
  ctx.save();
  ctx.strokeStyle='#dcefff';
  const count=Math.round(density*1.15);
  for(let i=0;i<count;i++){
    const [a,b,c]=particles[i];
    const period=.52+.86*c;
    const clock=t/period+a*7;
    const cycle=Math.floor(clock), phase=wrap(clock);
    if(phase>=.62)continue;
    const [u,v]=cloud[(i*173+cycle*977)%cloud.length];
    const z=Math.pow(.08+.92*v,1.7);
    const y=top+span*(.04+.96*z);
    const half=w*widthPercent*.005*(y-top)/span;
    const x=w*.5+(u*2-1)*half*.92;
    const r=unit*(1.4+z*7.5)*phase;
    const fade=1-phase/.62;
    ctx.globalAlpha=Math.min(1,amount*wet*fade*fade*(.45+.4*b));
    ctx.lineWidth=Math.max(.35,unit*(.55+z*.5));
    ctx.beginPath();
    ctx.ellipse(x,y,r,r*(.18+.26*z),0,0,Math.PI*2);
    ctx.stroke();
    if(phase<.26){
      const p=phase/.26;
      ctx.globalAlpha=Math.min(1,amount*wet*(1-p)*(.5+.35*b));
      ctx.fillStyle='#e6f4ff';
      ctx.beginPath();
      ctx.ellipse(x,y,r*.16*(1+p),r*(.1+.22*z)*p*.8,0,0,Math.PI*2);
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(x,y);
      ctx.lineTo(x,y-r*(.5+p*1.1));
      ctx.stroke();
    }
  }
  ctx.restore();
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
// Handheld camera sway driven by the same wind and gust strength as the rain.
// The zoom just covers the moved edges, so the frame never shows blank corners.
function applyShake(w,h,settings){
  const amount=+shake.value;
  if(amount<=0)return;
  const [density,wind,speed,size,opacity,blur,,,shutter,turbulence]=settings;
  const t=pos, str=amount*.01, air=wind*.036, gust=turbulence*.01;
  const power=str*(.5+Math.min(1.6,Math.abs(air)*.9)+.35*gust);
  const env=.62+.28*Math.sin(t*.83+1.1)+.14*Math.sin(t*1.9+.4);
  const dx=power*env*(.62*Math.sin(t*1.37)+.26*Math.sin(t*2.71+1.3)+.12*Math.sin(t*5.1+2.1))*w*.016;
  const dy=power*(.55*Math.sin(t*1.61+.7)+.25*Math.sin(t*3.3+2.2))*h*.012;
  const roll=power*(.7*Math.sin(t*1.13+2.4)+.3*Math.sin(t*2.3+.5))*.7*Math.PI/180;
  const zoom=1+Math.abs(dx)*2/w+Math.abs(dy)*2/h+Math.abs(roll)*1.2;
  if(shakeBuffer.width!==w||shakeBuffer.height!==h){shakeBuffer.width=w;shakeBuffer.height=h;}
  const buf=shakeBuffer.getContext('2d');
  buf.drawImage(canvas,0,0);
  ctx.save();
  ctx.globalAlpha=1;ctx.globalCompositeOperation='source-over';
  ctx.setTransform(1,0,0,1,0,0);
  ctx.translate(w/2+dx,h/2+dy);
  ctx.rotate(roll);
  ctx.scale(zoom,zoom);
  ctx.drawImage(shakeBuffer,-w/2,-h/2);
  ctx.restore();
}
// Filmic finish: soft highlight bloom, corner vignette and fine grain. All
// steps depend only on the frame time and pixels, so seeking reproduces them.
const bloomA=document.createElement('canvas'), bloomB=document.createElement('canvas'), bloomC=document.createElement('canvas'), bloomD=document.createElement('canvas'), gradeA=document.createElement('canvas');
let vignette=null, vignetteKey='';
const grainTile=(()=>{
  const tile=document.createElement('canvas');tile.width=tile.height=128;
  const pen=tile.getContext('2d'), img=pen.createImageData(128,128);
  let s=9187;
  for(let i=0;i<128*128;i++){
    s=s*16807%2147483647;
    const v=(s/2147483647-.5)*90;
    img.data[i*4]=img.data[i*4+1]=img.data[i*4+2]=128+v;
    img.data[i*4+3]=255;
  }
  pen.putImageData(img,0,0);
  return tile;
})();

function finishGrade(avg,hi,flash,tone){
  const exposure=avg<.35 ? avg/0.35
    : hi>=0.02 ? avg*0.75 : avg*1.02;
  const flashPull=flash>0.01 ? 1-.16*Math.min(1,flash) : 1;
  const adapted=exposure*flashPull;
  const flashBloom=flash>0.01 ? Math.min(1,flash)*0.5 : 0;
  const bloom=Math.min(1,hi*7)*0.4+flashBloom;
  const halation=flashBloom*0.9+(hi>0.02?Math.min(0.18,hi*18)*0.25:0);
  const toneExp={1:adapted*1.06,2:adapted*0.92,3:adapted*0.96,4:adapted*1.0,0:adapted}[tone]||adapted;
  const contrast={0:1.02,1:1.12,2:1.0,3:1.0,4:1.08}[tone]||1.02;
  const sat={0:1.0,1:1.0,2:0.92,3:0.94,4:0.96}[tone]||1.0;
  return {exposure:adapted,bloom,halation,toneExp,contrast,saturation:sat};
}

function finishBloomMask(luma,thresh){
  const a=luma<thresh?0:Math.min(1,(luma-thresh)/(1-thresh));
  return a;
}

function finishBloomMaskAll(luma){
  const dark=finishBloomMask(luma,.30);
  const mid=finishBloomMask(luma,.70);
  const hot=finishBloomMask(luma,.92);
  const full=finishBloomMask(luma,1.0);
  return {maskDark:dark,maskMid:mid,maskHot:hot,maskFull:full};
}

function applyFinish(w,h,t,flash=0){
  const bw=Math.max(64,Math.round(w/8)), bh=Math.max(36,Math.round(h/8));
  if(bloomA.width!==bw||bloomA.height!==bh){
    bloomA.width=bloomB.width=bloomC.width=bloomD.width=bw;
    bloomA.height=bloomB.height=bloomC.height=bloomD.height=bh;
  }
  const a=bloomA.getContext('2d'), b=bloomB.getContext('2d'), c=bloomC.getContext('2d'), d=bloomD.getContext('2d');
  a.globalCompositeOperation='source-over';a.clearRect(0,0,bw,bh);
  a.drawImage(canvas,0,0,bw,bh);
  // Measure the scene and grade it before the bloom is built.
  const small=a.getImageData(0,0,bw,bh), n=bw*bh;
  let sum=0,s2=0,hi=0;
  const src=small.data, dst=b.createImageData(bw,bh), out=dst.data;
  for(let i=0;i<src.length;i+=4){
    const r=src[i],g=src[i+1],bl=src[i+2];
    const l=(r*.2126+g*.7152+bl*.0722)/255;
    sum+=l;s2+=l*l;
    const m=Math.max(r,g,bl);
    if(m>hi)hi=m;
    // Keep only genuinely bright pixels in the bloom source.
    const all=finishBloomMaskAll(l);
      const wgt=mask*mask*(1+.35*all.maskHot);
    out[i]=src[i]*wgt;out[i+1]=src[i+1]*wgt;out[i+2]=src[i+2]*wgt;out[i+3]=255;
    // second threshold chain: dim pixels below .7 get a little lift so the bloom can
    // start to grow when the sky is only mid-grey.
    if(l<.7){ const m2=finishBloomMask(l,.7)*.25; out[i]=src[i]*m2;out[i+1]=src[i+1]*m2;out[i+2]=src[i+2]*m2;out[i+3]=255; }
    out[i]=r*wgt;out[i+1]=g*wgt;out[i+2]=bl*wgt;out[i+3]=255;
  }
  const avg=sum/n;
  const tone=fx==='clouds'&&strength>0?1:fx==='dust'&&strength>0?2:fx==='slide'&&strength>0?3:fx==='cyclone'&&strength>0?4:0;
  stormTone=tone;
  const g=finishGrade(avg,hi/255,flash,tone);
  b.putImageData(dst,0,0);
  // chain several bloom thresholds so dimmer light also feeds the bloom slowly
  b.globalCompositeOperation='source-over';
  c.globalCompositeOperation='source-over';c.clearRect(0,0,bw,bh);
  if('filter' in c)c.filter='blur('+Math.max(1,bw/64)+'px)';
  c.drawImage(bloomB,0,0);
  c.filter='none';
  // Halation: only the hottest highlights bleed a faint warm fringe, like film.
  d.globalCompositeOperation='source-over';d.clearRect(0,0,bw,bh);
  if('filter' in d)d.filter='blur('+Math.max(.6,bw/110)+'px)';
  d.drawImage(bloomB,0,0);
  d.filter='none';
  d.globalCompositeOperation='source-in';
  d.fillStyle='#ff895e';d.fillRect(0,0,bw,bh);
  d.globalCompositeOperation='source-over';
  ctx.save();
  ctx.setTransform(1,0,0,1,0,0);
  ctx.globalCompositeOperation='screen';
  ctx.globalAlpha=Math.min(.6,.1+g.bloom*1.1);
  ctx.drawImage(bloomC,0,0,w,h);
  ctx.globalAlpha=Math.min(.2,.03+g.halation*.12);
  ctx.drawImage(bloomD,0,0,w,h);
  ctx.globalCompositeOperation='source-over';
  // Brief exposure pullback during a lightning flash keeps highlights from
  // clipping while the scene itself stays bright.
  if(flash>.01){
    const pull=1-.25*Math.min(1,flash),v=Math.round(255*pull);
    ctx.save();ctx.globalCompositeOperation='multiply';ctx.globalAlpha=1;
    ctx.fillStyle=`rgb(${v},${v},${Math.min(255,v+4)})`;ctx.fillRect(0,0,w,h);ctx.restore();
  }
  // Per-scene film grade: exposure target, contrast and saturation.
  let bright=g.exposure>.01?g.toneExp/g.exposure:1;
  // Keep the average scene luminance near mid-grey.
  bright*=Math.max(.92,Math.min(1.1,1+(.5-avg)));
  // Flash highlight protection: do not lift the frame back up while the bolt is on.
  if(flash>.01)bright=1+(bright-1)*(1-Math.min(1,flash));
  const grade='brightness('+bright.toFixed(3)+') contrast('+g.contrast.toFixed(3)+') saturate('+g.saturation.toFixed(3)+')';
  if(tone||Math.abs(g.contrast-1)>.005||Math.abs(g.saturation-1)>.005){
    const gradeCtx=gradeA.getContext('2d');
    if(gradeA.width!==w||gradeA.height!==h){gradeA.width=w;gradeA.height=h}
    gradeCtx.globalCompositeOperation='copy';gradeCtx.drawImage(canvas,0,0);
    ctx.save();ctx.globalAlpha=1;ctx.filter=grade;ctx.drawImage(gradeA,0,0,w,h);ctx.restore();
  }
  const key=w+'x'+h;
  if(vignetteKey!==key){
    vignette=ctx.createRadialGradient(w/2,h*.48,Math.min(w,h)*.34,w/2,h*.48,Math.hypot(w,h)*.62);
    vignette.addColorStop(0,'rgba(0,0,0,0)');
    vignette.addColorStop(.62,'rgba(0,0,0,.05)');
    vignette.addColorStop(1,'rgba(8,12,18,.4)');
    vignetteKey=key;
  }
  ctx.globalAlpha=1;ctx.fillStyle=vignette;ctx.fillRect(0,0,w,h);
  ctx.globalCompositeOperation='overlay';
  ctx.globalAlpha=.11;
  const frame=Math.floor(t*24);
  ctx.translate((frame*37)%128-128,(frame*73)%128-128);
  ctx.fillStyle=ctx.createPattern(grainTile,'repeat');
  ctx.fillRect(-128,-128,w+256,h+256);
  ctx.restore();
}
function draw(){
  showPrecipitation();
  flashLight=0;
  const w=canvas.width,h=canvas.height,t=pos;
  ctx.globalAlpha=1;
  ctx.drawImage(video.readyState>=2?video:scenery,0,0,w,h);
  if(original)return;
  const dry=$('#dry').checked;
  fx=$('#phenomenon').value;
  strength=+$('#fxGain').value/100,center=+$('#fxX').value/100;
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
    applyShake(w,h,sliders.map(s=>+s.value));
    foreground.guide(ctx);historySchedule();return;
  }
  const settings=sliders.map(s=>+s.value);
  if(eyeMode&&!snow){settings[8]=9;settings[10]=0;settings[11]=5}
  const [density,wind,speed,size,opacity,blur,mist,ground,shutter]=settings;
  const blend=realism.value/100;
  const clumps=snow?0:variation.value/100;
  const horizon=ground/100;
  const surfaceWet=wet.value*.01, widthPercent=+roadWidth.value;
  $('#groundHint').hidden=ground<100;
  // The reflection source is constant while the landscape is still and no
  // sky layer moves over it, so the readback can be reused between frames.
  if($('#bolt').checked){
    const cloudy=$('#phenomenon').value==='clouds'&&+$('#fxGain').value>0;
    flashLight=stormEvent(t,cloudy?+$('#fxX').value*.01:.73).light;
  }
  const stormFog=fx==='clouds'&&strength>0,dustFog=fx==='dust'&&strength>0;
  const boltX=$('#bolt').checked?w*stormEvent(t,stormFog?center:.73).fraction:null;
  const reflectionKey=video.readyState>=2?'v'+video.currentTime:skyLayer?null:'s'+sceneVersion;
  reflectRoad(ctx,t,horizon,widthPercent,snow?cover.value*.01:surfaceWet,snow,reflectionKey,flashLight,boltX);
  if(!snow&&ground<100&&speed>0&&surfaceWet>0)
    roadRipples(w,h,t,horizon,widthPercent,density,surfaceWet,opacity*.01*blend);
  const fog=ctx.createLinearGradient(0,0,0,h);
  // Storm haze is slate blue and dust haze is warm; fair weather stays pale.
  if(stormFog){
    fog.addColorStop(0,'#8a98adc6');fog.addColorStop(horizon,'#9aa8b9');fog.addColorStop(1,'#7b8c9e52');
  }else if(dustFog){
    fog.addColorStop(0,'#c9b28fb0');fog.addColorStop(horizon,'#d3bc9a');fog.addColorStop(1,'#b1977354');
  }else{
    fog.addColorStop(0,'#aec2d6aa');fog.addColorStop(horizon,'#c4d5e7');fog.addColorStop(1,'#a4bed733');
  }
  const fogAlpha=mist/100*(1-.34*blend);
  ctx.globalAlpha=fogAlpha;ctx.fillStyle=fog;ctx.fillRect(0,0,w,h);
  mistHaze(ctx,w,h,t,fogAlpha,wind,stormFog?1:dustFog?2:0);
  aerialPerspective(ctx,w,h,horizon,fogAlpha,stormFog?1:dustFog?2:0);
  lightShafts(ctx,w,h,t,horizon,fogAlpha,wind,stormFog?1:dustFog?2:0,flashLight,boltX);
  if($('#bolt').checked)lightning(w,h,t,horizon,false,ctx,surfaceWet,widthPercent);
  // Sample the scene light before the drops are painted. Reading the canvas
  // back later would also wait for every rain tile already queued on the GPU.
  const particlesVisible=blend>0 || clumps;
  const light=!snow && particlesVisible?sampleLight(ctx,optics,video.readyState>=2?video:scenery,fogAlpha):null;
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
  if(snow)ctx.setTransform(1,0,0,1,0,0);
  if(!snow&&ground<100&&speed>0)splashes(w,h,t,horizon,density,(1-blend)*opacity/100,surfaceWet);
  foreground.composite(ctx,(near,far)=>{
    if(particlesVisible)atmosphere(ctx,t,snow,settings,blend,optics,cloud,clumps,
      eyeMode,widthPercent,surfaceWet,coherence.value*.01,near,far,light,$('#physics').checked,flashLight);
    if(mixed)mixedWeather(ctx,t,iceOptions,near,far);
  },{t,pendants,settings,snow,cloud,blend,physics:$('#physics').checked,coherence:coherence.value*.01,fogAlpha,fog,horizon,bolt:$('#bolt').checked});
  if(!attached&&['ice','frost'].includes(fx))weatherLayer(ctx,fx,t,strength,center);
  if(!snow)wetLens(ctx,t,optics,cloud,settings[10]*.01,wind);
  applyShake(w,h,settings);
  if($('#finish').checked && density>0)applyFinish(w,h,t,flashLight);
  foreground.guide(ctx);
  historySchedule();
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
document.addEventListener('keydown',e=>{
  if(e.defaultPrevented)return;
  if((e.ctrlKey||e.metaKey)&&!e.altKey&&/^[zy]$/i.test(e.key)){
    if(e.target.closest('input[type=text],textarea'))return;
    e.preventDefault();
    historyApply(e.key.toLowerCase()==='y'||e.shiftKey?1:-1);
    return;
  }
  if(e.ctrlKey||e.metaKey)return;
  if(e.target.closest('input,select,textarea,button,summary,video,a'))return;
  if($('#play').disabled)return;
  if(e.code==='Space'){e.preventDefault();running?stop():play()}
  else if(e.key==='ArrowLeft'||e.key==='ArrowRight'){
    e.preventDefault();
    const step=e.shiftKey?1:e.altKey?.01:.1, next=pos+(e.key==='ArrowRight'?step:-step);
    stop();seek(Math.min(lengthSec,Math.max(0,next)));
  }else if(e.key==='c'||e.key==='C')compare(!original);
});
function hasFiles(e){return [...(e.dataTransfer?.types||[])].includes('Files')}
document.addEventListener('dragover',e=>{
  if(!hasFiles(e))return;
  e.preventDefault();document.body.classList.add('dropping');
});
document.addEventListener('dragleave',e=>{if(!e.relatedTarget)document.body.classList.remove('dropping')});
document.addEventListener('drop',e=>{
  document.body.classList.remove('dropping');
  if(!hasFiles(e)||$('#play').disabled)return;
  e.preventDefault();
  const file=e.dataTransfer.files[0];
  if(file.type.startsWith('video/')||/\.(mp4|webm|mov|m4v)$/i.test(file.name)){
    mediaRequest++;switchSource(URL.createObjectURL(file),file.name);
  }else if(file.type==='application/json'||/\.json$/i.test(file.name))loadProfileFile(file);
  else $('#msg').textContent='動画ファイルまたは設定 JSON をドロップしてください。';
});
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
  if(editHistory.ready)historyReset();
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
    historyReset();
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
  if(!value&&typeof historyButtons==='function')historyButtons();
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
// Frame-accurate MP4 export. H.264 and AAC are encoded by WebCodecs (Media
// Foundation on Windows), then packed by the small muxer in mp4.js.
async function exportMp4(){
  foreground.cancel();$('#guide').checked=false;stop();compare(false);lock(true);
  const msg=$('#msg');
  const wasTracking=trackingActive;
  try{
    if(typeof VideoEncoder!=='function')throw new Error('このブラウザーは MP4 書き出しに対応していません。');
    const fps=+$('#mp4Fps').value, bitrate=+$('#mp4Quality').value, start=from, end=to;
    if(end-start<.05)throw new Error('書き出し区間が短すぎます。');
    const count=Math.ceil((end-start)*fps-1e-7);
    // H.264 needs even dimensions. Odd canvases are padded by one pixel.
    const even=document.createElement('canvas');
    even.width=canvas.width+(canvas.width&1);even.height=canvas.height+(canvas.height&1);
    const pen=even.getContext('2d');
    let config=null;
    for(const codec of ['avc1.640028','avc1.4d0028','avc1.42001f']){
      const option={codec,width:even.width,height:even.height,bitrate,framerate:fps,avc:{format:'avc'}};
      const support=await VideoEncoder.isConfigSupported(option).catch(()=>null);
      if(support?.supported){config=support.config??option;break}
    }
    if(!config)throw new Error('H.264 エンコーダーが使えません。');
    msg.textContent='MP4 を書き出し中です。0%';
    const samples=[];
    let description=null;
    const encoder=new VideoEncoder({
      output:(chunk,meta)=>{
        if(meta?.decoderConfig?.description&&!description)description=new Uint8Array(meta.decoderConfig.description);
        const data=new Uint8Array(chunk.byteLength);chunk.copyTo(data);
        samples.push({data,key:chunk.type==='key',timestamp:chunk.timestamp,duration:chunk.duration});
      },
      error:error=>{msg.textContent='MP4 書き出し失敗 '+error.message}
    });
    encoder.configure(config);
    trackingActive=true;
    for(let i=0;i<count;i++){
      const time=start+i/fps;
      if(video.src)await trackingSeek(video,frameTime(time,video.duration));
      pos=time;draw();
      pen.drawImage(canvas,0,0);
      const frame=new VideoFrame(even,{timestamp:Math.round(i/fps*1e6),duration:Math.round(1e6/fps)});
      encoder.encode(frame,{keyFrame:i%(fps*2)===0});
      frame.close();
      while(encoder.encodeQueueSize>6)await new Promise(resolve=>setTimeout(resolve,1));
      if(i%4===0){msg.textContent='MP4 を書き出し中です。'+Math.round(i/count*100)+'%';await new Promise(resolve=>setTimeout(resolve,0))}
    }
    await encoder.flush();encoder.close();
    if(!samples.length||!description)throw new Error('動画を符号化できませんでした。');
    // Optional AAC track decoded from the source movie. A failure here keeps
    // the video and simply leaves the MP4 silent.
    let audio=null;
    if(video.src){
      try{
        const raw=await (await fetch(video.src)).arrayBuffer();
        const context=new OfflineAudioContext(2,1,48000);
        const decoded=await context.decodeAudioData(raw);
        const rate=decoded.sampleRate, channels=Math.min(2,decoded.numberOfChannels);
        const s0=Math.max(0,Math.round(start*rate)), s1=Math.min(decoded.length,Math.round(end*rate));
        const total=s1-s0;
        if(total>0){
          const track={samples:[],channels,description:null,sampleRate:rate,bitrate:192000};
          const sound=new AudioEncoder({
            output:(chunk,meta)=>{
              if(meta?.decoderConfig?.description&&!track.description)track.description=new Uint8Array(meta.decoderConfig.description);
              const data=new Uint8Array(chunk.byteLength);chunk.copyTo(data);
              track.samples.push({data,timestamp:chunk.timestamp,duration:chunk.duration});
            },
            error:()=>{}
          });
          sound.configure({codec:'mp4a.40.2',sampleRate:rate,numberOfChannels:channels,bitrate:192000});
          for(let offset=0;offset<total;offset+=1024){
            const frames=Math.min(1024,total-offset);
            const data=new Float32Array(channels*frames);
            for(let c=0;c<channels;c++)data.set(decoded.getChannelData(c).subarray(s0+offset,s0+offset+frames),c*frames);
            const block=new AudioData({format:'f32-planar',sampleRate:rate,numberOfFrames:frames,numberOfChannels:channels,
              timestamp:Math.round(offset/rate*1e6),data});
            sound.encode(block);block.close();
            while(sound.encodeQueueSize>8)await new Promise(resolve=>setTimeout(resolve,1));
          }
          await sound.flush();sound.close();
          if(track.description&&track.samples.length)audio=track;
        }
      }catch{audio=null}
    }
    const file=muxMp4({width:even.width,height:even.height,fps,video:{samples,description},audio});
    const link=document.createElement('a');
    link.href=URL.createObjectURL(file);
    link.download=(snow?'Snow':'Rain')+'.mp4';link.click();
    setTimeout(()=>URL.revokeObjectURL(link.href),60000);
    trackingActive=wasTracking;
    seek(from);
    msg.textContent='MP4 書き出し完了（'+fps+' fps'+(audio?'・音声あり':'・音声なし')+'）';
  }catch(error){
    trackingActive=wasTracking;
    msg.textContent='MP4 書き出し失敗 '+error.message;
  }finally{
    trackingActive=wasTracking;
    lock(false);refresh();
  }
}
$('#saveMp4').onclick=exportMp4;
if(typeof VideoEncoder!=='function')$('#saveMp4').hidden=true;
$('#bolt').onchange=draw;
$('#finish').onchange=draw;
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
// Undo and redo for weather settings. A short pause groups a slider drag into
// one step, and each snapshot is the same JSON profile that the editor saves.
var editHistory={stack:[],index:-1,timer:0,lock:false,ready:false};
function historyCommit(){
  if(!editHistory||editHistory.lock||!editHistory.ready)return;
  const snap=JSON.stringify(weatherProfile());
  if(editHistory.index>=0&&editHistory.stack[editHistory.index]===snap)return;
  editHistory.stack.length=editHistory.index+1;
  editHistory.stack.push(snap);
  if(editHistory.stack.length>50)editHistory.stack.shift();
  editHistory.index=editHistory.stack.length-1;
  historyButtons();
}
function historySchedule(){
  if(!editHistory||editHistory.lock||!editHistory.ready)return;
  clearTimeout(editHistory.timer);
  editHistory.timer=setTimeout(historyCommit,260);
}
function historyButtons(){
  $('#undo').disabled=editHistory.index<=0;
  $('#redo').disabled=editHistory.index>=editHistory.stack.length-1;
}
function historyApply(delta){
  clearTimeout(editHistory.timer);
  const next=editHistory.index+delta;
  if(next<0||next>=editHistory.stack.length)return;
  editHistory.index=next;
  editHistory.lock=true;
  try{applyWeatherProfile(JSON.parse(editHistory.stack[next]));}catch{}
  editHistory.lock=false;
  historyButtons();
}
function historyReset(){
  clearTimeout(editHistory.timer);
  editHistory.stack=[JSON.stringify(weatherProfile())];
  editHistory.index=0;
  historyButtons();
}
$('#undo').onclick=()=>historyApply(-1);
$('#redo').onclick=()=>historyApply(1);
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
    const sv=++sceneVersion;
    setLandscape(bridgeView);
    if(profile)applyWeatherProfile(profile);
    compare(false);
    refresh();
    historyReset();
    window.__sceneVersion=sv;
    window.__setupDone=true;
  }catch(error){$('#msg').textContent=error.message}
  finally{lock(false)}
}
$('#scene').onclick=()=>openLandscape(!useBridge);
$('#winter').onclick=()=>openLandscape(true,true);
function setLandscape(bridgeView){
  invalidateLight();
  sceneVersion++;
  window.__sceneVersion=sceneVersion;
  window.__bridgeView=bridgeView;
  useBridge=bridgeView;
  window.__setupDone=true;
  window.__scenario="storm";
  scheduleLandscape(bridgeView);
};
function scheduleLandscape(bridgeView){
  window.__landscapePhase="pre-dispatch";
  window.__landscapeRequest=bridgeView;
  window.__landVersionAtRequest=window.__landVersion;
  requestAnimationFrame(()=>{
    window.__landscapePhase="decoding";
    (async ()=>{
      try{
        if(bridgeView&&bridge.decode)await bridge.decode();
        window.__landscapePhase="drawing";
        invalidateLight();
        let profile;
        if(winter){
          const response=await fetch('bridge-snow.json');
          if(!response.ok)throw new Error('雪の設定を開けませんでした。');
          profile=await response.json();
        }
        window.__landscapePhase="reconstructing";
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
        historyReset();
        window.__landscapePhase="done",window.__sceneVersion=window.__sceneVersion+1;
      }catch(error){$('#msg').textContent=error.message;window.__landscapePhase="error"}
    })();
  });
}
