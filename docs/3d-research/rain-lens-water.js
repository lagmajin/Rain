// Deterministic, low-count screen-space droplets. Units are fractions of the
// image height, not calibrated metres. Wind is a visual coupling to the scene.
function createLensWater({aspect=16/9,contacts=null,impactAt=null,windAt=()=>0,seed=917,initial=null,initialFilm=[],births=true,maxDrops=40}={}){
  if(!Number.isFinite(aspect)||aspect<=0||!Number.isInteger(maxDrops)||maxDrops<1||maxDrops>40)
    throw new Error('Invalid lens water settings');
  const dt=1/60,maxTrails=4096,trailLifetime=14;
  let rng,stepIndex,drops,trails,events,created,exited,evaporated,expired,discarded,merges,nextBirth,nextId,reclaimed,recoveries;
  function random(){rng=(rng+0x6d2b79f5)>>>0;let n=rng;n=Math.imul(n^(n>>>15),n|1);
    n^=n+Math.imul(n^(n>>>7),n|61);return((n^(n>>>14))>>>0)/4294967296;}
  function noise(x){
    const cell=Math.floor(x),f=x-cell,u=f*f*(3-2*f);
    function hash(i){let n=Math.imul(i^0x5bd1e995,0x27d4eb2d);n^=n>>>15;
      n=Math.imul(n,0x85ebca6b);return((n^(n>>>13))>>>0)/4294967296;}
    return hash(cell)*(1-u)+hash(cell+1)*u;
  }
  function add(x,y,r,vx=0,vy=0){
    const volume=r*r*r;
    drops.push({id:nextId++,x,y,vx,vy,volume,pending:0,tx:x,ty:y,phase:random()*6.283185307,stretch:1,wobble:.5});created+=volume;
  }
  function flushTrail(d,t,threshold){
    if(d.pending>0 && Math.hypot(d.x-d.tx,d.y-d.ty)>threshold){
      trails.push({x0:d.tx,y0:d.ty,x1:d.x,y1:d.y,width:Math.max(.0011,Math.cbrt(d.volume)*.17),born:t,volume:d.pending,owner:d.id});
      d.pending=0;
    }else if(d.pending>0 && threshold===0){discarded+=d.pending;d.pending=0;}
    d.tx=d.x;d.ty=d.y;
  }
  function reset(){
    rng=seed>>>0;stepIndex=0;drops=[];trails=[];events=[];created=0;exited=0;evaporated=0;expired=0;discarded=0;merges=0;nextId=1;reclaimed=0;recoveries=0;
    for(const v of initialFilm){
      if(![v.x0,v.y0,v.x1,v.y1,v.width,v.volume].every(Number.isFinite)||v.width<=0||v.volume<0)
        throw new Error('Invalid initial film');
      trails.push({...v,born:0,owner:null});created+=v.volume;
    }
    if(initial){for(const d of initial)add(d.x,d.y,d.r,d.vx||0,d.vy||0);}
    else for(let i=0;i<28;i++)add(.04+(aspect-.08)*random(),.08+.84*random(),
      .008+.018*Math.pow(random(),1.2));
    nextBirth=.5+random()*1.2;
  }
  function step(){
    const t=(stepIndex+1)*dt,wind=Math.max(-30,Math.min(30,Number(windAt(t))||0));
    // Local interception on the glass, outside the volume grid. Rate in hits/s.
    if(births&&impactAt&&drops.length<maxDrops&&random()<-Math.expm1(-dt*Math.max(0,impactAt(t)))){
      const x=.04+(aspect-.08)*random(),y=.08+.87*random(),r=.009+.018*random()**2;
      add(x,y,r,.012*wind,-.12-.16*random());
      if(drops.length<maxDrops&&random()<.42)
        add(x+Math.sign(wind)*1.6*r,y+r*(random()-.5),.006+.003*random(),.018*wind,-.06);
    }
    if(births&&t>=nextBirth){
      if(drops.length<maxDrops)add(.04+(aspect-.08)*random(),1.015,
        .008+.015*Math.pow(random(),1.4));
      nextBirth=t+.65+random()*1.35;
    }
    // Bin fixed film segments so each moving bead visits only nearby tracks.
    const cell=.04,bins=new Map();let maxWidth=0;
    function key(x,y){return x+','+y;}
    for(const v of trails){
      maxWidth=Math.max(maxWidth,v.width);
      for(let x=Math.floor(Math.min(v.x0,v.x1)/cell);x<=Math.floor(Math.max(v.x0,v.x1)/cell);x++)
        for(let y=Math.floor(Math.min(v.y0,v.y1)/cell);y<=Math.floor(Math.max(v.y0,v.y1)/cell);y++){
          const k=key(x,y);if(!bins.has(k))bins.set(k,[]);bins.get(k).push(v);
        }
    }
    for(const d of drops){
      const r=Math.cbrt(d.volume);
      // Small drops remain pinned; larger ones slowly overcome adhesion.
      const mobility=Math.max(0,Math.min(1,(r-.009)/.010));
      const adhesion=.70+.60*noise(d.x*17+d.y*29+d.phase*3.1);
      const targetY=-Math.min(.085,Math.max(0,r-.009)*2.6)*adhesion;
      const targetX=wind*.0016*mobility+(noise(d.y*31+d.phase*4)-.5)*.003*mobility;
      const response=1-Math.exp(-dt/(.48+.15*(1-mobility)));
      d.vx+=(targetX-d.vx)*response;d.vy+=(targetY-d.vy)*response;
      d.wobble=noise(t*.45+d.phase*5.1+d.y*4);
      const mergePulse=d.visualMerge?Math.exp(-(t-d.visualMerge.time)/.35)*.35:0;
      const targetStretch=1+Math.min(1,Math.hypot(d.vx,d.vy)/.06)*(.45+.9*d.wobble)+mergePulse;
      d.stretch+=(targetStretch-d.stretch)*(1-Math.exp(-dt/.3));
      const oldX=d.x,oldY=d.y;d.x+=d.vx*dt;d.y+=d.vy*dt;
      const dx=d.x-oldX,dy=d.y-oldY,travel=Math.hypot(dx,dy);
      if(travel>1e-9){
        const range=r+maxWidth,candidates=new Set();
        for(let x=Math.floor((Math.min(oldX,d.x)-range)/cell);x<=Math.floor((Math.max(oldX,d.x)+range)/cell);x++)
          for(let y=Math.floor((Math.min(oldY,d.y)-range)/cell);y<=Math.floor((Math.max(oldY,d.y)+range)/cell);y++)
            for(const v of bins.get(key(x,y))||[])candidates.add(v);
        for(const v of candidates){
          // Do not immediately reclaim the film just deposited under this bead.
          // Older own tracks remain eligible if changing wind brings it back.
          if((v.owner===d.id && t-v.born<1.5)||v.volume<=0)continue;
          let coverage=0;
          for(let sample=0;sample<3;sample++){
            const u=(sample+.5)/3,px=v.x0+(v.x1-v.x0)*u,py=v.y0+(v.y1-v.y0)*u;
            const h=Math.max(0,Math.min(1,((px-oldX)*dx+(py-oldY)*dy)/(travel*travel)));
            if(Math.hypot(px-oldX-h*dx,py-oldY-h*dy)<r+v.width)coverage+=1/3;
          }
          const amount=v.volume*coverage*(-Math.expm1(-travel/Math.max(2*r,1e-6)*1.2));
          if(amount>0){const momentumScale=d.volume/(d.volume+amount);
            v.volume-=amount;d.volume+=amount;d.vx*=momentumScale;d.vy*=momentumScale;
            reclaimed+=amount;recoveries++;}
        }
      }
      // A distance-based film deposit transfers the same volume proxy out of the bead.
      const deposit=d.volume*(-Math.expm1(-Math.hypot(d.x-oldX,d.y-oldY)*.8));
      d.volume-=deposit;d.pending+=deposit;
      if(Math.hypot(d.x-d.tx,d.y-d.ty)>.006){
        flushTrail(d,t,.006);
      }
      if(!Number.isFinite(d.x+d.y+oldX+oldY))throw new Error('Invalid lens droplet');
    }
    // Pairwise coalescence conserves the radius-cubed volume proxy and
    // horizontal/vertical momentum. Repeat until no overlapping pair remains.
    for(let i=0;i<drops.length;i++){
      let d=drops[i];
      for(let j=i+1;j<drops.length;){
        let e=drops[j],r=Math.cbrt(d.volume),s=Math.cbrt(e.volume);
        if(Math.hypot(d.x-e.x,d.y-e.y)<(r+s)*.88){
          if(d.volume<e.volume){drops[i]=e;drops[j]=d;[d,e]=[e,d];[r,s]=[s,r];}
          // Preserve the unfinished ends of both tracks before moving their centres.
          flushTrail(d,t,0);flushTrail(e,t,0);
          const visual={time:t,x:d.x,y:d.y,volume:d.volume,otherX:e.x,otherY:e.y,
            otherVx:e.vx,otherVy:e.vy,otherVolume:e.volume,otherPhase:e.phase,
            otherStretch:e.stretch,otherWobble:e.wobble};
          const total=d.volume+e.volume,wa=d.volume/total,wb=e.volume/total;
          d.x=d.x*wa+e.x*wb;d.y=d.y*wa+e.y*wb;
          d.vx=d.vx*wa+e.vx*wb;d.vy=d.vy*wa+e.vy*wb;d.volume=total;
          d.visualMerge=visual;
          d.tx=d.x;d.ty=d.y;drops.splice(j,1);merges++;
          events.push({time:t,x:d.x,y:d.y,before:[r,s],after:Math.cbrt(total)});
          if(events.length>64)events.shift();
          j=i+1;
        }else j++;
      }
    }
    for(let i=drops.length-1;i>=0;i--){const d=drops[i],r=Math.cbrt(d.volume);
      if(d.y>1+r&&contacts || d.y < -r || d.x < -r || d.x > aspect+r){flushTrail(d,t,0);exited+=d.volume;drops.splice(i,1);}}
    const remaining=[];
    for(const v of trails){
      const next=v.volume*Math.exp(-dt/7.2);evaporated+=v.volume-next;v.volume=next;
      if(t-v.born<trailLifetime)remaining.push(v);else expired+=v.volume;
    }
    trails=remaining;
    if(trails.length>maxTrails){const removed=trails.splice(0,trails.length-maxTrails);
      discarded+=removed.reduce((sum,v)=>sum+v.volume,0);}
    // Insert at the intersection after motion, so first visible position is exact.
    if(contacts)for(const hit of contacts(stepIndex+1)){
      const volume=hit.r**3;
      if(drops.length>=maxDrops){
        // At the rendering cap, wet the film locally instead of losing water.
        created+=volume;
        trails.push({x0:hit.x,y0:hit.y,x1:hit.x+.001,y1:hit.y,width:hit.r,born:t,volume,owner:null});
        continue;
      }
      // Phenomenological splash fan. Split volume, never radius, between beads.
      const speed=Math.hypot(hit.vx,hit.vy)/.012;
      const energy=hit.diameter*(hit.normal**2+.09*speed**2)/.072;
      const strength=Number.isFinite(energy)?Math.min(1,Math.max(0,(energy-45)/530)):0;
      const count=Math.min(maxDrops-drops.length-1,Math.floor(strength*(3+3*random())));
      const share=count?strength*(.07+.09*random()):0;
      const heading=Math.atan2(hit.vy,hit.vx);
      add(hit.x,hit.y,Math.cbrt(volume*(1-share)),hit.vx,hit.vy);
      drops.at(-1).stretch=1+.68*strength;
      let remaining=share*volume;
      for(let j=0;j<count;j++){
        const part=j===count-1?remaining:remaining*(.6+.7*random())/(count-j);
        remaining-=part;
        const angle=heading+((j+random())/count-.5)*(2.3+2*hit.normal/(1+speed+hit.normal));
        const dx=Math.cos(angle),dy=Math.sin(angle),reach=hit.r*(1.4+random()*1.3);
        const impulse=.035+.10*strength*random();
        add(hit.x+reach*dx,hit.y+reach*dy,Math.cbrt(part),
          hit.vx*.42+dx*impulse,hit.vy*.42+dy*impulse);
        drops.at(-1).stretch=1.35+.65*random();
      }
    }
    stepIndex++;
  }
  function seek(time){
    if(!Number.isFinite(time)||time<0)throw new Error('Invalid lens time');
    const target=Math.floor(time/dt+1e-7);
    if(target<stepIndex)reset();
    while(stepIndex<target)step();
    return state();
  }
  function state(){
    const time=stepIndex*dt,renderDrops=[];
    for(const d of drops){
      const v=d.visualMerge,age=v?time-v.time:1;
      if(v&&age>=0&&age<.18){
        const t=Math.max(0,Math.min(1,age/.18)),u=t*t*(3-2*t);
        const scale=d.volume/(v.volume+v.otherVolume);
        renderDrops.push({x:v.x+(d.x-v.x)*u,y:v.y+(d.y-v.y)*u,
          r:Math.cbrt((v.volume+v.otherVolume*u)*scale),phase:d.phase,vx:d.vx,vy:d.vy,stretch:d.stretch,wobble:d.wobble});
        if(renderDrops.length<48)renderDrops.push({x:v.otherX+(d.x-v.otherX)*u,
          y:v.otherY+(d.y-v.otherY)*u,r:Math.cbrt(v.otherVolume*(1-u)*scale),phase:v.otherPhase,
          vx:v.otherVx+(d.vx-v.otherVx)*u,vy:v.otherVy+(d.vy-v.otherVy)*u,
          stretch:v.otherStretch+(d.stretch-v.otherStretch)*u,wobble:v.otherWobble});
      }else renderDrops.push({x:d.x,y:d.y,r:Math.cbrt(d.volume),phase:d.phase,vx:d.vx,vy:d.vy,stretch:d.stretch,wobble:d.wobble});
    }
    return {time,drops:drops.map(d=>({x:d.x,y:d.y,r:Math.cbrt(d.volume),
      vx:d.vx,vy:d.vy,volume:d.volume,phase:d.phase,stretch:d.stretch,wobble:d.wobble})),
      renderDrops:renderDrops.slice(0,48),
      trails:trails.map(v=>({...v,age:stepIndex*dt-v.born})),
      events:events.map(v=>({...v,before:[...v.before]})),
      created,exited,evaporated,expired,discarded,merges,reclaimed,recoveries,live:drops.reduce((s,d)=>s+d.volume,0),
      pending:drops.reduce((s,d)=>s+d.pending,0),film:trails.reduce((s,v)=>s+v.volume,0)};
  }
  reset();return {seek,state,reset};
}
if(typeof module!=='undefined')module.exports={createLensWater};

