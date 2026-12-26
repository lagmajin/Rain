// Sub-grid wind waves use the prevailing horizontal wind. The established
// storm preset is the unit reference. This gain does not inject water.
function rainFacetGain(wind){
  const ratio=Math.hypot(wind[0],wind[2])/Math.hypot(2.6,.70);
  return Math.min(1.5,Math.pow(ratio,.78));
}

// Wind setup with a closed outer boundary and moving interior shorelines. R is displacement in mm, GB are east/north
// face discharges (mm m/s). A stores the original wet depth in mm.
// Each face is evaluated in the same order from both cells. Its donor
// may spend at most a quarter of its remaining column per step.
// Re-flood at the solver resolution: interpolating depths and heights
// separately across shorelines creates a pressure head even in still air.
function catchmentBed(gl,heights,stones){
  const w=256,h=192,ground=new Float32Array(w*h);
  const at=(x,z)=>heights[Math.max(0,Math.min(95,z))*128+Math.max(0,Math.min(127,x))];
  for(let j=0;j<h;j++)for(let i=0;i<w;i++){
    const x=i*.5-.25,z=j*.5-.25,a=Math.floor(x),b=Math.floor(z),u=x-a,v=z-b;
    ground[j*w+i]=(1-v)*((1-u)*at(a,b)+u*at(a+1,b))+v*((1-u)*at(a,b+1)+u*at(a+1,b+1));
  }
  if(stones)for(let i=0;i<ground.length;i++)ground[i]+=stones.coarse[i];
  const depth=rainGroundDepressions(ground,w,h,1);
  const data=new Float32Array(2*w*h);
  for(let i=0;i<depth.length;i++){data[2*i]=depth[i];data[2*i+1]=ground[i];}
  const tex=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,tex);
  gl.texImage2D(gl.TEXTURE_2D,0,gl.RG32F,w,h,0,gl.RG,gl.FLOAT,data);
  for(const key of [gl.TEXTURE_MIN_FILTER,gl.TEXTURE_MAG_FILTER])gl.texParameteri(gl.TEXTURE_2D,key,gl.NEAREST);
  // Reconstruct a water column above bare soil on the two wave grids.
  // Only a flooded coarse cell has water above the averaged obstacle.
  const rest=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,rest);
  const column=depth.map((d,i)=>d>0?d+(stones?.coarse[i]||0):0);
  gl.texImage2D(gl.TEXTURE_2D,0,gl.R16F,w,h,0,gl.RED,gl.FLOAT,column);
  for(const k of [gl.TEXTURE_MIN_FILTER,gl.TEXTURE_MAG_FILTER])gl.texParameteri(gl.TEXTURE_2D,k,gl.LINEAR);
  for(const k of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T])gl.texParameteri(gl.TEXTURE_2D,k,gl.CLAMP_TO_EDGE);
  return {tex,rest};
}
// Each 125 mm rain cell covers four 62.5 mm solver cells. The cumulative
// depth is added to the reference surface, never integrated a second time.
const waterSourceGLSL=`
uniform highp sampler2D deposits;
float depositedDepth(ivec2 i){
  vec3 v=texelFetch(deposits,ivec2(33,9)+i/2,0).rgb;
  return (v.r-v.g+v.b)/15625.;
}`;
function createWindSetup(gpu,bed,wind,spill=false,ledger=null){
  const {gl,program,fsVS,makeRT,bindTarget,drawFullscreen,loc}=gpu;
  const w=256,h=192,alloc=()=>makeRT(w,h,false,true),vao=gl.createVertexArray();
  let a=alloc(),b=alloc();
  const solve=program(fsVS,`#version 300 es
precision highp float;
precision highp sampler2D;
uniform sampler2D history,bed,wind;
${ledger?waterSourceGLSL:''}
out vec4 result;
const float dt=1./60., invDx=16.;
struct Cell { vec4 s; float bottom; };
Cell column(ivec2 p){
  if(any(lessThan(p,ivec2(0)))||any(greaterThanEqual(p,textureSize(history,0))))
    return Cell(vec4(0.),1.e5);
  vec2 st=(vec2(p)+.5)/vec2(textureSize(history,0));
  vec4 s=texelFetch(history,p,0);
  vec2 geometry=1000.*texelFetch(bed,ivec2(st*vec2(textureSize(bed,0))),0).rg;
  s.a=geometry.r;
  s.r+=${ledger?'depositedDepth(p)':'0.'};
  return Cell(s,${spill?'geometry.g':'s.a<1.?1.e5:-s.a'});
}
float flux(Cell l,Cell r,float old,float tau){
  float hl=max(0.,l.s.a+l.s.r),hr=max(0.,r.s.a+r.s.r);
  // Only water above the higher bed can cross. A dry uphill face
  // cannot draw water out of the downstream pool.
  float sill=max(l.bottom,r.bottom);
  float left=max(0.,l.bottom+hl-sill),right=max(0.,r.bottom+hr-sill);
  if(max(left,right)<.025)return 0.;
  float depth=min(.5*(left+right),60.);
  float q=old+dt*(tau*smoothstep(.0,${ledger&&spill?'1.0':'2.0'},depth)-9.81*.001*depth*(right-left)*invDx);
  q/=1.+dt*(1.6+15./depth+5.*abs(old)/depth);
  return clamp(q,-.245*right/(dt*invDx),.245*left/(dt*invDx));
}
vec2 stress(vec2 st){
  vec4 u=textureLod(wind,st,0.);
  // Recover speed from the bounded drift model. Effective stress gain
  // includes unresolved surface roughness; not a calibrated drag law.
  vec2 v=u.xy/max(.009,.026-.061*length(u.xy));
  return ${ledger&&spill?'.027':'.015'}*v*length(v)*(1.+.55*u.a);
}
void main(){
  ivec2 i=ivec2(gl_FragCoord.xy),x=ivec2(1,0),z=ivec2(0,1);
  Cell cell=column(i),l=column(i-x),b=column(i-z);
  vec4 c=texelFetch(history,i,0);c.a=cell.s.a;
  vec2 e=1./vec2(textureSize(history,0)),uv=gl_FragCoord.xy*e;
  vec2 ex=vec2(.5*e.x,0.),ez=vec2(0.,.5*e.y);
  float qx=flux(cell,column(i+x),c.g,stress(uv+ex).x);
  float qz=flux(cell,column(i+z),c.b,stress(uv+ez).y);
  float incoming=flux(l,cell,l.s.g,stress(uv-ex).x)+flux(b,cell,b.s.b,stress(uv-ez).y);
  result=vec4(c.r+dt*invDx*(incoming-qx-qz),qx,qz,c.a);
}`);
  function copy(src,dst){
    gl.bindFramebuffer(gl.FRAMEBUFFER,src.fbo);gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D,dst.tex);
    gl.copyTexSubImage2D(gl.TEXTURE_2D,0,0,0,0,0,w,h);
    gl.bindFramebuffer(gl.FRAMEBUFFER,null);
  }
  // Diagnostic readback only, never part of the time step.
  function budget(){
    const data=new Float32Array(w*h*4),old=gl.getParameter(gl.FRAMEBUFFER_BINDING);
    gl.bindFramebuffer(gl.FRAMEBUFFER,a.fbo);gl.readPixels(0,0,w,h,gl.RGBA,gl.FLOAT,data);
    gl.bindFramebuffer(gl.FRAMEBUFFER,old);
    const source=ledger?.().depths();
    let initial=0,inside=0,outside=0,minimum=Infinity,net=0;
    let wet=0,gained=0,lost=0,shiftX=0,shiftZ=0;
    for(let i=0;i<data.length;i+=4){
      const cell=i/4;
      const added=source?source[Math.floor(cell%w/2)+128*Math.floor(cell/(2*w))]:0;
      net+=added;
      const depth=data[i]+data[i+3]+added;
      initial+=data[i+3];
      if(data[i+3]>0)inside+=depth;else outside+=depth;
      const was=data[i+3]>=.5,now=depth>=.5;
      if(now)wet++;
      if(now&&!was)gained++;
      if(was&&!now)lost++;
      shiftX+=data[i]*(cell%w+.5-w/2)/16;
      shiftZ+=data[i]*(Math.floor(cell/w)+.5-h/2)/16;
      minimum=Math.min(minimum,depth);
    }
    // 1 mm over 1 m² is 1 litre. Cells measure 1/16 m on both axes.
    return {wetM2:wet/256,gainedM2:gained/256,lostM2:lost/256,shiftMM:[shiftX,shiftZ].map(s=>1000*s/Math.max(1,initial+net)),initialL:initial/256,insideL:inside/256,outsideL:outside/256,
            rainNetL:net/256,residualL:(inside+outside-initial-net)/256,minDepthMM:minimum};
  }
  return {budget,get field(){return a;},step(){
    gl.disable(gl.RASTERIZER_DISCARD);gl.bindVertexArray(vao);bindTarget(b);gl.useProgram(solve);
    for(const [key,unit,rt] of [['history',0,a],['bed',1,bed],['wind',2,wind]]){
      gl.activeTexture(gl.TEXTURE0+unit);gl.bindTexture(gl.TEXTURE_2D,rt.tex);
      gl.uniform1i(loc(solve,key),unit);
    }
    if(ledger){
      gl.activeTexture(gl.TEXTURE3);gl.bindTexture(gl.TEXTURE_2D,ledger().texture);
      gl.uniform1i(loc(solve,'deposits'),3);
    }
    drawFullscreen();[a,b]=[b,a];gl.activeTexture(gl.TEXTURE0);
  },snapshot(){const dst=alloc();copy(a,dst);return dst;},restore(src){copy(src,a);},
    free(rt){gl.deleteFramebuffer(rt.fbo);gl.deleteTexture(rt.tex);}};
}

