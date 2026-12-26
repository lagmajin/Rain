// Sub-grid wind waves use the prevailing horizontal wind. The established
// storm preset is the unit reference. This gain does not inject water.
function rainFacetGain(wind){
  const ratio=Math.hypot(wind[0],wind[2])/Math.hypot(2.6,.70);
  return Math.min(1.5,Math.pow(ratio,.78));
}

function createRainWater({finePool=false,
  gpu,roadNoise,roadSurface,PUD_LO,PUD_HI,impactGLSL,paramBuf,COUNT,
  secondaryWaves,sprayCount,poolWaves,diameters,groundDepthTexture
}){
  const {gl,makeRT,program,fsVS,bindTarget,drawFullscreen,loc}=gpu;
// Linear shallow-water height equation. RG = elevation and per-step change.
// Zero face conductance at a dry neighbour reflects the incoming wave.
const poolStepFS=`#version 300 es
precision highp float;
precision highp sampler2D;
uniform sampler2D state,bed;
uniform float decay;
out vec2 result;
float flux(ivec2 j,float d,float h){
  if(any(lessThan(j,ivec2(0)))||any(greaterThanEqual(j,textureSize(bed,0))))return 0.;
  float b=texelFetch(bed,j,0).r;
  return 2.*d*b/(d+b)*(texelFetch(state,j,0).r-h);
}
void main(){
  ivec2 i=ivec2(gl_FragCoord.xy);
  float d=texelFetch(bed,i,0).r;
  if(d<=0.){result=vec2(0.);return;}
  vec2 s=texelFetch(state,i,0).rg;
  ivec2 X=ivec2(1,0),Y=X.yx;
  float change=flux(i+X,d,s.x)+flux(i-X,d,s.x)+flux(i+Y,d,s.x)+flux(i-Y,d,s.x);
  float v=s.y+9.80665*${finePool?'(96./120.)*(96./120.)':'(64./60.)*(64./60.)'}*change;
  result=vec2(s.x+v,v)*decay;
}`;
function makePool(finePool){
  const size=finePool?'vec2(10.,5.)':'vec2(16.,12.)';
  const origin=finePool?'vec2(-5.,1.)':'vec2(-8.,1.)';
  const w=finePool?960:1024,h=finePool?480:768,alloc=()=>makeRT(w,h,true);
  const vao=gl.createVertexArray(),bed=alloc();
  let a=alloc(),b=alloc();
  const depthP=program(fsVS,`#version 300 es
precision highp float;
in vec2 vUv;out vec2 o;
${roadNoise}
void main(){
  vec2 worldXZ=${origin}+vUv*${size};
  vec3 hit=vec3(worldXZ.x,0.,worldXZ.y);
  float dist=distance(hit,vec3(0.,1.65,0.));
  ${roadSurface}
  float depth=pn<${(PUD_LO-.025).toFixed(3)}?0.:mix(.005,.032,smoothstep(${PUD_LO.toFixed(3)},${PUD_HI.toFixed(3)},pn));
  ${groundDepthTexture?`if(terrainDepth>=0.)depth=pn<${(PUD_LO-.025).toFixed(3)}?0.:terrainDepth;`:''}
  o=vec2(depth,0.);
}`);
  const solve=program(fsVS,poolStepFS);
  const splash=program(`#version 300 es

precision highp float;
layout(location=0) in vec2 corner;
${impactGLSL}
uniform float time,previous;
uniform highp sampler2D bed;
out vec2 delta;
flat out float strength;
flat out float skew;
void main(){
  vec2 st=(impact.xy-${origin})/${size};
  if(impact.z<=previous||impact.z>time||impact.w<=0.||
     any(lessThan(st,vec2(0.)))||any(greaterThanEqual(st,vec2(1.)))||
     texelFetch(bed,ivec2(st*vec2(textureSize(bed,0))),0).r==0.){
    gl_Position=vec4(2.,2.,0.,1.);return;
  }
  // Tangential momentum produces a downrange lip and a wider footprint.
  // Keep the source centred on the actual crossing. No frame noise.
  float speed=length(approach);
  vec2 axis=speed>.001?approach/speed:vec2(1.,0.);
  skew=speed/length(vec2(speed,max(.5,impact.w)));
  float size=impactPower();
  float stretch=1.+.68*skew*skew;
  float radius=.013+.012*size;
  strength=pow(size,1.45)/sqrt(stretch);
  delta=corner*3.;
  vec2 footprint=mat2(axis,vec2(-axis.y,axis.x))*(delta*radius*vec2(stretch,1.));
  gl_Position=vec4(2.*(st+footprint/${size})-1.,0.,1.);
}`,`#version 300 es
precision highp float;
uniform highp sampler2D bed;
in vec2 delta;flat in float strength;
flat in float skew;
out vec2 o;
void main(){
  if(texelFetch(bed,ivec2(gl_FragCoord.xy),0).r<=0.)discard;
  float r=dot(delta,delta);
  float cavity=(r-1.)*exp(-r);
  float forward=skew*delta.x*exp(-.86*r);
  o=strength*1.35*vec2(cavity+.54*forward,(.42*cavity+.68*forward)*${finePool?'.5':'1.'});
}`);
  gl.bindVertexArray(vao);bindTarget(bed);gl.useProgram(depthP);
  if(groundDepthTexture){gl.activeTexture(gl.TEXTURE10);gl.bindTexture(gl.TEXTURE_2D,groundDepthTexture);gl.uniform1i(loc(depthP,'uGroundDepth'),10);gl.activeTexture(gl.TEXTURE0);}
  drawFullscreen();
  gl.bindVertexArray(null);gl.bindFramebuffer(gl.FRAMEBUFFER,null);
  function tex(p,key,unit,rt){
    gl.activeTexture(gl.TEXTURE0+unit);gl.bindTexture(gl.TEXTURE_2D,rt.tex);
    gl.uniform1i(loc(p,key),unit);
  }
  function propagate(src,dst,depth,decay){
    gl.bindVertexArray(vao);bindTarget(dst);gl.useProgram(solve);
    tex(solve,'state',0,src);tex(solve,'bed',1,depth);
    gl.uniform1f(loc(solve,'decay'),decay);drawFullscreen();
  }
  function copy(src,dst){
    gl.bindFramebuffer(gl.FRAMEBUFFER,src.fbo);gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D,dst.tex);
    gl.copyTexSubImage2D(gl.TEXTURE_2D,0,0,0,0,0,w,h);
    gl.bindFramebuffer(gl.FRAMEBUFFER,null);
  }
  return {bed,propagate,get surface(){return a;},
    step(t,buf,beads,t0=t-1/60){
      gl.disable(gl.RASTERIZER_DISCARD);
      // Two half steps keep the Courant number below the 2D stability limit.
      if(finePool){
        propagate(a,b,bed,Math.sqrt(.970));
        [a,b]=[b,a];
      }
      propagate(a,b,bed,finePool?Math.sqrt(.970):.970);
      gl.useProgram(splash);tex(splash,'bed',1,bed);
      gl.bindBuffer(gl.ARRAY_BUFFER,buf);gl.enableVertexAttribArray(1);
      gl.enableVertexAttribArray(3);gl.vertexAttribPointer(3,2,gl.FLOAT,false,88,80);
      gl.vertexAttribDivisor(3,1);
      gl.vertexAttribPointer(1,4,gl.FLOAT,false,88,48);gl.vertexAttribDivisor(1,1);
      gl.bindBuffer(gl.ARRAY_BUFFER,paramBuf);gl.enableVertexAttribArray(2);
      gl.vertexAttribPointer(2,3,gl.FLOAT,false,0,0);gl.vertexAttribDivisor(2,1);
      gl.uniform1f(loc(splash,'previous'),t0);
      gl.uniform1f(loc(splash,'time'),t);gl.enable(gl.BLEND);gl.blendFunc(gl.ONE,gl.ONE);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP,0,4,COUNT);
      if(beads&&secondaryWaves)drawReturns(splash,beads);
      gl.disable(gl.BLEND);gl.bindFramebuffer(gl.FRAMEBUFFER,null);
      gl.enable(gl.RASTERIZER_DISCARD);gl.activeTexture(gl.TEXTURE0);
      [a,b]=[b,a];
    },
    snapshot(){const dst=alloc();copy(a,dst);return dst;},
    restore(src){copy(src,a);},
    free(rt){gl.deleteFramebuffer(rt.fbo);gl.deleteTexture(rt.tex);}
  };
}
const pool=poolWaves?makePool(false):null;
if(pool&&finePool){
  // The full bed remains the single source for splash depth and audio.
  const near=makePool(true),base={...pool};
  pool.near=near;
  pool.step=(...args)=>{base.step(...args);near.step(...args);};
  pool.snapshot=()=>[base.snapshot(),near.snapshot()];
  pool.restore=([far,local])=>{base.restore(far);near.restore(local);};
  pool.free=([far,local])=>{base.free(far);near.free(local);};
}
// Interleaved xyz/birth, velocity/diameter, and last xz/time/down-speed.
// A return is an event, never a new source of spray.
function drawReturns(p,buf){
  gl.bindBuffer(gl.ARRAY_BUFFER,buf);
  for(const [slot,n,offset] of [[1,4,32],[2,1,28],[3,2,16]]){
    gl.enableVertexAttribArray(slot);gl.vertexAttribPointer(slot,n,gl.FLOAT,false,48,offset);
    gl.vertexAttribDivisor(slot,1);
  }
  gl.uniform1i(loc(p,'secondary'),1);
  gl.drawArraysInstanced(gl.TRIANGLE_STRIP,0,4,sprayCount);
  gl.uniform1i(loc(p,'secondary'),0);
}
// Cumulative volumes in mm³, separate from the signed, damped optical wave field.
// 125 mm cells, with a guard ring retaining deposits outside the visible street.
const volumeGLSL=`
ivec2 waterCell(vec2 xz){
  return clamp(ivec2(floor((xz+vec2(12.,0.))*8.))+1,ivec2(0),ivec2(193,241));
}
`;
const waterBudget=(()=>{
  const w=194,h=243,vao=gl.createVertexArray();
  const alloc=()=>makeRT(w,h,false,true);
  const direct=!!gl.getExtension('EXT_float_blend');
  let total=alloc(),scratch=direct?null:makeRT(w,h),next=direct?null:alloc();
  const deposit=program(`#version 300 es
precision highp float;
layout(location=0) in vec4 primary;
layout(location=1) in float bin;
layout(location=2) in vec4 bead;
layout(location=3) in vec4 velocity;
layout(location=4) in vec4 landing;
layout(location=5) in float previousRain;
layout(location=6) in float previousLanding;
layout(location=7) in float spinTag;

out vec4 volume;
const float mm[${diameters.length}]=float[](${diameters.map(d=>d.toFixed(2)).join(',')});
${volumeGLSL}
float sphere(float d){return .5235987756*d*d*d;}
void main(){
  gl_PointSize=1.;gl_Position=vec4(2.,2.,0.,1.);volume=vec4(0.);
  bool rain=gl_VertexID==0;
  // Last row is a separate ledger of incident rain captured at the glass.
  if(rain&&spinTag<0.){
    if(gl_InstanceID%4==0){
      volume.r=sphere(mm[int(bin)]);
      gl_Position=vec4((vec2((gl_InstanceID/4)%194,242)+.5)/vec2(194.,243.)*2.-1.,0.,1.);
    }
    return;
  }
  vec4 hit=rain?primary:landing;
  // Compare successive committed records. A rounded crossing time can
  // coincide with the left edge even when the event first appeared now.
  if(hit.w==0.||hit.z==(rain?previousRain:previousLanding))return;
  float v=sphere(velocity.w);
  if(rain){
    volume.r=(gl_InstanceID%4)==0?sphere(mm[int(bin)]):0.;
    volume.g=bead.w==primary.z?v:0.;
  }else if(hit.w>0.)volume.b=v;
  else volume.a=v;
  gl_Position=vec4((vec2(waterCell(hit.xy))+.5)/vec2(194.,243.)*2.-1.,0.,1.);
}`,`#version 300 es
precision highp float;
in vec4 volume;out vec4 o;
void main(){o=volume;}`);
  const add=direct?null:program(fsVS,`#version 300 es
precision highp float;
uniform highp sampler2D a,b;
out vec4 o;
void main(){ivec2 i=ivec2(gl_FragCoord.xy);o=texelFetch(a,i,0)+texelFetch(b,i,0);}`);
  function copy(src,dst){
    gl.bindFramebuffer(gl.FRAMEBUFFER,src.fbo);gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D,dst.tex);gl.copyTexSubImage2D(gl.TEXTURE_2D,0,0,0,0,0,w,h);
    gl.bindFramebuffer(gl.FRAMEBUFFER,null);
  }
  function step(drops,beads,oldDrops,oldBeads){
    gl.disable(gl.RASTERIZER_DISCARD);gl.bindVertexArray(vao);bindTarget(scratch||total);
    if(scratch)gl.clearBufferfv(gl.COLOR,0,new Float32Array(4));
    gl.useProgram(deposit);
    function stream(i,buf,n,stride,offset,divisor){
      gl.bindBuffer(gl.ARRAY_BUFFER,buf);gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i,n,gl.FLOAT,false,stride,offset);gl.vertexAttribDivisor(i,divisor);
    }
    stream(0,drops,4,88,48,4);stream(1,paramBuf,1,12,0,4);
    for(let i=0;i<3;i++)stream(i+2,beads,4,48,i*16,1);
    gl.enable(gl.BLEND);gl.blendFunc(gl.ONE,gl.ONE);
    stream(7,drops,1,88,76,4);
    stream(5,oldDrops,1,88,56,4);stream(6,oldBeads,1,48,40,1);
    gl.drawArraysInstanced(gl.POINTS,0,2,sprayCount);
    gl.disable(gl.BLEND);
    if(scratch){
      bindTarget(next);gl.vertexAttribDivisor(0,0);gl.useProgram(add);
      for(const [name,unit,rt] of [['a',0,total],['b',1,scratch]]){
        gl.activeTexture(gl.TEXTURE0+unit);gl.bindTexture(gl.TEXTURE_2D,rt.tex);
        gl.uniform1i(loc(add,name),unit);
      }
      drawFullscreen();[total,next]=[next,total];
    }
    gl.activeTexture(gl.TEXTURE0);gl.bindFramebuffer(gl.FRAMEBUFFER,null);
    gl.enable(gl.RASTERIZER_DISCARD);
  }
  function read(beadBuffer){
    const data=new Float32Array(w*h*4),sum=[0,0,0,0];
    gl.bindFramebuffer(gl.FRAMEBUFFER,total.fbo);gl.readPixels(0,0,w,h,gl.RGBA,gl.FLOAT,data);
    gl.bindFramebuffer(gl.FRAMEBUFFER,null);
    let glassInput=0;
    for(let i=0;i<data.length-4*w;i++)sum[i%4]+=data[i];
    for(let i=data.length-4*w;i<data.length;i+=4)glassInput+=data[i];
    const a=new Float32Array(sprayCount*12);
    gl.bindBuffer(gl.ARRAY_BUFFER,beadBuffer);gl.getBufferSubData(gl.ARRAY_BUFFER,0,a);
    let air=0;
    for(let i=0;i<a.length;i+=12)if(a[i+11]===0)air+=Math.PI/6*a[i+7]**3;
    const [rain,lift,returned,wall]=sum,road=rain-lift+returned;
    return {direct,rain,glassInput,lift,returned,road,air,wall,residual:rain-road-air-wall};
  }
  return {read,step,get texture(){return total.tex;},
    snapshot(){const dst=alloc();copy(total,dst);return dst;},
    restore(src){copy(src,total);},
    free(rt){gl.deleteFramebuffer(rt.fbo);gl.deleteTexture(rt.tex);}
  };
})();
  return {pool,drawReturns,volumeGLSL,waterBudget};
}

