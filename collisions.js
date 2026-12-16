'use strict';

// Resolve a drop against the upper silhouette in screen space. Integrate
// from emission on every seek, so even a hit between two video frames has
// the same time and impulse. Coordinates are pixels, velocities are m/s.
function traceRoof(shape,w,h,birth,age,x,y,pixels,fall,wind,gust,shared,phase){
  const p={x:x/pixels,y:y/pixels,z:0,vx:wind,vy:fall,vz:0};
  function sample(t,u,v){
    const time=birth+t;
    if(inInterval(shape.hidden,time))return null;
    const roof=moveOutline(shape.points,maskPose(shape.keys,time),w,h);
    const edge=upperSurface(roof,u/w);
    return edge&&{gap:v-edge.y*h,slope:edge.slope*h/w};
  }
  let prev=sample(0,x,y);
  const dt=1/120;
  for(let i=0;i*dt<age;i++){
    const t=i*dt;
    advanceParticle(p,dt,birth+t,fall,wind,gust,shared,phase,shape.depth,false);
    const u=p.x*pixels,v=p.y*pixels;
    const next=sample(t+dt,u,v);
    if(prev&&next&&prev.gap<=0&&next.gap>=0&&next.gap>prev.gap&&Math.abs(next.slope)<.85){
      const f=-prev.gap/(next.gap-prev.gap);
      const when=t+dt*f;
      if(when<=age){
        const normal=Math.hypot(1,next.slope);
        return {x:x+f*(u-x),y:y+f*(v-y),elapsed:age-when,
          slope:next.slope,speed:(next.gap-prev.gap)/(pixels*dt*normal),vx:p.vx,vy:p.vy};
      }
    }
    if(t+dt>=age){
      const f=(age-t)/dt;
      return {x:x+f*(u-x),y:y+f*(v-y),elapsed:null,vx:p.vx,vy:p.vy};
    }
    x=u;y=v;prev=next;
  }
  return {x,y,elapsed:null,vx:p.vx,vy:p.vy};
}

function roofParticles(ctx,shape,weather,rate,projection,alpha,baseLeft,span){
  const {settings,t,cloud,coherence}=weather;
  const [,wind,speed,size,,,,,shutter,turbulence]=settings;
  const {width:w,height:h}=ctx.canvas;
  const [cx,cy]=maskCenter(shape.points);
  const air=wind*.036,lead=.09,life=.16;
  const current=moveOutline(shape.points,maskPose(shape.keys,t),w,h);
  for(let slot=Math.floor((t-life-lead)*rate);slot<=Math.floor(t*rate);slot++){
    const [a,b,c,d,e,f]=cloud[((slot*137)%cloud.length+cloud.length)%cloud.length];
    const birth=(slot+b)/rate,age=t-birth;
    if(age<0||age>lead+life||inInterval(shape.hidden,birth))continue;
    const u=baseLeft+span*a,edge=upperSurface(shape.points,u);
    if(!edge)continue;
    const pose=maskPose(shape.keys,birth);
    const [X,Y]=projectPoint(u,edge.y,cx,cy,pose,w,h);
    const pixels=projection*pose[3];
    const mm=Math.min(5.5,(1.4+2.8*c)*size*.01);
    const fall=terminalSpeed(mm)*speed*.01;
    const drop=traceRoof(shape,w,h,birth,age,X-air*lead*pixels,Y-fall*lead*pixels,
      pixels,fall,air,turbulence*.01,coherence,6.283*f);
    const power=alpha*(.45+.55*d);
    const passed=drop.elapsed??0;
    const exposure=Math.min(age-passed,shutter*.001-passed);
    if(exposure>0){
      const roof=upperSurface(current,drop.x/w);
      if(!roof||drop.y<=roof.y*h+1){
        ctx.globalAlpha=power*.76*Math.min(1,age/lead)*Math.max(0,Math.min(1,(.16-age)/.05));
        ctx.strokeStyle='#d5eaff';ctx.lineWidth=Math.max(.45*h/720,mm*pixels*.0007);
        ctx.beginPath();ctx.moveTo(drop.x,drop.y);
        ctx.lineTo(drop.x-drop.vx*pixels*exposure,drop.y-drop.vy*pixels*exposure);ctx.stroke();
      }
    }
    if(drop.elapsed===null||passed>=life)continue;
    const impulse=Math.min(12,drop.speed);
    const norm=Math.hypot(1,drop.slope);
    const count=Math.min(8,Math.ceil(mm*impulse*.21));
    ctx.fillStyle='#e6f5ff';
    for(let j=0;j<count;j++){
      const [angle,lift,r]=cloud[(j+Math.floor(e*cloud.length))%cloud.length];
      const up=impulse*(.032+.078*lift)/norm,side=impulse*.24*(angle-.5)/norm;
      const vx=side+up*drop.slope+.23*drop.vx;
      const vy=side*drop.slope-up;
      const x=drop.x+pixels*vx*passed;
      const y=drop.y+pixels*(vy*passed+4.905*passed*passed);
      const edgeNow=upperSurface(current,x/w);
      if(edgeNow&&y>edgeNow.y*h+1)continue;
      ctx.globalAlpha=power*(1-passed/life)*(.6+.4*r);
      ctx.beginPath();ctx.arc(x,y,.52*h/720+pixels*.00054*mm*r,0,2*Math.PI);ctx.fill();
    }
  }
}

