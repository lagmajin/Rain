// Optional WebGL2 diagnostics. Only loaded with ?debug=1.
(()=>{
const grid=64, stride=32, size=COUNT*stride;
const vs=`#version 300 es
precision highp float;
${curtainGLSL}
${flowGLSL}
uniform float uT,H_TOP,VFALL;
uniform vec3 uWind;

layout(location=0) in vec4 seed;
layout(location=1) in vec3 attr;
${motionGLSL}
out vec4 pos,velocity,field,eddy,orientation,landing,area,spin;
const float eq[${diameters.length}]=float[](${diameters.map(d=>(.9951+d*(.0251+d*(-.03644+d*(.005303-.0002492*d)))).toFixed(8)).join(',')});
float factor(float q,float q0,float c){
  return sqrt(mix(q*q,1.,c*c))*pow(q0/q,2./3.);
}
void main(){
  vec3 p,v;
  vec3 params=attr;
  bool mesh=gl_VertexID<${NEAR};

  vec2 cycle=particleMotion(seed,params,mesh,p,v);
  spin=solvedSpin.w<0.?vec4(0.):solvedSpin;orientation=solvedShape;landing=solvedHit;
  pos=vec4(p,cycle.x);
  velocity=vec4(v,cycle.y);
  area=vec4(1.);field=vec4(0.); eddy=vec4(0.);
  if(gl_VertexID<4096){
    vec3 q=vec3((float(gl_VertexID%64)+0.5)*0.25-8.,1.,(float(gl_VertexID/64)+0.5)*0.25);
    vec2 wind=${STORM?'uDrift':'vec2(0.)'};
    ${STORM?'field=vec4(pulse(q,0),surge(q),sheetDensity(q,uT,surge(q)),gustOffset(q,0));':''}
    float f=min(1.25,wind.y/8.);
    vec2 ab=vec2(.58, .42)+vec2(1.95,1.35)*f;
    vec3 label=q-vec3(uWind.x*uT-wind.x,0.,uWind.z*uT);
    ${fluid?'eddy.xyz=windFluctuation(q);':`
    eddy.xyz=${spatial?eddyScale.toFixed(1):'0.0'}*sqrt(.5*dot(ab,ab))*turbulence(label,uT);`}
  }
  ${fluid?.bounded?`
  // Use solver coordinates, before the display-only gust displacement.
  vec3 air=windFluctuation(solvedPos.xyz);
  eddy.w=air.y;
  vec2 crossSlip=air.xz-solvedVel.xz;
  field.w=dot(crossSlip,crossSlip);
  vec3 slip=air-solvedVel.xyz;
  vec3 dir=slip/max(.001,length(slip));
  float q0=eq[int(attr.x)],q=orientation.w,c=dot(dir,orientation.xyz);
  // Counterfactual projections on the same local slip, not four trajectories.
  area=vec4(factor(q0,q0,dir.y),factor(q,q0,dir.y),factor(q0,q0,c),factor(q,q0,c));`:''}
  gl_Position=vec4(0.,0.,0.,1.);
}`;
const prog=gl.createProgram();
gl.attachShader(prog,compile(gl.VERTEX_SHADER,vs));
gl.attachShader(prog,compile(gl.FRAGMENT_SHADER,'#version 300 es\nprecision highp float;out vec4 o;void main(){o=vec4(0.);}'));
gl.transformFeedbackVaryings(prog,['pos','velocity','field','eddy','orientation','landing','area','spin'],gl.INTERLEAVED_ATTRIBS);
gl.linkProgram(prog);
if(!gl.getProgramParameter(prog,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(prog));
const vao=gl.createVertexArray(), buf=gl.createBuffer();
gl.bindVertexArray(vao);
for(const [i,b,n] of [[0,baseBuf,4],[1,paramBuf,3]]){
  gl.bindBuffer(gl.ARRAY_BUFFER,b);
  gl.enableVertexAttribArray(i);
  gl.vertexAttribPointer(i,n,gl.FLOAT,false,0,0);
}
gl.bindVertexArray(null);
const target=gl.TRANSFORM_FEEDBACK_BUFFER;
gl.bindBuffer(target,buf);
gl.bufferData(target,size*4,gl.STREAM_READ);
gl.bindBuffer(target,null);
function sample(t,out=new Float32Array(size)){
  if(!Number.isFinite(t)||t<0||t>3600)throw RangeError('time outside 0–3600 s');
  particleSolver.seek(t);
  gl.useProgram(prog);
  if(fluid)fluid.bind(prog);
  for(const [key,val] of Object.entries({uT:t,H_TOP,VFALL}))gl.uniform1f(loc(prog,key),val);
  gl.uniform3fv(loc(prog,'uWind'),WIND);

  bindGusts(prog,t);
  gl.bindVertexArray(vao);
  particleSolver.bind(0);
  gl.bindBufferBase(target,0,buf);
  gl.enable(gl.RASTERIZER_DISCARD);
  gl.beginTransformFeedback(gl.POINTS);
  gl.drawArrays(gl.POINTS,0,COUNT);
  gl.endTransformFeedback();
  gl.disable(gl.RASTERIZER_DISCARD);
  gl.getBufferSubData(target,0,out);
  gl.bindBufferBase(target,0,null);
  gl.bindVertexArray(null);
  const err=gl.getError();
  if(err)throw Error('WebGL '+err);
  return out;
}
// Compare actual displacement with the trapezoidal integral of endpoint velocities.
const errors=new Float32Array(COUNT);
function analyze(a,b,t,dt){
  let midpoint;
  let depthError=0,risingForward=0;
  let ex=0,ey=0,ez=0;
  let groundHits=0,badImpact=0;
  let below8mm3=0,hits=0,fallSum=0,fallSq=0,unexplainedUp=0;
  const bins=diameters.map(()=>({omega:0,areas:[0,0,0,0],ratio:0,tilt:0,lift:0,slip2:0,hits:0,fallSum:0,fallSq:0,vx_mps:0,n:0}));
  let n=0,respawn=0,wrap=0,invalid=0,up=0,reverse=0,bad=0,sum=0,max=0,worst=-1;
  let vx=0,vy=0,band=0,front=0,local=0,nearMax=0,farMax=0;
  for(let id=0;id<COUNT;id++){
    const k=id*stride;
    errors[id]=-1;
    let finite=true;
    for(let j=0;j<stride;j++)if(!Number.isFinite(a[k+j])||!Number.isFinite(b[k+j]))finite=false;
    if(!finite){invalid++;continue;}
    if(id<grid*grid){
      ex+=b[k+12]**2;ey+=b[k+13]**2;ez+=b[k+14]**2;
      local+=b[k+8];front+=b[k+9];band+=b[k+10];
    }
    if(a[k+22]!==b[k+22]){
      groundHits++;
      if(a[k+3]===b[k+3]||b[k+22]<t-dt-1e-5||b[k+22]>t+1e-5||b[k+23]<=0)badImpact++;
    }
    const bin=bins[param[id*3]];
    bin.vx_mps+=b[k+4];bin.n++;
    vx+=b[k+4];vy+=b[k+5];
    if(b[k+4]>0)reverse++;
    if(a[k+3]!==b[k+3]){respawn++;continue;}
    // Downward crossings of a horizontal plane. Count each transit once.
    if(a[k+1]>1 && b[k+1]<=1){
      const fraction=(a[k+1]-1)/(a[k+1]-b[k+1]);
      const fall=-(a[k+5]+fraction*(b[k+5]-a[k+5]));
      if(Math.abs(diameters[param[id*3]]-3)<.10001 && fall<8)below8mm3++;
      hits++;fallSum+=fall;fallSq+=fall*fall;
      for(let j=0;j<4;j++)bin.areas[j]+=a[k+24+j]+fraction*(b[k+24+j]-a[k+24+j]);
      bin.omega+=a[k+31]+fraction*(b[k+31]-a[k+31]);
      bin.ratio+=a[k+19]+fraction*(b[k+19]-a[k+19]);
      const cosine=a[k+17]+fraction*(b[k+17]-a[k+17]);
      bin.tilt+=Math.acos(Math.min(1,Math.max(-1,cosine)))*180/Math.PI;
      bin.lift+=a[k+15]+fraction*(b[k+15]-a[k+15]);
      bin.slip2+=a[k+11]+fraction*(b[k+11]-a[k+11]);
      bin.hits++;bin.fallSum+=fall;bin.fallSq+=fall*fall;
    }
    if(a[k+7]!==b[k+7]){wrap++;continue;}
    // A fast eddy can briefly reverse velocity between two downward samples.
    if(b[k+5]>0){up++;if(b[k+6]>0)risingForward++;}
    if(!spatial&&!nonlinear&&Math.abs(b[k+6]-a[k+6])>0.001)depthError++;
    if(b[k+1]>a[k+1] && Math.max(a[k+5],b[k+5]) < -0.01){
      midpoint??=sample(t-dt/2);
      if(midpoint[k+5]<-0.01)unexplainedUp++;
    }
    let e2=0;
    for(let j=k;j<k+3;j++){
      const diff=(b[j]-a[j])/dt-(a[j+4]+b[j+4])*0.5;
      e2+=diff*diff;
    }
    const e=Math.sqrt(e2);
    errors[id]=e;
    if(e>max){max=e;worst=id;}
    if(id<NEAR)nearMax=Math.max(nearMax,e);else farMax=Math.max(farMax,e);
    if(e>0.5)bad++;
    n++;sum+=e2;
  }
  const cells=grid*grid;
  const perSize={};
  bins.forEach((bin,i)=>{
    const key='d'+Math.round(diameters[i]*10)+'_';
    perSize[key+'vx']=bin.vx_mps/bin.n;
    bin.areas.forEach((x,j)=>perSize[key+'area'+j]=x);
    perSize[key+'omega']=bin.omega;
    perSize[key+'ratio']=bin.ratio;
    perSize[key+'tilt']=bin.tilt;
    perSize[key+'lift']=bin.lift;
    perSize[key+'slip2']=bin.slip2;
    perSize[key+'n']=bin.hits;
    perSize[key+'sum']=bin.fallSum;
    perSize[key+'sq']=bin.fallSq;
  });
  return {time_s:t,dt_s:dt,depthError,risingForward,unexplainedUp,...perSize,groundHits,badImpact,below8mm3,hits,fallSum,fallSq,tracked:n,respawn,wrap,invalid,up,reverse,
    vx_mps:vx/COUNT,vy_mps:vy/COUNT,extraWind_mps:STORM?squall(t).speed:0,
    eddyX_rms:Math.sqrt(ex/cells),eddyY_rms:Math.sqrt(ey/cells),eddyZ_rms:Math.sqrt(ez/cells),
    gust:local/cells,front:front/cells,band:band/cells,
    rms_mps:Math.sqrt(sum/n),max_mps:max,meshMax_mps:nearMax,streakMax_mps:farMax,worstId:worst,
    overLimit:bad,pass:n>0&&!badImpact&&!invalid&&!depthError&&!unexplainedUp&&!bad};
}
window.rainMotion={sample,analyze,errors,stride};
})();

(()=>{
const {sample,analyze,stride}=window.rainMotion;
const dt=1/60, last=1440, mode=STORM?'豪雨':'通常雨';
const css=document.createElement('style');
css.textContent=`
body{background:#0a111a;color:#deebf4;font:14px/1.55 system-ui,sans-serif;font-variant-numeric:tabular-nums}
main{max-width:1420px;margin:auto;padding:16px}header,nav,footer{display:flex;gap:12px;align-items:center;flex-wrap:wrap;margin-bottom:12px}
h1{font-size:21px;margin:0 auto 0 0}small,footer,p{color:#a1b6c9}a{color:#79dfd1}
button,select{background:#1b3043;color:#edf7ff;border:1px solid #39526a;padding:7px 12px;border-radius:5px;cursor:pointer}
button:disabled{opacity:.5}button:hover{border-color:#70dbce}
#run{background:#7adecc;color:#082826;font-weight:bold}input{flex:1;min-width:140px;accent-color:#78decc}
#panes{display:grid;grid-template-columns:1.5fr 1fr;gap:12px}
section{background:#101f2d;padding:12px;border-radius:7px;min-width:0}canvas{width:100%;height:auto}
#maps{display:grid;grid-template-columns:repeat(3,1fr);gap:9px;margin:12px 0}
#maps canvas{image-rendering:pixelated;margin-top:5px}
#stats{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}
#stats div{background:#172a3b;padding:7px 10px;border-radius:4px;color:#a9c0d0;font-size:12px}
b{display:block;color:#f0f8ff;font-size:17px}#plot{cursor:crosshair}#result{color:#82e0c9}
#read{margin-left:auto}footer{margin-top:12px}p{margin:6px 0;font-size:12px}
@media(max-width:900px){#panes{grid-template-columns:1fr}}
`;
document.head.append(css);
const root=document.createElement('main');
document.body.append(root);
root.innerHTML=`
<header><h1>雨の運動診断　<small>${mode} / GPU ・ 60 Hz</small></h1>
<a href="?debug=1${STORM?'':'&mode=storm'}">${STORM?'通常雨':'豪雨'}に切替</a>
<a href="?debug=1&mode=${STORM?'storm':'rain'}&fluid=${fluid?0:1}">${fluid?'旧風モデル':'3D流体'}に切替</a>
<button id="run">24秒を検査</button><button id="save" disabled>CSV 保存</button></header>
<nav><button id="play">再生</button><button id="prev">−1f</button><button id="next">+1f</button>
<input id="time" aria-label="フレーム" type="range" min="1" max="1440" value="1"><output id="read"></output></nav>
<div id="panes"><section><nav><select id="layer" aria-label="描画チャンネル">
<option value="">最終画像</option>${poolWaves?'<option value="pool">水面 ・ 山と谷</option><option value="depth">水深 ・ 5〜32 mm</option>':''}${interference?'<option value="wave">波紋の入力比較（従来式） ・ 水色＝山、橙＝谷、紫＝相殺</option>':''}<option value="drop">近景メッシュ</option><option value="refl">反射</option><option value="main">HDR 合成</option><option value="bloom">ブルーム</option></select>
<span id="status"></span></nav><div id="view"></div></section>
<section><strong>粒子の運動　<small>全 ${COUNT.toLocaleString()} 粒 ・ 画面外を含む</small></strong>
<div id="stats"></div>
<p id="flowStatus"></p>
${fluid?.bounded?`<strong>地上 1.125 m ・ 上から見た風　${fluid.boundary==='street'?'建物あり':'地面のみ'}</strong>
<a style="color:#8de2ef" href="?${new URLSearchParams({...Object.fromEntries(new URLSearchParams(location.search)),boundary:fluid.boundary==='street'?'ground':'street'})}">建物を切替</a>
<canvas style="width:100%;display:block" id="wake" width="640" height="336"></canvas>
<small>灰色は建物。橙は X 方向に +0.3 m/s 超。白枠の集計は地上 0–3 m。</small><p id="wakeStats"></p>`:''}
<div id="maps">${['局所突風','強風の前線','雨幕の密度','風 X','風 Y・上下','風 Z'].map((v,i)=>`<div>${v}<canvas id="field${i}" width="64" height="64"></canvas></div>`).join('')}</div>
<p>${STORM?'高さ 1 m の水平断面　左から X −8 → +8 m、下から Z 0 → 16 m。明るいほど強い相対値。':'通常雨では突風と雨幕の場は無効です。'} ${fluid?.bounded?"全風速":"乱流成分"}は高さ 1 m、青が負、橙が正（±5 m/s で飽和）。</p></section></div>
<section style="margin-top:12px"><nav><strong>時系列</strong><span id="result">検査を開始すると全区間を集計します</span>
<button id="peak" disabled>最大誤差へ</button></nav>
<canvas id="plot" width="1320" height="168"></canvas>
<p>横軸 0〜24 秒 ・ グラフをクリックして移動。運動誤差は位置差分と区間両端の平均速度の差。再出現・横折返しは除外。</p>
<p>判定条件　非有限値、一定の奥行き風に対する速度変化、下向き速度に反する上昇、誤差 0.5 m/s 超がすべて 0 件。気流による上昇と逆風は参考値。物理モデルの実測精度は対象外。</p></section>
<footer>GPU 読み戻しを伴う診断用モードです。再生が追いつかない場合も検査は全フレームを処理します。</footer>`;
const $=id=>root.querySelector('#'+id);
$('view').append(canvas);
let frame=1,playing=false,running=false,rows=[],peak=1;
const maps=[0,1,2,3,4,5].map(i=>$('field'+i).getContext('2d'));
const plot=$('plot').getContext('2d');
function drawPlot(){
  plot.fillStyle='#0a151f';plot.fillRect(0,0,1320,168);
  plot.font='14px system-ui';
  const x=i=>160+1140*i/last;
  for(let i=0;i<=24;i+=2){
    const px=x(i*60);
    plot.fillStyle='#253749';plot.fillRect(px,0,1,145);
    plot.fillStyle='#9eb7c8';plot.fillText(i+'s',px-6,163);
  }
  const lines=[['vx_mps','横速度 |m/s|',20,'#89c6ff'],['front','前線 平均',1,'#f8c577'],
    ['band','雨幕 平均',1.5,'#75dece'],['max_mps','最大誤差 m/s',0.6,'#f494aa']];
  lines.forEach(([key,label,limit,color],index)=>{
    const y=34+index*36;
    plot.fillStyle=color;plot.fillText(label,8,y-10);plot.fillText(limit,125,y-10);
    plot.strokeStyle=color;plot.beginPath();
    rows.forEach((r,i)=>{if(r)plot.lineTo(x(i+1),y-31*Math.min(1,Math.abs(r[key])/limit));});
    plot.stroke();
  });
  plot.fillStyle='#fff';plot.fillRect(x(frame),0,1.5,145);
}
function returnFlow(r,f){
  r.divBefore=f.before;r.divAfter=f.after;
  [r.gridX,r.gridY,r.gridZ]=f.rms;
  r.gridPeak=f.peak;
  if(f.wall)Object.assign(r,f.wall);
}
function drawWake(f){
  const c=$('wake').getContext('2d');
  c.fillStyle='#09131e';c.fillRect(0,0,640,336);
  f.slice.forEach((pair,i)=>{
    const x=i%32*20,y=308-28*Math.floor(i/32);
    if(!pair){c.fillStyle='#506075';c.fillRect(x,y,20,28);return;}
    const [u,w]=pair;
    c.save();c.translate(x+10,y+14);c.rotate(Math.atan2(-w,u));
    c.strokeStyle=u>.3?'#ffaa60':'#75dbdb';c.lineWidth=1.6;
    const a=Math.min(9,2+Math.sqrt(Math.hypot(u,w))*2);
    c.beginPath();c.moveTo(-a,0);c.lineTo(a,0);c.lineTo(a-3,-3);
    c.moveTo(a,0);c.lineTo(a-3,3);c.stroke();c.restore();
  });
  c.strokeStyle='#fff';c.setLineDash([4,3]);c.strokeRect(400,140,100,112);
  $('wakeStats').textContent='枠内の逆風 '+(100*f.wall.reverse).toFixed(1)+'%　最大 +'+f.wall.backPeak.toFixed(2)+' m/s　地面・建物の最大漏れ '+Math.max(f.wall.wallLeak,f.wall.floorLeak).toExponential(1)+' m/s';

}
function display(r,b){
  if(fluid){
    particleSolver.seek(r.time_s);
    const flow=fluid.inspect();
    $('flowStatus').textContent='流体 32×16×32 ・ 30 Hz　発散 RMS（1/s）　圧力補正前 '+flow.before.toExponential(2)+' → 補正後 '+flow.after.toExponential(2);
    returnFlow(r,flow);
    if(flow.wall){
      drawWake(flow);
      $('flowStatus').textContent+=fluid.vented?'　上端の指定流出 '+flow.wall.topOut.toFixed(1)+' m³/s（側面から補給）':'　上端閉鎖';
    }
  }else $('flowStatus').textContent='比較用の風モデル ・ 圧力補正なし';
  $('read').textContent=r.time_s.toFixed(3)+' s　'+frame+' / 1440';
  $('time').value=frame;
  $('status').textContent=r.pass?'✓ この区間は許容内':'⚠ この区間を要確認';
  $('status').style.color=r.pass?'#86e5cd':'#ff917d';
  const cells=[['平均横速度 m/s',r.vx_mps.toFixed(2)],['平均落下 m/s',(-r.vy_mps).toFixed(2)],['追加横風 m/s',r.extraWind_mps.toFixed(2)],
    ['追跡粒数',r.tracked],['再出現',r.respawn],['横折返し',r.wrap],
    ['近景 最大 m/s',r.meshMax_mps.toFixed(4)],['雨筋 最大 m/s',r.streakMax_mps.toFixed(4)],['RMS 誤差 m/s',r.rms_mps.toFixed(4)],
    ['上昇 / 逆風',r.up+' / '+r.reverse],['非有限 / 超過',r.invalid+' / '+r.overLimit],['最大誤差の粒 ID',r.worstId]];
  $('stats').innerHTML=cells.map(([k,v])=>`<div>${k}<b>${v}</b></div>`).join('');
  maps.forEach((ctx,j)=>{
    const im=ctx.createImageData(64,64);
    for(let i=0;i<4096;i++){
      const z=j>=3?b[i*stride+9+j]:0;
      const u=Math.min(1,j>=3?Math.abs(z)/5:b[i*stride+8+j]/[1.6,1,1.5][j]);
      const k=(i^4032)*4;
      im.data[k]=10+(z<0?40:218)*u;im.data[k+1]=22+(j<3?211:144)*u;
      im.data[k+2]=36+(z>0?28:193)*u;im.data[k+3]=255;
    }
    ctx.putImageData(im,0,0);
  });
  renderAt(r.time_s);
  if($('layer').value)window.debugRT($('layer').value);
  drawPlot();
}
const a=sample(0),b=new Float32Array(a.length);
function seek(i){
  if(running)return;
  frame=Math.min(last,Math.max(1,i));
  sample((frame-1)*dt,a);sample(frame*dt,b);
  const r=analyze(a,b,frame*dt,dt);
  display(r,b);
}
function stop(){playing=false;$('play').textContent='再生';}
$('play').onclick=()=>{
  if(playing)return stop();
  playing=true;$('play').textContent='停止';
  const origin=performance.now(),start=frame;
  function tick(now){
    if(!playing)return;
    const i=1+(start-1+Math.floor((now-origin)/1000/dt))%last;
    if(i!==frame)seek(i);
    requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);
};
$('prev').onclick=()=>{stop();seek(frame-1);};
$('next').onclick=()=>{stop();seek(frame+1);};
$('time').oninput=e=>{stop();seek(+e.target.value);};
$('layer').onchange=()=>seek(frame);
$('plot').onclick=e=>{stop();seek(Math.round((1320*e.offsetX/e.target.clientWidth-160)*last/1140));};
$('peak').onclick=()=>{stop();seek(peak);};
$('save').onclick=()=>{
  const fields=Object.keys(rows[0]);
  const csv=[fields.join(','),...rows.map(r=>fields.map(k=>r[k]).join(','))].join('\n');
  const link=document.createElement('a');
  link.href=URL.createObjectURL(new Blob([csv],{type:'text/csv'}));
  link.download='rain-motion-'+window.rain3dInfo.mode+'.csv';link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),1000);
};
async function scan(){
  if(running)return;
  stop();running=true;rows=[];peak=1;
  window.rainMotion.report=null;
  $('observations').textContent='観測比較を集計中…';
  const controls=root.querySelectorAll('button,input,select');
  controls.forEach(c=>c.disabled=true);
  try{
    let prev=sample(0,a),curr=b,failed=0;
    for(let i=1;i<=last;i++){
      sample(i*dt,curr);
      const r=analyze(prev,curr,i*dt,dt);
      if(fluid) Object.assign(r,{divBefore:null,divAfter:null,gridX:null,gridY:null,gridZ:null,topOut:null,sideIn:null,gridPeak:null,floorLeak:null,wallLeak:null,wallFaces:null,wakeX:null,reverse:null,backPeak:null});
      rows.push(r);
      if(!r.pass)failed++;
      if(r.max_mps>rows[peak-1].max_mps)peak=i;
      if(i%30===0){
        frame=i;display(r,curr);
        $('result').textContent=i+' / '+last+'　要確認 '+failed+' 区間';
        await new Promise(resolve=>requestAnimationFrame(resolve));
      }
      [prev,curr]=[curr,prev];
    }
    $('result').textContent=`全 ${last} 区間 ・ 要確認 ${failed} ・ 最大 ${rows[peak-1].max_mps.toFixed(4)} m/s（${(peak*dt).toFixed(3)} s）`;
    $('result').style.color=failed?'#ff917d':'#82e0c9';
    window.rainMotion.compare(rows);
    return rows;
  }catch(e){$('result').textContent=String(e);throw e;}
  finally{
    running=false;controls.forEach(c=>c.disabled=false);
    $('save').disabled=$('peak').disabled=rows.length!==last;
  }
}
$('run').onclick=scan;
Object.assign(window.rainMotion,{scan,seek,getRows:()=>rows});
seek(1);
})();

