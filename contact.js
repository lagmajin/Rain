'use strict';

// Find the first surface a vertical ray from above would encounter.
// Only upward-visible, gently sloping edges receive precipitation.
function upperSurface(points,u){
  let hit=null;
  for(let i=0;i<points.length;i++){
    const a=points[i],b=points[(i+1)%points.length];
    if(u<Math.min(a[0],b[0])||u>=Math.max(a[0],b[0]))continue;
    const slope=(b[1]-a[1])/(b[0]-a[0]);
    const y=a[1]+(u-a[0])*slope;
    if(!hit||y<hit.y)hit={y,slope};
  }
  return hit;
}

// A surface normal turns with the mask. Fade deposits as the roof becomes
// steep, and never strike a surface from underneath.
function support(slope,angle){
  const up=Math.cos(Math.atan(slope)+(angle??0)*Math.PI/180);
  const f=Math.max(0,Math.min(1,(up-.59)/.29));
  return f*f*(3-2*f);
}

// Deterministic contact events are sampled from the same shot clock as
// airborne drops. Scrubbing backward never reuses state from later frames.
function precipitationContact(ctx,shape,vertices,weather){
  const {t,cloud,snow,settings,blend}=weather;
  const [density,wind,speed,size,opacity,,,,shutter]=settings;
  if(!density||!opacity||!blend||!shape.contact)return;
  const {width:w,height:h}=ctx.canvas;
  const left=Math.min(...vertices.map(p=>p[0])),right=Math.max(...vertices.map(p=>p[0]));
  const alpha=blend*opacity*.01*shape.contact*.01;
  const projection=h*1.16/Math.max(1.1,shape.depth);
  const valid=hit=>hit&&Math.abs(hit.slope*h/w)<.85;
  ctx.save();
  ctx.lineCap='round';
  if(right<=left){ctx.restore();return}
  const [cx,cy]=maskCenter(shape.points);
  const baseLeft=Math.min(...shape.points.map(p=>p[0]));
  const span=2*(cx-baseLeft);
  if(!span){ctx.restore();return}
  const pose=maskPose(shape.keys,t);
  const rate=density*span*(snow?1.05:5)*speed*.01;
  let field,fresh;
  if(snow&&weather.physics&&rate){
    field={cx,cy,w,h,left:baseLeft,span,projection,cloud,density,wind:wind*.036,
      gust:settings[9]*.01,shared:weather.coherence};
    fresh=freshSnow(shape,field,t,rate,size,speed);
  }
  if(snow){
    // Keep every ridge attached to the same point on the roof when it tilts.
    ctx.save();
    let roof=vertices;
    if(pose[4]){
      const x=(cx+pose[1])*w,y=(cy+pose[2])*h;
      ctx.translate(x,y);ctx.rotate(pose[4]*Math.PI/180);ctx.translate(-x,-y);
      roof=moveOutline(shape.points,pose.slice(0,4),w,h);
    }
    drawSnowCover(ctx,shape,roof,cloud,t,density,alpha,projection,fresh);
    ctx.restore();
  }
  if(!rate){ctx.restore();return}
  if(weather.physics&&snow){
    snowParticles(ctx,shape,weather,rate,projection,alpha,baseLeft,span,field,fresh);
    ctx.restore();return;
  }
  if(weather.physics&&!snow){
    roofParticles(ctx,shape,weather,rate,projection,alpha,baseLeft,span);
    ctx.restore();return;
  }
  const air=wind*.036;
  const lead=snow?.37:.08,life=snow?.32:.15;
  const start=Math.floor((t-life)*rate),stop=Math.ceil((t+lead)*rate);
  for(let slot=start;slot<=stop;slot++){
    const index=((slot*137)%cloud.length+cloud.length)%cloud.length;
    const [a,b,c,d,e,f]=cloud[index];
    const impact=(slot+b)/rate;
    const elapsed=t-impact;
    if(elapsed < -lead || elapsed>life)continue;
    const x=baseLeft+span*a;
    const hit=upperSurface(shape.points,x);
    if(!valid(hit))continue;
    // Project the contact point at impact time. Incoming particles move
    // independently of the roof, even when it pans or changes scale.
    const atHit=maskPose(shape.keys,impact);
    const weight=support(hit.slope*h/w,atHit[4]);
    if(!weight)continue;
    const [X,Y]=projectPoint(x,hit.y,cx,cy,atHit,w,h);
    const [surfaceX,surfaceY]=projectPoint(x,hit.y,cx,cy,pose,w,h);
    const pixels=projection*atHit[3];
    const mm=Math.min(5.5,(1.4+2.8*c)*size*.01);
    const fall=(snow?.44+.95*d:terminalSpeed(mm))*speed*.01;
    const power=alpha*(.45+.55*d)*weight;
    const phase=f*Math.PI*2;
    if(snow){
      const radius=Math.max(.65*h/720,pixels*.004*(.55+c)*size*.01);
      let px,py;
      if(elapsed<0){
        const travel=u=>air*windTravel(u,shape.depth*.12)+.075*Math.sin(u*3+phase);
        px=X+pixels*(travel(t)-travel(impact));
        py=Y+pixels*fall*elapsed;
      }else{
        // Once settled, the flake rides with the moving surface.
        px=surfaceX;
        py=surfaceY;
      }
      const settled=support(hit.slope*h/w,pose[4]);
      if(elapsed>=0&&!settled)continue;
      const cover=snowHeight(t,density,projection*pose[3])*settled;
      const tilt=(pose[4]??0)*Math.PI/180;
      px+=cover*.84*Math.sin(tilt);
      py-=cover*.84*Math.cos(tilt);
      const obstacle=upperSurface(vertices,px/w);
      if(elapsed<0&&obstacle&&py>obstacle.y*h)continue;
      ctx.globalAlpha=power*(elapsed<0?1:settled)*Math.min(1,2*(1+elapsed/lead),1-elapsed/life);
      ctx.fillStyle='#f0f7ff';
      ctx.beginPath();
      ctx.ellipse(px,py,radius,radius*(.6+.26*Math.cos(t*6+phase)),elapsed<0?t*2+phase:0,0,2*Math.PI);
      ctx.fill();
    }else if(elapsed<0){
      const spanTime=Math.min(lead+elapsed,shutter*.001);
      const travel=u=>airPath(u,shape.depth*.32+a*1.4,phase,mm,air,settings[9]*.01,weather.coherence);
      const origin=travel(impact);
      const px=X+pixels*(travel(t)-origin),py=Y+fall*elapsed*pixels;
      const obstacle=upperSurface(vertices,px/w);
      if(obstacle&&py>obstacle.y*h)continue;
      ctx.globalAlpha=power*(1+elapsed/lead)*.7;
      ctx.strokeStyle='#d5eaff';ctx.lineWidth=Math.max(.45*h/720,mm*pixels*.0007);
      ctx.beginPath();ctx.moveTo(px,py);
      ctx.lineTo(X+pixels*(travel(t-spanTime)-origin),py-fall*spanTime*pixels);ctx.stroke();
    }else{
      ctx.strokeStyle='#e6eff7';
      const carry=.27;
      const sx=X+(surfaceX-X)*carry;
      const sy=Y+(surfaceY-Y)*carry;
      impactSpray(ctx,sx,sy,pixels,elapsed,mm,air,power,0,e);
    }
  }
  ctx.restore();
}

