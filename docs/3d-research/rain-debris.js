// Small windborne fragments. Reconstruct short flights at the requested time
// so seeking and reflection rendering never advance a separate particle clock.
function createRainDebris({gl,program,mulberry,squall,wind,storm,amount,shutter}){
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
  let last=-1,count=0;
  const exposure=18;
  function build(t){
    const data=[],travel=storm?squall(t).travel:0;
    const speed=storm?squall(t).speed:0;
    for(let slot=Math.floor(t*12);slot>=Math.floor((t-2.2)*12);slot--){
      const r=mulberry(Math.imul(slot,7331)+19341);
      const start=(slot+r())/12,age=t-start;
      if(age<0||age>2.2)continue;
      const front=storm?squall(start):{speed:0,travel:0};
      if(r()>amount*(.012+.055*Math.min(13,front.speed)))continue;
      const z0=1.65+4.9*r(),y0=.65+1.85*r(),x0=1.04*z0+.45;
      const gain=.66+.47*r(),phase=6.283*r(),spin=(r()>.5?1:-1)*(9+24*r());
      const size=.036+.078*r()**1.6,width=size*(r()<.4?.11:.23+.22*r());
      const drift=wind[2]+1.5*(r()-.5),lift=(r()-.5)*1.4,fall=.45+.9*r();
      const vx=wind[0]*gain-1.2-gain*speed;
      const x=x0+(wind[0]*gain-1.2)*age-gain*(travel-front.travel)+.1*Math.sin(phase+7*age);
      const z=z0+drift*age+.14*Math.sin(phase+5*age);
      if(x< -1.45*z||z<.5)continue;
      const y=y0+lift*age-fall*(age-.18*(1-Math.exp(-age/.18)))+.13*Math.sin(phase+11*age);
      if(y<.09)continue;
      const fade=Math.min(1,age*18,(2.2-age)*6,(y-.09)*8,(z-.5)*3);
      const tone=.002+r()**5*.078;
      for(let k=0;k<exposure;k++){
        const dt=shutter*.66*((k+.5)/exposure-.5);
        const a=phase+spin*(age+dt),b=phase*.3+spin*.63*(age+dt);
        const c=Math.cos(a),s=Math.sin(a),u=Math.sin(b),v=Math.cos(b);
        const light=tone*(.32+1.4*Math.abs(v*s));
        const emit=(l,w,d)=>{
          data.push(x+vx*dt+c*l-s*(w*v-d*u),
                    y+(lift-fall+1.43*Math.cos(phase+11*age))*dt+s*l+c*(w*v-d*u),
                    z+drift*dt+w*u+d*v,light*.89,light,light*.62,fade*3.6/exposure);
        };
        // Two unequal folded facets, no texture or sharp printed outline.
        emit(-size*.58,0,0);emit(size*.42,0,0);emit(-size*.15,width*.55,width*.23);
        emit(-size*.58,0,0);emit(size*.42,0,0);emit(size*.09,-width*.45,width*.31);
      }
    }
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
  },get count(){return count/(6*exposure);}};
}
