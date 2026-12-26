// Seeded conifers, with flexibility increasing along each attached shoot.
const pineRoots=[[-3.15,4.7,9,.19],[4.65,6,10,.24],[-2.75,7.35,11,.22],[1.35,7.15,9,.15]];
// One occupied wind cell per trunk. Avoid doubling its width at grid seams.
function pineBlocks(){
  return pineRoots.map(([x,z,h])=>({trunk:true,min:[x,0,z],max:[x+.001,h,z+.001]}));
}
function rainPines(){
  const shoots=[],positions=[],colors=[],flex=[],tips=pineRoots.flatMap(([x,z,h])=>[x,.72*h,z]);
  let tree=-1,anchor=-1;
  let seed=852;
  const rand=()=>((seed=Math.imul(1664525,seed)+1013904223>>>0)/4294967296);
  const add=(a,b,k=1)=>a.map((x,i)=>x+b[i]*k);
  function tri(a,b,c,tint,f,g,h){
    positions.push(...a,...b,...c);const id=tree*1024+tips.length/3-1;// All descendants inherit their joint height. Trunk rings bend at their own height.
    flex.push(f,id,anchor,g,id,anchor,h,id,anchor);
    for(let i=0;i<3;i++) colors.push(...tint);
  }
  function limb(a,b,r,s,f,g,n){
    const d=b.map((v,i)=>v-a[i]),len=Math.hypot(...d);
    const m=Math.hypot(d[0],d[2])||1;
    const u=m===1&&d[0]===0?[1,0,0]:[-d[2]/m,0,d[0]/m];
    const v=[d[1]*u[2],d[2]*u[0]-d[0]*u[2],-d[1]*u[0]].map(x=>x/len);
    const ring=i=>add(u.map(x=>x*Math.cos(i*6.283185/n)),v,Math.sin(i*6.283185/n));
    for(let i=0;i<n;i++){
      const p=ring(i),q=ring(i+1),k=.055+.10*rand(),col=[k,k*.89,k*.77];
      tri(add(a,p,r),add(a,q,r),add(b,p,s),col,f,f,g);
      tri(add(b,p,s),add(a,q,r),add(b,q,s),col,g,f,g);
    }
  }
  for(const [x,z,height,radius] of pineRoots){
    tree++;anchor=-1;
    const trunk=y=>[x+.022*y,y,z+.035*y];
    const levels=[0,.22,...Array.from({length:24},(_,i)=>1.95+i*.265),height];
    const width=y=>radius*(1-.87*y/height)*(y===0?1.4:1);
    for(let i=1;i<levels.length;i++){
      const lo=levels[i-1],hi=levels[i];
      limb(trunk(lo),trunk(hi),width(lo),width(hi),0,0,18);
    }
    // Buttresses descend into the height field. Keep their RNG separate
    // so changing root detail cannot reseed the canopy.
    const saved=seed;
    for(let j=0;j<6;j++){
      const a=j*2.39996+.22*tree+.36*rand(),dx=Math.cos(a),dz=Math.sin(a);
      const r=radius*(1.06+.70*rand());
      const knee=[x+r*dx,.043+.058*rand(),z+r*dz];
      const foot=[x+r*1.84*dx+.08*dz,.009,z+r*1.84*dz-.08*dx];
      limb(trunk(.21+.23*rand()),knee,radius*.51,radius*.21,0,0,7);
      limb(knee,foot,radius*.21,.006,0,0,7);
    }
    seed=saved;
    for(let j=0;j<24;j++){
      const y=levels[j+2],a=j*2.4+rand(),l=(1.3+rand()*1.45)*(1-y/14);
      const dir=[Math.cos(a),rand()*.42-.23,Math.sin(a)],side=[-dir[2],0,dir[0]];
      const start=trunk(y),tip=add(start,dir,l),soft=.5+rand()*.55;
      anchor=y;tips.push(...tip);
      const joint={tree,id:tips.length/3-1,y};
      shoots.push({...joint,start,end:tip,f:0,g:soft,radius:.025});
      limb(start,tip,.039,.006,0,soft,5);
      for(let i=0;i<18;i++){
        const t=.15+.84*rand(),base=add(start,dir,l*t),f=t*soft;
        const end=add(add(base,side,(i%2?1:-1)*(.14+rand()*.42)*(1.3-t)),dir,.23);
        end[1]+=.15-rand()*.36;
        limb(base,end,.012,.004,f,f+.21,3);
        // A capsule encloses the needles of each twig, not every triangle.
        shoots.push({...joint,start:base,end,f,g:f+.21,radius:.086});
        for(let k=0;k<25;k++){
          const h=rand(),p=add(base,end.map((v,b)=>v-base[b]),h),w=f+h*.21;
          const q=add(p,[rand()-.5,rand()-.37,rand()-.5],.29),b=.085+rand()*.21;
          tri(p,add(p,side,.027),q,[b*.66,b,b*.78],w,w,w+.09);
        }
      }
    }
  }
  return {positions,colors,flex,tips,shoots};
}