// Test in the unrotated roof frame. Its local x is the attachment point,
// so a settled flake travels with the roof even during a pan and zoom.
function snowSurface(shape,field,time,u){
  const {left,span,w,h,cloud,projection,density}=field;
  const edge=upperSurface(shape.points,u);
  if(!edge)return null;
  const slope=edge.slope*h/w;
  const pose=maskPose(shape.keys,time);
  const held=support(slope,pose[4]);
  if(!held||Math.abs(slope)>.85)return null;
  const phase=(u-left)/span;
  const j=Math.round(phase*Math.max(32,Math.ceil(span*1024)));
  const height=ridgeHeight(snowHeight(time,density,projection),held,cloud,j,phase,slope);
  return edge.y-height/h;
}

function traceFlake(shape,field,birth,age,x,y,pixels,fall,phase,impactOnly=false){
  const {cx,cy,w,h,wind,gust,shared}=field;
  const p={x:x/pixels,y:y/pixels,z:0,vx:wind,vy:fall,vz:0};
  const dt=1/120;
  let prev=null;
  for(let i=0;;i++){
    const time=birth+i*dt;
    const pose=maskPose(shape.keys,time);
    const angle=(pose[4]||0)*Math.PI/180;
    const dx=(p.x*pixels-(cx+pose[1])*w)/pose[3];
    const dy=(p.y*pixels-(cy+pose[2])*h)/pose[3];
    const u=cx+(dx*Math.cos(angle)+dy*Math.sin(angle))/w;
    const v=cy+(dy*Math.cos(angle)-dx*Math.sin(angle))/h;
    const surface=inInterval(shape.hidden,time)?null:snowSurface(shape,field,time,u);
    const gap=surface===null?null:v-surface;
    if(prev&&prev.gap!==null&&gap!==null&&prev.gap<0&&gap>=0){
      const f=-prev.gap/(gap-prev.gap);
      const elapsed=age-(i-1+f)*dt;
      if(elapsed>=0){
        const anchor=prev.u+(u-prev.u)*f;
        if(impactOnly)return {anchor,flight:age-elapsed};
        const top=snowSurface(shape,field,birth+age,anchor);
        if(top===null||shape.hidden?.some(([a,b])=>a<=birth+age&&b>birth+age-elapsed))return null;
        const poseNow=maskPose(shape.keys,birth+age);
        const [x,y]=projectPoint(anchor,top,cx,cy,poseNow,w,h);
        return {x,y,anchor,elapsed,scale:poseNow[3],angle:(poseNow[4]||0)*Math.PI/180};
      }
    }
    if(i*dt>=age){
      const f=age/dt-i+1;
      if(!prev)return {x,y,elapsed:null};
      return {x:prev.x+(p.x*pixels-prev.x)*f,y:prev.y+(p.y*pixels-prev.y)*f,elapsed:null};
    }
    prev={u,gap,x:p.x*pixels,y:p.y*pixels};
    advanceParticle(p,dt,time,fall,wind,gust,shared,phase,shape.depth,true);
  }
}

