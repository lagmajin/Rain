// Incompressible wind box with periodic X/Z and optional solids. The three components live on the lower
// MAC faces of each cell. The texture is a lossless flattening of XYZ.
function createRainFluid(gl,program,random,profile,boundary="street",vented=true,sceneGeometry=null,solver=new URLSearchParams(location.search)){
  const settings={
    balanced:[0.80,0.60,7.5],
    initial:[0.28,0.65,6.5],
    decay:[1.05,0.65,6.5],
    reduced:[1.05,0.55,5.5]
  };
  const [damping,baseForce,gustForce]=settings[profile];
  const nx=32,ny=16,nz=32,N=nx*ny*nz, hz=30;
  const spacing=[20/nx,12/ny,28/nz], width=nx,height=ny*nz;
  const bounded=boundary!=="periodic";
  // [x0,x1,roof,z0,z1] in cell indices, exclusive upper bounds.
  vented=bounded&&vented;
  let lift=0;
  const blocks=boundary==="street"?(sceneGeometry ? sceneGeometry.map(b=>[Math.max(0,Math.min(nx,Math.floor((b.min[0]+10)/spacing[0]))),Math.max(0,Math.min(nx,Math.ceil((b.max[0]+10)/spacing[0]))),Math.max(0,Math.min(ny,Math.ceil(b.max[1]/spacing[1]))),Math.max(0,Math.min(nz,Math.floor((b.min[2]-1)/spacing[2]))),Math.max(0,Math.min(nz,Math.ceil((b.max[2]-1)/spacing[2]))),Math.max(0,Math.min(ny,Math.floor(b.min[1]/spacing[1])))]) : [[25,30,8,3,7],[2,7,6,3,7]]):[];
  const packedMode=!!sceneGeometry && new URLSearchParams(location.search).get('occupancy')==='texture';
  let occupancyTexture=null;
  if(packedMode){
    const cells=new Uint8Array(N);
    for(const [l,r,h,f,b,y0=0] of blocks)for(let z=f;z<b;z++)for(let y=y0;y<h;y++)for(let x=l;x<r;x++)cells[x+nx*(y+ny*z)]=1;
    occupancyTexture=gl.createTexture();gl.activeTexture(gl.TEXTURE11);gl.bindTexture(gl.TEXTURE_2D,occupancyTexture);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.NEAREST);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.NEAREST);
    gl.texImage2D(gl.TEXTURE_2D,0,gl.R32UI,32,16,0,gl.RED_INTEGER,gl.UNSIGNED_INT,rainPackOccupancy(cells));gl.activeTexture(gl.TEXTURE0);
  }
  function bindOccupancy(p){if(!packedMode)return;gl.activeTexture(gl.TEXTURE11);gl.bindTexture(gl.TEXTURE_2D,occupancyTexture);gl.uniform1i(gl.getUniformLocation(p,'uOccupancy'),11);gl.activeTexture(gl.TEXTURE0);}
  const building=(x,y,z)=>{x=((x%nx)+nx)%nx;z=((z%nz)+nz)%nz;return blocks.some(([l,r,h,f,b,y0=0])=>x>=l&&x<r&&y>=y0&&y<h&&z>=f&&z<b);};
  const walls=`
${packedMode?'uniform highp usampler2D uOccupancy;':''}
bool solid(ivec3 i){
  i.x=((i.x%32)+32)%32;i.z=((i.z%32)+32)%32;
  ${packedMode?`if(any(lessThan(i,ivec3(0)))||any(greaterThanEqual(i,ivec3(32,16,32))))return false;
  int n=i.x+32*(i.y+16*i.z);uint bits=texelFetch(uOccupancy,ivec2((n>>5)%32,(n>>5)/32),0).r;
  return ((bits>>uint(n&31))&1u)!=0u;`:`return ${blocks.map(([l,r,h,f,b,y0=0])=>`(i.x>=${l}&&i.x<${r}&&i.y>=${y0}&&i.y<${h}&&i.z>=${f}&&i.z<${b})`).join('||')||'false'};`}
}
bool inBuilding(vec3 p){
  return solid(ivec3(floor((p-vec3(-10.,0.,1.))/dx)));
}
// Traverse every crossed voxel, including short corner intersections.
bool crossesBuilding(vec3 a, vec3 b){
  vec3 q=(a-vec3(-10.,0.,1.))/dx;
  vec3 d=(b-a)/dx;
  ivec3 cell=ivec3(floor(q)), target=ivec3(floor(q+d));
  ivec3 stepDir=ivec3(sign(d));
  vec3 inv=1./max(abs(d),vec3(1e-20));
  vec3 next=mix(q-floor(q),floor(q)+1.-q,greaterThan(d,vec3(0.)))*inv;
  next=mix(vec3(1e30),next,greaterThan(abs(d),vec3(1e-20)));
  for(int k=0;k<64;k++){
    if(solid(cell))return true;
    if(all(equal(cell,target)))return false;
    if(next.x<=next.y && next.x<=next.z){cell.x+=stepDir.x;next.x+=inv.x;}
    else if(next.y<=next.z){cell.y+=stepDir.y;next.y+=inv.y;}
    else{cell.z+=stepDir.z;next.z+=inv.z;}
  }
  return true; // Fail closed if a pathological segment exceeds the traversal limit.
}
vec3 openFaces(ivec3 i){
  if(solid(i))return vec3(0.);
  return vec3(!solid(i-X),i.y>0&&!solid(i-Y),!solid(i-Z));
}`;
  const grid=`
const ivec3 dims=ivec3(32,16,32);
const vec3 dx=vec3(20./32.,12./16.,28./32.);
const ivec3 X=ivec3(1,0,0),Y=ivec3(0,1,0),Z=ivec3(0,0,1);
ivec2 addr(ivec3 cell){
  ivec3 w=cell & (dims-1);
  return ivec2(w.x,w.y+dims.y*w.z);
}
${bounded?walls:''}
${vented?`
uniform float uLift;
// Background streamfunction -x H(y) A(z). Face differences cancel
// exactly in the MAC divergence. Only the disturbance repeats in X.
float rise(int j){return 1.-exp(-float(j)*dx.y/3.);}
float plume(int k){return 1.-.52*cos(6.2831853*((float(k)+.5)/32.-.14));}
vec3 jet(ivec3 i){
  float a=plume(i.z);
  return a*vec3((16.-float(i.x))*dx.x*(rise(i.y+1)-rise(i.y))/dx.y,rise(i.y),0.);
}`:''}
vec3 fetchV(highp sampler2D s,ivec3 c){
  ${bounded?`
  if(c.y<0)return vec3(0.);
  ${vented?`
  bool top=c.y>=dims.y;
  c.y=min(c.y,dims.y-1);
  vec3 value=texelFetch(s,addr(c),0).xyz;
  if(top)value.y=uLift*rise(16)*plume(c.z);
  if(c.x<0||c.x>=32)value.x+=uLift*(jet(c).x-jet(ivec3(c.x&31,c.yz)).x);
  return value;`:'if(c.y>=dims.y){c.y=dims.y-1;return texelFetch(s,addr(c),0).xyz*vec3(1.,0.,1.);}'}`:''}
  return texelFetch(s,addr(c),0).xyz;
}
float face(highp sampler2D s,vec3 q,int axis){
  vec3 u=q-0.5;u[axis]+=0.5;
  ivec3 c=ivec3(floor(u));vec3 f=fract(u);
  vec4 lo=vec4(fetchV(s,c)[axis],fetchV(s,c+X)[axis],fetchV(s,c+Y)[axis],fetchV(s,c+X+Y)[axis]);
  c+=Z;
  vec4 hi=vec4(fetchV(s,c)[axis],fetchV(s,c+X)[axis],fetchV(s,c+Y)[axis],fetchV(s,c+X+Y)[axis]);
  vec4 v=mix(lo,hi,f.z);
  return mix(mix(v.x,v.y,f.x),mix(v.z,v.w,f.x),f.y);
}
vec3 atPoint(highp sampler2D s,vec3 q){
  return vec3(face(s,q,0),face(s,q,1),face(s,q,2));
}`;
  const sampleGLSL=grid+`
uniform highp sampler2D uFluid;
vec3 windFluctuation(vec3 p){
  vec3 q=(p-vec3(-10.,0.,1.))/dx;
  ${bounded?`
  if(inBuilding(p))return vec3(0.);
  q.y=clamp(q.y,0.,float(dims.y));
  vec3 v=atPoint(uFluid,q);
  v.xz*=smoothstep(0.,.5,q.y);
  return v;`:'return atPoint(uFluid,q);'}
}`;
  const vs=`#version 300 es
void main(){
  vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);
  gl_Position=vec4(2.*p-1.,0.,1.);
}`;
  const shader=body=>program(vs,`#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
uniform sampler2D a,b,c;
out vec4 outV;
${grid}
ivec3 cellIndex(){
  ivec2 p=ivec2(gl_FragCoord.xy);
  return ivec3(p.x,p.y%dims.y,p.y/dims.y);
}
float divergence(sampler2D vel,ivec3 i){
  vec3 h=vec3(fetchV(vel,i+X).x,fetchV(vel,i+Y).y,fetchV(vel,i+Z).z);
  return dot(h-fetchV(vel,i),1./dx);
}
${body}`);
  function target(w=width,h=height,src=null,components=4){
    const tex=gl.createTexture(), fbo=gl.createFramebuffer();
    gl.bindTexture(gl.TEXTURE_2D,tex);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.NEAREST);
    gl.texImage2D(gl.TEXTURE_2D,0,components===4?gl.RGBA32F:gl.RG32F,w,h,0,
      components===4?gl.RGBA:gl.RG,gl.FLOAT,src);
    gl.bindFramebuffer(gl.FRAMEBUFFER,fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,tex,0);
    if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE)throw Error('Fluid FBO');
    return {tex,fbo,w,h};
  }
  // Localized force dipoles inject energy without setting a target velocity.
  // The vented case projects the full flow after masking building faces.
  function injectors(){
    const force=new Float32Array(4*N), span=[20,12,28];
    for(let i=0;i<48;i++){
      const axis=i%3, side=(axis+1+(i%2))%3, r=1+0.85*random();
      const center=span.map(w=>w*random()), sign=random()<.5?-1:1;
      for(let j=0;j<N;j++){
        const cell=[j%nx,(j>>5)%ny,j>>9];
        const d=cell.map((k,l)=>{
          const x=(k+(axis===l?0:0.5))*spacing[l]-center[l];
          return (x-Math.round(x/span[l])*span[l])/r;
        });
        const q=d[0]**2+d[1]**2+d[2]**2;
        if(q<16)force[4*j+axis]+=sign*d[side]*Math.exp(-0.5*q);
      }
    }
    for(let k=0;k<3;k++){
      let mean=0,power=0;
      for(let i=k;i<force.length;i+=4)mean+=force[i]/N;
      for(let i=k;i<force.length;i+=4)power+=(force[i]-mean)**2/N;
      for(let i=k;i<force.length;i+=4)force[i]=(force[i]-mean)/Math.sqrt(power);
    }
    return force;
  }
  const force=target(width,height,injectors()), velocity=target(), predicted=target();
  const sum=target(1,height),mean=target(1,1), temp=[target(width,height,null,bounded?4:2),target(width,height,null,bounded?4:2)];
  const phase=new Float32Array(64);
  for(let i=0;i<32;i++){phase[2*i]=Math.cos(i*Math.PI/16);phase[2*i+1]=-Math.sin(i*Math.PI/16);}
  const twiddle=target(32,1,phase,2);
  const move=shader(`
uniform vec4 drive;
uniform vec3 deltaWind;
const float dt=1./30.;
void main(){
  ivec3 i=cellIndex();
  vec3 u=fetchV(a,i),transport;
  for(int k=0;k<3;k++){
    vec3 q=vec3(i)+0.5;q[k]-=0.5;
    ${bounded?`
    vec3 midpoint=q-0.5*dt*atPoint(a,q)/dx;
    vec3 from=q-dt*atPoint(a,midpoint)/dx;
    from.y=clamp(from.y,0.,float(dims.y));
    // Stop backtraces at a solid rather than sampling across a wall.
    if(solid(ivec3(floor(midpoint)))||solid(ivec3(floor(from))))from=q;
    `:`
    vec3 midpoint=q-0.5*dt*(drive.xyz+atPoint(a,q))/dx;
    vec3 from=q-dt*(drive.xyz+atPoint(a,midpoint))/dx;
    `}
    transport[k]=face(a,from,k);
    ${vented?`
    // Advect the X-periodic disturbance along the imposed convergence.
    // Cancel self-amplification of the prescribed linear X gradient.
    if(k==0)transport.x+=uLift*(q.x-from.x)*(jet(i+X).x-jet(i).x);
    `:''}
  }
  vec3 lap=(fetchV(a,i-X)+fetchV(a,i+X)-2.*u)/(dx.x*dx.x)
          +(fetchV(a,i-Y)+fetchV(a,i+Y)-2.*u)/(dx.y*dx.y)
          +(fetchV(a,i-Z)+fetchV(a,i+Z)-2.*u)/(dx.z*dx.z);
  ${bounded?`
  ${vented?`
  vec3 shape=jet(i);
  vec3 target=vec3(drive.x,0.,drive.z)+drive.y*shape;
  vec3 impulse=vec3(deltaWind.x,0.,deltaWind.z)+deltaWind.y*shape;`:`
  // An impermeable lid and floor exclude net vertical flux. Drive a roll
  // with compensating return flow instead of adding a uniform updraft.
  vec3 center=(vec3(i)+.5)/vec3(dims);
  float p=3.14159265;
  vec3 shape=vec3(1.,-sin(p*float(i.y)/16.)*cos(2.*p*center.z),
                      cos(p*center.y)*sin(2.*p*float(i.z)/32.)*dx.z/dx.y);
  vec3 target=vec3(drive.x,drive.y*shape.y,drive.z+drive.y*shape.z);
  vec3 impulse=vec3(deltaWind.x,deltaWind.y*shape.y,deltaWind.z+deltaWind.y*shape.z);`}
  vec3 provisional=transport+impulse+dt*(.055*lap+drive.w*${vented?"vec3(1.,2.1,1.)*":""}fetchV(b,i)
                          -${damping.toFixed(3)}*(u-target));
  ${sceneGeometry?.some(b=>b.trunk)&&boundary==='street'?blocks.map(([x,,h,z],j)=>sceneGeometry[j].trunk?`
  // Paired lee vortices for the prevailing -X wind. Each adjacent
  // circulation returns half the centre-face flux around the trunk.
  if(i.y<${h} && drive.x<0.){
    int r=i.x-(${x}-1),s=i.z-${z};
    float gain=.36*(-drive.x);
    if(r==0 && abs(s)<=1)provisional.x+=gain*(s==0?1.:-.5);
    if((r==0||r==-1)&&(s==0||s==1))
      provisional.z+=gain*.5*dx.z/dx.x*(r==0?1.:-1.)*(s==0?-1.:1.);
  }`:'').join(''):''}
  if(i.y==0)provisional.xz*=.94;
  outV=vec4(openFaces(i)*provisional,0.);
  `:`
  outV=vec4(transport+dt*(.055*lap+drive.w*fetchV(b,i)-${damping.toFixed(3)}*u),0.);
  `}
}`);
  const reduce=shader(`
uniform int column;
void main(){
  vec3 s=vec3(0.);
  int n=column==1?dims.y*dims.z:dims.x;
  for(int j=0;j<n;j++)s+=texelFetch(a,column==1?ivec2(0,j):ivec2(j,int(gl_FragCoord.y)),0).xyz;
  outV=vec4(s/float(n),0.);
}`);
  const div=shader('void main(){outV=vec4(divergence(a,cellIndex()),0.,0.,0.);}');
  // Separable complex DFT. Invert the eigenvalues of the actual discrete
  // divergence-gradient pair, removing the constant pressure mode.
  const transform=shader(`
uniform int axis,back;
void main(){
  ivec3 k=cellIndex(),i=k;
  int n=dims[axis],stride=k[axis]*(32/n);
  vec2 acc=vec2(0.);
  for(int j=0;j<n;j++){
    i[axis]=j;
    vec2 v=texelFetch(a,addr(i),0).xy;
    vec2 w=texelFetch(b,ivec2((stride*j)&31,0),0).xy;
    if(back==1)w.y=-w.y;
    acc+=v.x*w+v.y*vec2(-w.y,w.x);
  }
  if(back==1)acc/=float(n);
  if(axis==2&&back==0){
    vec3 q=sin(3.14159265359*vec3(k)/vec3(dims))/dx;
    acc=all(equal(k,ivec3(0)))?vec2(0.):-acc/(4.*dot(q,q));
  }
  outV=vec4(acc,0.,0.);
}`);
  const project=shader(`
void main(){
  ivec3 i=cellIndex();
  float p=fetchV(b,i).x;
  vec3 grad=(p-vec3(fetchV(b,i-X).x,fetchV(b,i-Y).x,fetchV(b,i-Z).x))/dx;
  outV=vec4(fetchV(a,i)-texelFetch(c,ivec2(0),0).xyz-grad,divergence(a,i));
}`);
  // Masked seven-point Neumann Laplacian. Each texel packs pressure,
  // fluid flag, divergence and inverse diagonal. Start at zero each step
  // so restoring just the velocity is sufficient for deterministic seeks.
  // Diagnostic override for convergence studies. Default remains unchanged.
  const requestedIterations=Number(solver.get('pressureIterations'));
  const neural=bounded&&solver.get('windMode')==='neural';
  const iterations=neural?fieldWeights.wind.length+8:Number.isInteger(requestedIterations)&&requestedIterations>=16&&requestedIterations<=512?requestedIterations:88;
  const initPressure=bounded&&shader(`
void main(){
  ivec3 i=cellIndex();
  if(solid(i)){outV=vec4(0.);return;}
  vec3 plus=vec3(!solid(i+X),i.y<dims.y-1&&!solid(i+Y),!solid(i+Z));
  float diagonal=dot(openFaces(i)+plus,1./(dx*dx));
  // An isolated fluid cell has no pressure neighbours. Its faces are all
  // closed, so no pressure correction is defined or required.
  outV=diagonal>0.?vec4(0.,1.,divergence(a,i),1./diagonal):vec4(0.);
}`);
  const relax=bounded&&shader(`
uniform int parity;
uniform float gain;
void main(){
  ivec3 i=cellIndex();
  vec4 m=texelFetch(a,addr(i),0);
  if(((i.x+i.y+i.z)&1)==parity&&m.y>0.){
    vec3 lo=vec3(texelFetch(a,addr(i-X),0).x,i.y>0?texelFetch(a,addr(i-Y),0).x:0.,texelFetch(a,addr(i-Z),0).x);
    vec3 hi=vec3(texelFetch(a,addr(i+X),0).x,i.y<15?texelFetch(a,addr(i+Y),0).x:0.,texelFetch(a,addr(i+Z),0).x);
    float next=(dot(lo+hi,1./(dx*dx))-m.z)*m.w;
    m.x+=${neural?"gain":"1.84"}*(next-m.x);
  }
  outV=m;
}`);
  const enforce=bounded&&shader(`
void main(){
  ivec3 i=cellIndex();
  vec4 m=texelFetch(b,addr(i),0);
  vec3 grad=(m.x-vec3(fetchV(b,i-X).x,fetchV(b,i-Y).x,fetchV(b,i-Z).x))/dx;
  outV=vec4(openFaces(i)*(fetchV(a,i)-grad),m.z);
}`);
  const vao=gl.createVertexArray();
  function pass(p,dest,inputs){
    gl.useProgram(p);bindOccupancy(p);gl.bindFramebuffer(gl.FRAMEBUFFER,dest.fbo);gl.viewport(0,0,dest.w,dest.h);
    inputs.forEach((src,j)=>{
      gl.activeTexture(gl.TEXTURE0+j);
      gl.bindTexture(gl.TEXTURE_2D,src.tex);
      gl.uniform1i(gl.getUniformLocation(p,'abc'[j]),j);
    });
    gl.drawArrays(gl.TRIANGLES,0,3);
  }
  function update(wind,f,delta){
    gl.disable(gl.RASTERIZER_DISCARD);gl.disable(gl.BLEND);gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);gl.bindVertexArray(vao);
    gl.useProgram(move);
    gl.uniform4f(gl.getUniformLocation(move,'drive'),...wind,baseForce+gustForce*f);
    if(bounded)gl.uniform3fv(gl.getUniformLocation(move,'deltaWind'),delta);
    if(vented)gl.uniform1f(gl.getUniformLocation(move,'uLift'),lift);
    pass(move,predicted,[velocity,force]);
    if(vented){
      lift=wind[1];
      gl.useProgram(initPressure);
      gl.uniform1f(gl.getUniformLocation(initPressure,'uLift'),lift);
    }
    if(bounded){
      pass(initPressure,temp[0],[predicted]);
      gl.useProgram(relax);
      const color=gl.getUniformLocation(relax,'parity');
      const gain=neural&&gl.getUniformLocation(relax,'gain');
      for(let n=0;n<2*iterations;n++){
        if(neural&&!(n&1))gl.uniform1f(gain,fieldWeights.wind[n>>1]??1.84);
        gl.uniform1i(color,n&1);pass(relax,temp[1-n%2],[temp[n%2]]);
      }
      pass(enforce,velocity,[predicted,temp[0]]);
    }else{
    gl.useProgram(reduce);
    gl.uniform1i(gl.getUniformLocation(reduce,'column'),0);pass(reduce,sum,[predicted]);
    gl.uniform1i(gl.getUniformLocation(reduce,'column'),1);pass(reduce,mean,[sum]);
    pass(div,temp[0],[predicted]);gl.useProgram(transform);
    for(let j=0;j<6;j++){
      gl.uniform1i(gl.getUniformLocation(transform,'axis'),j<3?j:5-j);
      gl.uniform1i(gl.getUniformLocation(transform,'back'),j>=3?1:0);
      pass(transform,temp[1-j%2],[temp[j%2],twiddle]);
    }
    pass(project,velocity,[predicted,temp[0],mean]);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.activeTexture(gl.TEXTURE0);
    gl.enable(gl.RASTERIZER_DISCARD);
  }
  function copy(src,dst){
    gl.bindFramebuffer(gl.FRAMEBUFFER,src.fbo);gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D,dst.tex);
    gl.copyTexSubImage2D(gl.TEXTURE_2D,0,0,0,0,0,width,height);
    gl.bindFramebuffer(gl.FRAMEBUFFER,null);
  }
  function inspect(raw=false){
    const v=new Float32Array(N*4);
    gl.bindFramebuffer(gl.FRAMEBUFFER,velocity.fbo);
    gl.readPixels(0,0,width,height,gl.RGBA,gl.FLOAT,v);
    gl.bindFramebuffer(gl.FRAMEBUFFER,null);
    if(raw)return v;
    const rise=j=>1-Math.exp(-j*spacing[1]/3);
    const plume=Array.from({length:nz},(_,k)=>lift*(1-.52*Math.cos(2*Math.PI*((k+.5)/32-.14))));
    let before=0,after=0,peak=0;
    const rms=[0,0,0];
    for(let i=0;i<N;i++){
      const offset=[(i%nx===nx-1?1-nx:1),nx*((i>>5)%ny===ny-1?1-ny:1),nx*ny*((i>>9)===nz-1?1-nz:1)];
      let div=0;
      for(let k=0;k<3;k++){
        const x=v[4*i+k];rms[k]+=x*x/N;
        peak=Math.max(peak,Math.abs(x));
        div+=(v[4*(i+offset[k])+k]-x)/spacing[k];
      }
      if(vented){
        const y=(i>>5)%ny,a=plume[i>>9]/spacing[1];
        if(i%nx===nx-1)div-=a*(rise(y+1)-rise(y))*nx;
        if(y===ny-1)div+=a*rise(ny);
      }
      before+=v[4*i+3]**2/N;after+=div*div/N;
    }
    const slice=[],wall={floorLeak:0,wallLeak:0,wallFaces:0,wakeX:0,reverse:0,backPeak:0};
    if(bounded){
      for(let i=0;i<N;i++){
        const x=i%nx,y=(i>>5)%ny,z=i>>9;
        if(!y)wall.floorLeak=Math.max(wall.floorLeak,Math.abs(v[4*i+1]));
        const inside=building(x,y,z);
        for(let k=0;k<3;k++){
          if(k===1&&!y)continue;
          if(inside!==building(x-(k===0),y-(k===1),z-(k===2))){
            wall.wallFaces++;
            wall.wallLeak=Math.max(wall.wallLeak,Math.abs(v[4*i+k]));
          }
        }
        const u=(v[4*i]+v[4*(i+(x===nx-1?1-nx:1))])*.5;
        // Fixed lee volume, also sampled in the obstacle-free control.
        if(x>=20&&x<25&&y<4&&z>=3&&z<7){
          wall.wakeX+=u/80;
          if(u>.3)wall.reverse+=1/80;
          wall.backPeak=Math.max(wall.backPeak,u);
        }
        if(y===1&&z<12)slice.push(inside?null:[u,(v[4*i+2]+v[4*(i+nx*ny)+2])*.5]);
      }
    }
    // Signed volume rates for the prescribed part. Periodic perturbations cancel.
    if(bounded){
      wall.topOut=0;wall.sideIn=0;
      for(const a of plume){
        wall.topOut+=a*rise(ny)*nx*spacing[0]*spacing[2];
        for(let y=0;y<ny;y++)wall.sideIn+=a*(rise(y+1)-rise(y))*nx*spacing[0]*spacing[2];
      }
    }
    return {slice,wall:bounded?wall:null,before:Math.sqrt(before),after:Math.sqrt(after),rms:rms.map(Math.sqrt),peak};
  }
  gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.bindTexture(gl.TEXTURE_2D,null);
  return {vented,boundary,bounded,blocks,packedMode,bindOccupancy,sceneGeometry:!!sceneGeometry,iterations,sampleGLSL,hz,profile,damping,baseForce,gustForce,dims:[nx,ny,nz],spacing,inspect,update,
    bind(p){
      bindOccupancy(p);
      if(vented)gl.uniform1f(gl.getUniformLocation(p,'uLift'),lift);
      gl.activeTexture(gl.TEXTURE7);gl.bindTexture(gl.TEXTURE_2D,velocity.tex);
      gl.uniform1i(gl.getUniformLocation(p,'uFluid'),7);gl.activeTexture(gl.TEXTURE0);
    },
    snapshot(){const dst=target();copy(velocity,dst);dst.lift=lift;return dst;},
    restore(src){lift=src.lift;copy(src,velocity);},
    free(t){gl.deleteFramebuffer(t.fbo);gl.deleteTexture(t.tex);}
  };
}
