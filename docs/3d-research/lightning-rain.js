// A rendering bridge from the standalone DBM tree into the rain scene.
const lightningLightingGLSL=`
uniform float uLightning;
uniform vec3 uLightningPos;
vec3 lightningSurface(vec3 p,vec3 normal){
  vec3 delta=uLightningPos-p;float r2=dot(delta,delta);
  float facing=.25+.75*max(0.,dot(normalize(delta),normal));
  return uLightning*vec3(.65,.76,1.)*facing/(1.+.004*r2);
}`;
function createRainLightning({gl,program,path,enabled=false}){
  const source=[0,11,19],start=4.0;
  const pulse=t=>{
    if(!enabled)return 0;
    const a=t-start;
    if(a<0)return 0;
    // Integrated frame-scale envelope, artistic playback, not stroke timing.
    return Math.exp(-Math.pow((a-.12)/.07,2))+.38*Math.exp(-Math.pow((a-.36)/.065,2));
  };
  const n=path.n, verts=[];
  for(const edge of path.edges){
    for(const p of [edge.a,edge.b]){
      let [x,y,z]=p;
      let h=Math.sin(x*12.9898+y*78.233+z*37.719)*43758.5453;
      const j=(h-Math.floor(h)-.5)*.22;
      verts.push((x-n/2)*.32+j,y*.48,(z-n/2)*.32+19+j);
    }
  }
  const buffer=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,buffer);
  gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(verts),gl.STATIC_DRAW);
  const shader=program(`#version 300 es
  precision highp float;layout(location=0) in vec3 position;uniform mat4 vp;
  void main(){gl_Position=vp*vec4(position,1.);}`,`#version 300 es
  precision highp float;uniform float flash;out vec4 color;
  void main(){color=vec4(vec3(.65,.76,1.)*flash*3.5,0.);}`);
  return {pulse,bind(p,t){
    gl.uniform1f(gl.getUniformLocation(p,'uLightning'),pulse(t));
    gl.uniform3fv(gl.getUniformLocation(p,'uLightningPos'),source);
  },draw(t,vp){
    const f=pulse(t);if(f<.001)return;
    gl.useProgram(shader);gl.uniformMatrix4fv(gl.getUniformLocation(shader,'vp'),false,vp);
    gl.uniform1f(gl.getUniformLocation(shader,'flash'),f);
    gl.bindBuffer(gl.ARRAY_BUFFER,buffer);gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0,3,gl.FLOAT,false,0,0);gl.vertexAttribDivisor(0,0);
    gl.drawArrays(gl.LINES,0,verts.length/3);
  }};
}
