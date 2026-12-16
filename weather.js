'use strict';

const layerNotes={
  hail:'氷粒は空気抵抗で減速し、地面で最大3回跳ねます。',
  sleet:'低温では雪片、高温では水滴が増えます。粒の種類ごとに空気抵抗が変わります。',
  clouds:'雲の内部がゆっくり明滅します。落雷は別にオンにできます。',
  dust:'地表から砂煙が吹き上がり、遠景を覆います。',
  cyclone:'上空から見た渦。風速の正負で回転方向、絶対値で回転速度を調整します。',
  ice:'画面上端または前景の下端で氷が成長し、先端から水滴が落ちます。',
  frost:'ガラスの縁から霜の結晶が伸びます。',
  slide:'斜面を下る雪煙を8秒周期で描きます。',
  arc:'太陽高度が上がると虹が低くなります。高度42°付近では主虹が地平線の下に隠れます。'
};
function validLayer(v){
  return v===undefined||!!v&&typeof v.dry==='boolean'&&typeof v.kind==='string'&&
    (v.kind===''||Object.hasOwn(layerNotes,v.kind))&&
    (v.attached===undefined||typeof v.attached==='boolean')&&
    (v.slope===undefined||Number.isInteger(v.slope)&&v.slope>=24&&v.slope<=58)&&
    (v.release===undefined||Number.isInteger(v.release)&&v.release>=0&&v.release<=90)&&
    (v.sun===undefined||Number.isInteger(v.sun)&&v.sun>=0&&v.sun<=42)&&
    (v.bounce===undefined||Number.isInteger(v.bounce)&&v.bounce>=0&&v.bounce<=55)&&
    (v.temperature===undefined||Number.isInteger(v.temperature*10)&&v.temperature>=-2&&v.temperature<=3)&&
    [v.gain,v.x].every(n=>Number.isInteger(n)&&n>=0&&n<=100);
}
function layerProfile(){
  const kind=$('#phenomenon').value,dry=$('#dry').checked;
  if(!kind&&!dry)return {};
  const layer={kind,dry,gain:+$('#fxGain').value,x:+$('#fxX').value};
  if(kind==='ice'&&$('#attachedIce').checked)layer.attached=true;
  if(kind==='slide'&&+$('#slope').value!==39)layer.slope=+$('#slope').value;
  if(kind==='slide'&&+$('#releaseHeight').value!==29)layer.release=+$('#releaseHeight').value;
  if(kind==='arc'&&+$('#sunHeight').value!==12)layer.sun=+$('#sunHeight').value;
  if(kind==='hail'&&+$('#bounce').value!==24)layer.bounce=+$('#bounce').value;
  if(kind==='sleet'&&+$('#temperature').value!==.4)layer.temperature=+$('#temperature').value;
  return {layer};
}
function syncLayer(){
  const kind=$('#phenomenon').value;
  $('#baseWeather').hidden=$('#dry').checked;
  $('#iceSettings').hidden=kind!=='ice';
  $('#slideSettings').hidden=kind!=='slide';
  $('#slopeOut').value=$('#slope').value+'°';
  $('#releaseOut').value=$('#releaseHeight').value+'%';
  $('#sunSettings').hidden=kind!=='arc';
  $('#sunOut').value=$('#sunHeight').value+'°';
  $('#hailSettings').hidden=kind!=='hail';
  $('#sleetSettings').hidden=kind!=='sleet';
  const dry=$('#dry').checked;
  const windy=['hail','sleet','clouds','dust','cyclone','slide'].includes(kind)||
    kind==='ice'&&$('#attachedIce').checked;
  $('#mixedSettings').hidden=!windy||!dry;
  $('#layerGround').hidden=!dry||!['hail','sleet','arc'].includes(kind);
  $('#mixedOptics').hidden=!dry||!['hail','sleet'].includes(kind);
  $('#mixedShutter').value=sliders[8].value;
  $('#mixedShutterOut').value=sliders[8].value+' ms';
  $('#mixedGround').value=sliders[7].value;
  $('#mixedGroundOut').value=+sliders[7].value===100?'自動':sliders[7].value+'%';
  $('#mixedWind').value=sliders[1].value;
  $('#mixedWindOut').value=sliders[1].value;
  $('#bounceOut').value=(+$('#bounce').value/100).toFixed(2);
  $('#tempOut').value=(+$('#temperature').value).toFixed(1)+' ℃';
  $('#fxPanel').hidden=!kind;
  $('#fxNote').textContent=layerNotes[kind]||'';
  $('#fxValue').value=$('#fxGain').value+'%';
  $('#fxPosition').textContent=['hail','sleet','ice','frost','dust'].includes(kind)?
    '配置のずれ・左右':'中心位置・左右';
  $('#fxPlace').value=$('#fxX').value+'%';
}
function setLayer({kind='',dry=false,gain=75,x=50,temperature=.4,bounce=24,sun=12,attached=false,slope=39,release=29}={}){
  $('#slope').value=slope;$('#releaseHeight').value=release;
  $('#attachedIce').checked=attached;
  $('#sunHeight').value=sun;
  $('#temperature').value=temperature;$('#bounce').value=bounce;
  $('#phenomenon').value=kind;$('#dry').checked=dry;
  $('#fxGain').value=gain;$('#fxX').value=x;syncLayer();
}

