// Stateless, seekable fragment emitter. Distances in m, velocity in m/s.
// windAt returns {vx,vz,x,z}, with x,z the time integrals of vx,vz.
// No GL, precipitation state or frame history is required to sample a flight.
function createWindFragments({mulberry,windAt,amount=1,shutter=1/60,seed=19341,
                              kinds=['grass','leaf','twig','fleck']}){
  const exposure=18;
  function sample(t){
    const data=[],wind=windAt(t),counts={grass:0,leaf:0,twig:0,fleck:0};
    for(let slot=Math.floor(t*12);slot>=Math.floor((t-2.2)*12);slot--){
      const r=mulberry(Math.imul(slot,7331)+seed);
      const start=(slot+r())/12,age=t-start;
      if(age<0||age>2.2)continue;
      const front=windAt(start),speed=Math.hypot(front.vx,front.vz);
      if(speed<.25||!kinds.length)continue;
      if(r()>amount*(.027+.048*Math.min(13,Math.max(0,speed-2))))continue;
      const z0=1.65+4.9*r(),y0=.65+1.85*r(),side=front.vx>0?-1:1;
      const x0=Math.abs(front.vx)<.4*speed?(r()-.5)*z0:side*(1.04*z0+.45);
      const pick=mulberry(Math.imul(slot,97531)^seed);
      const kind=kinds[Math.floor(pick()*kinds.length)];
      const twig=kind==='twig',leaf=kind==='leaf',grass=kind==='grass';
      const gain=(.78+.41*r())*(twig?.80:1),phase=6.283*r();
      const spin=(r()>.5?1:-1)*(9+24*r())*(twig?.38:grass?1.22:1);
      // A broad continuous mix, including subpixel specks at the back.
      const size=kind==='fleck'?.004+.014*r()**2:.009+(grass?.087:twig?.075:.062)*r()**1.8;
      const width=size*(twig?.07:grass?.085+.06*r():.28+.30*r());
      const fine=Math.exp(-size/.026);
      const drift=1.5*(r()-.5),lift=(r()-.5)*1.4,fall=.45+.9*r();
      const tone=.002+r()**5*.078;
      const rate=5+10*r(),offset=6.283*r(),amp=(twig?.026:.025+.11*r())*(1-.55*fine);
      const sway=phase+rate*age,roll=offset+rate*.63*age;
      const advect=gain*(1+.18*fine);
      const vx=advect*wind.vx+.6*amp*rate*Math.cos(sway);
      const x=x0+advect*(wind.x-front.x)+.6*amp*Math.sin(sway);
      const z=z0+advect*(wind.z-front.z)+drift*age+amp*Math.sin(roll);
      if(side*x< -1.45*z||z<.5)continue;
      const sink=fall*(1-.65*fine)*(twig?2.1:grass?.76:1),tau=.08+.20*r();
      const y=y0+lift*age-sink*(age-tau*(1-Math.exp(-age/tau)))+amp*Math.sin(sway+offset);
      const vy=lift-sink*(1-Math.exp(-age/tau))+amp*rate*Math.cos(sway+offset);
      const vz=advect*wind.vz+drift+amp*rate*.63*Math.cos(roll);
      if(y<.09)continue;
      const fade=Math.min(1,age*18,(2.2-age)*6,(y-.09)*8,(z-.5)*3);
      counts[kind]++;
      for(let k=0;k<exposure;k++){
        const dt=shutter*.66*((k+.5)/exposure-.5);
        const a=phase+spin*(age+dt),b=phase*.3+spin*.63*(age+dt);
        const c=Math.cos(a),s=Math.sin(a),u=Math.sin(b),v=Math.cos(b);
        const light=tone*(.32+1.4*Math.abs(v*s));
        const emit=(l,w,d)=>{
          data.push(x+vx*dt+c*l-s*(w*v-d*u),
                    y+vy*dt+s*l+c*(w*v-d*u),
                    z+vz*dt+w*u+d*v,light*(twig?1.2:grass?.69:.89),light,light*(leaf?.46:.65),fade*(2.6+.8*fine)/exposure);
        };
        if(grass||twig){
          // A tapered cut blade or a kinked woody sliver.
          const bow=grass?.095*size*Math.sin(phase+age*16):.028*size;
          const strip=(l,h,w)=>emit(l*size,h*bow+w*width,h*.22*width);
          strip(-.52,0,-.5);strip(-.52,0,.5);strip(0,1,.45);
          strip(-.52,0,-.5);strip(0,1,.45);strip(0,1,-.45);
          strip(0,1,-.45);strip(0,1,.45);strip(.48,0,.18);
          if(twig){strip(0,1,-.45);strip(.48,0,.18);strip(.48,0,-.38);}
          continue;
        }
        // Folded leaf or tiny nondescript fleck.
        emit(-size*.58,0,0);emit(size*.42,0,0);emit(-size*.15,width*.55,width*.23);
        emit(-size*.58,0,0);emit(size*.42,0,0);emit(size*.09,-width*.45,width*.31);
      }
    }
    return {data,counts};
  }
  return {sample};
}
if(typeof module!=='undefined')module.exports={createWindFragments};