function snowHeight(t,density,pixels){
  return pixels*.027*(.72+.28*(1-Math.exp(-t/14)))*density*.01;
}

function ridgeHeight(heightScale,held,cloud,j,phase,slope){
  const rough=cloud[j][1]*.09+cloud[Math.floor(j/6)][2]*.12;
  return heightScale*held*(.76+.12*Math.sin(j*.067)+.08*Math.cos(j*.2)+rough)
    *Math.min(1,Math.sqrt(Math.min(phase,1-phase)*28))*(1-Math.abs(slope)*.63);
}

// Anchor all features to the original polygon rather than the current pixel
// width. A zoom must never change the number or spacing of snow ridges.
function drawSnowCover(ctx,shape,vertices,cloud,t,density,alpha,projection,fresh){
  const {width:w,height:h}=ctx.canvas;
  const x0=Math.min(...vertices.map(p=>p[0]));
  const x1=Math.max(...vertices.map(p=>p[0]));
  const original=shape.points.map(p=>p[0]);
  const span=Math.max(...original)-Math.min(...original);
  const scale=(x1-x0)/span;
  const heightScale=snowHeight(t,density,projection*scale);
  const angle=maskPose(shape.keys,t)[4];
  const samples=Math.max(32,Math.ceil(span*1024));
  let segment=[];
  function flush(){
    if(segment.length<2){segment=[];return}
    const end=segment.length-1;
    for(let j=0;j<=end;j++){
      // A rounded overhang instead of a vertical cut at either eave.
      const f=Math.min(1,Math.min(j,end-j)/Math.max(1,segment[j][2]/(w/1024)));
      segment[j][2]*=Math.sqrt(f*(2-f));
    }
    ctx.beginPath();
    for(const [x,y,z] of segment)ctx.lineTo(x,y-z);
    for(let i=segment.length-1;i>=0;i--){
      const [x,y,z]=segment[i];
      ctx.lineTo(x,y+z*.22);
    }
    ctx.closePath();
    ctx.globalAlpha=alpha;
    ctx.fillStyle='#9eaebb';
    ctx.fill();
    ctx.beginPath();
    for(const [x,y,z] of segment)ctx.lineTo(x,y-z);
    for(let i=segment.length-1;i>=0;i--){
      const [x,y,z]=segment[i];
      ctx.lineTo(x,y-z*.07);
    }
    ctx.closePath();
    ctx.fillStyle='#e4edf4';ctx.fill();
    ctx.lineWidth=.75*h/720;
    ctx.strokeStyle='#f7fbfd';
    ctx.beginPath();
    for(const [x,y,z] of segment)ctx.lineTo(x,y-z);
    ctx.stroke();segment=[];
  }
  for(let j=0;j<=samples;j++){
    const phase=(j+.01)/(samples+.02);
    const x=x0+phase*(x1-x0),hit=upperSurface(vertices,x);
    if(!hit||Math.abs(hit.slope*h/w)>.85){flush();continue}
    const held=support(hit.slope*h/w,angle);
    if(!held){flush();continue}
    if(segment.length&&Math.abs(hit.y*h-segment.at(-1)[1])>h*.015)flush();
    const z=ridgeHeight(heightScale,held,cloud,j,phase,hit.slope*h/w)
      +(fresh?fresh(phase)*scale*held:0);
    segment.push([x*w,hit.y*h,z]);
  }
  flush();
}

