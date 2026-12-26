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
