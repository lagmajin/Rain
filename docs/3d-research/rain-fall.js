// Sampling presets, not gauge-calibrated rainfall rates.
function rainWeather(mode){
  const presets={
    storm:{COUNT:30000,NEAR:520,WIND:[-2.6,0,.70],SHUTTER:1/60},
    rain:{COUNT:14000,NEAR:360,WIND:[-1.15,0,.30],SHUTTER:1/75},
    drizzle:{COUNT:6000,NEAR:120,WIND:[-.55,0,.18],SHUTTER:1/90}
  };
  const name=Object.hasOwn(presets,mode)?mode:'rain';
  return Object.freeze({name,STORM:name==='storm',...presets[name]});
}
function createPrecipitation({COUNT,H_TOP,NEAR,mulberry,drizzle}){
// Physical diameter bins (mm). Visual footprint and optical boost remain artistic.
// Near-sea-level Atlas rain fit, with D in mm and speed in m/s.
const diameters=[0.9,1,1.1,1.2,1.3,1.4,1.5,1.6,1.9,2,2.1,2.5,2.9,3,3.1,3.5,4,4.5];
const meshStart=diameters.indexOf(2), focusBin=diameters.indexOf(3);
const terminal=diameters.map(d=>9.65-10.3*Math.exp(-0.6*d));
const stepHz=120;
const base=new Float32Array(COUNT*4), param=new Float32Array(COUNT*3);
{const r=mulberry(31337);
 for(let i=0;i<COUNT;i++){
   base[i*4]= -10+r()*20;
   base[i*4+1]= r()*H_TOP;
   base[i*4+2]= 1.0+28.0*r(); // uniform over the periodic depth strip
   base[i*4+3]= r();
   // Deterministic size mix for display, not a measured size distribution.
   param[i*3]=Math.floor(diameters.length*Math.pow(r(),drizzle?3.1:1.65));
   param[i*3+1]= (0.47+0.30*diameters[param[i*3]])*(0.92+0.16*r());
   param[i*3+2]= 0.55+r()*0.80;  // streak length (shutter)
 }
 // big near drops that pass close to the lens (inside NEAR_D; drawn as 3D water meshes)
 // Uniform phase keeps the near population steady as the wind changes.
 for(let i=0;i<NEAR;i++){
   base[i*4]= -2.8+r()*5.6; base[i*4+2]= -.30+r()*2.6; base[i*4+3]= r();
   param[i*3]= meshStart+Math.floor((drizzle?3:diameters.length-meshStart)*r()); param[i*3+1]= (0.5+diameters[param[i*3]]*0.5)*(0.92+0.16*r()); param[i*3+2]= 0.5+r()*0.5;
 }}
  return {diameters,meshStart,focusBin,terminal,stepHz,base,param};
}