// Screen-space condensation responds to weather with a deterministic lag.
// This is an artistic humidity proxy, not a heat-transfer simulation.
function createLensCondensation({forcingAt=()=>({rain:0,spray:0})}={}){
  const dt=1/30;let tick=0,amount=0;
  function reset(){tick=0;amount=0;}
  function step(){const t=(tick+1)*dt,f=forcingAt(t)||{};
    const rain=Math.max(0,Math.min(1,Number(f.rain)||0));
    const spray=Math.max(0,Math.min(1,Number(f.spray)||0));
    const target=Math.min(1,.10+.48*rain+.42*spray);
    const tau=target>amount?2.4:8.0;
    amount+=(target-amount)*(-Math.expm1(-dt/tau));tick++;}
  function seek(t){if(!Number.isFinite(t)||t<0)throw new Error('Invalid condensation time');
    const end=Math.floor(t/dt+1e-7);if(end<tick)reset();while(tick<end)step();return amount;}
  return {seek,reset};
}
if(typeof module!=='undefined')module.exports.createLensCondensation=createLensCondensation;

// Draw the recent tracks to a small screen-space texture, not once per pixel
// per track in the final compositor.
function createLensTrailRenderer(gl,program,target,aspect){
  const vertex=`#version 300 es
precision highp float;
layout(location=0) in vec4 segment;
layout(location=1) in vec2 attr;
uniform float aspect;
out vec2 uv;out float strength;
void main(){
  vec2 a=segment.xy,b=segment.zw,d=b-a;
  vec2 axis=length(d)>.00001?normalize(d):vec2(0.,-1.);
  vec2 normal=vec2(-axis.y,axis.x);
  float along=float(gl_VertexID&1),side=float((gl_VertexID>>1)*2-1);
  vec2 point=mix(a,b,along)+normal*side*attr.x;
  gl_Position=vec4(point.x/aspect*2.-1.,point.y*2.-1.,0.,1.);
  uv=vec2(along,side);strength=attr.y;
}`;
  const fragment=`#version 300 es
precision highp float;in vec2 uv;in float strength;out vec4 color;
void main(){float w=(1.-smoothstep(.25,1.,abs(uv.y)))*strength;color=vec4(w,0.,0.,0.);}`;
  const p=program(vertex,fragment),buffer=gl.createBuffer(),vao=gl.createVertexArray();
  gl.bindVertexArray(vao);gl.bindBuffer(gl.ARRAY_BUFFER,buffer);
  gl.enableVertexAttribArray(0);gl.vertexAttribPointer(0,4,gl.FLOAT,false,24,0);gl.vertexAttribDivisor(0,1);
  gl.enableVertexAttribArray(1);gl.vertexAttribPointer(1,2,gl.FLOAT,false,24,16);gl.vertexAttribDivisor(1,1);
  gl.bindVertexArray(null);
  return {draw(trails){
    const data=new Float32Array(trails.length*6);
    for(let i=0;i<trails.length;i++){const v=trails[i];
      const fade=Math.max(0,Math.min(1,(14-v.age)/2));
      const length=Math.max(.00001,Math.hypot(v.x1-v.x0,v.y1-v.y0));
      const strength=Math.min(.45,v.volume/length/0.000008*.22)*fade;
      data.set([v.x0,v.y0,v.x1,v.y1,Math.max(v.width,1.15/target.h),strength],i*6);}
    gl.bindFramebuffer(gl.FRAMEBUFFER,target.fbo);gl.viewport(0,0,target.w,target.h);
    gl.drawBuffers([gl.COLOR_ATTACHMENT0]);gl.disable(gl.DEPTH_TEST);
    gl.clearBufferfv(gl.COLOR,0,new Float32Array(4));
    gl.enable(gl.BLEND);gl.blendFunc(gl.ONE,gl.ONE);gl.useProgram(p);
    gl.uniform1f(gl.getUniformLocation(p,'aspect'),aspect);
    gl.bindVertexArray(vao);gl.bindBuffer(gl.ARRAY_BUFFER,buffer);gl.bufferData(gl.ARRAY_BUFFER,data,gl.DYNAMIC_DRAW);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP,0,4,trails.length);
    gl.bindVertexArray(null);gl.disable(gl.BLEND);
  }};
}