function createRainWater({finePool=false,storm=false,airField=null,windSetup=true,soil=null,spill=true,stones=null,
  gpu,roadNoise,roadSurface,PUD_LO,PUD_HI,impactGLSL,paramBuf,COUNT,
  secondaryWaves,sprayCount,poolWaves,diameters,groundDepthTexture
}){
  const {gl,makeRT,program,fsVS,bindTarget,drawFullscreen,loc}=gpu;
// Linear shallow-water height equation. RG = elevation and per-step change.
// Zero face conductance at a dry neighbour reflects the incoming wave.
// Project the MAC field once per water tick. RG is a bounded drift proxy
// (m/s), B local agitation and A a signed wind-pressure perturbation.
const windMap=airField&&poolWaves?makeRT(128,96):null;
const sampleWind=windMap&&program(fsVS,`#version 300 es
precision highp float;
in vec2 vUv;out vec4 field;
${airField.sampleGLSL}
void main(){
  vec2 p=vec2(-8.,1.)+vUv*vec2(16.,12.);
  vec3 air=windFluctuation(vec3(p.x,.45,p.y));
  float speed=length(air.xz);
  vec2 drift=air.xz*(.026/(1.+speed*.061));
  float gust=smoothstep(1.,10.,speed);
  field=vec4(drift,gust,gust*clamp(.23*air.y+.035*speed,-1.,1.));
}`);
const windVao=windMap&&gl.createVertexArray();
function refreshWind(){
  if(!windMap)return;
  gl.disable(gl.RASTERIZER_DISCARD);gl.disable(gl.BLEND);
  gl.bindVertexArray(windVao);bindTarget(windMap);gl.useProgram(sampleWind);
  airField.bind(sampleWind);drawFullscreen();
  gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.enable(gl.RASTERIZER_DISCARD);
}
const poolStepFS=finePool=>`#version 300 es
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
  // Shallow margins lose momentum faster. Match damping per second at both rates.
  ${storm?'v*=1.-'+(finePool?'.032':'.063')+'*(1.-smoothstep(.004,.016,d));':''}
  result=vec2(s.x+v,v)*decay;
}`;
const catchment=soil&&spill&&windSetup&&windMap?catchmentBed(gl,soil,stones):null;
function makePool(finePool){
  const size=finePool?'vec2(10.,5.)':'vec2(16.,12.)';
  const origin=finePool?'vec2(-5.,1.)':'vec2(-8.,1.)';
  const w=finePool?960:1024,h=finePool?480:768,alloc=()=>makeRT(w,h,true);
  const vao=gl.createVertexArray(),bed=alloc();
  const terrain=windMap&&windSetup?alloc():bed;
  let a=alloc(),b=alloc();
  const depthP=program(fsVS,`#version 300 es
precision highp float;
in vec2 vUv;out vec2 o;
uniform highp sampler2D rocks;
${roadNoise}
void main(){
  vec2 worldXZ=${origin}+vUv*${size};
  vec3 hit=vec3(worldXZ.x,0.,worldXZ.y);
  float dist=distance(hit,vec3(0.,1.65,0.));
  ${roadSurface}
  float depth=pn<${(PUD_LO-.025).toFixed(3)}?0.:mix(.005,.032,smoothstep(${PUD_LO.toFixed(3)},${PUD_HI.toFixed(3)},pn));
  ${groundDepthTexture?`if(terrainDepth>=0.)depth=pn<${(PUD_LO-.025).toFixed(3)}?0.:terrainDepth;`:''}
  // The procedural street has no height map: derive a shallow bank
  // above the resting waterline from the same wetness mask.
  float bottom=depth>0.?-depth:clamp((${(PUD_LO-.025).toFixed(4)}-pn)*.064,0.,.024);
  ${soil?`bottom=texture(uGroundDepth,groundUV).g;`:''}
  ${stones?`float relief=texture(rocks,groundUV).r;
  o=${terrain===bed?'vec2(max(0.,depth-relief),0.)':'vec2(terrainDepth,relief)'};`:'o=vec2(depth,bottom);'}
}`);
  const solve=program(fsVS,poolStepFS(finePool));
  // Rebuild both fine depth maps from one authoritative FP32 volume.
  const wet=terrain!==bed&&program(fsVS,`#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;out vec2 o;
uniform sampler2D initial,level,restMap;
${waterSourceGLSL}
void main(){
  vec2 st=(${origin}+vUv*${size}-vec2(-8.,1.))/vec2(16.,12.);
  vec2 p=st*vec2(textureSize(level,0))-.5;
  ivec2 i=ivec2(floor(p)),mx=textureSize(level,0)-1;
  vec2 f=fract(p);
  float h=mix(mix(texelFetch(level,clamp(i,ivec2(0),mx),0).r,
                  texelFetch(level,clamp(i+ivec2(1,0),ivec2(0),mx),0).r,f.x),
              mix(texelFetch(level,clamp(i+ivec2(0,1),ivec2(0),mx),0).r,
                  texelFetch(level,clamp(i+ivec2(1),ivec2(0),mx),0).r,f.x),f.y);
  h+=depositedDepth(clamp(ivec2(floor(p+.5)),ivec2(0),mx));
  vec2 ref=texture(initial,vUv).rg;
  float column=max(0.,${catchment?'texture(restMap,st).r':'ref.r'}+.001*h);
  float depth=max(0.,column-${stones?'ref.g':'0.'});
  o=vec2(depth<.00015?0.:depth,column-ref.r);
}`);
  function refreshDepth(){
    if(!wet)return;
    gl.disable(gl.RASTERIZER_DISCARD);gl.bindVertexArray(vao);bindTarget(bed);gl.useProgram(wet);
    tex(wet,'initial',0,terrain);tex(wet,'level',1,pool.setup.field);tex(wet,'deposits',2,{tex:waterBudget.texture});
    if(catchment)tex(wet,'restMap',3,{tex:catchment.rest});
    drawFullscreen();
    gl.bindFramebuffer(gl.FRAMEBUFFER,null);
  }
  const transported=windMap&&alloc();
  const moveWave=windMap&&program(fsVS,`#version 300 es
precision highp float;
precision highp sampler2D;
uniform sampler2D state,bed,surfaceWind;
in vec2 vUv;out vec2 result;
void main(){
  ivec2 i=ivec2(gl_FragCoord.xy);
  float depth=texelFetch(bed,i,0).r;
  vec2 grad=vec2(dFdx(depth),dFdy(depth))*${finePool?'96.':'64.'};
  if(depth<=0.){result=vec2(0.);return;}
  vec2 xz=${origin}+vUv*${size};
  vec2 uv=(xz-vec2(-8.,1.))/vec2(16.,12.);
  vec4 wind=texture(surfaceWind,uv);
  float dt=${finePool?'1./120.':'1./60.'};
  float wet=smoothstep(.001,.012,depth);
  vec2 from=vUv-wind.xy*wet*dt/${size};
  // Both signed elevation and increment travel together. Dry edges
  // suppress transport, leaving the reflecting wave solve in charge.
  vec2 s=texture(state,from).rg;
  vec2 here=texelFetch(state,i,0).rg;
  result=mix(here,s,smoothstep(.0,.004,texture(bed,from).r));
  float bank=clamp(dot(grad,wind.xy)*12.,-1.,1.);
  float pressure=wind.a-texture(surfaceWind,uv-wind.xy*.17/vec2(16.,12.)).a;
  result.y+=(.025*pressure-.004*bank)*wet*dt*dt*3600.;
  result.y*=1.-dt*wind.b*(.9+2.*abs(bank));
}`);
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
  ${storm?`
  float seed=fract(sin(dot(impact.xyz,vec3(63.3,29.7,5.1)))*4637.);
  stretch*=.93+.36*seed;
  radius*=.81+.37*fract(seed*7.3);
  skew*=.5+.92*seed;`:''}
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
  gl.bindVertexArray(vao);bindTarget(terrain);gl.useProgram(depthP);
  if(stones)tex(depthP,'rocks',3,stones);
  if(groundDepthTexture){gl.activeTexture(gl.TEXTURE10);gl.bindTexture(gl.TEXTURE_2D,groundDepthTexture);gl.uniform1i(loc(depthP,'uGroundDepth'),10);gl.activeTexture(gl.TEXTURE0);}
  drawFullscreen();
  gl.bindVertexArray(null);gl.bindFramebuffer(gl.FRAMEBUFFER,null);
  function tex(p,key,unit,rt){
    gl.activeTexture(gl.TEXTURE0+unit);gl.bindTexture(gl.TEXTURE_2D,rt.tex);
    gl.uniform1i(loc(p,key),unit);
  }
  function propagate(src,dst,depth,decay){
    gl.bindVertexArray(vao);
    if(windMap){
      bindTarget(transported);gl.useProgram(moveWave);
      tex(moveWave,'state',0,src);tex(moveWave,'bed',1,depth);
      tex(moveWave,'surfaceWind',2,windMap);drawFullscreen();
      src=transported;
    }
    bindTarget(dst);gl.useProgram(solve);
    tex(solve,'state',0,src);tex(solve,'bed',1,depth);
    gl.uniform1f(loc(solve,'decay'),decay);drawFullscreen();
  }
  function copy(src,dst){
    gl.bindFramebuffer(gl.FRAMEBUFFER,src.fbo);gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D,dst.tex);
    gl.copyTexSubImage2D(gl.TEXTURE_2D,0,0,0,0,0,w,h);
    gl.bindFramebuffer(gl.FRAMEBUFFER,null);
  }
  return {bed,terrain,refreshDepth,windMap,propagate,get surface(){return a;},
    step(t,buf,beads,t0=t-1/60){
      if(!finePool){refreshWind();pool.setup?.step();}
      refreshDepth();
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
if(pool&&windMap){
  const {snapshot,restore,free}=pool;
  const basin=catchment||pool.terrain;
  const setup=pool.setup=windSetup?createWindSetup(gpu,basin,windMap,spill,()=>waterBudget):null;
  pool.snapshot=()=>[snapshot(),setup?.snapshot()];
  pool.restore=([waves,level])=>{restore(waves);setup?.restore(level);pool.refreshDepth();pool.near?.refreshDepth();refreshWind();};
  pool.free=([waves,level])=>{free(waves);setup?.free(level);};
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
    let outsideGrid=0;
    for(let y=0;y<h-1;y++)for(let x=0;x<w;x++){
      if(x>=33&&x<161&&y>=9&&y<105)continue;
      const i=4*(y*w+x);
      outsideGrid+=data[i]-data[i+1]+data[i+2];
    }
    let glassInput=0;
    for(let i=0;i<data.length-4*w;i++)sum[i%4]+=data[i];
    for(let i=data.length-4*w;i<data.length;i+=4)glassInput+=data[i];
    const a=new Float32Array(sprayCount*12);
    gl.bindBuffer(gl.ARRAY_BUFFER,beadBuffer);gl.getBufferSubData(gl.ARRAY_BUFFER,0,a);
    let air=0;
    for(let i=0;i<a.length;i+=12)if(a[i+11]===0)air+=Math.PI/6*a[i+7]**3;
    const [rain,lift,returned,wall]=sum,road=rain-lift+returned;
    return {direct,rain,offGrid:outsideGrid,glassInput,lift,returned,road,air,wall,residual:rain-road-air-wall};
  }
  function depths(){
    const data=new Float32Array(128*96*4),old=gl.getParameter(gl.FRAMEBUFFER_BINDING);
    gl.bindFramebuffer(gl.FRAMEBUFFER,total.fbo);
    gl.readPixels(33,9,128,96,gl.RGBA,gl.FLOAT,data);
    gl.bindFramebuffer(gl.FRAMEBUFFER,old);
    return Float64Array.from({length:128*96},(_,j)=>{
      const i=j*4;
      return (data[i]-data[i+1]+data[i+2])/15625;
    });
  }
  return {read,step,depths,get texture(){return total.tex;},
    snapshot(){const dst=alloc();copy(total,dst);return dst;},
    restore(src){copy(src,total);},
    free(rt){gl.deleteFramebuffer(rt.fbo);gl.deleteTexture(rt.tex);}
  };
})();
  return {pool,drawReturns,volumeGLSL,waterBudget};
}