// The fixed-step coordinator owns the coupled snapshot and restore order.
function createRainfall({
  gpu,weather,precipitation,windModel,forcing,waterModel,physicsOptions,
  lensTracker=null,H_TOP,baseBuf,paramBuf,sprayCount,spatial,eddyScale,airScale,
  attitude,deformation,coupling,nonlinear,dropShape,inertia,pollution
}){
  const {gl,compile,loc}=gpu;
  const {STORM,COUNT,WIND,NEAR}=weather;
  const {diameters,terminal,stepHz,base,param}=precipitation;
  const rawSubgrid=physicsOptions.get('subgrid');
  const subgrid=rawSubgrid===null?1:(Number.isFinite(Number(rawSubgrid))?Math.max(0,Math.min(1,Number(rawSubgrid))):1);
  const {fluid,flowGLSL,rainVolume,driveWind}=windModel;
  const {curtainGLSL,squall,gustPackets}=forcing;
  const {volumeGLSL,pool,waterBudget}=waterModel;
  const source=`#version 300 es
precision highp float;
layout(location=0) in vec4 prevPos;
layout(location=1) in vec4 prevVel;
layout(location=2) in vec4 seed;
layout(location=3) in vec3 attr;
uniform float h,clock,vt[${terminal.length}];
uniform vec3 background;
uniform vec4 drive; // gust speed, travel, vertical mean, envelope
layout(location=4) in vec4 priorShape;
layout(location=5) in vec4 priorHit;
layout(location=6) in vec4 priorSpin;
layout(location=7) in vec2 priorApproach;
out vec2 nextApproach;
out vec4 nextPos,nextVel,nextShape,nextHit,nextSpin;
${curtainGLSL}
const float mm[${diameters.length}]=float[](${diameters.map(d=>d.toFixed(2)).join(',')});
${flowGLSL}
vec3 windAt(vec3 p){
  vec3 air=background+vec3(-drive.x,drive.z,0.);
  float a=0.58+1.95*drive.w, b=0.42+1.35*drive.w;
  ${fluid?.bounded?'air=windFluctuation(p);':fluid?'air+=windFluctuation(p);':spatial?`
  vec3 q=p-vec3(background.x*clock-drive.y,0.,background.z*clock);
  air+=${eddyScale.toFixed(1)}*sqrt(0.5*(a*a+b*b))*turbulence(q,clock);`:`
  float ph=0.59*seed.x+0.79*seed.z+seed.w*2.1;
  float ph2=1.81*seed.x-1.43*seed.z+seed.w*6.28;
  air.y+=${eddyScale.toFixed(1)}*(a*sin(2.4*clock+ph)+b*sin(5.3*clock+ph2));`}
  ${fluid&&subgrid>0?`
  // Small, smooth unresolved eddies in the sampled air velocity. Each
  // particle has independent phases, while drag filters its response.
  float p0=6.2831853*fract(seed.w*7.31+seed.x*.037+seed.z*.021);
  float p1=6.2831853*fract(seed.w*3.17+seed.x*.019-seed.z*.047);
  float p2=6.2831853*fract(seed.w*11.13-seed.x*.031+seed.z*.013);
  air+=${subgrid.toFixed(3)}*vec3(
    .14*sin(clock*(2.2+.7*seed.w)+p0)+.06*sin(clock*4.3+p1),
    .08*sin(clock*(2.8+.5*seed.w)+p1)+.03*sin(clock*4.9+p2),
    .14*sin(clock*(2.5+.6*seed.w)+p2)+.06*sin(clock*4.1+p0));`:''}
  if(${fluid?.bounded?"false":"true"}&&gl_VertexID>=${NEAR})air.xz+=(fract(seed.w*vec2(7.31,3.17))-0.5)*0.65;
  return air;
}
// Brandes equilibrium minor/major ratio (D in mm). Dynamic response
// and limited tilt are visual approximations, independent of the wind grid.
float equilibrium(float d){
  return clamp(.9951+d*(.0251+d*(-.03644+d*(.005303-.0002492*d))),.55,1.);
}
// Homogeneous, volume-preserving oblate spheroid, SI. Track transverse
// angular momentum, not axial spin. The restoring moment is invariant
// under flow reversal. Moment coefficient and damping are model choices.
vec3 rotateDrop(vec3 slip,float d,float q){
  float R=.0005*d, a=R*pow(q,-1./3.);
  float mass=4188.7902*R*R*R;
  float I=.2*mass*a*a*(1.+q*q);
  vec3 n=priorShape.xyz,L=priorSpin.w<0.?vec3(0.):priorSpin.xyz;
  vec3 flow=slip/max(.0001,length(slip));
  float K=.6*dot(slip,slip)*3.14159265*a*a*a*.32*(1.-q);
  float damping=1.4*sqrt(K/I)+4.;
  float dt=h*.25;
  for(int j=0;j<4;j++){
    vec3 torque=K*dot(n,flow)*cross(n,flow);
    L=(L+dt*torque)/(1.+dt*damping);
    vec3 w=L/I;
    float speed=length(w),angle=speed*dt;
    n=normalize(cos(angle)*n+(speed>.0001?sin(angle)/speed:dt)*cross(w,n));
    L-=n*dot(L,n);
  }
  nextSpin=vec4(L,length(L)/I);
  return n.y<0.?-n:n;
}
vec4 deform(vec3 slip,float V,float d,float q0){
  float speed=max(length(slip),.001);
  vec3 relative=slip/speed;
  vec3 axis=normalize(vec3(0.,1.,0.)+.32*vec3(relative.x,0.,relative.z));
  ${attitude==='torque'?'axis=rotateDrop(slip,d,priorShape.w);':''}
  float pressure=clamp(pow(abs(dot(slip,axis))/V,2.),.45,1.55);
  float q=clamp(1.-(1.-q0)*pressure,.55,1.);
  float k=1.-exp(-h/(.018+.012*d));
  // Keep the pressure target identical across attitude controls.
  return vec4(${attitude==='fixed'?'vec3(0.,1.,0.)':attitude==='instant'||attitude==='torque'?'axis':'normalize(mix(priorShape.xyz,axis,k))'},
              ${deformation==='fixed'?'q0':deformation==='instant'?'q':'mix(priorShape.w,q,k)'});
}
vec3 acceleration(vec3 slip,float terminalSpeed,vec4 shape,float q0){
  float g=9.80665;
  ${nonlinear?`
  vec3 drag=(g*length(slip)/(terminalSpeed*terminalSpeed))*slip;
  ${coupling==='full'?'':`
  // Empirical anisotropic drag. Preserve still-air terminal speed and
  // horizontal response. Axial is the zero cross-coupling control.
  float weight=${coupling==='axial'?'0.0':'1.-.9*smoothstep(5.22,6.55,terminalSpeed)'};
  float verticalSpeed=sqrt(slip.y*slip.y+weight*dot(slip.xz,slip.xz));
  drag.y=g*verticalSpeed*slip.y/(terminalSpeed*terminalSpeed);`}
  ${dropShape==='off'?'':`
  // Projected area / broadside area at still-air terminal velocity.
  float cosine=dot(slip,shape.xyz)/max(length(slip),.001);
  float projected=sqrt(mix(shape.w*shape.w,1.,cosine*cosine));
  drag*=projected*pow(q0/shape.w,2./3.);`}
  return drag-vec3(0.,g,0.);`:`
  return (g/terminalSpeed)*vec3(slip.x,2.*(slip.y-terminalSpeed),slip.z);`}
}
void main(){
  bool mesh=gl_VertexID<${NEAR};
  float V=vt[int(attr.x)];
  vec3 p=prevPos.xyz,v=prevVel.xyz;
  vec3 air=windAt(p+0.5*h*v);
  // Crosswind eddies below the first fluid cell, continuous at the grid edge.
  if(mesh)air.z+=(1.-smoothstep(.15,1.,p.z))*${eddyScale.toFixed(3)}*
    (1.25+2.2*drive.w)*sin(2.7*clock+1.3*p.x+.48*p.y);
  float d=mm[int(attr.x)],q0=equilibrium(d);
  nextSpin=vec4(0.);
  nextShape=${dropShape==='dynamic'?'deform(air-v,V,d,q0)':'vec4(0.,1.,0.,q0)'};
  ${inertia?`
  vec4 startShape=priorShape;
  ${attitude==='instant'?'startShape.xyz=nextShape.xyz;':''}
  ${deformation==='instant'?'startShape.w=nextShape.w;':''}
  vec3 mid=v+0.5*h*acceleration(air-v,V,startShape,q0);
  vec3 u=v+h*acceleration(air-mid,V,nextShape,q0);`:`
  vec3 u=air-vec3(0.,V,0.);`}
  p+=0.5*h*(v+u);
  vec3 span=mesh?vec3(5.6,${H_TOP.toFixed(1)},2.6):vec3(20.,${H_TOP.toFixed(1)},28.);
  vec3 origin=vec3(-span.x*0.5,0.,mesh?-.30:1.);
  // Persist the last ground intersection through ping-pong and seek snapshots.
  // Use the unwrapped segment before recycling, never a wall/roof respawn.
  nextHit=priorHit;nextApproach=priorApproach;
  ${fluid?.sceneGeometry && fluid?.blocks.length?'bool roofHit=crossesBuilding(prevPos.xyz,p);':'bool roofHit=false;'}
  // A captured generation ends before any ground event. Keep the previous
  // ground timestamp intact so the existing spray history isn't re-triggered.
  ${lensTracker?`
  if(mesh&&!roofHit&&clock>0.){
    vec3 a=prevPos.xyz,b=p;
    ${STORM?'a.x+=gustOffset(a,0);b.x+=gustOffset(b,0);':''}
    ${lensTracker.contactGLSL}
    if(contact && mix(prevPos.y,p.y,fraction)>0.){
      // A new generation has no angular momentum. Its first spin record
      // carries the intersection for one tick (negative speed is reserved).
      nextSpin=vec4(glassUV,(da-db)/h,-1.-fraction);
      nextPos=vec4(seed.x,${H_TOP.toFixed(1)}-.01,seed.z,prevPos.w-1.);
      nextVel=vec4(background-vec3(0.,V,0.),prevVel.w);
      nextShape=vec4(0.,1.,0.,q0);
      gl_Position=vec4(0.,0.,0.,1.);return;
    }
  }`:''}
  if(!roofHit&&prevPos.y>=0.&&p.y<0.){
    float f=prevPos.y/(prevPos.y-p.y);
    vec3 hit=mix(prevPos.xyz,p,f);
    hit.y=0.;
    hit.xz=origin.xz+mod(hit.xz-origin.xz,span.xz);
    if(${fluid?.blocks.length?'!inBuilding(hit)':'true'}){
      ${STORM?'hit.x+=gustOffset(hit,0);':''}
      nextApproach=mix(v.xz,u.xz,f);
      nextHit=vec4(hit.xz,clock+(f-.5)*h,max(0.,-mix(v.y,u.y,f)));
    }
  }
  vec3 tile=floor((p-origin)/span);
  p-=tile*span;
  ${fluid?.vented?`
  // A drop leaving through the top must not reappear under the camera.
  if(tile.y>0.){
    p=vec3(seed.x,span.y-.01,seed.z);
    u=background-vec3(0.,V,0.);
    tile.y=-1.;
  }`:''}
  ${fluid?.blocks.length?`
  // Respawn on roof or wall impact, maintaining the generation marker.
  if((roofHit||(!mesh&&inBuilding(p)))){
    p=vec3(seed.x,${H_TOP.toFixed(1)}-.01,seed.z);
    u=background-vec3(0.,V,0.);
    tile.y=-1.;
  }`:''}
  nextPos=vec4(p,prevPos.w+tile.y);
  nextVel=vec4(u,prevVel.w+tile.x+1024.*tile.z);
  gl_Position=vec4(0.,0.,0.,1.);
}`;
  const program=gl.createProgram();
  gl.attachShader(program,compile(gl.VERTEX_SHADER,source));
  gl.attachShader(program,compile(gl.FRAGMENT_SHADER,'#version 300 es\nprecision highp float;out vec4 o;void main(){o=vec4(0.);}'));
  gl.transformFeedbackVaryings(program,['nextPos','nextVel','nextShape','nextHit','nextSpin','nextApproach'],gl.INTERLEAVED_ATTRIBS);
  gl.linkProgram(program);
  if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program));
  const u=Object.fromEntries(['h','clock','vt[0]','background','drive'].map(n=>[n,loc(program,n)]));
  const initial=new Float32Array(22*COUNT);
  for(let i=0;i<COUNT;i++){
    initial.set(base.subarray(4*i,4*i+3),22*i);
    initial.set([WIND[0],-terminal[param[3*i]],WIND[2]],22*i+4);
    initial.set([0,1,0,1,0,0,-100,0],22*i+8);
  }
  const vao=gl.createVertexArray(),feedback=gl.TRANSFORM_FEEDBACK_BUFFER;
  function alloc(data=initial.byteLength){
    const b=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,b);
    gl.bufferData(gl.ARRAY_BUFFER,data,gl.DYNAMIC_COPY);
    return b;
  }
  const buffers=[alloc(initial),alloc(),alloc()];
  const sprayBytes=sprayCount*48;
  const spray=[alloc(sprayBytes),alloc(sprayBytes),alloc(sprayBytes)];
  const sprayVAO=gl.createVertexArray();
  const sprayProgram=gl.createProgram();
  gl.attachShader(sprayProgram,compile(gl.VERTEX_SHADER,`#version 300 es
precision highp float;
layout(location=0) in vec4 parentHit;
layout(location=1) in vec2 parentVelocity;
layout(location=2) in float bin;
layout(location=3) in vec4 position;
layout(location=4) in vec4 velocity;
layout(location=5) in vec4 landing;
layout(location=6) in float oldHitTime;
layout(location=7) in float generation;
uniform float endTime,stepSize,windScale;
uniform vec3 prevailing;
uniform highp sampler2D cumulative,baseDepth;
${volumeGLSL}
float filmMM(vec2 xz){
  vec2 uv=(xz-vec2(-8.,1.))/vec2(16.,12.);
  float base=.12;
  ${pool?'if(all(greaterThanEqual(uv,vec2(0.)))&&all(lessThan(uv,vec2(1.))))base=max(base,1000.*texelFetch(baseDepth,ivec2(uv*vec2(1024.,768.)),0).r);':''}
  float mobileWater=texelFetch(cumulative,waterCell(xz),0).g;
  return base+max(0.,mobileWater)/15625.;
}
out vec4 beadPos,beadVel,beadHit;
const float mm[${diameters.length}]=float[](${diameters.map(d=>d.toFixed(2)).join(',')});
${fluid?flowGLSL:''}
float hash(float x){
  uint a=uint(gl_InstanceID)*747796405u+uint(abs(generation))*2654435761u+uint(x)*2891336453u;
  a=(a^(a>>16))*2246822519u;a=(a^(a>>13))*3266489917u;
  return float(a^(a>>16))*(1./4294967296.);
}
void main(){
  beadPos=position;beadVel=velocity;beadHit=landing;
  float dt=stepSize;
  if(parentHit.w>0.&&parentHit.z!=oldHitTime){
    float d=mm[int(bin)];
    float vn=parentHit.w,vt=length(parentVelocity);
    float cosTheta=vn/max(.001,length(vec2(vn,vt)));
    float depth=filmMM(parentHit.xy)/d;
    // Dimensionless normal impact energy vs surface tension. Smooth onset,
    // Transfer efficiencies and four size bins are visual closures, not a fit.
    float we=d*vn*vn/.072;
    float wet=depth/(.65+depth);
    float onset=smoothstep(190.,1750.,we);
    float coupling=onset*(.62+.38*cosTheta)*(.78+.38*wet)/(1.+.035*depth);
    float budget=min(.026,.018*coupling);
    int slot=gl_InstanceID%4;
    float share=(slot==0?.52:slot==1?.30:slot==2?.12:.06)*(.65+.35*hash(3.));
    // Reserve surface energy before assigning kinetic energy to the bead.
    float diameter=min(.93,d*pow(max(0.,budget*share),1./3.));
    float massRatio=pow(diameter/d,3.);
    float energy=share*coupling*(.00051*vn*vn+.00014*vt*vt);
    float available=energy-12.*.072*massRatio/max(diameter,.001);
    if((velocity.w<=0.||landing.w!=0.)&&diameter>.07&&available>0.&&
       hash(1.)<coupling*(slot==0?1.14:slot==1?.78:slot==2?.58:.38)){
      float speed=min(.165*vn,sqrt(available/massRatio))*(.7+.3*hash(4.));
      float angle=6.2831853*hash(2.);
      vec2 lateral=vec2(cos(angle),sin(angle))*(.35+.55*hash(5.)+.28*wet)+parentVelocity/max(.1,vn);
      vec3 launch=normalize(vec3(lateral.x,.65+.65*hash(6.)-.25*wet,lateral.y))*speed;
      beadPos=vec4(parentHit.x,0.,parentHit.y,parentHit.z);
      beadVel=vec4(launch,diameter);
      beadHit=vec4(0.);
      dt=endTime-parentHit.z;
    }
  }
  if(beadVel.w<=0.||beadHit.w!=0.||dt<=0.)return;
  vec3 p=beadPos.xyz,v=beadVel.xyz;
  vec3 air=${fluid?.bounded?'windFluctuation(p)':fluid?'prevailing+windFluctuation(p)':'prevailing'};
  vec3 slip=windScale*air-v;
  // Spherical droplet drag, Schiller-Naumann approximation, SI units.
  float re=max(.01,length(slip)*beadVel.w/.015);
  float cd=re<1000.?24./re*(1.+.15*pow(re,.687)):.44;
  float drag=.90*cd*length(slip)/beadVel.w;
  vec3 u=v+(drag*slip-vec3(0.,9.81,0.))*dt/(1.+drag*dt);
  vec3 q=p+.5*(u+v)*dt;
  if(q.y<=0.&&u.y<0.){
    float f=clamp(p.y/max(1.e-9,p.y-q.y),0.,1.);
    q=mix(p,q,f);q.y=0.;u=mix(v,u,f);
    beadHit=vec4(q.xz,endTime-(1.-f)*dt,-u.y);
    // Resting slots expose horizontal approach as contiguous XY for drawReturns.
    u=u.xzy;
  }
  if(${fluid?.blocks.length?'inBuilding(q)||':''}endTime-beadPos.w>1.){
    beadPos.xyz=vec3(q.x,0.,q.z);beadHit=vec4(q.xz,endTime,-1.);return;
  }
  beadPos.xyz=q;beadVel.xyz=u;
}`));
  gl.attachShader(sprayProgram,compile(gl.FRAGMENT_SHADER,'#version 300 es\nprecision highp float;out vec4 o;void main(){o=vec4(0.);}'));
  gl.transformFeedbackVaryings(sprayProgram,['beadPos','beadVel','beadHit'],gl.INTERLEAVED_ATTRIBS);
  gl.linkProgram(sprayProgram);
  if(!gl.getProgramParameter(sprayProgram,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(sprayProgram));
  const sprayWind=physicsOptions.get('sprayWind')!=='0';
  function advanceSpray(dest,h,speed){
    const p=sprayProgram;
    gl.useProgram(p);gl.bindVertexArray(sprayVAO);
    if(fluid)fluid.bind(p);
    gl.activeTexture(gl.TEXTURE5);gl.bindTexture(gl.TEXTURE_2D,pollution.texture);
    gl.uniform1i(loc(p,'cumulative'),5);
    if(pool){
      gl.activeTexture(gl.TEXTURE6);gl.bindTexture(gl.TEXTURE_2D,pool.bed.tex);
      gl.uniform1i(loc(p,'baseDepth'),6);
    }
    gl.activeTexture(gl.TEXTURE0);
    gl.uniform3f(loc(p,'prevailing'),WIND[0]-speed,0,WIND[2]);
    gl.uniform1f(loc(p,'windScale'),sprayWind?1:0);
    gl.uniform1f(loc(p,'stepSize'),h);
    attribute(6,buffers[index],1,88,56,4);
    // Stable parent generation, independent of the crossing-time mantissa.
    attribute(7,buffers[dest],1,88,12,4);
    gl.uniform1f(loc(p,'endTime'),tick/stepHz+h);
    attribute(0,buffers[dest],4,88,48,4);attribute(1,buffers[dest],2,88,80,4);
    attribute(2,paramBuf,1,12,0,4);
    for(let i=0;i<3;i++)attribute(i+3,spray[index],4,48,i*16,1);
    gl.bindBufferBase(feedback,0,spray[dest]);
    gl.beginTransformFeedback(gl.POINTS);gl.drawArraysInstanced(gl.POINTS,0,1,sprayCount);
    gl.endTransformFeedback();gl.bindBufferBase(feedback,0,null);
    gl.bindVertexArray(vao);gl.useProgram(program);
  }
  let tick=-2*stepHz,index=0,last=-Infinity,output;
  const snapshots=new Map();
  function copy(from,to,bytes=initial.byteLength){
    gl.bindBuffer(gl.COPY_READ_BUFFER,from);gl.bindBuffer(gl.COPY_WRITE_BUFFER,to);
    gl.copyBufferSubData(gl.COPY_READ_BUFFER,gl.COPY_WRITE_BUFFER,0,0,bytes);
    gl.bindBuffer(gl.COPY_READ_BUFFER,null);gl.bindBuffer(gl.COPY_WRITE_BUFFER,null);
  }
  function attribute(slot,buf,n,stride,offset,divisor=0){
    gl.bindBuffer(gl.ARRAY_BUFFER,buf);gl.enableVertexAttribArray(slot);
    gl.vertexAttribPointer(slot,n,gl.FLOAT,false,stride,offset);gl.vertexAttribDivisor(slot,divisor);
  }
  function advance(dest,h){
    const t=tick/stepHz+h*0.5;
    const {speed,travel}=STORM&&t>0?squall(t):{speed:0,travel:0};
    const f=Math.min(1.25,speed/8);
    gl.uniform1f(u.h,h);gl.uniform1f(u.clock,t);
    gl.uniform4f(u.drive,speed,travel,airScale*(1.9*f+0.24*Math.sin(1.86*t)-0.16*Math.sin(.83*t)),f);
    if(STORM)gl.uniform4fv(loc(program,'uGust[0]'),gustPackets(t));
    attribute(0,buffers[index],4,88,0);attribute(1,buffers[index],4,88,16);
    attribute(4,buffers[index],4,88,32);attribute(5,buffers[index],4,88,48);attribute(6,buffers[index],4,88,64);
    attribute(7,buffers[index],2,88,80);
    gl.bindBufferBase(feedback,0,buffers[dest]);
    gl.beginTransformFeedback(gl.POINTS);gl.drawArrays(gl.POINTS,0,COUNT);
    gl.endTransformFeedback();gl.bindBufferBase(feedback,0,null);
    pollution.advance(buffers[index],buffers[dest],index,dest,h);
    gl.bindVertexArray(vao);gl.useProgram(program);
    advanceSpray(dest,h,speed);
    pollution.finish(buffers[dest],spray[index],spray[dest],index,dest,dest!==2,(tick+1)%8===0);
    if(dest!==2){
      waterBudget.step(buffers[dest],spray[dest],buffers[index],spray[index]);
      gl.bindVertexArray(vao);gl.useProgram(program);
    }
  }
  function advanceWind(){
    const wind=driveWind(tick);windModel.mist?.step(tick/stepHz,wind,buffers[index]);windModel.branches?.step();
    windModel.fragments?.step(tick/stepHz,1/fluid.hz);
    gl.bindVertexArray(vao);gl.useProgram(program);
    fluid.bind(program);
  }
  const batch=lensTracker?.createBatch(gl,initial);
  function seek(t){
    if(last===t)return;
    if(!Number.isFinite(t)||t<0||t>3600)throw RangeError('time outside 0–3600 s');
    const goal=Math.floor(t*stepHz+1e-8);
    gl.bindVertexArray(vao);gl.useProgram(program);
    attribute(2,baseBuf,4,0,0);attribute(3,paramBuf,3,0,0);
    gl.uniform3fv(u.background,WIND);gl.uniform1fv(u['vt[0]'],terminal);
    gl.enable(gl.RASTERIZER_DISCARD);
    let start=tick>goal?0:tick;
    for(const s of snapshots.keys())if(s<=goal&&s>start)start=s;
    if(start!==tick){
      const entry=snapshots.get(start);
      copy(entry.particles,buffers[index]);copy(entry.spray,spray[index],sprayBytes);
      if(fluid)fluid.restore(entry.wind);
      windModel.mist?.restore(entry.mist);rainVolume?.restore(entry.density);windModel.branches?.restore(entry.branches);
      windModel.fragments?.restore(entry.fragments);
      waterBudget.restore(entry.volume);if(pool)pool.restore(entry.pool);pollution.restore(entry.pollution,index);
      // Pool wind reconstruction uses a fullscreen shader during restore.
      gl.bindVertexArray(vao);gl.useProgram(program);
      tick=start;
    }
    if(fluid)fluid.bind(program);
    while(tick<goal){
      advance(1-index,1/stepHz);index=1-index;tick++;
      batch?.record(buffers[index],tick,tick===goal);
      if(fluid && tick%(stepHz/fluid.hz)===0)advanceWind();
      if(!fluid&&tick%(stepHz/30)===0)windModel.fragments?.step(tick/stepHz,1/30);
      if(pool&&tick%2===0){
        pool.step(tick/stepHz,buffers[index],spray[index],(tick-2)/stepHz);
        gl.bindVertexArray(vao);gl.useProgram(program);
      }
      if(tick>=0&&tick%stepHz===0&&!snapshots.has(tick)){
        if(snapshots.size>=32){
          const key=[...snapshots.keys()][1];gl.deleteBuffer(snapshots.get(key).particles);gl.deleteBuffer(snapshots.get(key).spray);
          if(fluid)fluid.free(snapshots.get(key).wind);
          windModel.mist?.free(snapshots.get(key).mist);rainVolume?.free(snapshots.get(key).density);windModel.branches?.free(snapshots.get(key).branches);
          waterBudget.free(snapshots.get(key).volume);
          pollution.free(snapshots.get(key).pollution);
          if(pool)pool.free(snapshots.get(key).pool);snapshots.delete(key);
        }
        const snapshot=alloc();copy(buffers[index],snapshot);const spraySnapshot=alloc(sprayBytes);
        copy(spray[index],spraySnapshot,sprayBytes);
        snapshots.set(tick,{fragments:windModel.fragments?.snapshot(),mist:windModel.mist?.snapshot(),particles:snapshot,spray:spraySnapshot,volume:waterBudget.snapshot(),pollution:pollution.snapshot(index),branches:windModel.branches?.snapshot(),density:rainVolume?.snapshot(),wind:fluid?.snapshot(),pool:pool?.snapshot()});
      }
    }
    const frac=t-tick/stepHz;
    if(frac>1e-9)advance(2,frac);
    output=buffers[frac>1e-9?2:index];last=t;
    gl.disable(gl.RASTERIZER_DISCARD);gl.bindVertexArray(null);
  }
  return {seek,get committedTick(){return tick;},get audioSource(){return output;},get committedIndex(){return index;},get renderIndex(){return output===buffers[2]?2:index;},get committedBeads(){return spray[index];},get beads(){return spray[output===buffers[2]?2:index];},bindImpact(){
    attribute(1,output,4,88,48,1);
    attribute(3,output,2,88,80,1);
    attribute(2,paramBuf,3,0,0,1);
  },bind(divisor){
    for(let j=0;j<5;j++)attribute(4+j,output,4,88,j*16,divisor);
  }};
}