// Work in a 720-high reference frame so export resolution never changes motion.
function weatherLayer(p,kind,t,gain,center){
  if(!gain)return;
  const scale=p.canvas.height/720,w=p.canvas.width/scale,x=w*center;
  p.save();p.scale(scale,scale);p.lineCap='round';
  function puff(u,v,r,color,opacity){
    const g=p.createRadialGradient(u,v,0,u,v,r);
    g.addColorStop(0,color);g.addColorStop(1,color.slice(0,7)+'00');
    p.globalAlpha=gain*opacity;p.fillStyle=g;p.fillRect(u-r,v-r,2*r,2*r);
  }
  function line(u,v,a,b,width,color,opacity){
    p.globalAlpha=gain*opacity;p.strokeStyle=color;p.lineWidth=width;
    p.beginPath();p.moveTo(u,v);p.lineTo(a,b);p.stroke();
  }
  if(kind==='arc')rainbowLayer(p,w,center,+$('#sunHeight').value,gain,+sliders[7].value);
  if(kind==='frost')frostLayer(p,w,t,gain,center);
  if(kind==='ice'){
    const growth=.34+.66*(1-Math.exp(-t/6));
    for(let i=0;i<110;i++){
      const [a,b,c,d,e]=cloud[i],u=wrap(a+center-.5)*w;
      const len=(25+210*b**3)*growth;
      const tip=u+(d-.5)*9,r=3+c*11;
      const g=p.createLinearGradient(u-r,0,u+r,0);
      ['#afcbe999','#efffffda','#6594b568','#d9fbffae'].forEach((v,j)=>g.addColorStop(j/3,v));
      p.globalAlpha=gain;p.fillStyle=g;p.beginPath();p.moveTo(u-r,0);
      p.lineTo(tip,len);p.lineTo(u+r,0);p.fill();
      line(u-r*.8,0,tip,len,1.3,'#f2ffff',.8);
      const dt=wrap(t*(.38+c*.3)+e);
      if(dt>.78)puff(tip,len+3000*(dt-.78)**2,4,'#eaffff',.94);
    }
  }
  if(kind==='clouds')stormSky(p,w,t,gain,center,+sliders[1].value,$('#bolt').checked);
  const wind=+sliders[1].value;
  if(kind==='cyclone')cycloneLayer(p,t,x,gain,wind);
  if(kind==='slide')avalancheLayer(p,t,x,gain,wind,+$('#slope').value,+$('#releaseHeight').value);
  if(kind==='dust'){
    dustHaze(p,w,t,gain,center,wind);
    for(let i=0;i<280;i++){
      const [a,b,c,d]=cloud[i];
      const travel=sandTravel(t,wind,b*2.1);
      const u=wrap(a+travel*(.26+c*.54)+center-.5)*(w+540)-270;
      puff(u,700-(205+Math.abs(wind)*3)*b*b+56*Math.sin(t*1.8+d*9),90+180*c,
          d>.33?'#c88d4b':'#784425',.25);
    }
    for(let i=0;i<1700;i++){
      const [a,b,c,d]=cloud[i];
      const travel=sandTravel(t,wind,b*2.1);
      const past=sandTravel(t-.012,wind,b*2.1);
      const u=(w+90)*wrap(a+travel*(.5+c)+center-.5)-45;
      const dx=(w+90)*(travel-past)*(.5+c);
      const hop=wrap(d+t*(1.4+c*3));
      const airborne=i%3!==0;
      const v=airborne?720*(1-b*b)+15*Math.sin(t*4+c*10):710-b*128-4*hop*(1-hop)*c*Math.abs(wind);
      const dy=airborne?.72*Math.cos(t*4+c*10):-4*(1-2*hop)*c*Math.abs(wind)*.012*(1.4+c*3);
      line(u,v,u-dx,v-dy,.75+c,'#f6c782',.54*c);
    }
  }
  p.restore();
}