function createFragmentView({gl,program,emitter}){
  const p=program(`#version 300 es
    layout(location=0) in vec3 pos;
    layout(location=1) in vec4 tint;
    uniform mat4 vp;
    out vec4 shade;
    void main(){gl_Position=vp*vec4(pos,1.);shade=tint;}`,
    `#version 300 es
    precision highp float;
    in vec4 shade;
    layout(location=0) out vec4 color;
    void main(){color=shade;}`);
  const vao=gl.createVertexArray(),buf=gl.createBuffer(),matrix=gl.getUniformLocation(p,'vp');
  gl.bindVertexArray(vao);gl.bindBuffer(gl.ARRAY_BUFFER,buf);
  for(let i=0;i<2;i++){
    gl.enableVertexAttribArray(i);gl.vertexAttribPointer(i,3+i,gl.FLOAT,false,28,12*i);
  }
  gl.bindVertexArray(null);
  let last=-1,count=0,counts={};
  function build(t){
    const frame=emitter.sample(t);
    const data=frame.data;
    counts=frame.counts;
    count=data.length/7;
    gl.bindBuffer(gl.ARRAY_BUFFER,buf);
    gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(data),gl.STREAM_DRAW);
    last=t;
  }
  return {draw(t,vp,depth){
    if(last!==t)build(t);
    if(!count)return;
    gl.useProgram(p);gl.bindVertexArray(vao);gl.uniformMatrix4fv(matrix,false,vp);
    if(depth)gl.enable(gl.DEPTH_TEST);else gl.disable(gl.DEPTH_TEST);
    gl.depthMask(false);gl.disable(gl.CULL_FACE);
    gl.enable(gl.BLEND);gl.blendFuncSeparate(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA,gl.ZERO,gl.ONE);
    gl.drawArrays(gl.TRIANGLES,0,count);
    gl.bindVertexArray(null);gl.disable(gl.DEPTH_TEST);
  },get count(){return Object.values(counts).reduce((a,b)=>a+b,0);},get counts(){return {...counts};}};
}