function waterShaders({diameters,interference,COUNT,physicsOptions,H,tanH,sceneGeometry,PUD_LO,groundDepth,groundFallback}){
// ---- splash shader (crown droplets, instanced, additive) ----
// Impact is the last downward plane crossing, in displayed XZ, time and m/s.
const impactGLSL=`
layout(location=1) in vec4 impact;
layout(location=3) in highp vec2 approach;
vec2 incidence(){
  return approach/length(vec3(approach,max(.5,impact.w)));
}
layout(location=2) in vec3 attr;
const float impactD[${diameters.length}]=float[](${diameters.map(d=>d.toFixed(2)).join(',')});
uniform bool secondary;
float impactPower(){
  // Secondary attr.x stores bead diameter in mm, not the primary bin.
  if(secondary)return clamp(.23*pow(attr.x*attr.x*attr.x*impact.w*impact.w,.28),.035,.29);
  float d=impactD[int(attr.x)];
  return clamp(pow(d*d*d*impact.w*impact.w/420.,.28),.12,1.65);
}
`;
// Add signed height gradients (XY), signed height (Z), and sum of
// absolute packet heights (W). Keep sign through the additive FP16 pass.
const rippleVS=`#version 300 es
precision highp float;
layout(location=0) in vec2 corner;
uniform float uT;
${impactGLSL}
out vec2 delta;
flat out vec4 wave;
flat out vec4 basis;
flat out float eventVariety;
void main(){
  float power=impactPower();
  float age=(uT-impact.z)/((.21+.18*power)*(secondary?.70:1.));
  if(age<=0.||age>=1.||impact.w<=0.){gl_Position=vec4(2.,2.,0.,1.);return;}
  float radius=(secondary?.64:1.)*(.092+.115*power)*age*(1.28-.28*age);
  float width=(.010+.006*power)*(.85+.48*age);
  // Stretch and displace the early lip, relaxing toward a circular wave.
  vec2 inc=incidence();
  float skew=length(inc);
  vec2 axis=skew>.001?inc/skew:vec2(1.,0.);
  float bias=skew*(1.-smoothstep(.08,.96,age));
  float stretch=1.+.88*bias*bias;
  basis=vec4(axis,1./stretch,bias);
  delta=corner*(radius+3.*width);
  vec2 world=axis*(delta.x*stretch+.50*bias*radius)+vec2(-axis.y,axis.x)*delta.y;
  wave=vec4(radius,width,age,power);
  eventVariety=fract(sin(dot(impact.xyz,vec3(12.9898,78.233,19.13)))*43758.5453);
  gl_Position=vec4((impact.xy+world-vec2(-12.,0.))/vec2(24.,30.)*2.-1.,0.,1.);
}`;
const rippleFS=`#version 300 es
precision highp float;
in vec2 delta;
flat in vec4 wave;
flat in vec4 basis;
flat in float eventVariety;
out vec4 o;
void main(){
  float r=length(delta)+1e-6;
  // Inverse transpose maps the packet gradient back to road coordinates.
  vec2 normal=(basis.xy*(delta.x*basis.z)+vec2(-basis.y,basis.x)*delta.y)/r;
  float x=(r-wave.x)/wave.y;
  float amp=smoothstep(0.,.08,wave.z)*(1.-smoothstep(.08,1.,wave.z))*wave.w;
  amp*=1.+.78*basis.w*delta.x/r;
  ${interference?`
  // Outward packet with a trailing trough and a weaker second crest.
  // All packets use the same height unit. Differentiate before summing.
  float developed=smoothstep(.035,.11,wave.x);
  vec3 u=vec3(x,x+2.15,x+4.35);
  vec3 rate=vec3(1.,.82,.98);
  vec3 lobes=amp*vec3(1.,-.69*developed,.29*developed)*exp(-rate*u*u);
  float height=dot(lobes,vec3(1.));
  float slope=.016*dot(2.*rate*u,lobes)/wave.y;
  float pin=exp(-dot(delta,delta)/(.00020+.00008*eventVariety))
    *(1.-smoothstep(.05,.22,wave.z))*(.12+.13*eventVariety)*wave.w;
  o=vec4(slope*normal,height,abs(height)+pin);
  `:`
  float crest=exp(-x*x)*amp;
  float trail=exp(-.85*(x+2.6)*(x+2.6))*smoothstep(.035,.095,wave.x)*amp;
  o=vec4((crest-.54*trail)*normal,vec2(crest,.45*trail)*smoothstep(.018,.18,wave.x)*.66);`}
}`;
// The trajectory is in world space. Only the optical footprint faces the camera.
const sprayCount=COUNT*4;
const secondaryWaves=physicsOptions.get('secondary')!=='0';
const splVS=`#version 300 es
precision highp float;
layout(location=0) in vec2 corner;
layout(location=1) in vec4 pos;
layout(location=2) in vec4 vel;
layout(location=3) in vec4 contaminant;
uniform mat4 uVP;
uniform vec3 uCam,uLamp,uRight,uUp;
uniform float uT,exposure,uGrime;
out vec2 uv;
out vec3 energy;
void main(){
  if(vel.w<=0.||pos.y<=0.){gl_Position=vec4(2.,2.,2.,1.);return;}
  vec3 position=pos.xyz;
  float dist=distance(uCam,position);
  float pixel=dist/${(H/(2*tanH)).toFixed(3)};
  float r=.00023+.00225*vel.w;
  float width=max(.61*pixel,r);
  vec2 motion=vec2(dot(vel.xyz,uRight),dot(vel.xyz,uUp))*exposure;
  vec2 dir=length(motion)>.00001?normalize(motion):vec2(0.,1.);
  float along=min(length(motion)*.20,width*1.85)+width;
  uv=corner*2.;
  vec2 off=dir*along*uv.y+vec2(-dir.y,dir.x)*width*uv.x;
  vec3 wp=position+off.x*uRight+off.y*uUp;
  gl_Position=uVP*vec4(wp,1.);
  float lamp=1./(1.+.3*dot(uLamp-position,uLamp-position));
  float fade=smoothstep(0.,.014,uT-pos.w)*smoothstep(0.,.009,pos.y);
  energy=(vec3(.34,.43,.56)+vec3(1.,.72,.4)*lamp)*fade*r*r/(width*along);
  float concentration=contaminant.x/max(.000001,.5235987756*vel.w*vel.w*vel.w);
  energy*=mix(vec3(1.),vec3(.80,.72,.60),uGrime*(1.-exp(-concentration*60.)));
}`;
const splFS=`#version 300 es
precision highp float;
in vec2 uv;in vec3 energy;
out vec4 o;
void main(){o=vec4(energy*(.78*exp(-dot(uv,uv)*1.65)+.22*exp(-dot(uv,uv)*.62)),0.);}`;

const roadNoise=`${groundDepth?'uniform highp sampler2D uGroundDepth;':''}
float h(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
float h1(float n){return fract(sin(n*127.1)*43758.5453);}
float n(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
  return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y);}
float fbm(vec2 p){float s=0.,a=.5;for(int i=0;i<5;i++){s+=a*n(p);p=p*2.02+vec2(3.7,1.9);a*=.5;}return s;}
`;
const roadSurface=`    // warp the puddle noise with a slow second noise: breaks the regular bands the
    // perspective squeezes together near the horizon
    vec2 pw=hit.xz+vec2(fbm(hit.xz*.09+vec2(5.2,1.7)),fbm(hit.xz*.09+vec2(9.4,4.1)))*2.6;
    float pnC=fbm(pw*.32+vec2(1.3,8.1));                      // large puddle mask
    // road micro detail: fine aggregate grain and tiny noise slopes (irregular, no visible tiling)
    float grain=fbm(hit.xz*57.0+vec2(2.1,7.4));
    vec2 mslope=vec2(fbm(hit.xz*15.0+vec2(3.7,1.1)),fbm(hit.xz*17.0+vec2(8.3,5.9)))-0.5;
    ${physicsOptions.get('bg')==='misty_pines'?`
    // Continuous soil wetness. No staggered joints in depth or reflection.
    float pLod=exp(-dist/26.),pjoint=0.,pin=0.;
    vec2 sTilt=vec2(0.),pq=vec2(0.);
    float sTone=fbm(pw*3.1+mslope*.14);
    float stoneWet=.35+.65*fbm(pw*1.7+vec2(2.8,4.2));
    `:`
    // stone pavers: staggered rows of rounded setts. Joints between stones, a small random tilt
    // and a wetness per stone. The stone tone is warm grey-brown to match the HDRI street stones.
    float pLod=exp(-dist/26.0);
    const vec2 PS=vec2(0.140,0.112);
    float prow=floor(hit.z/PS.y);
    float poff=0.5*mod(prow,2.0)+(h(vec2(prow,7.3))-0.5)*0.40;
    vec2 pc=vec2(hit.x/PS.x+poff,hit.z/PS.y);
    vec2 pid=floor(pc);
    vec2 pq=fract(pc)-0.5+(vec2(h(pid+vec2(1.3,2.7)),h(pid+vec2(5.1,3.9)))-0.5)*0.10;
    vec2 pa=abs(pq);
    float psd=length(max(pa-vec2(0.365,0.350),0.0))-0.090;   // rounded sett, negative inside the stone
    float pjoint=(1.0-smoothstep(-0.070,0.070,psd))*pLod;    // 1 in the joint, 0 far away
    float pin=(1.0-smoothstep(0.070,-0.070,psd))*pLod;        // 1 on the stone top
    float sWet=h(pid+vec2(9.1,4.2));                          // per-stone wetness
    float sTone=h(pid+vec2(3.3,8.8));                         // per-stone tone
    vec2 sTilt=vec2(h(pid+vec2(6.7,2.1)),h(pid+vec2(4.9,7.5)))-0.5;
    float stoneWet=mix(0.28+0.72*sWet,1.0,pjoint);            // joints hold water
    `}
    // puddle shape: large mask + medium-scale breakup + fine smooth unevenness (noise at stone scale,
    // so the edge breaks along the paving instead of one smooth amoeba). Joints keep a little more water.
    float pnF=fbm(pw*1.9+vec2(7.2,1.3));
    float pnS=n(hit.xz*vec2(5.2,7.1)+vec2(3.3,8.8));
    float pn=pnC+(pnF-0.48)*0.28+(pnS-0.5)*0.045+${physicsOptions.get('bg')==='misty_pines'?'(sTone-.5)*.042':'(pjoint-0.30)*0.030*pLod'};
    ${groundDepth ? `vec2 groundUV=(hit.xz-vec2(-8.,1.))/vec2(16.,12.);
    float terrainDepth=${groundFallback?'-1.':'0.'};
    if(all(greaterThanEqual(groundUV,vec2(0.)))&&all(lessThan(groundUV,vec2(1.)))) terrainDepth=texture(uGroundDepth,groundUV).r;
    if(terrainDepth>=0.)pn=mix(${(PUD_LO-.05).toFixed(6)},${(PUD_LO+.15).toFixed(6)},clamp(terrainDepth/.032,0.,1.));` : ''}
    // Covered ground does not receive this exposed-puddle model.
    ${sceneGeometry?.some(b=>b.min[1]<=0) ? `if(${sceneGeometry.filter(b=>b.min[1]<=0).map(b=>`(hit.x>=${Number(b.min[0]).toFixed(6)}&&hit.x<${Number(b.max[0]).toFixed(6)}&&hit.z>=${Number(b.min[2]).toFixed(6)}&&hit.z<${Number(b.max[2]).toFixed(6)})`).join('||')})pn=${(PUD_LO-.1).toFixed(6)};` : ''}
`;
  return {impactGLSL,rippleVS,rippleFS,sprayCount,secondaryWaves,splVS,splFS,roadNoise,roadSurface};
}