// Field references and controlled tests are separate from numerical consistency.
(()=>{
const api=window.rainMotion;
const refs={
  hagibis:'https://www.data.jma.go.jp/stats/etrn/view/10min_s1.php?prec_no=45&block_no=47682&year=2019&month=10&day=12&view=',
  sixEvents:'https://asr.copernicus.org/articles/18/33/2021/',
  chiba:'https://www.data.jma.go.jp/stats/etrn/view/10min_s1.php?prec_no=45&block_no=47682&year=2019&month=9&day=9&view=',
  averaging:'https://www.jma.go.jp/jma/kishou/know/yougo_hp/kaze.html',
  huntsville:'https://amt.copernicus.org/articles/11/1377/2018/',
  irma:'https://asr.copernicus.org/articles/16/95/2019/'
};
// JMA Chiba, 2019-09-09 JST. End of 10 min, mean wind and maximum gust (m/s).
const station=[
  ['03:30',21.7,36.7],['03:40',23.5,41.7],['03:50',26.5,43.9],
  ['04:00',29.2,47.5],['04:10',30.0,47.0],['04:20',32.3,52.7],
  ['04:30',35.1,57.5],['04:40',27.8,44.4],['04:50',17.6,30.6],
  ['05:00',23.8,39.6],['05:10',28.6,45.2],['05:20',20.5,40.1]
];
// Bringi et al. (2018), Fig. 4c and accompanying discussion.
// Rounded published moments, not individual drop records.
const event={date:'2016-11-30',site:'Huntsville AL',diameter_mm:1.3,halfWidth_mm:0.1,
  before:{mean:5,sd:0.5},during:{mean:3.5,sd:1.5}};
const panel=document.createElement('section');
panel.id='observations';
panel.style.marginTop='12px';
panel.innerHTML='<strong>観測比較</strong>　「24秒を検査」で台風の風速と豪雨の落下速度を照合します。';
document.querySelector('footer').before(panel);

function moments(n,s,q){
  if(!n)return null;
  return {n,mean:s/n,sd:Math.sqrt(Math.max(0,q/n-(s/n)**2))};
}
function plane(rows){
  let n=0,s=0,q=0;
  for(const r of rows){n+=r.hits;s+=r.fallSum;q+=r.fallSq;}
  return moments(n,s,q);
}
function windWindow(){
  // Magnitude of prescribed horizontal air forcing only, not particle speed.
  const wind=[];
  let sum=0,peak=0;
  for(let i=0;i<2400;i++){
    const v=Math.hypot(WIND[0]-(STORM?squall(i/4).speed:0),WIND[2]);
    wind.push(v);sum+=v;
    if(i>=11){
      let total=0;
      for(let j=i-11;j<=i;j++)total+=wind[j];
      peak=Math.max(peak,total/12);
    }
  }
  return {mean:sum/2400,peak,gustFactor:peak/(sum/2400)};
}
function horizontal(rows,key="vx_mps"){
  if(!STORM)return null;
  // Positive lag means particle mean follows the forcing. Correlate changes
  // to avoid a broad maximum from the slow background drift.
  let best=-Infinity,lag=0;
  for(let k=-60;k<=60;k++){
    let xx=0,xy=0,yy=0,sx=0,sy=0,n=0;
    for(let i=61;i<rows.length-60;i++){
      const j=i+k;
      const x=rows[i].extraWind_mps-rows[i-1].extraWind_mps;
      const y=rows[j-1][key]-rows[j][key];
      xx+=x*x;yy+=y*y;xy+=x*y;sx+=x;sy+=y;n++;
    }
    const denom=Math.sqrt((xx-sx*sx/n)*(yy-sy*sy/n));
    if(denom>0){
      const r=(xy-sx*sy/n)/denom;
      if(r>best){best=r;lag=k;}
    }
  }
  return Number.isFinite(best)?{lagFrames:lag,lagSeconds:lag/60,correlation:best}:null;
}
function pairedTest(rows){
  if(!STORM)return null;
  const quiet=rows.find(r=>r.extraWind_mps===0 && r.front===0);
  const peak=rows.reduce((p,r)=>r.extraWind_mps>p.extraWind_mps?r:p);
  if(!quiet||peak.extraWind_mps<=0)return null;
  // Match the measured bin center, keeping v50 time selection.
  const init=diameters.indexOf(event.diameter_mm);
  const a=api.sample(quiet.time_s),b=api.sample(peak.time_s);
  let count=0;
  let sumA=0,sumB=0,qa=0,qb=0,slower=0;
  for(let id=0;id<COUNT;id++){
    if(param[id*3]!==init)continue;
    count++;
    const k=id*api.stride+5,va=-a[k],vb=-b[k];
    if(!Number.isFinite(va+vb))throw Error('落下速度の比較値が非有限です');
    sumA+=va;sumB+=vb;qa+=va*va;qb+=vb*vb;
    if(vb<va-0.01)slower++;
  }
  const before=moments(count,sumA,qa),during=moments(count,sumB,qb);
  return {quiet_s:quiet.time_s,peak_s:peak.time_s,before,during,slower,
    meanChange:during.mean-before.mean,sdChange:during.sd-before.sd,
    meanBias:during.mean-event.during.mean,sdBias:during.sd-event.during.sd,
    meanDecreases:during.mean<before.mean-0.01,spreadIncreases:during.sd>before.sd+0.01};
}
const fmt=x=>Number.isFinite(x)?x.toFixed(2):'—';
const stats=m=>m?fmt(m.mean)+' ± '+fmt(m.sd):'該当なし';
function compare(rows){
  const wind=windWindow(), lag=horizontal(rows),test=pairedTest(rows);
  const crossings={all:plane(rows),quiet:plane(rows.filter(r=>r.front<0.05)),
    strong:plane(rows.filter(r=>r.front>0.75))};
  function grouped(indices,filter){
    let n=0,s=0,q=0;
    for(const row of rows)if(filter(row))for(const i of indices){
      const key='d'+Math.round(diameters[i]*10)+'_';
      n+=row[key+'n'];s+=row[key+'sum'];q+=row[key+'sq'];
    }
    return moments(n,s,q);
  }
  const bySize=diameters.map((d,i)=>({
    diameter_mm:d,terminal_mps:terminal[i],tau_s:inertia?horizontalTau[i]:0,
    horizontal:horizontal(rows,'d'+Math.round(d*10)+'_vx'),
    quiet:grouped([i],r=>r.front<0.05),strong:grouped([i],r=>r.front>0.75)
  }));
  // Bringi et al. (2018) Figs. 3–5. Missing observed means stay null.
  // These bins share boundary diameters; never add their counts together.
  function binAt(d,strong){
    const indices=diameters.map((_,i)=>i).filter(i=>Math.abs(diameters[i]-d)<0.10001);
    return grouped(indices,strong?r=>r.front>0.75:r=>r.front<0.05);
  }
  const observedBin={quiet:binAt(1.3,false),strong:binAt(1.3,true)};
  const comparisons=[
    [1,false,3.88,0.44,'2016-04-11 MPS Fig.3'],
    [1.5,false,5.4,0.4,'2016-04-11 MPS Fig.3'],
    [1.3,false,5,0.5,'2016-11-30 2DVD Fig.4'],
    [1.3,true,3.5,1.5,'2016-11-30 2DVD Fig.4'],
    [2,true,null,1.5,'2016-11-30 E>1 Fig.5'],
    [3,true,null,1,'2016-11-30 E>1 Fig.5']
  ].map(([d,strong,mean,sd,source])=>{
    const model=binAt(d,strong);
    return {diameter_mm:d,halfWidth_mm:0.1,strong,source,observed:{mean,sd},model,
      meanBias:model&&mean!==null?model.mean-mean:null,sdBias:model?model.sd-sd:null};
  });
  const transport={upward:0,upwardForward:0,depthChanges:0};
  for(const r of rows){
    transport.upward+=r.up;transport.upwardForward+=r.risingForward;
    transport.depthChanges+=r.depthError;
  }
  const windows=station.map(([end,mean,peak])=>({end,mean,peak,gustFactor:peak/mean,
    meanBias:wind.mean-mean,peakBias:wind.peak-peak}));
  const response=test?(test.meanDecreases && test.spreadIncreases?'direction_agrees':'direction_mismatch'):'not_tested';
  const checks=rows.filter(r=>Number.isFinite(r.divAfter));
  const gridReport=fluid?{
    dims:fluid.dims,spacing_m:fluid.spacing,rate_Hz:fluid.hz,boundary:fluid.boundary,verticalBoundary:fluid.vented?'prescribed flux':fluid.bounded?'closed':'periodic',
    peakTopOut_m3s:fluid.bounded&&checks.length?Math.max(...checks.map(r=>r.topOut)):null,
    blocks:fluid.blocks,
    maxLeak:fluid.bounded&&checks.length?Math.max(...checks.map(r=>Math.max(r.wallLeak,r.floorLeak))):null,
    peakReverse_mps:fluid.bounded&&checks.length?Math.max(...checks.map(r=>r.backPeak)):null,
    flowSeed,profile:fluid.profile,damping:fluid.damping,baseForce:fluid.baseForce,
    gustForce:fluid.gustForce,samples:checks.length,
    rmsBefore:checks.length?Math.sqrt(checks.reduce((s,r)=>s+r.divBefore**2,0)/checks.length):null,
    rmsAfter:checks.length?Math.sqrt(checks.reduce((s,r)=>s+r.divAfter**2,0)/checks.length):null,
    maxAfter:checks.length?Math.max(...checks.map(r=>r.divAfter)):null,
    maxAbsComponent:checks.length?Math.max(...checks.map(r=>r.gridPeak)):null
  }:null;
  // Holdout data never feed the wind or the integrator. Published maxima
  // refer to turbulence bins pooled across six events, not event means.
  const strongRows=rows.filter(r=>r.front>.75);
  const sizeChecks=[2,3].map((d,i)=>{
    const vt=terminal[diameters.indexOf(d)],quiet=binAt(d,false),strong=binAt(d,true);
    const maxObservedPct=[6.25,10][i];
    const slowingPct=strong?100*(1-strong.mean/vt):null;
    return {diameter_mm:d,halfWidth_mm:.1,vt,quiet,strong,maxObservedPct,slowingPct,
      excessPoints:strong?slowingPct-maxObservedPct:null};
  });
  const below8=strongRows.reduce((s,r)=>s+r.below8mm3,0);
  const hagibis={station:'Chiba',endJST:'2019-10-12 21:20',mean:23.9,peak:40.3,gustFactor:40.3/23.9};
  const holdout={sizeChecks,april8:{observed:'majority below about 8 m/s',below8,
    fraction:sizeChecks[1].strong?below8/sizeChecks[1].strong.n:null},
    hagibis,windDelta:Object.fromEntries(['mean','peak','gustFactor'].map(k=>[k,wind[k]-hagibis[k]])),
    scope:'Different wind classifications and durations. JMA compared with prescribed input only.'};
  const split=fluid?.bounded?[1.3,2,3,4].map(d=>{
    const areas=[0,0,0,0];
    let omega=0,ratio=0,tilt=0,n=0,vt=0,fall=0,lift=0,slip2=0;
    diameters.forEach((diam,i)=>{
      if(Math.abs(diam-d)>.10001)return;
      const k='d'+Math.round(diam*10)+'_';
      for(const r of strongRows){
        n+=r[k+'n'];vt+=terminal[i]*r[k+'n'];fall+=r[k+'sum'];
        for(let j=0;j<4;j++)areas[j]+=r[k+'area'+j];
        omega+=r[k+'omega'];ratio+=r[k+'ratio'];tilt+=r[k+'tilt'];
        lift+=r[k+'lift'];slip2+=r[k+'slip2'];
      }
    });
    return n?{d,n,omegaRadS:omega/n,areaFactors:areas.map(x=>x/n),axisRatio:ratio/n,tiltDeg:tilt/n,vt:vt/n,fall:fall/n,lift:lift/n,relativeDeficit:(vt-fall-lift)/n,
      horizontalSlipRms:Math.sqrt(slip2/n)}:null;
  }).filter(Boolean):[];
  const impacts={count:rows.reduce((s,r)=>s+r.groundHits,0),invalid:rows.reduce((s,r)=>s+r.badImpact,0)};
  const report={impacts,split,holdout,gridReport,comparisons,transport,verticalTrend:response,observedHorizontalLag:'not_measured',
    sampling:{windStep_s:0.25,windWindow_s:600,gustWindow_s:3,particleWindow_s:24,
      particleRate_Hz:60,quietFrontBelow:0.05,strongFrontAbove:0.75,
      trendTolerance_mps:0.01,planeHeight_m:1},
    mode:rain3dInfo.mode,version:rain3dInfo.version,sources:refs,
    units:'m/s',station:'Chiba 2019-09-09 JST',stationWindows:windows,
    windInput600s:wind,plane1m24s:crossings,observed:event,
    fixedDiameterTest:test,bySize,observedBin,physics:{poolWaves,deformation,attitude,dropShape,coupling,fluid:!!fluid,nonlinear,spatial,inertia,airScale,eddyScale,stepHz},modelHorizontalResponse:lag,
    limitations:['Prescribed diameter mix and airflow, not measured fields','No measured horizontal lag',
      'Different sites and durations; reference comparisons only']};
  api.report=report;
  panel.innerHTML=`
  <p>抗力　${nonlinear?'相対速度の二乗':'線形'} ／ 乱流　${fluid?'3D 流体 32×16×32':spatial?'空間3次元':'鉛直2波'} ／ 積分　${stepHz} Hz</p>
  ${gridReport?.samples?`<p>圧力補正 ・ 全格子の発散 RMS　${gridReport.rmsBefore.toExponential(3)} → ${gridReport.rmsAfter.toExponential(3)} /s（0.5 秒ごとに ${gridReport.samples} 回）。${fluid.boundary} 境界の計算箱で局所風を計算。気象観測との一致は別評価です。</p>`:''}
  <nav><strong>観測比較　<small>内部の運動検査とは別評価</small></strong>
  <button id="report">比較結果 JSON</button><span>速度単位 m/s</span></nav>
  <p style="font-size:15px;color:#f5ca80">${!test?'強風の応答は豪雨モードで検査できます。':response==='direction_agrees'?'落下速度の平均とばらつきの変化方向が一致。大きさの一致は別途確認してください。':'観測と異なる傾向があります。強風時の落下速度の平均とばらつきを確認してください。'}　横方向の実測遅れは未判定。</p>
  <p>地面通過 ${impacts.count.toLocaleString()} 件（乾いた路面・画面外を含む） ・ 不整合 ${impacts.invalid} 件　形状モデル
  ${['dynamic','fixed','off'].map((key,i)=>{
    const search=new URLSearchParams(location.search);search.set('shape',key);
    search.delete('deformation');search.delete('attitude');
    const label=['変形＋傾き','扁平固定','v57 抗力'][i];
    return key===dropShape&&(key!=='dynamic'||(deformation==='lag'&&attitude==='torque'))?label:'<a href="?'+search+'">'+label+'</a>';
  }).join(' ／ ')}</p>
  <p>${[['deformation','変形',deformation],['attitude','姿勢',attitude]].map(([param,name,current])=>
    name+'　'+(param==='attitude'?['fixed','instant','lag','torque']:['fixed','instant','lag']).map((v,i)=>{
      const q=new URLSearchParams(location.search);
      q.set('shape','dynamic');q.set('deformation',deformation);q.set('attitude',attitude);q.set(param,v);
      const label=['固定','即時','遅延','トルク＋慣性'][i];
      return dropShape!=='off'&&current===v?label:'<a href="?'+q+'">'+label+'</a>';
    }).join(' ／ ')).join('　　 ')}　切替後に再検査</p>
  ${split.length?`<details open><summary>強風時の減速内訳 ・ 地上 1 m（m/s）</summary>
  <p>横風と鉛直抗力の連成　${['size','full','axial'].map((option,i)=>{
    const search=new URLSearchParams(location.search);search.set('coupling',option);
    const label=['粒径別','従来式','横風の寄与なし'][i];
    return option===coupling?label:'<a href="?'+search+'">'+label+'</a>';
  }).join(' ／ ')}　切替後に再検査</p>
  <table><thead><tr><th>mm</th><th>通過数</th><th>終端 V</th><th>対地 v</th><th>上昇流 w</th><th>相対速度の不足</th><th>水平滑り RMS</th><th>軸比</th><th>傾き °</th><th>角速さ rad/s</th></tr></thead>
  <tbody>${split.map(c=>`<tr><td>${c.d}</td><td>${c.n}</td><td>${fmt(c.vt)}</td><td>${fmt(c.fall)}</td><td>${fmt(c.lift)}</td><td>${fmt(c.relativeDeficit)}</td><td>${fmt(c.horizontalSlipRms)}</td><td>${dropShape==="off"?"—":fmt(c.axisRatio)}</td><td>${fmt(c.tiltDeg)}</td><td>${fmt(c.omegaRadS)}</td></tr>`).join('')}</tbody></table>
  ${dropShape!=='off'?`<p>同一の相対風で比較した投影面積倍率（両方固定 ／ 変形のみ ／ 姿勢のみ ／ 選択条件）<br>
  ${split.map(c=>c.d+' mm　'+c.areaFactors.map(a=>a.toFixed(4)).join(' ／ ')).join('<br>')}</p>`:''}
  <p>V − v = w + 相対速度の不足。後者には抗力と過去の風への追従遅れが含まれます。終端速度は実際の通過粒で加重平均。横風の寄与は同じ風の設定で式を切り替えて比較します。</p></details>`:''}
  <details open><summary>参考観測 ・ 2020 年の降雨 6 事例と東日本台風</summary>
  <table><thead><tr><th>粒径 ±0.1 mm</th><th>弱風 平均±SD</th><th>強風 平均±SD</th><th>強風 件数</th><th>減速率</th><th>観測最大</th><th>差 (pt)</th></tr></thead>
  <tbody>${sizeChecks.map(c=>`<tr><td>${c.diameter_mm}</td><td>${stats(c.quiet)}</td><td>${stats(c.strong)}</td><td>${c.strong?.n??0}</td><td>${fmt(c.slowingPct)}%</td><td>${c.maxObservedPct}%</td><td>${fmt(c.excessPoints)}</td></tr>`).join('')}</tbody></table>
  <p>減速率は中心粒径の終端速度に対する平均落下速度の低下率。<a href="${refs.sixEvents}" target="_blank" rel="noopener">図4・7と本文</a>の最大値は6事例を統合した乱流強度別の値。モデルの前線分類とは異なります。4月8日は3 mmの過半が約8 m/s未満。モデル強風時は ${holdout.april8.fraction==null?'該当なし':fmt(100*holdout.april8.fraction)+'%'}。</p>
  <p><a href="${refs.hagibis}" target="_blank" rel="noopener">台風19号 千葉 10月12日 21:20 終了</a>　日最大瞬間風速を含む10分間の平均 / 瞬間最大は 23.90 / 40.30 m/s。入力風は ${fmt(wind.mean)} / ${fmt(wind.peak)} m/s。突風率は観測 ${fmt(hagibis.gustFactor)}、入力 ${fmt(wind.gustFactor)}。格子風の地点予測ではありません。</p></details>
  <div class="obscols">
  <div><b>台風15号　千葉 2019-09-09</b>
  <label>観測区間の終了時刻（日本時間）
  <select id="period">${windows.map((w,i)=>`<option value="${i}" ${i===6?'selected':''}>${w.end}</option>`).join('')}</select></label>
  <table><thead><tr><th>風速</th><th>観測</th><th>入力風</th><th>差</th></tr></thead><tbody id="winds"></tbody></table>
  <p>同じシミュレーション先頭600秒を各観測区間と比較。水平風の大きさを0.25秒間隔で採り、12点移動平均の最大を使用。局所変位は除外。地形・高さ・風向と実時刻は一致させていません。</p>
  <p><a href="${refs.chiba}" target="_blank" rel="noopener">気象庁の10分値を抜粋・加工</a> ／ <a href="${refs.averaging}" target="_blank" rel="noopener">平均時間の定義</a></p></div>
  <div><b>豪雨　Huntsville 2016-11-30</b>
  <table><thead><tr><th>落下速度　平均 ± 標準偏差</th><th>弱い時</th><th>強い時</th></tr></thead><tbody>
  <tr><td>2DVD 観測 1.3 ± 0.1 mm</td><td>${stats(event.before)}</td><td>${stats(event.during)}</td></tr>
  <tr><td>1.3 mm 試験粒子・瞬時</td><td>${stats(test?.before)}</td><td>${stats(test?.during)}</td></tr>
  <tr><td>1.2〜1.4 mm 面通過</td><td>${stats(observedBin.quiet)}</td><td>${stats(observedBin.strong)}</td></tr>
  <tr><td>通常の描画粒子・全サイズ</td><td>${stats(crossings.quiet)}</td><td>${stats(crossings.strong)}</td></tr></tbody></table>
  <p>${test?`平均の減少 ${test.meanDecreases?'あり':'なし'} ／ ばらつきの増加 ${test.spreadIncreases?'あり':'なし'}。強風時の観測との差は平均 ${fmt(test.meanBias)}、標準偏差 ${fmt(test.sdBias)}。`:'通常雨では強風試験を行いません。'}</p>
  <p>描画粒子から1.3 mmの集団を抽出し、弱風時と追加風最大時を比較。鉛直風と乱流は仮定値。実測の風履歴は未入力です。変化の検出幅は暫定で0.01 m/sです。</p>
  <p>描画粒子は高さ1 mを横切った全粒径を集計。前線の面平均が0.05未満と0.75超の各区間で ${crossings.quiet?.n??0} 件 ／ ${crossings.strong?.n??0} 件。粒径の混合比は仮定値です。</p>
  <p><a href="${refs.huntsville}" target="_blank" rel="noopener">Bringi ほか（2018）図4c・本文</a></p></div></div>
  <details open><summary>観測との差　高さ 1 m の面通過、粒径幅 ±0.1 mm</summary>
  <table><thead><tr><th>直径 / 風</th><th>観測 平均 ± SD</th><th>計算 平均 ± SD</th><th>平均差</th><th>SD差</th><th>通過数</th></tr></thead>
  <tbody>${comparisons.map(c=>`<tr><td>${c.diameter_mm} mm / ${c.strong?'強':'弱'}</td><td>${c.observed.mean===null?'SD ≈ '+fmt(c.observed.sd):stats(c.observed)}</td><td>${stats(c.model)}</td><td>${fmt(c.meanBias)}</td><td>${fmt(c.sdBias)}</td><td>${c.model?.n??'—'}</td></tr>`).join('')}</tbody></table>
  <p>差は計算 − 観測（m/s）。1・1.5 mm は4月の弱い乱れ、他は11月の豪雨。2・3 mm は乱流指標 E &gt; 1 の標準偏差の概数のみ。風の分類と集計時間が異なる参考比較です。<a href="${refs.huntsville}" target="_blank" rel="noopener">図3〜5と本文</a></p>
  <p>上昇した延べ ${transport.upward.toLocaleString()} 粒区間のうち、奥行き方向の速度が正の区間は ${transport.upwardForward.toLocaleString()}。${spatial||nonlinear?"3次元の風や抗力で奥行き速度も変化します。":"奥行き速度の変化 "+transport.depthChanges+" 件。"}</p></details>
  <details open><summary>粒径別の運動　面通過の平均 ± 標準偏差</summary>
  <table><thead><tr><th>径 mm</th><th>終端 m/s</th><th>水平時定数 s</th><th>遅れ f</th><th>弱風 m/s</th><th>強風 m/s</th></tr></thead>
  <tbody>${bySize.map(d=>`<tr><td>${d.diameter_mm}</td><td>${fmt(d.terminal_mps)}</td><td>${fmt(d.tau_s)}</td><td>${d.horizontal?.lagFrames??'—'}</td><td>${stats(d.quiet)}</td><td>${stats(d.strong)}</td></tr>`).join('')}</tbody></table>
  <p>時定数は終端速度まわりの線形近似。遅れは速度変化の相関が最大になるフレーム差です。</p></details>
  <p>横方向の追従　${lag?`モデル内の遅れ ${lag.lagFrames} フレーム（60 Hz、相関 ${lag.correlation.toFixed(3)}）。追加風と全粒平均横速度の変化量を±1秒で照合。`:'突風なし。'}気象庁の集計値には粒の水平速度がなく、実測との遅れの一致は判定できません。</p>
  <p><a href="${refs.irma}" target="_blank" rel="noopener">Irma 外側雨帯の観測（図3）</a>でも乱れのピーク時に直径3 mm付近の一部で落下速度が低下。同じ乱流指標による割合は未判定です。</p>`;
  const period=panel.querySelector('#period');
  period.onchange=()=>{
    const w=windows[+period.value];
    panel.querySelector('#winds').innerHTML=[['10分平均','mean'],['最大瞬間（3秒）','peak'],['突風率（倍）','gustFactor']]
      .map(([label,key])=>`<tr><td>${label}</td><td>${fmt(w[key])}</td><td>${fmt(wind[key])}</td><td>${fmt(wind[key]-w[key])}</td></tr>`).join('');
  };
  period.onchange();
  panel.querySelector('#report').onclick=()=>{
    const a=document.createElement('a');
    a.href=URL.createObjectURL(new Blob([JSON.stringify(report,null,2)],{type:'application/json'}));
    a.download='observations-'+report.mode+'.json';a.click();
    setTimeout(()=>URL.revokeObjectURL(a.href),1000);
  };
  return report;
}
const style=document.createElement('style');
style.textContent=`.obscols{display:grid;grid-template-columns:1fr 1.25fr;gap:24px}
#observations table{width:100%;border-collapse:collapse;margin:10px 0}
#observations th,#observations td{text-align:right;padding:5px;border-bottom:1px solid #2a4154}
#observations tr>:first-child{text-align:left}#observations b{margin-bottom:8px}
@media(max-width:980px){.obscols{grid-template-columns:1fr}}`;
document.head.append(style);
api.compare=compare;
})();