function rainShaders({
  STORM,curtainGLSL,fov,oldStyle,dropShape,NEAR_D,DROP_SAMPLES,dropVariety=1,
  RAIN_SOFT,RAIN_SOFT_W,RAIN_FOG,RAIN_MIST,MISTK,RAIN_MIST_H,RAIN_AMB,AUX_RAIN,
  DROP_RAD,DROP_BOOST,DROP_MAX_PX
}){
// Shared by both render paths and the optional transform feedback probe.
// Cycle and tile identify discontinuities where the particle is recycled.
const motionGLSL=`
layout(location=4) in vec4 solvedPos;
layout(location=5) in vec4 solvedVel;
layout(location=6) in vec4 solvedShape;
layout(location=7) in vec4 solvedHit;
layout(location=8) in vec4 solvedSpin;
vec2 particleMotion(vec4 seed,vec3 attr,bool mesh,out vec3 head,out vec3 vel){
  head=solvedPos.xyz;vel=solvedVel.xyz;
  ${STORM?'localGust(head,vel);':''}
  return vec2(solvedPos.w,solvedVel.w);
}`;
const rainVS=`#version 300 es
precision highp float;
${curtainGLSL}
layout(location=0) in vec2 aCorner;
layout(location=1) in vec4 aBase;
layout(location=2) in vec3 aParam;
uniform mat4 uVP;
uniform float uT,H_TOP,VFALL,SHUTTER;
uniform vec3 uWind,uLamp;
${motionGLSL}
uniform vec2 uRes;
uniform int uNearCount; // first uNearCount drops are mesh drops, never streak sprites
uniform vec4 uAuxP[8]; // extra HDRI street lamps: position xyz + weight
uniform vec4 uAuxC[8]; // extra HDRI street lamps: light colour rgb + downward shade bias
uniform int uMode;   // 0 = reflection additive, 1 = main rain streaks
out vec2 vUv; out float vEnergy,vFog,vLamp,vAux,vY,vSoft; out vec3 vAuxC;
const float PI=3.14159265359;
float dropHash(uint n){
  n^=n>>16;n*=2246822519u;n^=n>>13;n*=3266489917u;n^=n>>16;
  return float(n&0x00ffffffu)/16777216.;
}
void main(){
  if(gl_InstanceID<uNearCount){gl_Position=vec4(2.,2.,2.,1.);return;}
  vec3 head,vel;
  vec2 cycle=particleMotion(aBase,aParam,false,head,vel);
  // Stable over each flight; only reseed when this particle is recycled.
  uint seed=uint(gl_InstanceID)*747796405u+uint(abs(cycle.x))*2891336453u;
  float shapeJitter=mix(1.,.78+.44*dropHash(seed+17u),${dropVariety.toFixed(3)});
  float lightJitter=mix(1.,.62+.76*dropHash(seed+71u),${dropVariety.toFixed(3)});
  float y=head.y;
  vec4 ch=uVP*vec4(head,1.0);
  // near drops pass the lens quickly: shorten their streak so they read as round drops, not bars
  float trail=SHUTTER*(0.56+0.40*aParam.z)*(0.20+0.80*smoothstep(0.3,2.6,ch.w));
  vec3 tail=head-vel*trail;
  vec4 ct=uVP*vec4(tail,1.0);
  if(ch.w<=0.06||ct.w<=0.06){gl_Position=vec4(2.,2.,2.,1.);return;}
  vec2 nh=ch.xy/ch.w, nt=ct.xy/ct.w;
  vec2 ph=(nh*0.5+0.5)*uRes, pt=(nt*0.5+0.5)*uRes;
  vec2 dir=ph-pt; float len=length(dir);
  dir = len>1e-4 ? dir/len : vec2(0.,1.);
  vec2 perp=vec2(-dir.y,dir.x);
  float dist=ch.w;
  float focal=uRes.y*0.5/tan(${(fov*180/Math.PI).toFixed(6)}*PI/360.0);
  float geod=0.0052*focal/dist*aParam.y;       // geometric streak diameter in px (near drops read as larger, fat drops)
  float soft=clamp((${RAIN_SOFT.toFixed(1)}-dist)/${RAIN_SOFT_W.toFixed(1)},0.0,1.0); // analytic defocus for near drops
  float farSoft=smoothstep(9.0,26.0,dist);     // far drops drift out of focus too (wider, fainter)
  float widen=1.0+4.5*soft;
  float hw=max(1.08*(1.0+0.9*farSoft),geod*0.65*widen)*shapeJitter;
  float energy=pow(min(1.0,(geod*0.5)/hw),1.2);
  // drops inside NEAR_D are drawn as 3D water meshes in the drop pass
  float nearMix=1.0-smoothstep(2.0,${NEAR_D.toFixed(2)},dist);
  if(nearMix>=0.999){gl_Position=vec4(2.,2.,2.,1.);return;}
  ${oldStyle?'':`
  // Compact lens footprint. Keep the same projected direction, with a
  // smooth exposure cap so long streaks don't turn into parallel needles.
  float diffuse=1.0+0.24*soft;
  float radius=clamp(hw*1.38*diffuse,1.55,5.2);
  float cap=radius*(3.2+1.4*aParam.z)*mix(1.,.82+.36*dropHash(seed+109u),${dropVariety.toFixed(3)});
  float path=cap*(1.0-exp(-len/cap));
  energy*=clamp(hw/radius,0.48,1.)*mix(1.,sqrt((path+radius)/(len+radius)),.56);
  hw=radius;
  pt=ph-dir*(path+radius);
  ph+=dir*radius;`}
  vec2 baseP=mix(pt,ph,aCorner.x);
  vec2 p=baseP+perp*aCorner.y*hw;
  // The quad is built in screen space, but retains the segment's actual
  // projected depth so an opaque scene mesh can occlude it correctly.
  float zNdc=mix(ct.z/ct.w,ch.z/ch.w,aCorner.x);
  gl_Position=vec4((p/uRes)*2.0-1.0,zNdc,1.);
  vUv=aCorner;
  vEnergy=energy*(1.0-nearMix)*1.94*lightJitter;
  vEnergy*=(1.-smoothstep(8.9,10.,abs(head.x)))*(1.-smoothstep(26.,29.,head.z));
  ${STORM?'vEnergy*=(0.53+1.15*rainBand(head,uT))*(0.65+1.20*surge(head));':''} vSoft=soft;
  vFog=exp(-dist/${RAIN_FOG.toFixed(1)}-dist*${RAIN_MIST.toFixed(3)}*${MISTK.toFixed(2)}*exp(-y/${RAIN_MIST_H.toFixed(1)}));
  float dl=distance(head,uLamp);
  float cosD=(uLamp.y-head.y)/max(dl,1e-3);
  vLamp=(1.0/(1.0+(dl/2.0)*(dl/2.0)))*(0.22+0.78*smoothstep(0.30,0.75,cosD));
  // light from the other HDRI street lamps (distant lamps, so a soft downward cone)
  float aux=0.0; vec3 auxC=vec3(0.0);
  for(int i=0;i<8;i++){
    vec4 L=uAuxP[i];
    if(L.w<=0.0) continue;
    vec3 toL=L.xyz-head; float dL=length(toL);
    float sh=uAuxC[i].w;
    float aL=L.w*(1.0/(1.0+(dL/2.0)*(dL/2.0)))*smoothstep(-0.10-0.15*sh,0.45-0.10*sh,toL.y/max(dL,1e-3));
    aux+=aL; auxC+=aL*uAuxC[i].rgb;
  }
  vAux=${AUX_RAIN.toFixed(2)}*aux;
  vAuxC=aux>1e-6?auxC/aux:vec3(1.0,0.70,0.42);
  // Projected dwell time matters most away from direct illumination.
  float fast=smoothstep(2.,11.,len/max(hw,.5));
  vEnergy*=1.-.29*fast*(1.-smoothstep(.015,.32,vLamp+vAux));
  vY=y;
}`;
const rainFS=`#version 300 es
precision highp float;
uniform float uGrime;
in vec2 vUv; in float vEnergy,vFog,vLamp,vAux,vY,vSoft; in vec3 vAuxC;
out vec4 o;
void main(){
  float y=clamp(abs(vUv.y),0.,1.);
  float sx=clamp(vUv.x,0.0,1.0);
  ${oldStyle?`
  // Short tapered wake merging into a soft, rounded leading edge.
  float bulb=exp(-32.0*(sx-0.77)*(sx-0.77));
  float bodyW=0.45+0.28*sx+0.34*bulb;
  float across=1.0-smoothstep(0.20*bodyW,bodyW,y);
  float along=smoothstep(0.,0.31,sx)*(1.0-smoothstep(0.78,1.0,sx));
  float headGlow=0.69+0.49*bulb;
  float core=0.68+0.55*exp(-pow(y/0.52,2.0));             // rounded cross-section, brighter centre line
`:`
  float head=exp(-12.0*(sx-0.72)*(sx-0.72));
  float across=exp(-3.0*y*y/(0.46+0.54*head))*(1.0-smoothstep(.72,1.,y));
  float along=smoothstep(0.,.44,sx)*(1.-smoothstep(.73,1.,sx));
  float headGlow=0.32+0.96*head;
  float core=1.08-0.30*y;`}
  // rain is lit by the street lamps, not self-luminous: outside their light it almost disappears
  float la=vLamp+vAux;
  float a=across*along*headGlow*(${RAIN_AMB.toFixed(3)}+0.50*la)*vEnergy*vFog/(1.0+0.6*vSoft);
  a*=smoothstep(0.02,0.30,vY);
  float lv=vLamp+0.75*vAux;
  vec3 hw=mix(vec3(1.0,0.80,0.52),vAuxC*1.105,clamp(vAux*2.0/(lv+1e-3),0.,1.)); // hue shifts to the measured lamp colour where another lamp dominates
  vec3 col=mix(vec3(0.42,0.55,0.88),hw,clamp(lv*1.8,0.,1.));
  col*=mix(vec3(1.),vec3(.78,.70,.58),uGrime);
  col*=core*(0.40+4.0*lv);
  o=vec4(col*a,1.0);
}`;

// ---- 3D mesh raindrop shaders (real teardrop geometry, water optics, physically based glints) ----
// Each hero drop is a closed surface-of-revolution mesh. The fragment shader treats it as water:
// double refraction (entry + ellipsoid exit) with per-channel IOR dispersion, Fresnel reflection,
// GGX microfacet specular from the street lamps, weak absorption and an inner backlit glow.
// Refraction samples the already rendered scene copy with a depth-aware exit ray, so the drop
// carries an inverted, minified and slightly rainbow-fringed image of the real background.
const dropVS=`#version 300 es
precision highp float;
${curtainGLSL}
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNor;
layout(location=2) in vec4 aBase;
layout(location=3) in vec3 aParam;
uniform mat4 uVP;
uniform float uT,H_TOP,VFALL,uShutter;
uniform vec3 uWind,uCam,uFwd;
${motionGLSL}
uniform vec2 uRes;
out vec3 vWorldPos,vWorldN,vCenter,vBx,vAxis,vBz;
out float vWeight,vRad,vHalfLen,vFlat,vFog;
const float PI=3.14159265359;
void main(){
  vec3 head,vel;
  vec2 cycle=particleMotion(aBase,aParam,true,head,vel);
  float y=head.y;
  vec3 path=normalize(-vel);
  vec3 axis=${dropShape==='off'?'path':'solvedShape.xyz'};
  vec3 ref=abs(axis.y)<0.95?vec3(0.,1.,0.):vec3(1.,0.,0.);
  vec3 bx=normalize(cross(ref,axis));
  vec3 bz=cross(bx,axis);
  float focal=uRes.y*0.5/tan(${(fov*180/Math.PI).toFixed(6)}*PI/360.0);
  float dist=distance(head,uCam);
  float R=${DROP_RAD.toFixed(4)}*aParam.y*${DROP_BOOST.toFixed(2)};
  R=min(R,${DROP_MAX_PX.toFixed(1)}*dist/focal);   // cap giant lens-proximate drops
  // Integrate a short effective exposure, limiting spacing for tiny drops.
  float phase=(float(gl_InstanceID % ${DROP_SAMPLES})+0.5)/${DROP_SAMPLES}.0;
  // Spread the same integrated energy over a longer exposure when
  // the camera moves back from the near-drop volume.
  float retreat=smoothstep(.0,1.55,-uCam.z);
  float travel=min(length(vel)*uShutter*(.47+.17*retreat),
      ${oldStyle?'min((3.6+1.8*aParam.z)*R,24.0*dist/focal)':'min((2.0+1.3*aParam.z+1.7*retreat)*R,(15.0+6.*retreat)*dist/focal)'});
  vec3 sight=normalize(head-uCam);
  float sweep=length(cross(vel,sight))*uShutter;
  // Midpoint weights average to one. The leading samples carry more light.
  vWeight=mix(1.,.77,smoothstep(3.,15.,sweep/max(R,.0001)))*(1.65-1.30*phase)*smoothstep(.12,.36,dist)*mix(.14,1.,smoothstep(.36,1.25,dist))*smoothstep(.02,.18,head.z);
  ${dropShape==='off'?'float halfLen=R*(0.88+0.18*fract(aBase.w*9.37));':`
  R*=pow(solvedShape.w,-1./3.);
  float halfLen=R*solvedShape.w;`}
  float obl=1.0;
  vec3 center=head+path*(phase*travel);
  vec3 lp=aPos*vec3(R,halfLen,R);
  vec3 wp=center+bx*lp.x+axis*lp.y+bz*lp.z;
  gl_Position=uVP*vec4(wp,1.0);
  vec3 ln=normalize(vec3(aNor.x/R,aNor.y/halfLen,aNor.z/(R*obl)));
  vWorldN=normalize(bx*ln.x+axis*ln.y+bz*ln.z);
  vWorldPos=wp; vCenter=center; vBx=bx; vAxis=axis; vBz=bz; vRad=R; vHalfLen=halfLen; vFlat=obl;
  vFog=exp(-dist/${RAIN_FOG.toFixed(1)}-dist*${RAIN_MIST.toFixed(3)}*${MISTK.toFixed(2)}*exp(-y/${RAIN_MIST_H.toFixed(1)}));
}`;
const dropFS=`#version 300 es
precision highp float;
in vec3 vWorldPos,vWorldN,vCenter,vBx,vAxis,vBz;
in float vWeight,vRad,vHalfLen,vFlat,vFog;
uniform sampler2D uScene,uDepth;
uniform float uGrime;
uniform bool uClipScene;
uniform mat4 uVP;
uniform vec2 uRes;
uniform vec3 uEye,uFwd,uRight,uUp,uLamp;
uniform float uTanH,uAspect;
uniform vec4 uAuxP[8];
uniform vec4 uAuxC[8];
out vec4 o;
const float PI=3.14159265359;
float camZ(vec3 p){return dot(p-uEye,uFwd);}
vec2 projUV(vec3 p){vec4 c=uVP*vec4(p,1.0);return c.xy/max(c.w,1e-4)*0.5+0.5;}
vec3 envCol(vec3 d){
  vec3 sky=mix(vec3(.008,.012,.024),vec3(.026,.034,.052),smoothstep(-0.15,0.65,d.y));
  sky+=vec3(.050,.032,.016)*exp(-abs(d.y)*5.0);
  return sky;
}
float fresnel(float NoV){return 0.02+0.98*pow(1.0-NoV,5.0);}
float ggxSpec(vec3 N,vec3 V,vec3 L,float NoV){
  float NoL=max(dot(N,L),0.0); if(NoL<=0.0) return 0.0;
  vec3 H=normalize(V+L);
  float NoH=max(dot(N,H),0.0), VoH=max(dot(V,H),0.0);
  const float a1=0.145, a2=0.30;
  float d1=a1*a1/(PI*pow(NoH*NoH*(a1*a1-1.0)+1.0,2.0));
  float d2=a2*a2/(PI*pow(NoH*NoH*(a2*a2-1.0)+1.0,2.0));
  float D=d1+0.045*d2;
  float F=0.02+0.98*pow(1.0-VoH,5.0);
  float k=0.08;
  float Gv=NoV/(NoV*(1.0-k)+k), Gl=NoL/(NoL*(1.0-k)+k);
  return D*F*Gv*Gl/(4.0*NoL*NoV+1e-4)*NoL;
}
vec3 refrAt(float ior,vec3 N,vec3 I,float zBg,vec2 puv){
  vec3 T1=refract(I,N,1.0/ior);
  vec3 p0=vWorldPos-vCenter;
  vec3 q0=vec3(dot(p0,vBx)/vRad,dot(p0,vAxis)/vHalfLen,dot(p0,vBz)/(vRad*vFlat));
  vec3 m=vec3(dot(T1,vBx)/vRad,dot(T1,vAxis)/vHalfLen,dot(T1,vBz)/(vRad*vFlat));
  float a=dot(m,m), b=dot(q0,m), cq=dot(q0,q0)-1.0;
  float tExit=(-b+sqrt(max(b*b-a*cq,0.0)))/max(a,1e-6);
  tExit=max(tExit,0.0);
  vec3 Q=vWorldPos+T1*tExit;
  vec3 q2=q0+m*tExit;
  vec3 N2=normalize(vBx*(q2.x/vRad)+vAxis*(q2.y/vHalfLen)+vBz*(q2.z/(vRad*vFlat)));
  vec3 T2=refract(T1,-N2,ior);
  if(dot(T2,T2)<1e-4) T2=reflect(T1,-N2);
  float den=dot(T2,uFwd);
  float s=den>0.03?(zBg-camZ(Q))/den:1.0;
  s=clamp(s,0.08,3.0);              // short virtual distance keeps the lens image local and readable
  vec2 uv=projUV(Q+T2*s);
  vec3 c;
  if(uv.x>0.0&&uv.x<1.0&&uv.y>0.0&&uv.y<1.0) c=texture(uScene,uv).rgb;
  else c=texture(uScene,puv).rgb*0.86; // out of frame: keep the water clear instead of turning it black
  return c*exp(-tExit*vec3(0.18,0.05,0.03));
}
void main(){
  vec3 N=normalize(vWorldN);
  vec3 V=normalize(uEye-vWorldPos);
  float NoV=dot(N,V);
  if(NoV<0.02){N=-N;NoV=-NoV;}
  NoV=clamp(NoV,0.02,1.0);
  vec3 I=-V;
  vec2 puv=gl_FragCoord.xy/uRes;
  float depthVal=texture(uDepth,puv).r;
  if(uClipScene && length(vWorldPos-uEye)>depthVal+0.02)discard;
  vec3 rdPix=normalize(uFwd+uRight*((puv.x*2.0-1.0)*uAspect*uTanH)+uUp*((puv.y*2.0-1.0)*uTanH));
  float zBg=camZ(uEye+rdPix*depthVal);
  zBg=min(max(zBg,camZ(vWorldPos)+0.02),120.0);
  float F=fresnel(NoV);
  vec3 rr=refrAt(1.329,N,I,zBg,puv), rg=refrAt(1.333,N,I,zBg,puv), rb=refrAt(1.338,N,I,zBg,puv);
  vec3 refr=vec3(rr.r,rg.g,rb.b);
  refr*=mix(vec3(1.),vec3(.82,.74,.63),uGrime);
  vec3 Rdir=reflect(I,N);
  float rden=dot(Rdir,uFwd);
  vec3 refl;
  if(rden>0.02){
    float sR=clamp((zBg-camZ(vWorldPos))/rden,0.15,14.0);
    vec2 uvR=projUV(vWorldPos+Rdir*sR);
    refl=(uvR.x>0.0&&uvR.x<1.0&&uvR.y>0.0&&uvR.y<1.0)?texture(uScene,uvR).rgb:envCol(Rdir);
  }else refl=envCol(Rdir);
  vec3 col=refr*(1.0-F)+refl*F;
  vec3 spec=vec3(0.0);
  vec3 toL=uLamp-vWorldPos; float dl=length(toL); vec3 L=toL/max(dl,1e-4);
  float lampW=(1.0/(1.0+(dl/2.0)*(dl/2.0)))*(0.22+0.78*smoothstep(0.30,0.75,L.y));
  float lv=2.6*lampW;
  spec+=vec3(1.0,0.70,0.42)*(0.55+80.0*lv)*ggxSpec(N,V,L,NoV);
  for(int i=0;i<8;i++){
    vec4 A=uAuxP[i]; if(A.w<=0.0) continue;
    vec3 toA=A.xyz-vWorldPos; float dA=length(toA); vec3 La=toA/max(dA,1e-4);
    float sh=uAuxC[i].w;
    float aL=A.w*(1.0/(1.0+(dA/2.0)*(dA/2.0)))*smoothstep(-0.10-0.15*sh,0.45-0.10*sh,La.y);
    float lvA=0.72*${AUX_RAIN.toFixed(2)}*aL;
    spec+=uAuxC[i].rgb*(0.55+70.0*lvA)*ggxSpec(N,V,La,NoV);
  }
  // transmitted lamp light glowing on the far inner wall of the drop
  float back=pow(clamp(dot(-N,L),0.0,1.0),3.0);
  col+=vec3(1.0,0.72,0.45)*back*(0.02+0.30*lv)*0.18;
  // faint volumetric scatter in the water body: keeps the curved volume readable against the dark sky
  float rim=pow(1.0-NoV,2.6);
  col+=mix(vec3(.035,.048,.072),vec3(1.0,.72,.45),clamp(lv*1.6,0.,1.))*(0.004+0.055*lv)*rim;
  col+=spec;
  // Add premultiplied exposure samples. Suppress isolated subpixel specular spikes.
  float w=vWeight*vFog*(1.0-smoothstep(2.0,${NEAR_D.toFixed(2)},distance(uEye,vCenter)))/${DROP_SAMPLES}.0;
  float incident=dot(texture(uScene,puv).rgb,vec3(.2126,.7152,.0722));
  float dark=1.-smoothstep(.014,.18,incident+.4*lampW);
  w*=1.-.34*dark;
  o=vec4(min(col,vec3(1.8))*w,w);
}`;
const dropCompFS=`#version 300 es
precision highp float;
in vec2 vUv;out vec4 o;
uniform sampler2D uDrop,uScene;
uniform float uFallSlope;
void main(){
  // Filter only the premultiplied drop layer along the projected fall direction.
  vec2 stepUV=vec2(uFallSlope,1.0)/vec2(textureSize(uDrop,0));
  vec4 d=texture(uDrop,vUv)*0.30;
  d+=0.25*(texture(uDrop,vUv+1.3*stepUV)+texture(uDrop,vUv-1.3*stepUV));
  d+=0.10*(texture(uDrop,vUv+3.2*stepUV)+texture(uDrop,vUv-3.2*stepUV));
  vec3 s=texture(uScene,vUv).rgb;
  o=vec4(d.rgb/max(1.0,d.a)+s*max(0.0,1.0-d.a),1.0);
}`;

  return {motionGLSL,rainVS,rainFS,dropVS,dropFS,dropCompFS};
}