// Use the ends of the upward-facing span as drainage points. Find them
// in object coordinates so a swinging roof does not change the emitters.
function eavePoints(points,w,h){
  const xs=points.map(p=>p[0]);
  const left=Math.min(...xs),span=Math.max(...xs)-left;
  const ends=[];
  for(const side of [-1,1]){
    for(let i=0;i<48;i++){
      const x=left+span*(.5+side*(.5-(i+.25)/96));
      const hit=upperSurface(points,x);
      if(hit&&Math.abs(hit.slope*h/w)<.85){
        ends.push({x,y:hit.y,slope:hit.slope*h/w,side});
        break;
      }
    }
  }
  return ends;
}

function roofRunoff(ctx,shape,weather){
  const {settings,t,cloud,blend,snow}=weather;
  const [density,wind,speed,size,opacity,,,,shutter]=settings;
  if(snow||!shape.runoff||!density||!opacity||!blend||!speed)return;
  const {width:w,height:h}=ctx.canvas;
  const [cx,cy]=maskCenter(shape.points);
  const level=shape.runoff*.01;
  const rate=(.65+level*3.4)*density*.01*Math.sqrt(speed*.01);
  const projection=h*1.16/Math.max(1.1,shape.depth);
  ctx.save();
  ctx.lineCap='round';
  ctx.strokeStyle='#d8eeff';
  ctx.fillStyle='#ebf7ff';
  for(const {x,y,slope,side} of eavePoints(shape.points,w,h)){
    const at=time=>projectPoint(x,y,cx,cy,maskPose(shape.keys,time),w,h);
    // A group has one large drop followed by smaller satellites. Derive
    // it from the timeline so playing backwards gives the same result.
    for(let slot=Math.floor((t-.76)*rate)-1;slot<=Math.ceil((t+.16)*rate);slot++){
      const index=((slot*167+side*53)%cloud.length+cloud.length)%cloud.length;
      const [a,b,c,d,e,f]=cloud[index];
      const release=(slot+.16+.68*a)/rate;
      const impactPose=maskPose(shape.keys,release);
      const tilt=Math.atan(slope)+(impactPose[4]??0)*Math.PI/180;
      const down=side*Math.sin(tilt);
      if(b>.82+down||Math.cos(tilt)<.6)continue;
      const count=1+Math.floor(level*(1+4*c));
      for(let j=0;j<count;j++){
        const when=release+j*(.018+.024*e);
        const age=t-when;
        if(age<-.14||age>.6||(j&&age<0))continue;
        const px=projection*maskPose(shape.keys,when)[3];
        const radius=Math.max(.58*h/720,(.0023+.0011*f)*px*size*.01)/(1+.33*j);
        const power=blend*opacity*.01*(.24+.58*level)*(.68+.32*d);
        if(age<0){
          const [u,v]=at(t);
          const r=radius*Math.sqrt(1+age/.14);
          ctx.globalAlpha=power*.8;
          ctx.beginPath();ctx.ellipse(u,v+r,r*.85,r*1.36,0,0,2*Math.PI);ctx.fill();
          continue;
        }
        const [u,v]=at(when),[prevX,prevY]=at(when-.035);
        // Inherit the velocity of the moving eave. Linear drag gradually
        // transfers the drop to the surrounding air and limits fall speed.
        const tau=.68/(1+.14*j);
        const vx=(u-prevX)/.035+side*px*(.04+.13*d+.025*j);
        const vy=(v-prevY)/.035+px*(.09+.24*e);
        const air=wind*.036*px;
        const path=s=>{
          const elapsed=tau*(1-Math.exp(-s/tau));
          return [u+vx*elapsed+air*(s-elapsed),
            v+radius+vy*elapsed+9.81*px*tau*(s-elapsed)];
        };
        const [X,Y]=path(age);
        const [A,B]=path(Math.max(0,age-shutter*.001));
        const length=Math.hypot(X-A,Y-B);
        ctx.globalAlpha=power*Math.min(1,(.6-age)*9)*Math.sqrt(radius/(radius+.4*length));
        ctx.lineWidth=radius*1.45;
        ctx.beginPath();ctx.moveTo(A,B);ctx.lineTo(X,Y);ctx.stroke();
        ctx.beginPath();ctx.ellipse(X,Y,radius*.66,radius*.91,0,0,Math.PI*2);ctx.fill();
        ctx.lineWidth=Math.max(.45*h/720,radius*.36);
        ctx.beginPath();ctx.moveTo(A-radius*.32,B);ctx.lineTo(X-radius*.32,Y);ctx.stroke();
      }
    }
  }
  ctx.restore();
}