// A rolling layer of fresh snow in roof coordinates. Cache only the
// independent flight paths, never an accumulated result from another seek.
const snowFlights=new WeakMap();

function slideSnow(depth,base,spacing,angle){
  // Transfer equal amounts across each interface above the angle of repose.
  const sin=Math.sin(angle),cos=Math.cos(angle);
  const changes=new Float64Array(depth.length);
  for(let pass=0;pass<8;pass++){
    changes.fill(0);
    for(let j=1;j<depth.length;j++){
      if(!Number.isFinite(base[j-1]+base[j]))continue;
      const dy=base[j]-base[j-1]+depth[j-1]-depth[j];
      const drop=spacing*sin+dy*cos;
      const run=Math.abs(spacing*cos-dy*sin);
      const excess=Math.abs(drop)-.58*run;
      if(excess<=0)continue;
      const from=drop>0?j-1:j,to=drop>0?j:j-1;
      const amount=Math.min(depth[from]*.45,excess*.22);
      changes[from]-=amount;changes[to]+=amount;
    }
    for(let j=0;j<depth.length;j++)depth[j]+=changes[j];
  }
}

// Loose crystals move downwind until they bind to the existing layer.
// Stop at discontinuities instead of carrying mass across a roof gap.
function driftCenter(center,base,wind,age,radius,cellsPerMeter){
  const excess=Math.max(0,Math.abs(wind)-.6-.65*radius);
  const travel=Math.sign(wind)*excess*.022*(1-Math.exp(-age*1.7))*cellsPerMeter;
  const end=Math.min(base.length-1,Math.max(0,center+travel));
  const step=Math.sign(end-center);
  for(let j=Math.round(center);j!==Math.round(end);j+=step){
    if(!Number.isFinite(base[j+step]))return j;
  }
  return end;
}

function freshSnow(shape,field,t,rate,size,speed){
  const {w,h,left,span,cloud,projection,cx,cy}=field;
  const n=Math.max(8,Math.ceil(span*180));
  const depth=new Float64Array(n+1);
  const spacing=w*span/n;
  const base=Float64Array.from(depth,(_,j)=>{
    const edge=upperSurface(shape.points,left+span*Math.min(.999999,j/n));
    return edge&&Math.abs(edge.slope*h/w)<=.85?edge.y*h:NaN;
  });
  const key=JSON.stringify([shape.points,shape.keys,shape.hidden,shape.depth,w,h,
    rate,size,speed,field.wind,field.gust,field.shared,field.density]);
  let cache=snowFlights.get(shape);
  if(!cache||cache.key!==key||cache.cloud!==cloud){
    cache={key,cloud,hits:new Map()};snowFlights.set(shape,cache);
  }
  const first=Math.max(0,Math.floor((t-6.6)*rate)),last=Math.floor(t*rate);
  for(const slot of cache.hits.keys())if(slot<first||slot>last)cache.hits.delete(slot);
  for(let slot=first;slot<=last;slot++){
    const [a,b,c,d,,f]=cloud[(slot*137)%cloud.length];
    const birth=(slot+b)/rate;
    if(birth>=t||inInterval(shape.hidden,birth))continue;
    if(!cache.hits.has(slot)){
      const u=left+span*a,top=snowSurface(shape,field,birth,u);
      if(top===null){cache.hits.set(slot,null);continue}
      const pose=maskPose(shape.keys,birth);
      const [x,y]=projectPoint(u,top,cx,cy,pose,w,h);
      const pixels=projection*pose[3],fall=(.44+.95*d)*speed*.01;
      const hit=traceFlake(shape,field,birth,.57,x-field.wind*.36*pixels,y-fall*.36*pixels,
        pixels,fall,6.283*f,true);
      cache.hits.set(slot,hit?.flight!==undefined?hit:null);
    }
    const hit=cache.hits.get(slot);
    if(!hit)continue;
    const age=t-birth-hit.flight;
    if(age<=0||age>=6||shape.hidden?.some(([a,b])=>a<=t&&b>t-age))continue;
    // Flake volume is proportional to radius cubed. Compact into the
    // pre-existing snowpack gradually, with no hard cutoff on a seek.
    const radius=(.55+c)*size*.01;
    const volume=projection*.0016*radius**3*Math.min(1,age/.35,(6-age)/2);
    const center=driftCenter((hit.anchor-left)*n/span,base,field.wind,
      Math.max(0,age-.58),radius,projection/spacing);
    for(let j=Math.max(0,Math.floor(center)-2);j<=Math.min(n,Math.ceil(center)+2);j++){
      if(Number.isFinite(base[j]))depth[j]+=volume*Math.max(0,1-Math.abs(j-center)/3)/3;
    }
  }
  slideSnow(depth,base,spacing,(maskPose(shape.keys,t)[4]||0)*Math.PI/180);
  return phase=>{
    const x=Math.max(0,Math.min(n,phase*n)),i=Math.min(n-1,Math.floor(x));
    return depth[i]+(depth[i+1]-depth[i])*(x-i);
  };
}