// Optical envelope of unresolved spray, tied to the primary impact clock.
// This does not inject a second particle mass into the water solver.
function createImpactMist({gl,program,impactGLSL,amount}){
  const p=program(`#version 300 es
precision highp float;
${impactGLSL}
layout(location=0) in vec2 corner;
uniform mat4 vp;
uniform vec3 wind,eye,right,up,lamp;
uniform float time;
out vec2 uv;
out vec3 light;
out float seed;
void main(){
  float age=time-impact.z;
  seed=fract(sin(dot(impact.xy,vec2(31.37,17.83)))*438.37);
  float life=.30+.28*seed;
  float t=age/life;
  if(impact.w<=0.||t<0.||t>=1.){gl_Position=vec4(2.,2.,2.,1.);return;}
  float power=impactPower();
  float calm=1.-smoothstep(2.5,8.,length(wind));
  vec3 center=vec3(impact.x,0.,impact.y);
  float puff=sqrt(t);
  center.xz+=wind.xz*age*(.12+.22*t)+incidence()*.10*puff;
  center.y=(.02+.14*puff)*(.55+.65*seed)*power;
  float w=(.035+.21*puff)*(.55+.55*power);
  vec3 world=center+right*w*corner.x+up*center.y*corner.y;
  world.xz+=wind.xz*corner.y*.022*puff;
  gl_Position=vp*vec4(world,1.);
  uv=corner;
  float fade=smoothstep(0.,.10,t)*(1.-smoothstep(.16,1.,t));
  float dist=distance(eye,center);
  float back=1./(1.+.25*dot(lamp-center,lamp-center));
  light=(vec3(.48,.64,.82)+back*vec3(1.,.76,.45))*
    (${amount.toFixed(4)}*(.003+.013*calm)*fade*power*power*exp(-.10*dist)*smoothstep(.6,1.6,dist));
}`,`#version 300 es
precision highp float;
in vec2 uv;
in vec3 light;
in float seed;
out vec4 color;
void main(){
  vec2 q=uv;
  q.x+=.15*sin(q.y*4.+seed*32.)*q.y;
  q.y+=.10*sin(q.x*7.+seed*18.);
  float d=dot(q,q);
  float wisps=.83+.17*sin(10.*q.x+seed*27.+2.*sin(4.*q.y));
  color=vec4(light*wisps*exp(-3.2*d)*(1.-smoothstep(.65,1.,dot(uv,uv))),0.);
}`);
  return (solver,t,matrix,view,wind,lamp,count)=>{
    if(!amount)return;
    gl.useProgram(p);solver.bindImpact();
    gl.uniformMatrix4fv(gl.getUniformLocation(p,'vp'),false,matrix);
    gl.uniform1f(gl.getUniformLocation(p,'time'),t);
    for(const [name,v] of Object.entries({eye:view.eye,right:view.right,up:view.up,wind,lamp}))
      gl.uniform3fv(gl.getUniformLocation(p,name),v);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP,0,4,count);
  };
}
