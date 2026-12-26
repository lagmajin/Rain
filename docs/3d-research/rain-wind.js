function createWindForcing({gl,STORM,mulberry,getVolume}){
const loc=(p,key)=>gl.getUniformLocation(p,key);
// One seeded event per 1.65 s slot. Latest possible end is 4.45 s
// after slot start, so three slots cover now and ±1 ms.
function gustPackets(t){
  const packets=new Float32Array(36);
  for(let i=0;i<3;i++){
    const slot=Math.floor(t/1.65)-i, r=mulberry(Math.imul(slot,7919)+143);
    const start=slot*1.65+0.85*r(), life=1.9+1.7*r();
    const z=2.4+8.8*r(), x=(r()-0.5)*z*0.8;
    const speed=2.2+1.8*r(), radius=2.6+2.0*r(), gain=0.85+0.65*r();
    for(let k=0;k<3;k++){
      const age=t+(k===0?0:k===1?-0.001:0.001)-start, u=Math.max(0,Math.min(1,age/life));
      const w=Math.min(1,u/0.32,(1-u)/0.55);
      const dt=age-life*0.43;
      packets.set([x-speed*dt,z+0.7*dt,1/(radius*radius),gain*w*w*(3-2*w)],4*(i+3*k));
    }
  }
  return packets;
}
// Seeded inter-arrival times. Cache event parameters, never frame state:
// a seek backwards or a different export frame rate gives the same sequence.
const frontRandom=mulberry(1360), fronts=[];
let nextFront=2.46;
function squall(t){
  // The shader can advance or delay the front by up to 0.52 seconds.
  while(nextFront<=t+0.52){
    const rise=0.14+0.12*frontRandom(), hold=0.30+0.46*frontRandom();
    const decay=1.45+0.85*frontRandom();
    fronts.push({start:nextFront,rise,end:rise+hold,decay,peak:12/(hold+0.5*(rise+decay))});
    const k=frontRandom(), u=frontRandom();
    nextFront+=k<0.42?1.65+0.85*u:k<0.69?3.3+2.5*u:8.5+6*u;
  }
  let lo=0, hi=fronts.length;
  while(lo<hi){
    const mid=Math.floor((lo+hi)/2);
    if(fronts[mid].start<=t+0.52) lo=mid+1;
    else hi=mid;
  }
  // 3.32 s maximum lifetime + 1.04 s spatial margin < 3 minimum gaps.
  // Earlier fronts have each contributed exactly 12 m of displacement.
  const first=Math.max(0,lo-3), packets=new Float32Array(12);
  let travel=12*first, speed=0;
  function ramp(x,d){
    const u=Math.min(1,Math.max(0,x/d));
    return [u*u*(3-2*u),d*u*u*u*(1-0.5*u)+Math.max(0,x-d)];
  }
  for(let i=first;i<lo;i++){
    const {start,rise,end,decay,peak}=fronts[i], age=t-start;
    if(age>end+decay+0.52){ travel+=12; continue; }
    packets.set([age,rise,end,decay],4*(i-first));
    const [a,A]=ramp(age,rise), [b,B]=ramp(age-end,decay);
    travel+=peak*(A-B);
    speed+=peak*(a-b);
  }
  return {packets,travel,speed};
}
function bindGusts(program,t){
  if(!STORM) return;
  gl.uniform4fv(loc(program,'uGust[0]'),gustPackets(t));
  const {packets,travel,speed}=squall(t);
  gl.uniform4fv(loc(program,'uFront[0]'),packets);
  gl.uniform2f(loc(program,'uDrift'),travel,speed);
  getVolume()?.bind(program,t);
}
const curtainGLSL=STORM?`
uniform vec4 uGust[9],uFront[3];
uniform vec2 uDrift;
float frontAt(vec3 p,float lag){
  float offset=clamp(0.054*p.x+0.026*(p.z-5.),-0.52,0.52);
  float remaining=1.0;
  for(int i=0;i<3;i++){
    vec4 f=uFront[i];
    if(f.y<=0.0) continue;
    float a=f.x+clamp(offset+lag,-.52,.52);
    float strength=smoothstep(0.,f.y,a)*(1.-smoothstep(f.z,f.z+f.w,a));
    remaining*=1.-strength;
  }
  return 1.-remaining;
}
float surge(vec3 p){return frontAt(p,0.);}
float pulse(vec3 p,int offset){
  float a=0.;
  for(int i=0;i<3;i++){
    vec4 g=uGust[offset+i];
    vec2 d=p.xz-g.xy;
    d.y*=0.8;
    float w=max(0.,1.-dot(d,d)*g.z);
    a+=g.w*w*w;
  }
  return a;
}
float bandHash(vec2 p){
  vec3 q=fract(p.xyx*vec3(.1031,.1030,.0973));
  q+=dot(q,q.yzx+33.33);
  return fract((q.x+q.y)*q.z);
}
float bandNoise(vec2 p){
  vec2 i=floor(p), f=fract(p);
  f=f*f*(3.-2.*f);
  return mix(mix(bandHash(i),bandHash(i+vec2(1,0)),f.x),
             mix(bandHash(i+vec2(0,1)),bandHash(i+1.),f.x),f.y);
}
float gustOffset(vec3 p,int offset){
  return -pulse(p,offset)*(0.38+0.98*exp(-p.y*0.47));
}
float inflowBand(vec3 p,float t){
  float g=pulse(p,0);
  float z=p.z-0.7*t;
  float x=p.x+2.6*t+0.40*uDrift.x+g*(0.38+0.98*exp(-p.y*0.47))-0.32*p.y;
  // Depth patches advect independently and stretch under vertical shear.
  // Avoid accumulating unbounded shear over long renders.
  float layer=bandNoise(vec2(.28*z+.17*p.y,.16*x-.33*t));
  float falling=bandNoise(vec2(.37*x-.21*z,.46*p.y+1.46*t+.32*z));
  float shear=bandNoise(vec2(.36*z+.48*p.y,.27*x-.49*t+.29*p.y));
  x+=(layer-.5)*(.75+.66*g)+(.5-falling)*.31
     +(shear-.5)*(.45+1.35*smoothstep(0.,3.,p.y));
  float warp=bandNoise(vec2(z*0.31+p.y*0.39,x*0.19-t*0.53));
  x+=(warp-0.5)*(1.8+g);
  float ridge=bandNoise(vec2(x*0.52+17.,z*0.14+0.12*p.y));
  float folds=bandNoise(vec2(x*1.36-0.18*z,z*0.23+p.y*0.42));
  float gaps=.58+.82*smoothstep(.18,.82,.41*layer+.32*falling+.27*shear);
  return gaps*smoothstep(0.28,0.85,0.66*ridge+0.25*folds+.09*falling+0.13*g)
         *(0.37+0.51*folds+0.68*g);
}
// RG stores two successive 30 Hz fields for smooth shutter-time sampling.
// Atlas rows are Y within a Z slab. Clamp at cell centres to avoid slab leakage.
uniform highp sampler2D uRainField;
uniform float uRainMix;
uniform bool uAdvected;
vec2 fieldAt(vec3 p){
  vec3 q=clamp((p-vec3(-10.,0.,1.))*vec3(3.2,32./12.,64./28.),vec3(.5),vec3(63.5,31.5,63.5));
  float z=q.z-.5;
  vec2 uv=vec2(q.x,q.y+32.*floor(z))/vec2(64.,2048.);
  return mix(textureLod(uRainField,uv,0.).rg,textureLod(uRainField,uv+vec2(0.,1./64.),0.).rg,fract(z));
}
float rainBand(vec3 p,float t){
  if(!uAdvected)return inflowBand(p,t);
  vec2 rho=fieldAt(p);
  return mix(rho.g,rho.r,uRainMix);
}
// Density before camera-distance and upper-altitude fades.
float sheetDensity(vec3 p,float t,float hit){
  // The gust drives the fluid; unresolved suspended spray increases
  // extinction during a front without replacing the advected structures.
  if(uAdvected){
    // Fine spray is entrained at different times along a sheared front.
    vec2 plane=vec2(.38*p.x+.25*p.z,.63*p.y-.18*p.z);
    float bow=bandNoise(plane+vec2(.79*t+.13*uDrift.x,.71*t));
    float eddy=bandNoise(vec2(.57*p.y+.32*p.z+.83*t,.34*p.x-.45*t-.26*p.z));
    float phaseLag=.27*(p.y-2.)+.62*(bow-.5)+.82*(eddy-.5);
    float entrained=.50*frontAt(p,phaseLag)+.25*frontAt(p,phaseLag-.26)+.25*frontAt(p,phaseLag+.20);
    float rho=rainBand(p,t);
    // Bounded response for mist entrainment. No rain scattering at zero density.
    return rho*.44+entrained*(.36*rho/(rho+.045)+.73*rho);
  }
  // A uniformly bright floor behind the front used to erase every gap.
  float pockets=bandNoise(vec2(.56*p.z+.27*p.y-.29*t,.37*p.x+.8*t+.13*uDrift.x));
  return rainBand(p,t)*(0.46+1.23*hit)+(.08+.38*pockets)*hit;
}
void localGust(inout vec3 p,inout vec3 v){
  float dx=gustOffset(p,0);
  // Centered material derivative: include particle travel through the gust.
  v.x+=(gustOffset(p+v*0.001,6)-gustOffset(p-v*0.001,3))*500.0;
  p.x+=dx;
}`:'';
  return {gustPackets,squall,bindGusts,curtainGLSL};
}
function createWindField({
  gpu,weather,forcing,physicsOptions,spatial,eddyScale,createRainFluid,
  mulberry,norm,cross,stepHz,airScale,liftGain,sceneGeometry
}){
  const {gl,makeRT,program,fsVS,bindTarget,drawFullscreen,loc}=gpu;
  const {STORM,WIND}=weather;
  const {curtainGLSL,bindGusts,squall}=forcing;
// The fixed clock and snapshots keep diagnostics, seeks and video in sync.
// The v53 wave field remains available for controlled comparisons.
const fluidProfile=['initial','decay','reduced'].includes(physicsOptions.get('profile'))?physicsOptions.get('profile'):'balanced';
const flowSeed=(Number(physicsOptions.get('flowSeed'))||9173)>>>0;
const boundary=['ground','periodic'].includes(physicsOptions.get('boundary'))?physicsOptions.get('boundary'):'street';
const fluid=spatial && physicsOptions.get('fluid')!=='0' && eddyScale
  ?createRainFluid(gl,program,mulberry(flowSeed),fluidProfile,boundary,physicsOptions.get('lid')!=='closed',sceneGeometry):null;
const flowGLSL=fluid?fluid.sampleGLSL:`
// Every polarization is perpendicular to its wave vector. The sum is
// solenoidal at fixed time. Coefficients normalize the vertical RMS.
vec3 turbulence(vec3 q,float time){
  vec3 a=vec3(0.);
  ${(()=>{
    const r=mulberry(8982),modes=[];
    const fmt=x=>x.toFixed(8);
    let power=0;
    for(let j=0;j<12;j++){
      const k=0.65*Math.pow(1.25,j),az=6.283185*r();
      const wave=[Math.cos(az)*k,(r()-0.5)*k,Math.sin(az)*k];
      const dir=norm(cross(wave,[r()-0.5,0.55*(r()-0.5),r()-0.5]));
      const amp=dir.map(x=>x*Math.pow(k,-1/3));
      power+=amp[1]**2/2;
      modes.push({wave,amp,phase:6.283185*r(),rate:(r()-0.5)*3*Math.sqrt(k)});
    }
    return modes.map(m=>'a+=vec3('+m.amp.map(x=>fmt(x/Math.sqrt(power)))+
      ')*sin(dot(q,vec3('+m.wave.map(fmt)+'))+time*('+fmt(m.rate)+')+'+fmt(m.phase)+');').join('\n');
  })()}
  return a;
}`;
// Passive scattering density independent of the mass-bearing rain solver.
// Advance once per wind tick. Only the top and upwind boundaries supply rain.
const rainVolume=STORM&&fluid&&physicsOptions.get('density')!=='legacy'?(()=>{
  const vao=gl.createVertexArray(),alloc=()=>makeRT(64,2048,true);
  let a=alloc(),b=alloc();
  const update=program(fsVS,`#version 300 es
precision highp float;
${curtainGLSL}
${flowGLSL}
uniform float clock,transport;
uniform vec3 driveWind;
out vec2 result;
void main(){
  float row=floor(gl_FragCoord.y/32.);
  vec3 q=vec3(gl_FragCoord.x,gl_FragCoord.y-32.*row,row+.5);
  vec3 p=vec3(-10.,0.,1.)+q*dx*.5;
  ${fluid.bounded?'if(inBuilding(p)){result=vec2(0.);return;}':''}
  vec3 wind=windFluctuation(p)${fluid.bounded?'':'+driveWind'};
  vec3 upstream=p-(wind*transport-vec3(0.,6.55,0.))/30.;
  float old=texelFetch(uRainField,ivec2(gl_FragCoord.xy),0).r;
  vec3 edge=min(upstream-vec3(-10.,0.,1.),vec3(10.,12.,29.)-upstream);
  // Blend in the ghost cells even for a sub-cell inflow.
  vec3 cover=clamp(edge/(dx*.5)+.5,0.,1.);
  float w=cover.x*cover.y*cover.z;
  float rho=fieldAt(upstream).r;
  if(w<1.){
    vec3 entry=upstream;
    entry.y=abs(entry.y-12.);
    float feed=bandNoise(vec2(.43*p.x+.39*p.z-.95*clock,.31*p.z+1.6*clock+.32*p.y));
    // Two independently varying inflows: fall time maps temporal
    // variation at the top boundary into vertical structure downstream.
    float fine=bandNoise(vec2(.87*p.x+.47*p.z-1.42*clock,.37*p.z+3.45*clock-.77*p.y));
    float source=.089+.22*inflowBand(entry,clock)+.14*feed*feed+.22*fine;
    rho=mix(source,rho,w);
  }
  ${fluid.bounded?'if(inBuilding(upstream))rho=0.;':''}
  result=vec2(rho,old);
}`);
  function bind(p,t){
    gl.activeTexture(gl.TEXTURE8);gl.bindTexture(gl.TEXTURE_2D,a.tex);gl.activeTexture(gl.TEXTURE0);
    gl.uniform1i(loc(p,'uRainField'),8);gl.uniform1i(loc(p,'uAdvected'),1);
    gl.uniform1f(loc(p,'uRainMix'),(t*fluid.hz+1e-8)%1);
  }
  function step(t,wind){
    gl.bindVertexArray(vao);gl.disable(gl.RASTERIZER_DISCARD);bindTarget(b);
    gl.useProgram(update);fluid.bind(update);bindGusts(update,t);
    gl.uniform1f(loc(update,'clock'),t);
    gl.uniform1f(loc(update,'transport'),physicsOptions.get('density')==='still'?0:1);
    gl.uniform3fv(loc(update,'driveWind'),wind);
    drawFullscreen();[a,b]=[b,a];
    gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.enable(gl.RASTERIZER_DISCARD);
  }
  function copy(src,dst){
    gl.bindFramebuffer(gl.FRAMEBUFFER,src.fbo);gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D,dst.tex);gl.copyTexSubImage2D(gl.TEXTURE_2D,0,0,0,0,0,64,2048);
    gl.bindFramebuffer(gl.FRAMEBUFFER,null);
  }
  return {step,bind,get field(){return a;},
    snapshot(){const dst=alloc();copy(a,dst);return dst;},
    restore(src){copy(src,a);},
    free(rt){gl.deleteTexture(rt.tex);gl.deleteFramebuffer(rt.fbo);}
  };
})():null;
  function driveWind(tick){
    const t=tick/stepHz-0.5/fluid.hz;
    function driveAt(s){
      const speed=STORM&&s>0?squall(s).speed:0;
      const f=Math.min(1.25,speed/8);
      return {f,wind:[WIND[0]-speed,airScale*((fluid.vented?liftGain:1.9)*f+0.24*Math.sin(1.86*s)-0.16*Math.sin(.83*s)),WIND[2]]};
    }
    const {wind,f}=driveAt(t);
    const prev=tick===-2*stepHz+stepHz/fluid.hz?[0,0,0]:driveAt(t-1/fluid.hz).wind;
    fluid.update(wind,f,wind.map((v,i)=>v-prev[i]));
    rainVolume?.step(tick/stepHz,wind);return wind;
  }
  return {fluidProfile,flowSeed,boundary,fluid,flowGLSL,rainVolume,driveWind};
}
