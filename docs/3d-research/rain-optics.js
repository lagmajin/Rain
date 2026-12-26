// Scene-independent optical controls and a low-resolution scattering solver.
// Coefficients are calibrated rendering parameters, not measured rainfall.
function rainOptics(options) {
  function value(name, fallback, low, high) {
    const raw=options.get(name);
    return raw!==null && raw.trim() && Number.isFinite(+raw)
      ? Math.max(low,Math.min(high,+raw)) : fallback;
  }
  return Object.freeze({
    orders:Math.round(value('orders',3,1,4)),
    albedo:value('albedo',.78,0,1),
    extinction:value('extinction',.095,.001,.5),
    anisotropy:value('anisotropy',.31,0,.85),
    aperture:value('aperture',1,0,2),
    focus:value('focus',9,1,50)
  });
}

// First pass stores the direct source and local extinction, in inverse metres.
// Each sweep evaluates J(n) = K[direct + J(n-1)] with a six-direction
// quadrature. J contains only indirect incident light, never the direct term.
function createRainScattering({gl,program,fsVS,makeRT,bindTarget,drawFullscreen,
    bindGusts,curtainGLSL,walls,settings,lightPosition,occupancy,skyIrradiance=null}){
  const vao=gl.createVertexArray();
  const direct=makeRT(32,512),ping=makeRT(32,512),pong=makeRT(32,512);
  const grid=`
const vec3 cell=vec3(.625,.75,.875);
ivec3 xyz(){ivec2 v=ivec2(gl_FragCoord.xy);return ivec3(v.x,v.y%16,v.y/16);}
ivec2 address(ivec3 v){return ivec2(v.x,v.y+v.z*16);}
`;
  const seed=program(fsVS,`#version 300 es
precision highp float;
${grid}
${curtainGLSL}
${occupancy?.packedMode?`uniform highp usampler2D uOccupancy;
bool occupied(ivec3 i){int n=i.x+32*(i.y+16*i.z);uint bits=texelFetch(uOccupancy,ivec2((n>>5)%32,(n>>5)/32),0).r;return ((bits>>uint(n&31))&1u)!=0u;}`:''}
uniform float time;
uniform vec3 source,sky;
out vec4 o;
void main(){
  ivec3 i=xyz();
  if(${occupancy?.packedMode?'occupied(i)':walls.map(([l,r,h,f,b,y0=0])=>'(i.x>='+l+'&&i.x<'+r+'&&i.y>='+y0+'&&i.y<'+h+'&&i.z>='+f+'&&i.z<'+b+')').join('||')||'false'}){
    o=vec4(0.,0.,0.,-1.);return;
  }
  vec3 p=vec3(-10.,0.,1.)+(vec3(i)+.5)*cell;
  float sigma=${settings.extinction.toFixed(6)}*sheetDensity(p,time,surge(p))*(1.-smoothstep(5.,7.,p.y));
  vec3 l=source-p;
  float down=smoothstep(.42,.82,l.y/max(.001,length(l)));
  vec3 j=vec3(.096,.115,.144)+vec3(.68,.46,.24)*down/(1.+.85*dot(l,l));
  ${skyIrradiance?`
  float above=0.;
  for(int k=0;k<4;k++){
    vec3 q=p+vec3(0.,.75+1.5*float(k),0.);
    if(q.y>=7.)break;
    above+=1.5*sheetDensity(q,time,surge(q))*(1.-smoothstep(5.,7.,q.y));
  }
  j+=.32*(sky*exp(-above*${settings.extinction.toFixed(6)})-vec3(.096,.115,.144));`:''}
  o=vec4(j,sigma);
}`);
  const sweep=program(fsVS,`#version 300 es
precision highp float;
${grid}
uniform highp sampler2D base,previous;
uniform bool first,lastPass;uniform vec3 source;
out vec4 o;
void main(){
  ivec3 i=xyz();
  vec4 here=texelFetch(base,address(i),0);
  // Only the final alpha is consumed. Empty cells can still have rain overhead.
  float skyT=1.;
  if(lastPass){
    float tau=.5*max(0.,here.a);
    for(int y=i.y+1;y<16;y++)
      tau+=max(0.,texelFetch(base,address(ivec3(i.x,y,i.z)),0).a);
    skyT=exp(-cell.y*tau);
  }
  if(here.a<=0.){o=vec4(0.,0.,0.,skyT);return;}
  vec3 incident=vec3(0.);
  for(int axis=0;axis<3;axis++){
    float ds=cell[axis];
    float halfT=exp(-.5*here.a*ds);
    vec3 local=here.rgb;
    if(!first)local+=texelFetch(previous,address(i),0).rgb;
    incident+=2.*(1.-halfT)*local;
    for(int signIndex=-1;signIndex<=1;signIndex+=2){
      float T=halfT;
      ivec3 j=i;
      for(int k=0;k<6;k++){
        j[axis]+=signIndex;
        if(j[axis]<0||j[axis]>=(axis==1?16:32))break;
        vec4 sampleCell=texelFetch(base,address(j),0);
        if(sampleCell.a<0.)break;
        float trans=exp(-ds*sampleCell.a);
        vec3 src=sampleCell.rgb;
        if(!first)src+=texelFetch(previous,address(j),0).rgb;
        incident+=T*(1.-trans)*src;
        T*=trans;
      }
    }
  }
  ${skyIrradiance?`
  if(lastPass){
    vec3 p=vec3(-10.,0.,1.)+(vec3(i)+.5)*cell,l=source-p;
    vec3 old=vec3(.096,.115,.144)+vec3(.68,.46,.24)*smoothstep(.42,.82,l.y/max(.001,length(l)))/(1.+.85*dot(l,l));
    o=vec4(incident*(${settings.albedo.toFixed(6)}/6.)+here.rgb-old,skyT);return;
  }`:''}
  o=vec4(incident*(${settings.albedo.toFixed(6)}/6.),skyT);
}`);
  let field;
  function texture(p,name,unit,rt){
    gl.activeTexture(gl.TEXTURE0+unit);gl.bindTexture(gl.TEXTURE_2D,rt.tex);
    gl.uniform1i(gl.getUniformLocation(p,name),unit);
  }
  function solve(time){
    gl.bindVertexArray(vao);bindTarget(direct);gl.useProgram(seed);
    if(skyIrradiance)gl.uniform3fv(gl.getUniformLocation(seed,'sky'),skyIrradiance);
    bindGusts(seed,time);occupancy?.bindOccupancy(seed);
    gl.uniform1f(gl.getUniformLocation(seed,'time'),time);
    gl.uniform3fv(gl.getUniformLocation(seed,'source'),lightPosition);
    drawFullscreen();
    gl.useProgram(sweep);texture(sweep,'base',0,direct);
    for(let order=2;order<=settings.orders;order++){
      if(skyIrradiance){
        gl.uniform3fv(gl.getUniformLocation(sweep,'source'),lightPosition);
      }
      gl.uniform1i(gl.getUniformLocation(sweep,'lastPass'),order===settings.orders);
      field=order%2===0?ping:pong;
      bindTarget(field);texture(sweep,'previous',1,field===ping?pong:ping);
      gl.uniform1i(gl.getUniformLocation(sweep,'first'),order===2);
      drawFullscreen();
    }
    gl.activeTexture(gl.TEXTURE0);gl.bindVertexArray(null);
  }
  return {solve,get field(){return field;},bind(p){
    texture(p,'indirectField',9,field);gl.activeTexture(gl.TEXTURE0);
  }};
}
