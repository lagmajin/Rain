// A rendering bridge from the standalone DBM tree into the rain scene.
const lightningLightingGLSL=`
uniform float uLightning;
uniform vec3 uLightningPos;
uniform vec3 uChannel[3];
// Incident light only. Optical thickness comes from the sampled medium.
vec3 flashScatter(vec3 p,vec3 view){
  if(uLightning<.001)return vec3(0.);
  float energy=0.;
  for(int k=0;k<3;k++){
    vec3 delta=uChannel[k]-p;
    float r2=max(.01,dot(delta,delta));
    float mu=clamp(dot(view,delta)*inversesqrt(r2),-1.,1.);
    // Broaden the forward lobe for the unresolved cloud around the channel.
    float phase=.55+.45*.51*inversesqrt(pow(1.49-1.4*mu,3.));
    energy+=phase/(1.+.0013*r2);
  }
  return vec3(.36,.46,.67)*(.43*uLightning*energy/3.);
}
vec3 lightningSurface(vec3 p,vec3 normal){
  vec3 delta=uLightningPos-p;float r2=dot(delta,delta);
  float facing=.25+.75*max(0.,dot(normalize(delta),normal));
  return uLightning*vec3(.65,.76,1.)*facing/(1.+.004*r2);
}`;
function createRainLightning({gl,program,path,enabled=false}){
  const source=[-3,13,23],start=4.0;
  // Short return strokes, followed by a softer ambient afterglow.
  function pulse(t,channel=false){
    if(!enabled)return 0;
    const a=t-start;
    function stroke(time,decay){
      const x=a-time;
      return x<0?Math.exp(x/.008):Math.exp(-x/(channel?.019:decay));
    }
    return .09*stroke(.028,.036)+stroke(.096,.082)+.46*stroke(.194,.057)+.19*stroke(.327,.044);
  }
  // Walk both leader trees from the attachment. Only the connected
  // trunk carries the full flash. Keep shared nodes coincident.
  const n=path.n, verts=[],parents=new Map(),main=new Set(),points=new Map();
  const link=path.edges.find(e=>e.kind==='connection');
  for(const e of path.edges)if(e!==link)parents.set(String(e.b),e);
  if(link){
    main.add(link);
    for(let p of [link.a,link.b]){
      let e;
      while((e=parents.get(String(p)))&&!main.has(e)){main.add(e);p=e.a;}
    }
  }
  function point(p){
    const key=String(p);
    if(points.has(key))return points.get(key);
    const [x,y,z]=p;
    const hash=k=>{const f=Math.sin(x*12.9898+y*78.233+z*37.719+k)*43758.5453;return f-Math.floor(f)-.5;};
    const q=[(x-n/2)*.54+hash(1)*.51-5,y*.86+(y?hash(2)*.57:0),(z-n/2)*.63+42+hash(3)*.51];
    points.set(key,q);return q;
  }
  for(const e of path.edges){
    const a=point(e.a),b=point(e.b);
    const strength=main.has(e)?1.:e.kind==='up'?.021:.048;
    const mid=a.map((v,i)=>(v+b[i])*.5+.087*Math.sin(v*83+b[i]*31));
    for(const p of [a,mid,mid,b])verts.push(...p,strength);
  }
  // Three representative heights of the connected stroke in scene space.
  const core=[...main].flatMap(e=>[point(e.a),point(e.b)]);
  const channel=new Float32Array([3,8,14].flatMap(y=>core.reduce((best,p)=>
    Math.abs(p[1]-y)<Math.abs(best[1]-y)?p:best,core[0]||source)));
  const buffer=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,buffer);
  gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(verts),gl.STATIC_DRAW);
  const shader=program(`#version 300 es
  precision highp float;layout(location=0) in vec4 position;out float power;uniform mat4 vp;
  void main(){gl_Position=vp*vec4(position.xyz,1.);power=position.w*smoothstep(.7,9.,position.y);}`,`#version 300 es
  precision highp float;in float power;uniform float flash;out vec4 color;
  void main(){color=vec4(vec3(.65,.76,1.)*flash*power*1.35,0.);}`);
  return {pulse,bind(p,t){
    gl.uniform1f(gl.getUniformLocation(p,'uLightning'),pulse(t));
    gl.uniform3fv(gl.getUniformLocation(p,'uLightningPos'),source);
    gl.uniform3fv(gl.getUniformLocation(p,'uChannel[0]'),channel);
  },draw(t,vp){
    const f=pulse(t,true);if(f<.001)return;
    gl.useProgram(shader);gl.uniformMatrix4fv(gl.getUniformLocation(shader,'vp'),false,vp);
    gl.uniform1f(gl.getUniformLocation(shader,'flash'),f);
    gl.bindBuffer(gl.ARRAY_BUFFER,buffer);gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0,4,gl.FLOAT,false,0,0);gl.vertexAttribDivisor(0,0);
    const depth=gl.isEnabled(gl.DEPTH_TEST),write=gl.getParameter(gl.DEPTH_WRITEMASK);
    gl.enable(gl.DEPTH_TEST);gl.depthMask(false);
    gl.drawArrays(gl.LINES,0,verts.length/4);
    gl.depthMask(write);if(!depth)gl.disable(gl.DEPTH_TEST);
  }};
}