// Gather only occupied particle locations, not an entire wind volume.
// One RGBA32F row for local air and water depth, one for surface velocity
// and terrain. The last columns also carry animated trunk displacement.
function createFragmentSampler({gl,program,makeRT,fluid,pool,ground,soil,branches,trunks,pineMesh,canopy,waterFlux,rainVolume,curtainGLSL}){
  const joints=pineMesh?pineMesh.tips.length/3:0,rows=joints?3:2;
  const limit=96,stride=Math.max(limit,joints),rt=makeRT(stride,rows,false,true),vao=gl.createVertexArray();
  const xyz=new Float32Array(limit*3),pixels=new Float32Array(stride*4*rows);
  const gather=program(`#version 300 es
void main(){
  vec2 v=vec2((gl_VertexID<<1)&2,gl_VertexID&2);
  gl_Position=vec4(v*2.-1.,0.,1.);
}`,`#version 300 es
precision highp float;
precision highp sampler2D;
${fluid.sampleGLSL}
${rainVolume?curtainGLSL:''}
uniform vec3 particle[${limit}];
uniform sampler2D waterBed,terrain,branchState,waterLevel;
out vec4 sampleValue;
void main(){
  int i=int(gl_FragCoord.x);
  ${branches?`if(gl_FragCoord.y>2.){sampleValue=texelFetch(branchState,ivec2(i,0),0);return;}`:''}
  if(i>=${limit}){sampleValue=vec4(0.);return;}
  vec3 p=particle[i];
  vec2 uv=(p.xz-vec2(-8.,1.))/vec2(16.,12.);
  bool inside=all(greaterThanEqual(uv,vec2(0.)))&&all(lessThan(uv,vec2(1.)));
  if(gl_FragCoord.y<1.){
    float water=${pool?'inside?texture(waterBed,uv).r:0.':'0.'};
    ${pool?.setup?'if(water>0.)water=max(0.,water+.001*textureLod(waterLevel,uv,0.).r);':''}
    sampleValue=vec4(windFluctuation(p),water);
  }else{
    vec2 flow=windFluctuation(vec3(p.x,.45,p.z)).xz;
    flow*=.026/(1.+.061*length(flow));
    float base=${soil?'inside?texture(terrain,uv).g:0.':'0.'};
    float exposure=${rainVolume?'clamp(.25+fieldAt(p).r*2.5,.25,2.5)':'1.'};
    sampleValue=vec4(flow,base,exposure);
  }
}`);
  function texture(name,unit,tex){
    gl.activeTexture(gl.TEXTURE0+unit);gl.bindTexture(gl.TEXTURE_2D,tex);
    gl.uniform1i(gl.getUniformLocation(gather,name),unit);
  }
  return (bodies,t)=>{
    if(bodies.length>limit)throw RangeError('fragment gather capacity');
    bodies.forEach((p,i)=>xyz.set([p.x,p.y,p.z],i*3));
    gl.disable(gl.RASTERIZER_DISCARD);gl.disable(gl.BLEND);gl.disable(gl.DEPTH_TEST);
    gl.bindVertexArray(vao);gl.useProgram(gather);fluid.bind(gather);
    if(pool)texture('waterBed',1,pool.bed.tex);
    if(pool?.setup)texture('waterLevel',4,pool.setup.field.tex);
    if(soil)texture('terrain',2,ground);
    if(branches)branches.bind(gather);
    rainVolume?.bind(gather,t);
    gl.uniform3fv(gl.getUniformLocation(gather,'particle[0]'),xyz);
    const width=Math.max(bodies.length,joints);
    gl.bindFramebuffer(gl.FRAMEBUFFER,rt.fbo);gl.viewport(0,0,width,rows);
    gl.drawArrays(gl.TRIANGLES,0,3);
    gl.readPixels(0,0,width,rows,gl.RGBA,gl.FLOAT,pixels);
    gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.enable(gl.RASTERIZER_DISCARD);
    gl.activeTexture(gl.TEXTURE0);
    const offset=8*width;
    trunks.forEach((o,j)=>{o.swayX=pixels[offset+4*j];o.swayZ=pixels[offset+4*j+1];});
    // Same joint transform as the scene vertex shader, including vertical sag.
    for(let i=0;i<canopy.length;i++){
      const s=pineMesh.shoots[i],o=trunks[s.tree],h=s.y*.1,bend=h*h*(2.4-1.4*h);
      const x=pixels[offset+4*s.id],z=pixels[offset+4*s.id+1],l=Math.hypot(x,z);
      const dy=Math.sin(s.id*3.7+t*6)*.035*Math.min(1,l*5)-.42*l;
      const pose=(p,w)=>[p[0]+o.swayX*bend+w*x,
        p[1]-.065*(o.swayX**2+o.swayZ**2)*h**3+w*dy,p[2]+o.swayZ*bend+w*z];
      canopy[i].a=pose(s.start,s.f);
      canopy[i].b=pose(s.end,s.g);
    }
    return bodies.map((p,i)=>{
      const j=i*4,k=j+width*4;
      return {waterFlux:waterFlux*pixels[k+3],air:pixels.subarray(j,j+3),depth:pixels[j+3],current:pixels.subarray(k,k+2),bed:pixels[k+2]};
    });
  };
}