// Trace front-to-back contacts from the same fixed GPU steps as the mesh.
// Keep only sparse hits across seeks. Batch transfers to avoid one fence per tick.
function createLensTracker({camera,aspect,precipitation,weather,forcing,distance=.12}){
  const {eye,fwd,right,up,tanH}=camera,{stepHz,diameters,param}=precipitation;
  const height=2*distance*tanH,events=new Map(),n=weather.NEAR,stride=22*n;
  const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
  function intersect(a,b){
    const d=dot(a,fwd)-distance,e=dot(b,fwd)-distance;
    if(!(d>0&&e<=0))return null;
    const f=d/(d-e),p=a.map((v,k)=>v+f*(b[k]-v));
    const x=aspect*.5+dot(p,right)/height,y=.5+dot(p,up)/height;
    return x>=0&&x<=aspect&&y>=0&&y<=1?{x,y,f}:null;
  }
  function createBatch(gl,initial){
    const buffer=gl.createBuffer(),data=new Float32Array(stride*12);
    gl.bindBuffer(gl.COPY_WRITE_BUFFER,buffer);
    gl.bufferData(gl.COPY_WRITE_BUFFER,data.byteLength,gl.STREAM_READ);
    gl.bindBuffer(gl.COPY_WRITE_BUFFER,null);
    let count=0,last=0;
    const prior=initial.slice(0,stride);
    function scan(row,tick){
      for(let i=0;i<stride;i+=22){
        if(row[i+19]>=0)continue;
        const slot=Math.ceil(tick*60/stepHz),id=i/22;
        const v=prior.subarray(i+4,i+7),diameter=diameters[param[id*3]];
        if(!events.has(slot))events.set(slot,[]);
        events.get(slot).push({x:row[i+16],y:row[i+17],normal:row[i+18],
          f:-row[i+19]-1,id,tick,diameter,r:diameter*scale,
          vx:dot(v,right)*.012,vy:dot(v,up)*.012});
      }
      prior.set(row);last=tick;
    }
    return {record(src,tick,flush){
      if(tick<=last)return;
      gl.bindBuffer(gl.COPY_READ_BUFFER,src);
      gl.bindBuffer(gl.COPY_WRITE_BUFFER,buffer);
      gl.copyBufferSubData(gl.COPY_READ_BUFFER,gl.COPY_WRITE_BUFFER,0,count*stride*4,stride*4);
      if(++count===12||flush){
        gl.getBufferSubData(gl.COPY_WRITE_BUFFER,0,data,0,count*stride);
        for(let j=0;j<count;j++)scan(data.subarray(j*stride,(j+1)*stride),tick-count+j+1);
        count=0;
      }
      gl.bindBuffer(gl.COPY_READ_BUFFER,null);gl.bindBuffer(gl.COPY_WRITE_BUFFER,null);
    }};
  }
  const scale=Math.min(.035/Math.max(...diameters),.00085/height);
  const mm3PerUnit=Math.PI/(6*scale**3);
  const vec=v=>'vec3('+Array.from(v,x=>x.toFixed(10)).join(',')+')';
  const contactGLSL=`
    a-=${vec(eye)};b-=${vec(eye)};
    float da=dot(a,${vec(fwd)})-${distance.toFixed(9)};
    float db=dot(b,${vec(fwd)})-${distance.toFixed(9)};
    float fraction=da/max(da-db,1.e-9);
    vec3 relative=mix(a,b,clamp(fraction,0.,1.));
    vec2 bounds=vec2(${aspect.toFixed(9)},1.);
    vec2 glassUV=.5*bounds+vec2(dot(relative,${vec(right)}),dot(relative,${vec(up)}))/${height.toFixed(9)};
    bool contact=da>0.&&db<=0.&&all(greaterThanEqual(glassUV,vec2(0.)))&&all(lessThanEqual(glassUV,bounds));`;
  return {events,intersect,createBatch,contactGLSL,mm3PerUnit};
}
if(typeof module!=='undefined')module.exports.createLensTracker=createLensTracker;