function waterShaders({storm=false,diameters,interference,COUNT,physicsOptions,H,tanH,sceneGeometry,PUD_LO,groundDepth,groundFallback}){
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
uniform highp sampler2D surfaceWind;
uniform bool windCoupled;
${impactGLSL}
out vec2 delta;
flat out vec4 wave;
flat out vec4 basis;
flat out float eventVariety;
void main(){
  float power=impactPower();
  eventVariety=fract(sin(dot(impact.xyz,vec3(12.9898,78.233,19.13)))*43758.5453);
  float age=(uT-impact.z)/((.21+.18*power)*(secondary?.70:1.)${storm?'*(.64+.58*eventVariety)':''});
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
  vec2 uv=(impact.xy-vec2(-8.,1.))/vec2(16.,12.);
  if(windCoupled&&all(greaterThanEqual(uv,vec2(0.)))&&all(lessThanEqual(uv,vec2(1.)))){
    vec4 flow=textureLod(surfaceWind,uv,0.);
    world+=flow.xy*(uT-impact.z)*smoothstep(.0,.24,age);
    power*=1.-.58*age*flow.b;
  }
  wave=vec4(radius,width,age,power);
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
  ${storm?`
  // Break the lip into arcs in a stable impact-local frame.
  vec2 dir=delta/r;
  float phase=6.283185*eventVariety;
  float edge=sin(5.*dir.x+phase+wave.z)*cos(3.*dir.y-phase)
            +.5*sin(9.*dir.y+4.*dir.x+2.*phase);
  float grown=smoothstep(.016,.08,wave.x);
  x+=.68*grown*edge;`:''}
  float amp=smoothstep(0.,.08,wave.z)*(1.-smoothstep(.08,1.,wave.z))*wave.w;
  amp*=1.+.78*basis.w*delta.x/r;
  ${storm?'amp*=mix(1.,.15+1.12*smoothstep(-.63,.55,edge),grown);':''}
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

// Passive optical density, not a second water reservoir. Pack XZ planes
// vertically, clamping each plane at texel centres before interpolating Y.
const mistSampleGLSL=`
vec2 mistSample(highp sampler2D field,vec3 p){
  vec3 q=(p-vec3(-10.,0.,1.))*vec3(4.8,16.,4.);
  vec3 edge=min(q,vec3(96.,12.,96.)-q);
  float fade=smoothstep(0.,2.,min(edge.x,edge.z))*smoothstep(0.,1.,12.-q.y);
  if(fade<=0.||p.y<0.)return vec2(0.);
  float layer=clamp(q.y-.5,0.,11.);
  vec2 uv=(clamp(q.xz,.5,95.5)+vec2(0.,96.*floor(layer)))/vec2(96.,1152.);
  return fade*mix(textureLod(field,uv,0.).rg,
    textureLod(field,uv+vec2(0.,1./12.),0.).rg,fract(layer));
}`;
const mistViewGLSL=mistSampleGLSL+`
uniform highp sampler2D uMist;
uniform float mistGain,mistTime;
vec3 throughMist(vec3 color,vec3 origin,vec3 ray,float depth){
  if(mistGain<=0.)return color;
  vec2 edges=(vec2(0.,.75)-origin.y)/(abs(ray.y)<1.e-6?1.e-6:ray.y);
  float start=max(.08,min(edges.x,edges.y)),end=min(min(depth,22.),max(edges.x,edges.y));
  if(end<=start)return color;
  float ds=(end-start)/10.,sum=0.;
  for(int i=0;i<10;i++){
    vec3 p=origin+ray*(start+(float(i)+.5)*ds);
    vec2 rho=mistSample(uMist,p);
    sum+=mix(rho.y,rho.x,mistTime);
  }
  // Soft limit for overlapping plumes.
  float opacity=.125*(1.-exp(-mistGain*sum*ds/.125));
  vec3 litMist=vec3(.124,.149,.18);
  if(opacity>.0001)litMist+=flashScatter(origin+ray*(.5*(start+end)),ray);
  return mix(color,litMist,opacity);
}`;

function createImpactMist({gpu,fluid,soil=null,diameters,paramBuf,COUNT,amount}){
  if(!fluid||!amount)return null;
  const {gl,program,fsVS,makeRT,bindTarget,drawFullscreen,loc}=gpu;
  const vao=gl.createVertexArray(),source=makeRT(96,96,true);
  const alloc=()=>makeRT(96,1152,true);
  let a=alloc(),b=alloc();
  // Only deposit new contacts from the last wind interval.
  const deposit=program(`#version 300 es
precision highp float;
layout(location=1) in vec4 impact;
layout(location=2) in float bin;
uniform float time;
out float power;
const float mm[${diameters.length}]=float[](${diameters.map(d=>d.toFixed(2)).join(',')});
void main(){
  float age=time-impact.z;
  vec2 uv=(impact.xy-vec2(-10.,1.))/vec2(20.,24.);
  gl_Position=vec4(2.*uv-1.,0.,1.);gl_PointSize=3.;
  float d=mm[int(bin)];
  power=clamp(d*d*d*impact.w*impact.w/1500.,0.,1.5);
  if(age<0.||impact.z<=time-1./${fluid.hz}.||impact.w<=0.)gl_Position=vec4(2.,2.,2.,1.);
}`,`#version 300 es
precision highp float;
in float power;out vec2 o;
void main(){vec2 q=gl_PointCoord-.5;o=vec2(power*exp(-12.*dot(q,q)),0.);}`);
  const update=program(fsVS,`#version 300 es
precision highp float;
precision highp int;
${fluid.sampleGLSL}
${mistSampleGLSL}
uniform highp sampler2D history,source,soilBed;
uniform vec3 prevailing;
out vec2 result;
void main(){
  ivec2 pixel=ivec2(gl_FragCoord.xy);
  ivec2 xz=ivec2(pixel.x,pixel.y%96);
  vec3 p=vec3(-10.,0.,1.)+(vec3(xz.x,pixel.y/96,xz.y)+.5)/vec3(4.8,16.,4.);
  ${fluid.bounded?'if(inBuilding(p)){result=vec2(0.);return;}':''}
  vec3 v=windFluctuation(p)${fluid.bounded?'':'+prevailing'};
  // Short upward ejection at the surface. Above it the field carries the mist.
  float base=0.;
  ${soil?`vec2 uv=(p.xz-vec2(-8.,1.))/vec2(16.,12.);
  if(all(greaterThanEqual(uv,vec2(0.)))&&all(lessThanEqual(uv,vec2(1.))))
    base=dot(textureLod(soilBed,uv,0.).rg,vec2(1.));`:''}
  float altitude=p.y-base;
  if(altitude<-.03125){result=vec2(0.);return;}
  float ejection=exp(-max(0.,altitude)*7.);
  // Entrain low spray into gust shear. Preserve descending patches on
  // the sheltered side; the optical source remains impact-driven.
  vec3 above=windFluctuation(p+vec3(0.,.24,0.))${fluid.bounded?'':'+prevailing'};
  float shear=smoothstep(.6,4.8,length(above.xz-v.xz));
  float gust=smoothstep(1.6,8.,length(above.xz));
  float loft=(.66*shear+.48*max(0.,above.y))*gust;
  v.y=mix(v.y,above.y,.26)+.67*ejection-.055
      +min(1.1,loft)*exp(-max(0.,altitude)*3.8);
  v.xz=mix(v.xz,above.xz,.44*ejection);
  float dt=1./${fluid.hz}.;
  vec3 from=p-v*dt;
  float advected=mistSample(history,from).r;
  ${fluid.bounded?'if(inBuilding(from)||inBuilding(.5*(from+p)))advected=0.;':''}
  float injection=texelFetch(source,xz,0).r*exp(-max(0.,altitude)*14.)/(1.+.32*loft);
  result=vec2(advected*exp(-dt*2.45)+injection,texelFetch(history,pixel,0).r);
}`);
  function step(t,wind,drops){
    gl.disable(gl.RASTERIZER_DISCARD);gl.bindVertexArray(vao);
    bindTarget(source);gl.clearBufferfv(gl.COLOR,0,new Float32Array(4));
    gl.enable(gl.BLEND);gl.blendFunc(gl.ONE,gl.ONE);
    gl.useProgram(deposit);gl.uniform1f(loc(deposit,'time'),t);
    for(const [i,buf,size,stride,offset] of [[1,drops,4,88,48],[2,paramBuf,1,12,0]]){
      gl.bindBuffer(gl.ARRAY_BUFFER,buf);gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i,size,gl.FLOAT,false,stride,offset);
    }
    gl.drawArrays(gl.POINTS,0,COUNT);
    bindTarget(b);gl.useProgram(update);fluid.bind(update);
    gl.uniform3fv(loc(update,'prevailing'),wind);
    if(soil){
      gl.activeTexture(gl.TEXTURE10);gl.bindTexture(gl.TEXTURE_2D,soil);
      gl.uniform1i(loc(update,'soilBed'),10);
    }
    for(const [name,u,rt] of [['history',0,a],['source',1,source]]){
      gl.activeTexture(gl.TEXTURE0+u);gl.bindTexture(gl.TEXTURE_2D,rt.tex);
      gl.uniform1i(loc(update,name),u);
    }
    drawFullscreen();[a,b]=[b,a];gl.activeTexture(gl.TEXTURE0);
    gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.enable(gl.RASTERIZER_DISCARD);
  }
  function copy(src,dst){
    gl.bindFramebuffer(gl.FRAMEBUFFER,src.fbo);gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D,dst.tex);
    gl.copyTexSubImage2D(gl.TEXTURE_2D,0,0,0,0,0,a.w,a.h);
    gl.bindFramebuffer(gl.FRAMEBUFFER,null);
  }
  return {step,get field(){return a;},bind(p,t){
    gl.activeTexture(gl.TEXTURE3);gl.bindTexture(gl.TEXTURE_2D,a.tex);
    gl.uniform1i(loc(p,'uMist'),3);gl.uniform1f(loc(p,'mistGain'),amount*.19);
    gl.uniform1f(loc(p,'mistTime'),t*fluid.hz-Math.floor(t*fluid.hz+1e-8));
    gl.activeTexture(gl.TEXTURE0);
  },snapshot(){const dst=alloc();copy(a,dst);return dst;},
    restore(src){copy(src,a);},free(rt){gl.deleteFramebuffer(rt.fbo);gl.deleteTexture(rt.tex);}};
}
