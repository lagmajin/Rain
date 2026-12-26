// Optional diagnostic rendering of the same world-space triangle soup used by
// the wind and rain boundary. This is not a replacement for scene materials.
function createRainSceneView(gl, program, meshes, targets, {surfaceGLSL='',mist=null,lightning=null,micro=0,curtainGLSL='',bindDensity=null,treeFlow="",bindTree=null,waterLevel=null,soil=null}={}) {
  if (!meshes?.length) return null;
  const vertex = `#version 300 es
precision highp float;
layout(location=0) in vec3 position;
layout(location=1) in vec3 albedo;
layout(location=2) in vec2 uv;
uniform mat4 vp;
layout(location=3) in vec3 branch;
layout(location=4) in vec4 pebbleNormal;
out vec4 rockNormal;
uniform highp sampler2D branchState;
${treeFlow}
uniform float time;
out vec3 world,vertexAlbedo;
out vec2 vertexUv;
void main(){world=position;rockNormal=pebbleNormal;
${treeFlow?`
  float flexibility=branch.x;
  if(flexibility>=0.){
  // Use a shared affine deformation along each shoot so twigs cannot detach.
  int link=int(branch.y);
  vec2 sway=texelFetch(branchState,ivec2(link/1024,0),0).xy;
  vec2 shoot=texelFetch(branchState,ivec2(link%1024,0),0).xy;
  // Root-clamped bend with a small vertical shortening at high deflection.
  float h=max(0.,branch.z<0.?position.y:branch.z)*.1;
  float bend=h*h*(2.4-1.4*h);
  world.xz+=sway*bend+flexibility*shoot;
  world.y-=.065*dot(sway,sway)*h*h*h;
  float flutter=sin(float(link%1024)*3.7+time*6.)*.035;
  world.y+=flexibility*(flutter*min(1.,length(shoot)*5.)-.42*length(shoot));
  }
`:''}
vertexAlbedo=albedo;vertexUv=uv;gl_Position=vp*vec4(world,1.);}`;
  const fragment = `#version 300 es
precision highp float;
${curtainGLSL}
in vec3 world,vertexAlbedo;
in vec4 rockNormal;
in vec2 vertexUv;
uniform vec3 camera,lamp,wind;
${soil?'uniform highp sampler2D soilHeight,waterLevel;':''}
${surfaceGLSL}
uniform float time,microStrength;
uniform sampler2D albedoTexture,normalTexture,armTexture;
uniform bool useTexture,useNormal,useArm;
layout(location=0) out vec4 color;
layout(location=1) out vec4 depth;
float hashCell(vec3 p){return fract(sin(dot(p,vec3(127.1,311.7,74.7)))*43758.5453);}
float smoothNoise(vec3 p){
  vec3 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
  float a=mix(hashCell(i),hashCell(i+vec3(1,0,0)),f.x);
  float b=mix(hashCell(i+vec3(0,1,0)),hashCell(i+vec3(1,1,0)),f.x);
  float c=mix(hashCell(i+vec3(0,0,1)),hashCell(i+vec3(1,0,1)),f.x);
  float d=mix(hashCell(i+vec3(0,1,1)),hashCell(i+vec3(1,1,1)),f.x);
  return mix(mix(a,b,f.y),mix(c,d,f.y),f.z);
}
void main(){
  if(world.y<0.) discard;
  ${soil?`
  vec2 landUV=(world.xz-vec2(-8.,1.))/vec2(16.,12.);
  vec2 bed=texture(soilHeight,landUV).rg;
  if(world.y<bed.g+bed.r${waterLevel?'+texture(waterLevel,landUV).g':''})discard;`:''}
  vec3 dpdx=dFdx(world),dpdy=dFdy(world);
  vec3 n=normalize(cross(dpdx,dpdy));
  if(rockNormal.w>0.)n=normalize(mix(n,rockNormal.xyz,rockNormal.w));
  if(useNormal){
    vec2 dx=dFdx(vertexUv),dy=dFdy(vertexUv);
    float det=dx.x*dy.y-dx.y*dy.x;
    if(abs(det)>1e-8){
      vec3 tangent=normalize((dpdx*dy.y-dpdy*dx.y)/det);
      tangent=normalize(tangent-n*dot(n,tangent));
      vec3 rawBitangent=(dpdy*dx.x-dpdx*dy.x)/det;
      vec3 bitangent=normalize(cross(n,tangent))*sign(dot(cross(n,tangent),rawBitangent));
      vec3 sampled=texture(normalTexture,vertexUv).xyz*2.-1.;
      n=normalize(mat3(tangent,bitangent,n)*sampled);
    }
  }
  vec3 delta=lamp-world;
  float light=(.15+.85*abs(dot(n,normalize(delta))))/(1.+.08*dot(delta,delta));
  vec3 srgb=useTexture?texture(albedoTexture,vertexUv).rgb:vertexAlbedo;
  vec3 base=pow(clamp(srgb,0.,1.),vec3(2.2));
  vec3 scene=base*(.22${surfaceGLSL?'*rainLight(world)':''}+1.25*light);
  ${surfaceGLSL?'scene+=base*lightningSurface(world,n);':''}
  ${soil?`if(rockNormal.w>0.){
    float contact=smoothstep(0.,.009,world.y-bed.g-bed.r);
    float grit=smoothNoise(world*125.);
    vec3 eyeRay=normalize(world-camera);
    float sky=smoothstep(-.22,.88,reflect(eyeRay,n).y);
    float fresnel=.035+.48*pow(1.-clamp(dot(-eyeRay,n),0.,1.),5.);
    scene=scene*(.42+.58*contact)*(.62+.68*grit)*(.76+.32*n.y)
      +vec3(.076,.105,.138)*sky*fresnel*(.55+.45*grit);
  }`:''}
  if(useArm){
    vec3 arm=texture(armTexture,vertexUv).rgb;
    float rough=clamp(arm.g*.65,.12,1.),metal=clamp(arm.b,0.,1.);
    scene*=mix(1.,arm.r,.45);
    vec3 L=normalize(delta),V=normalize(camera-world),H=normalize(L+V);
    float nh=abs(dot(n,H));
    float spec=pow(nh,mix(96.,8.,rough))*(.08+.30*metal)/(1.+.08*dot(delta,delta));
    scene+=vec3(1.,.74,.48)*spec;
  }
  float distanceToEye=length(world-camera);
  if(microStrength>0. && distanceToEye>0.001){
    vec3 ray=(world-camera)/distanceToEye, inScatter=vec3(0.);
    float trans=1.,ds=distanceToEye/8.;
    for(int i=0;i<8;i++){
      vec3 p=camera+ray*(float(i)+.5)*ds;
      if(p.y<0.)continue;
      // Fine fluctuations are bounded; the primary density follows the
      // fluid-advected rain field when available.
      vec3 flow=vec3(wind.x*(.6+.025*max(p.y,0.)),-3.4,wind.z*.6);
      vec3 q=(p-flow*time)*.65;
      float fine=.9+.2*smoothNoise(q);
      ${curtainGLSL?`float density;
      if(uAdvected && p.x>=-10. && p.x<10. && p.y<12. && p.z>=1. && p.z<29.)
        density=clamp(rainBand(p,time)/.30,0.,2.5)*fine;
      else density=(.55+.9*smoothNoise(q))*fine;`:`float density=(.55+.9*smoothNoise(q))*fine;`}
      vec3 toLamp=lamp-p;float d=length(toLamp);
      float mu=clamp(dot(ray,toLamp/max(d,.001)),-1.,1.);
      const float g=.31;
      float phase=(1.-g*g)/pow(1.+g*g-2.*g*mu,1.5);
      vec3 incident=vec3(.10,.12,.15)+vec3(.60,.40,.21)*mix(1.,phase,.34)/(1.+.16*d*d);
      // The existing advected density and passing gust front jointly increase
      // extinction, instead of placing a separate animated veil over objects.
      float front=${curtainGLSL?'surge(p)':'0.'};
      float extinction=microStrength*density*(.018+.105*front);
      float stepTrans=exp(-extinction*ds);
      ${surfaceGLSL?'incident+=flashScatter(p,ray);':''}
      inScatter+=trans*(1.-stepTrans)*incident;
      trans*=stepTrans;
    }
    scene=scene*trans+inScatter*${treeFlow?".62":"1."};
  }
  ${soil?`
  // Cool skylight veil, with wet bark darkened at the ground contact.
  float contact=1.-smoothstep(.0,.27,world.y-bed.g);
  float haze=1.-exp(-.019*distanceToEye);
  scene=mix(scene*(1.-.36*contact),vec3(.071,.104,.14),haze*(1.-.35*contact));
  scene+=haze*flashScatter(.5*(camera+world),normalize(world-camera))*.24;`:''}
  color=vec4(${mist?'throughMist(scene,camera,normalize(world-camera),distanceToEye)':'scene'},1.);
  depth=vec4(distanceToEye,0.,0.,1.);
}`;
  const p=program(vertex,fragment), entries=[];
  const oldActive=gl.getParameter(gl.ACTIVE_TEXTURE);
  gl.activeTexture(gl.TEXTURE12);const oldTexture=gl.getParameter(gl.TEXTURE_BINDING_2D);
  const fallback=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,fallback);
  gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,1,1,0,gl.RGBA,gl.UNSIGNED_BYTE,new Uint8Array([255,255,255,255]));
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.NEAREST);
  gl.bindTexture(gl.TEXTURE_2D,oldTexture);gl.activeTexture(oldActive);
  for(const mesh of meshes){
    if(!mesh.positions || mesh.positions.length%9) throw new Error('Invalid scene triangles');
    const t=mesh.translation||[0,0,0], data=new Float32Array(mesh.positions.length);
    for(let i=0;i<data.length;i++) data[i]=mesh.positions[i]+t[i%3];
    const buffer=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,buffer);
    gl.bufferData(gl.ARRAY_BUFFER,data,gl.STATIC_DRAW);
    let colorBuffer=null;
    if(mesh.colors){
      if(mesh.colors.length!==data.length||!Array.from(mesh.colors).every(Number.isFinite))
        throw new Error('Scene colors must match the triangle positions');
      colorBuffer=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,colorBuffer);
      gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(mesh.colors),gl.STATIC_DRAW);
    }
    let uvBuffer=null,texture=null,normalMap=null,armMap=null;
    const status={pending:0,error:null};
    if(mesh.texture||mesh.uvs){
      if(!mesh.texture||!mesh.uvs||mesh.uvs.length!==data.length/3*2||
         !Array.from(mesh.uvs).every(Number.isFinite))throw new Error('Scene texture needs matching UV coordinates');
      uvBuffer=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,uvBuffer);
      gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(mesh.uvs),gl.STATIC_DRAW);
      texture=gl.createTexture();status.pending++;
      const img=new Image();
      img.onload=()=>{
        const active=gl.getParameter(gl.ACTIVE_TEXTURE),flip=gl.getParameter(gl.UNPACK_FLIP_Y_WEBGL);
        gl.activeTexture(gl.TEXTURE12);const previous=gl.getParameter(gl.TEXTURE_BINDING_2D);
        try{
          gl.bindTexture(gl.TEXTURE_2D,texture);gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,true);
          gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,img);
          gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
          gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
          gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,mesh.textureWrap==='repeat'?gl.REPEAT:gl.CLAMP_TO_EDGE);
          gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,mesh.textureWrap==='repeat'?gl.REPEAT:gl.CLAMP_TO_EDGE);
          gl.generateMipmap(gl.TEXTURE_2D);
          const error=gl.getError();if(error)throw new Error(`WebGL texture error ${error}`);
        }catch(error){status.error=String(error);}
        finally{gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,flip);gl.bindTexture(gl.TEXTURE_2D,previous);
          gl.activeTexture(active);status.pending--;}
      };
      img.onerror=()=>{status.error='Scene texture failed to load';status.pending--;};
      img.src=mesh.texture;
      function loadMap(url){
        if(!url)return null;
        const map=gl.createTexture(),image=new Image();status.pending++;
        image.onload=()=>{
          const active=gl.getParameter(gl.ACTIVE_TEXTURE),flip=gl.getParameter(gl.UNPACK_FLIP_Y_WEBGL);
          gl.activeTexture(gl.TEXTURE13);const previous=gl.getParameter(gl.TEXTURE_BINDING_2D);
          try{gl.bindTexture(gl.TEXTURE_2D,map);gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,true);
            gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,image);
            gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
            gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
            gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,mesh.textureWrap==='repeat'?gl.REPEAT:gl.CLAMP_TO_EDGE);
            gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,mesh.textureWrap==='repeat'?gl.REPEAT:gl.CLAMP_TO_EDGE);
            gl.generateMipmap(gl.TEXTURE_2D);const error=gl.getError();if(error)throw new Error(`WebGL material map error ${error}`);
          }catch(error){status.error=String(error);}
          finally{gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,flip);gl.bindTexture(gl.TEXTURE_2D,previous);gl.activeTexture(active);status.pending--;}
        };
        image.onerror=()=>{status.error='Scene material map failed to load';status.pending--;};image.src=url;return map;
      }
      normalMap=loadMap(mesh.normalTexture);armMap=loadMap(mesh.armTexture);
    }
    let flexBuffer=null;
    if(mesh.flex){
      flexBuffer=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,flexBuffer);
      gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(mesh.flex),gl.STATIC_DRAW);
    }
    let rockBuffer=null;
    if(mesh.rockNormals){
      rockBuffer=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,rockBuffer);
      gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(mesh.rockNormals),gl.STATIC_DRAW);
    }
    entries.push({rockBuffer,flexBuffer,buffer,colorBuffer,uvBuffer,texture,normalMap,armMap,status,count:data.length/3});
  }
  for(const target of targets){
    gl.bindFramebuffer(gl.FRAMEBUFFER,target.fbo);
    const depth=gl.createRenderbuffer();gl.bindRenderbuffer(gl.RENDERBUFFER,depth);
    gl.renderbufferStorage(gl.RENDERBUFFER,gl.DEPTH_COMPONENT24,target.w,target.h);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER,gl.DEPTH_ATTACHMENT,gl.RENDERBUFFER,depth);
    if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE) throw new Error('Scene depth attachment incomplete');
  }
  gl.bindFramebuffer(gl.FRAMEBUFFER,null);
  return {get textureStatus(){return {pending:entries.some(e=>e.status.pending>0),
      errors:entries.map(e=>e.status.error).filter(Boolean)};},draw(vp,camera,lamp,time=0,wind=[0,0,0],scatter=null){
    gl.enable(gl.DEPTH_TEST);gl.depthFunc(gl.LESS);gl.depthMask(true);
    gl.clearDepth(1);gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.useProgram(p);
    if(surfaceGLSL){
      scatter?.bind(p);mist?.bind(p,time);lightning?.bind(p,time);
      gl.uniform1i(gl.getUniformLocation(p,'surfaceLight'),!!scatter);
    }
    gl.uniformMatrix4fv(gl.getUniformLocation(p,'vp'),false,vp);
    gl.uniform3fv(gl.getUniformLocation(p,'camera'),camera);
    gl.uniform3fv(gl.getUniformLocation(p,'lamp'),lamp);
    gl.uniform3fv(gl.getUniformLocation(p,'wind'),wind);
    gl.uniform1f(gl.getUniformLocation(p,'time'),time);
    gl.uniform1f(gl.getUniformLocation(p,'microStrength'),micro);
    gl.uniform1i(gl.getUniformLocation(p,'albedoTexture'),12);
    gl.uniform1i(gl.getUniformLocation(p,'normalTexture'),13);gl.uniform1i(gl.getUniformLocation(p,'armTexture'),14);
    if(soil){
      gl.activeTexture(gl.TEXTURE10);gl.bindTexture(gl.TEXTURE_2D,soil);
      gl.uniform1i(gl.getUniformLocation(p,'soilHeight'),10);
      if(waterLevel){
        gl.activeTexture(gl.TEXTURE15);gl.bindTexture(gl.TEXTURE_2D,waterLevel);
        gl.uniform1i(gl.getUniformLocation(p,'waterLevel'),15);
      }
    }
    if(bindTree)bindTree(p);
    if(bindDensity)bindDensity(p,time);
    for(const entry of entries){
      gl.bindBuffer(gl.ARRAY_BUFFER,entry.buffer);gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0,3,gl.FLOAT,false,0,0);gl.vertexAttribDivisor(0,0);
      if(entry.colorBuffer){
        gl.bindBuffer(gl.ARRAY_BUFFER,entry.colorBuffer);gl.enableVertexAttribArray(1);
        gl.vertexAttribPointer(1,3,gl.FLOAT,false,0,0);gl.vertexAttribDivisor(1,0);
      }else{
        gl.disableVertexAttribArray(1);gl.vertexAttrib3f(1,.395,.422,.448);
      }
      const textured=entry.texture&&!entry.status.pending&&!entry.status.error;
      gl.uniform1i(gl.getUniformLocation(p,'useTexture'),textured?1:0);
      gl.activeTexture(gl.TEXTURE12);gl.bindTexture(gl.TEXTURE_2D,textured?entry.texture:fallback);
      gl.uniform1i(gl.getUniformLocation(p,'useNormal'),textured&&entry.normalMap?1:0);
      gl.uniform1i(gl.getUniformLocation(p,'useArm'),textured&&entry.armMap?1:0);
      gl.activeTexture(gl.TEXTURE13);gl.bindTexture(gl.TEXTURE_2D,textured&&entry.normalMap?entry.normalMap:fallback);
      gl.activeTexture(gl.TEXTURE14);gl.bindTexture(gl.TEXTURE_2D,textured&&entry.armMap?entry.armMap:fallback);
      gl.activeTexture(gl.TEXTURE0);
      if(textured){
        gl.bindBuffer(gl.ARRAY_BUFFER,entry.uvBuffer);gl.enableVertexAttribArray(2);
        gl.vertexAttribPointer(2,2,gl.FLOAT,false,0,0);gl.vertexAttribDivisor(2,0);
      }else{gl.disableVertexAttribArray(2);gl.vertexAttrib2f(2,0,0);}
      if(bindTree&&!entry.flexBuffer)gl.vertexAttrib1f(3,-1);
      if(entry.flexBuffer){
        gl.bindBuffer(gl.ARRAY_BUFFER,entry.flexBuffer);gl.enableVertexAttribArray(3);
        gl.vertexAttribPointer(3,3,gl.FLOAT,false,0,0);gl.vertexAttribDivisor(3,0);
      }
      if(entry.rockBuffer){
        gl.bindBuffer(gl.ARRAY_BUFFER,entry.rockBuffer);gl.enableVertexAttribArray(4);
        gl.vertexAttribPointer(4,4,gl.FLOAT,false,0,0);gl.vertexAttribDivisor(4,0);
      }else{gl.disableVertexAttribArray(4);gl.vertexAttrib4f(4,0,0,0,0);}
      gl.drawArrays(gl.TRIANGLES,0,entry.count);
      if(entry.rockBuffer)gl.disableVertexAttribArray(4);
      if(entry.flexBuffer)gl.disableVertexAttribArray(3);
    }
  }};
}