function pineSprings({gl,makeRT,program,fsVS,bindTarget,drawFullscreen,loc},fluid,tips){
  const n=tips.length/3,alloc=()=>makeRT(n,1,false,true),vao=gl.createVertexArray();
  let a=alloc(),b=alloc();
  const solve=program(fsVS,`#version 300 es
precision highp float;
${fluid.sampleGLSL}
uniform sampler2D previous;
uniform vec3 tips[${n}];
out vec4 state;
void main(){
  int i=int(gl_FragCoord.x);
  vec4 old=texelFetch(previous,ivec2(i,0),0);
  vec3 air=windFluctuation(tips[i]);
  // Let exposed twigs respond to cross-flow even when their tip lies
  // in the wake of the trunk. Keep the spring state shared with debris.
  vec3 flank=vec3(.23,.27,.41);
  air=.65*air+.35*windFluctuation(tips[i]+flank);
  float compliance=mix(.83,1.17,fract(float(i)*.382));
  vec2 target=1.02*compliance*air.xz/(5.8+length(air));
  float omega=mix(5.2,9.4,fract(float(i)*.618034));
  bool crown=i<${pineRoots.length};
  if(crown){
    // Sample outside the solid trunk, at two heights in the canopy.
    vec3 p=tips[i],side=vec3(.92,0.,.68);
    air=.5*(windFluctuation(p+side)+windFluctuation(p-side));
    p.y*=.69;
    air=.65*air+.175*(windFluctuation(p+side)+windFluctuation(p-side));
    target=1.86*air.xz/(8.+length(air));
    omega=mix(2.75,4.1,fract(.33+float(i)*.618034));
  }
  vec2 v=old.zw+(omega*omega*(target-old.xy)-(crown?.52:.33)*omega*old.zw)/30.;
  state=vec4(old.xy+v/30.,v);
}`);
  function copy(src,dst){
    gl.bindFramebuffer(gl.FRAMEBUFFER,src.fbo);gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D,dst.tex);
    gl.copyTexSubImage2D(gl.TEXTURE_2D,0,0,0,0,0,n,1);
    gl.bindFramebuffer(gl.FRAMEBUFFER,null);
  }
  return {
    step(){
      gl.bindVertexArray(vao);gl.disable(gl.RASTERIZER_DISCARD);bindTarget(b);
      gl.useProgram(solve);fluid.bind(solve);
      gl.uniform3fv(loc(solve,'tips[0]'),tips);
      gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,a.tex);
      drawFullscreen();[a,b]=[b,a];
      gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.enable(gl.RASTERIZER_DISCARD);
    },
    bind(p){
      gl.activeTexture(gl.TEXTURE6);gl.bindTexture(gl.TEXTURE_2D,a.tex);
      gl.uniform1i(loc(p,'branchState'),6);gl.activeTexture(gl.TEXTURE0);
    },
    get current(){return a;},
    snapshot(){const dst=alloc();copy(a,dst);return dst;},
    restore(src){copy(src,a);},
    free(rt){gl.deleteTexture(rt.tex);gl.deleteFramebuffer(rt.fbo);}
  };
}
