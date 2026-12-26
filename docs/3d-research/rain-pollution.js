// Unit-concentration wet scavenging and deposited mass for the actual GPU drops.
// Concentration and efficiency below are illustrative assumptions, not observations.
function createRainPollution({gpu,COUNT,sprayCount,diameters,paramBuf,flowTerrain}){
  const {gl,compile,program,fsVS,makeRT,bindTarget,drawFullscreen,loc}=gpu;
  const bytes=COUNT*16,tf=gl.TRANSFORM_FEEDBACK_BUFFER,vao=gl.createVertexArray();
  const buffer=()=>{const b=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,b);
    gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(COUNT*4),gl.DYNAMIC_COPY);return b;};
  const states=[buffer(),buffer(),buffer()];
  const sprayBytes=sprayCount*16;
  const sprayBuffer=()=>{const b=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,b);
    gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(sprayCount*4),gl.DYNAMIC_COPY);return b;};
  const sprayStates=[sprayBuffer(),sprayBuffer(),sprayBuffer()];
  const p=gl.createProgram();
  gl.attachShader(p,compile(gl.VERTEX_SHADER,`#version 300 es
precision highp float;
layout(location=0) in vec4 oldPos;
layout(location=1) in vec4 newPos;
layout(location=2) in vec4 oldVelocity;
layout(location=3) in vec4 newVelocity;
layout(location=4) in vec4 oldHit;
layout(location=5) in vec4 newHit;
layout(location=6) in float bin;
layout(location=7) in vec4 state;
uniform float stepSize;
out vec4 result;
const float mm[${diameters.length}]=float[](${diameters.map(x=>x.toFixed(2)).join(',')});
void main(){
  float d=mm[int(bin)]*.001;
  // 100 µg/m³, capture efficiency 0.2: still-air swept-volume model.
  float uptake=100.*.2*.7853981634*d*d*length((oldVelocity.xyz+newVelocity.xyz)*.5)*stepSize;
  float live=state.x+uptake;
  bool hit=newHit.w>0.&&newHit.z!=oldHit.z;
  bool recycled=newPos.w!=oldPos.w;
  float deposited=hit?live:0.;
  float other=recycled&&!hit?live:0.;
  result=vec4((hit||recycled)?0.:live,state.y+uptake,state.z+other,deposited);
  gl_Position=vec4(0.,0.,0.,1.);
}`));
  gl.attachShader(p,compile(gl.FRAGMENT_SHADER,'#version 300 es\nprecision highp float;out vec4 o;void main(){o=vec4(0.);}'));
  gl.transformFeedbackVaryings(p,['result'],gl.INTERLEAVED_ATTRIBS);gl.linkProgram(p);
  if(!gl.getProgramParameter(p,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(p));
  const w=194,h=242,alloc=()=>makeRT(w,h,false,true),direct=!!gl.getExtension('EXT_float_blend');
  let total=alloc(),scratch=direct?null:makeRT(w,h),next=alloc();
  const beadP=gl.createProgram();
  gl.attachShader(beadP,compile(gl.VERTEX_SHADER,`#version 300 es
precision highp float;
layout(location=0) in vec4 parentHit;
layout(location=1) in float bin;
layout(location=2) in vec4 parentPollution;
layout(location=3) in vec4 oldPosition;
layout(location=4) in vec4 newPosition;
layout(location=5) in vec4 newVelocity;
layout(location=6) in vec4 oldLanding;
layout(location=7) in vec4 newLanding;
layout(location=8) in vec4 oldPollution;
out vec4 result;
const float mm[${diameters.length}]=float[](${diameters.map(x=>x.toFixed(2)).join(',')});
void main(){
  bool birth=parentHit.w>0.&&newPosition.w==parentHit.z&&newPosition.w!=oldPosition.w;
  float ratio=pow(newVelocity.w/mm[int(bin)],3.);
  float born=birth?parentPollution.w*clamp(ratio,0.,1.):0.;
  float mass=birth?born:oldPollution.x;
  bool landed=newLanding.w!=0.&&newLanding.z!=oldLanding.z;
  float returned=landed&&newLanding.w>0.?mass:0.;
  float wall=landed&&newLanding.w<0.?mass:0.;
  result=vec4(landed?0.:mass,returned,oldPollution.z+wall,born);
  gl_Position=vec4(0.,0.,0.,1.);
}`));
  gl.attachShader(beadP,compile(gl.FRAGMENT_SHADER,'#version 300 es\nprecision highp float;out vec4 o;void main(){o=vec4(0.);}'));
  gl.transformFeedbackVaryings(beadP,['result'],gl.INTERLEAVED_ATTRIBS);gl.linkProgram(beadP);
  if(!gl.getProgramParameter(beadP,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(beadP));
  const depositP=program(`#version 300 es
precision highp float;
layout(location=0) in vec4 hit;layout(location=1) in vec4 parentPollution;
layout(location=2) in vec4 beadPollution;layout(location=3) in vec4 beadPosition;
layout(location=4) in vec4 beadVelocity;layout(location=5) in vec4 landing;
layout(location=6) in float bin;layout(location=7) in float oldLandingTime;
out vec2 amount;
const float mm[${diameters.length}]=float[](${diameters.map(x=>x.toFixed(2)).join(',')});
float sphere(float d){return .5235987756*d*d*d;}
void main(){bool primary=gl_VertexID==0;vec4 event=primary?hit:landing;
  amount=vec2(0.);gl_PointSize=1.;gl_Position=vec4(2.,2.,0.,1.);
  if(primary){
    amount=vec2((gl_InstanceID%4)==0?parentPollution.w:0.,
      (gl_InstanceID%4)==0&&parentPollution.w>0.?sphere(mm[int(bin)]):0.);
    if(beadPollution.w>0.)amount-=vec2(beadPollution.w,sphere(beadVelocity.w));
  }else if(event.w>0.&&event.z!=oldLandingTime)amount=vec2(beadPollution.y,sphere(beadVelocity.w));
  if(amount==vec2(0.))return;
  ivec2 cell=clamp(ivec2(floor((event.xy+vec2(12.,0.))*8.))+1,ivec2(0),ivec2(193,241));
  gl_Position=vec4((vec2(cell)+.5)/vec2(194.,242.)*2.-1.,0.,1.);}`,
  `#version 300 es\nprecision highp float;in vec2 amount;out vec4 o;void main(){o=vec4(amount,0.,0.);}`);
  const add=direct?null:program(fsVS,`#version 300 es
precision highp float;uniform highp sampler2D a,b;out vec4 o;
void main(){ivec2 i=ivec2(gl_FragCoord.xy);o=texelFetch(a,i,0)+texelFetch(b,i,0);}`);
  const flow=program(fsVS,`#version 300 es
precision highp float;uniform highp sampler2D field,terrain;out vec4 o;
float weight(ivec2 from,ivec2 to,ivec2 size){
  if(any(lessThan(to,ivec2(0)))||any(greaterThanEqual(to,size)))return 0.;
  vec4 a=texelFetch(field,from,0),b=texelFetch(field,to,0);
  vec2 ga=texelFetch(terrain,from,0).rg,gb=texelFetch(terrain,to,0).rg;
  // Volumes are mm³ in cells of 0.125 m: convert to metres of water.
  float da=max(0.,a.g)/15625000.,db=max(0.,b.g)/15625000.;
  float slope=(ga.y>.5&&gb.y>.5)?ga.x-gb.x:0.;
  float head=slope+da-db;
  return min(.20,2.*max(0.,head)*(.25+.75*clamp(da/.001,0.,1.)));
}
void main(){ivec2 i=ivec2(gl_FragCoord.xy),size=textureSize(field,0);
  ivec2 d[4]=ivec2[](ivec2(1,0),ivec2(-1,0),ivec2(0,1),ivec2(0,-1));
  vec4 v=texelFetch(field,i,0);float outgoing=0.;o=vec4(0.);
  for(int k=0;k<4;k++){ivec2 j=i+d[k];outgoing+=weight(i,j,size);
    if(all(greaterThanEqual(j,ivec2(0)))&&all(lessThan(j,size)))o+=texelFetch(field,j,0)*weight(j,i,size);}
  o+=v*(1.-outgoing);
}`);
  function attr(slot,b,n,stride,offset,divisor=0){gl.bindBuffer(gl.ARRAY_BUFFER,b);gl.enableVertexAttribArray(slot);
    gl.vertexAttribPointer(slot,n,gl.FLOAT,false,stride,offset);gl.vertexAttribDivisor(slot,divisor);}
  function copyTexture(src,dst){gl.bindFramebuffer(gl.FRAMEBUFFER,src.fbo);gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D,dst.tex);gl.copyTexSubImage2D(gl.TEXTURE_2D,0,0,0,0,0,w,h);gl.bindFramebuffer(gl.FRAMEBUFFER,null);}
  function copyBuffer(src,dst,size=bytes){gl.bindBuffer(gl.COPY_READ_BUFFER,src);gl.bindBuffer(gl.COPY_WRITE_BUFFER,dst);
    gl.copyBufferSubData(gl.COPY_READ_BUFFER,gl.COPY_WRITE_BUFFER,0,0,size);
    gl.bindBuffer(gl.COPY_READ_BUFFER,null);gl.bindBuffer(gl.COPY_WRITE_BUFFER,null);}
  function advance(oldDrops,newDrops,index,dest,dt){
    gl.bindVertexArray(vao);gl.useProgram(p);
    attr(0,oldDrops,4,88,0);attr(1,newDrops,4,88,0);attr(2,oldDrops,4,88,16);attr(3,newDrops,4,88,16);
    attr(4,oldDrops,4,88,48);attr(5,newDrops,4,88,48);attr(6,paramBuf,1,12,0);attr(7,states[index],4,16,0);
    gl.uniform1f(loc(p,'stepSize'),dt);gl.bindBufferBase(tf,0,states[dest]);
    gl.beginTransformFeedback(gl.POINTS);gl.drawArrays(gl.POINTS,0,COUNT);gl.endTransformFeedback();gl.bindBufferBase(tf,0,null);
  }
  function finish(newDrops,oldBeads,newBeads,index,dest,commit,doFlow){
    gl.bindVertexArray(vao);gl.useProgram(beadP);
    attr(0,newDrops,4,88,48,4);attr(1,paramBuf,1,12,0,4);attr(2,states[dest],4,16,0,4);
    attr(3,oldBeads,4,48,0,1);attr(4,newBeads,4,48,0,1);attr(5,newBeads,4,48,16,1);
    attr(6,oldBeads,4,48,32,1);attr(7,newBeads,4,48,32,1);attr(8,sprayStates[index],4,16,0,1);
    gl.bindBufferBase(tf,0,sprayStates[dest]);gl.beginTransformFeedback(gl.POINTS);
    gl.drawArraysInstanced(gl.POINTS,0,1,sprayCount);gl.endTransformFeedback();gl.bindBufferBase(tf,0,null);
    if(!commit)return;
    gl.disable(gl.RASTERIZER_DISCARD);bindTarget(scratch||total);
    if(scratch)gl.clearBufferfv(gl.COLOR,0,new Float32Array(4));
    gl.useProgram(depositP);attr(0,newDrops,4,88,48,4);attr(1,states[dest],4,16,0,4);
    attr(2,sprayStates[dest],4,16,0,1);attr(3,newBeads,4,48,0,1);attr(4,newBeads,4,48,16,1);
    attr(5,newBeads,4,48,32,1);attr(6,paramBuf,1,12,0,4);attr(7,oldBeads,1,48,40,1);
    gl.enable(gl.BLEND);gl.blendFunc(gl.ONE,gl.ONE);gl.drawArraysInstanced(gl.POINTS,0,2,sprayCount);gl.disable(gl.BLEND);
    if(scratch){bindTarget(next);gl.vertexAttribDivisor(0,0);gl.useProgram(add);
      for(const [name,unit,rt] of [['a',0,total],['b',1,scratch]]){
        gl.activeTexture(gl.TEXTURE0+unit);gl.bindTexture(gl.TEXTURE_2D,rt.tex);gl.uniform1i(loc(add,name),unit);}
      drawFullscreen();[total,next]=[next,total];}
    if(doFlow){bindTarget(next);gl.vertexAttribDivisor(0,0);gl.useProgram(flow);gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D,total.tex);gl.uniform1i(loc(flow,'field'),0);
      gl.activeTexture(gl.TEXTURE1);gl.bindTexture(gl.TEXTURE_2D,flowTerrain);gl.uniform1i(loc(flow,'terrain'),1);
      drawFullscreen();[total,next]=[next,total];}
    gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.activeTexture(gl.TEXTURE0);gl.enable(gl.RASTERIZER_DISCARD);
  }
  function snapshot(index){const state=buffer(),beads=sprayBuffer(),field=alloc();copyBuffer(states[index],state);copyBuffer(sprayStates[index],beads,sprayBytes);copyTexture(total,field);return {state,beads,field};}
  function restore(saved,index){copyBuffer(saved.state,states[index]);copyBuffer(saved.beads,sprayStates[index],sprayBytes);copyTexture(saved.field,total);}
  function free(saved){gl.deleteBuffer(saved.state);gl.deleteBuffer(saved.beads);gl.deleteTexture(saved.field.tex);gl.deleteFramebuffer(saved.field.fbo);}
  function read(index,scale){
    const data=new Float32Array(COUNT*4),field=new Float32Array(w*h*4);
    gl.bindBuffer(gl.ARRAY_BUFFER,states[index]);gl.getBufferSubData(gl.ARRAY_BUFFER,0,data);
    gl.bindFramebuffer(gl.FRAMEBUFFER,total.fbo);gl.readPixels(0,0,w,h,gl.RGBA,gl.FLOAT,field);gl.bindFramebuffer(gl.FRAMEBUFFER,null);
    const sprays=new Float32Array(sprayCount*4);gl.bindBuffer(gl.ARRAY_BUFFER,sprayStates[index]);gl.getBufferSubData(gl.ARRAY_BUFFER,0,sprays);
    let airborne=0,captured=0,other=0,road=0,sprayAir=0,sprayWall=0,surfaceWater=0;
    for(let i=0;i<data.length;i+=4){airborne+=data[i];captured+=data[i+1];other+=data[i+2];}
    for(let i=0;i<field.length;i+=4){road+=field[i];surfaceWater+=field[i+1];}
    for(let i=0;i<sprays.length;i+=4){sprayAir+=sprays[i];sprayWall+=sprays[i+2];}
    return {airborne:airborne*scale,sprayAir:sprayAir*scale,sprayWall:sprayWall*scale,captured:captured*scale,other:other*scale,road:road*scale,surfaceWater,
      residual:(captured-airborne-other-road-sprayAir-sprayWall)*scale,concentrationUgM3:100*scale,efficiency:.2,direct};
  }
  function testTransport(slope=1){
    const src=alloc(),dst=alloc(),terrain=alloc(),data=new Float32Array(w*h*4),topography=new Float32Array(w*h*4),out=new Float32Array(w*h*4);
    const x=50,y=50,k=4*(y*w+x);data[k]=2;data[k+1]=15625;
    for(let yy=y-1;yy<=y+1;yy++)for(let xx=x-1;xx<=x+1;xx++){
      const j=4*(yy*w+xx);topography[j]=slope>0?(xx>x?0:.01):slope<0?(xx>x?.01:0):0;topography[j+1]=1;}
    gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,src.tex);
    gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,w,h,gl.RGBA,gl.FLOAT,data);
    gl.bindTexture(gl.TEXTURE_2D,terrain.tex);gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,w,h,gl.RGBA,gl.FLOAT,topography);
    gl.bindVertexArray(vao);bindTarget(dst);gl.vertexAttribDivisor(0,0);gl.useProgram(flow);
    gl.bindTexture(gl.TEXTURE_2D,src.tex);gl.uniform1i(loc(flow,'field'),0);
    gl.activeTexture(gl.TEXTURE1);gl.bindTexture(gl.TEXTURE_2D,terrain.tex);gl.uniform1i(loc(flow,'terrain'),1);drawFullscreen();
    gl.bindFramebuffer(gl.FRAMEBUFFER,dst.fbo);gl.readPixels(0,0,w,h,gl.RGBA,gl.FLOAT,out);
    let dirt=0,water=0,cx=0,cz=0;for(let i=0;i<w*h;i++){
      dirt+=out[4*i];water+=out[4*i+1];cx+=(i%w-x)*out[4*i];cz+=(Math.floor(i/w)-y)*out[4*i];}
    for(const rt of [src,dst,terrain]){gl.deleteFramebuffer(rt.fbo);gl.deleteTexture(rt.tex);}
    gl.bindFramebuffer(gl.FRAMEBUFFER,null);return {dirt,water,cx:cx/dirt,cz:cz/dirt,spread:1-out[k]/dirt,error:gl.getError()};
  }
  return {advance,finish,snapshot,restore,free,read,testTransport,get texture(){return total.tex;},sprayBuffer(index){return sprayStates[index];}};
}