function snowParticles(ctx,shape,weather,rate,projection,alpha,left,span,field,fresh){
  const {settings,t,cloud,coherence}=weather;
  const [density,wind,speed,size,,,,,,turbulence]=settings;
  const {width:w,height:h}=ctx.canvas;
  const {cx,cy}=field;
  const lead=.36,flight=.57,hold=.58;
  const outlineNow=moveOutline(shape.points,maskPose(shape.keys,t),w,h);
  ctx.fillStyle='#f6fcff';
  for(let slot=Math.floor((t-flight-hold)*rate);slot<=Math.floor(t*rate);slot++){
    const [a,b,c,d,e,f]=cloud[((slot*137)%cloud.length+cloud.length)%cloud.length];
    const birth=(slot+b)/rate,age=t-birth;
    if(age<=0||age>=flight+hold||inInterval(shape.hidden,birth))continue;
    const u=left+span*a,top=snowSurface(shape,field,birth,u);
    if(top===null)continue;
    const pose=maskPose(shape.keys,birth);
    const [x,y]=projectPoint(u,top,cx,cy,pose,w,h);
    const pixels=projection*pose[3],fall=(.44+.95*d)*speed*.01;
    const flake=traceFlake(shape,field,birth,age,x-field.wind*lead*pixels,y-fall*lead*pixels,
      pixels,fall,6.283*f);
    if(!flake)continue;
    const landed=flake.elapsed!==null;
    if(!landed&&containsPoint(outlineNow,flake.x/w,flake.y/h))continue;
    const flightTime=landed?age-flake.elapsed:age;
    const fade=Math.min(1,flightTime/.13,(flight-flightTime)/.12,1-flake.elapsed/hold);
    if(fade<=0)continue;
    const radius=Math.max(.65*h/720,projection*(flake.scale??pose[3])*.005*(.55+c)*size*.01);
    if(landed){
      const lift=fresh((flake.anchor-left)/span)*flake.scale*Math.min(1,flake.elapsed/.06);
      flake.x+=lift*Math.sin(flake.angle);flake.y-=lift*Math.cos(flake.angle);
    }
    const settle=landed?Math.min(1,flake.elapsed/.08):0;
    ctx.globalAlpha=alpha*(.53+.47*e)*fade;
    ctx.beginPath();
    ctx.ellipse(flake.x,flake.y,radius,radius*(.78-.42*settle),flake.angle??(t*2+6.283*f),0,2*Math.PI);
    ctx.fill();
  }
}
