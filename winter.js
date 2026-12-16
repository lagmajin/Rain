'use strict';

// Bottommost intersection in object coordinates. Vertical sides and
// excessively steep edges don't carry pendant ice.
function lowerLip(points,u,w,h){
  let y=-Infinity,slope=0;
  for(let i=0;i<points.length;i++){
    const [x1,y1]=points[i],[x2,y2]=points[(i+1)%points.length];
    if(u<Math.min(x1,x2)||u>=Math.max(x1,x2))continue;
    const m=(y2-y1)/(x2-x1),v=y1+m*(u-x1);
    if(v>y){y=v;slope=m*h/w}
  }
  return Number.isFinite(y)&&Math.abs(slope)<.96?y:null;
}

function icicleTip(shape,anchor,time,w,h){
  const {u,v,cx,cy,length,bend}=anchor;
  const pose=maskPose(shape.keys,time);
  const pixels=h*1.16/Math.max(1.1,shape.depth);
  const growth=.31+.69*(1-Math.exp(-Math.max(0,time)/6));
  const m=length*growth;
  const [x,y]=projectPoint(u+bend*m*pixels/w,v+m*pixels/h,cx,cy,pose,w,h);
  return {x,y,pixels:pixels*pose[3]};
}

function pendantIce(ctx,shape,t,gain,center,wind){
  if(!gain)return;
  const {width:w,height:h}=ctx.canvas;
  const [cx,cy]=maskCenter(shape.points);
  const left=Math.min(...shape.points.map(p=>p[0])),span=2*(cx-left);
  const pose=maskPose(shape.keys,t);
  const count=Math.ceil(span*92);
  ctx.save();
  for(let i=0;i<count;i++){
    const [a,b,c,d,e,f]=cloud[(i*77+89)%cloud.length];
    const u=left+span*wrap((i+a*.72)/count+center-.5);
    const v=lowerLip(shape.points,u,w,h);
    if(v===null)continue;
    const anchor={u,v,cx,cy,length:.04+.22*b**3,bend:(d-.5)*.16};
    const [x,y]=projectPoint(u,v,cx,cy,pose,w,h);
    const tip=icicleTip(shape,anchor,t,w,h);
    const radius=tip.pixels*(.003+.009*c);
    const length=Math.hypot(tip.x-x,tip.y-y);
    ctx.save();ctx.translate(x,y);ctx.rotate(Math.atan2(x-tip.x,tip.y-y));
    const glass=ctx.createLinearGradient(-radius,0,radius,0);
    ['#507192ad','#d8f0ffd8','#6693ab50','#bddae58c','#f1fcffe8'].forEach((color,k)=>glass.addColorStop(k/4,color));
    ctx.fillStyle=glass;ctx.globalAlpha=gain;
    ctx.beginPath();ctx.moveTo(-radius,-radius*.3);
    ctx.quadraticCurveTo(-radius*.84,length*.4,0,length);
    ctx.quadraticCurveTo(radius*.76,length*.46,radius,-radius*.3);ctx.fill();
    ctx.strokeStyle='#effaff';ctx.lineWidth=.75*h/720;ctx.globalAlpha=gain*.6;
    ctx.beginPath();ctx.moveTo(-.83*radius,0);ctx.lineTo(0,length);ctx.stroke();
    ctx.restore();
    const frequency=.46+.43*e;
    const phase=wrap(t*frequency+f);
    const age=phase/frequency;
    const r=tip.pixels*.0038;
    ctx.fillStyle='#ddf5ff';
    if(phase>.55){
      ctx.globalAlpha=gain*.86;
      ctx.beginPath();ctx.ellipse(tip.x,tip.y+r*.6,r*(phase-.55)*2,r*(phase-.55)*3,0,0,Math.PI*2);ctx.fill();
    }
    if(age>.63||t<age||inInterval(shape.hidden,t-age))continue;
    const birth=icicleTip(shape,anchor,t-age,w,h),last=icicleTip(shape,anchor,t-age-.025,w,h);
    const tau=.61,drift=tau*(1-Math.exp(-age/tau));
    const dx=(birth.x-last.x)*drift/.025+wind*.036*birth.pixels*(age-drift);
    const dy=(birth.y-last.y)*drift/.025+9.81*birth.pixels*tau*(age-drift);
    ctx.globalAlpha=gain*.84*Math.min(1,(.63-age)*10);
    ctx.beginPath();ctx.ellipse(birth.x+dx,birth.y+dy+r,r*.8,r*1.3,0,0,Math.PI*2);ctx.fill();
  }
  ctx.restore();
}

// A growth front advances along the parent before it can reach a side arm.
// Branch topology is independent of time, even when seeking backwards.
function frostBranches(age,length,seed,line){
  const front=Math.min(length,Math.max(0,age));
  if(!front)return;
  // A tapering spine with finer side branches and twigs at the growing edge.
  for(let s=0;s<4;s++){
    const a=front*s/4,b=front*(s+1)/4;
    if(b<=a)break;
    line(0,a,0,b,[1.35,1.05,.8,.58][s]);
  }
  const branches=26;
  for(let j=1;j<=branches;j++){
    const root=length*j/(branches+1);
    if(root>front)break;
    for(const sign of [-1,1]){
      const [a,b,c]=cloud[(seed*197+j*43+sign+1)%cloud.length];
      const limit=(length-root)*(.12+.34*a);
      const side=Math.min(limit,Math.max(0,(age-root-1.1*b)*.78));
      if(!side)continue;
      const dx=sign*(.72+.22*a),dy=.48+.14*c;
      line(0,root,dx*side,root+dy*side,.76);
      const twigs=Math.max(2,Math.round(3+b*4));
      for(let k=1;k<=twigs;k++){
        const from=k*side/(twigs+1);
        if(from>=side)break;
        const arm=Math.min((limit-from)*(.12+.3*c),side-from)*(.55+.65*b);
        line(dx*from,root+dy*from,dx*from,root+dy*from+arm,.5);
        if(b>.4)line(dx*from,root+dy*from,dx*(from+arm*.9),root+dy*from-arm*.35,.4);
      }
    }
  }
}

function frostLayer(p,w,t,gain,center){
  const span=55+160*(1-Math.exp(-t/7));
  const mist=p.createLinearGradient(0,0,0,720);
  const edge=span/720;
  mist.addColorStop(0,'#d7edf7a0');mist.addColorStop(edge,'#d7edf700');
  mist.addColorStop(1-edge,'#d7edf700');mist.addColorStop(1,'#d7edf7b0');
  p.globalAlpha=gain*.65;p.fillStyle=mist;p.fillRect(0,0,w,720);
  p.globalCompositeOperation='screen';
  // Batch the fine strokes by width; tens of thousands of individual
  // strokes make timeline scrubbing disproportionately expensive.
  const paths=[new Path2D(),new Path2D(),new Path2D(),new Path2D()];
  for(let i=0;i<138;i++){
    const [a,b,c,d,e,f]=cloud[i];
    const x=wrap(a+center-.5)*w,y=c>.5?720:0;
    const angle=(c>.5?Math.PI:0)+(d-.5)*1.94;
    const cs=Math.cos(angle),sn=Math.sin(angle);
    const length=38+221*b**2;
    const reach=length*(1-Math.exp(-Math.max(0,t+1.1-f*3.6)*(.18+.35*e)));
    frostBranches(reach,length,i,(u,v,r,s,width)=>{
      const path=paths[width>1.15?3:width>.72?2:width>.52?1:0];
      path.moveTo(x+u*cs-v*sn,y+u*sn+v*cs);
      path.lineTo(x+r*cs-s*sn,y+r*sn+s*cs);
    });
  }
  p.strokeStyle='#e4f8ff';p.lineJoin='round';p.lineCap='round';
  // Soft icy glow under finer, brighter crystal lines.
  [2.5,1].forEach((scale,pass)=>paths.forEach((path,i)=>{
    p.globalAlpha=gain*(pass?.42+.085*i:.085);
    p.lineWidth=[.42,.62,.88,1.25][i]*scale;p.stroke(path);
  }));
}

// A shallow sliding slab on a constant slope. Basal friction opposes
// gravity, quadratic drag caps its speed. Distance in metres.
function avalancheMotion(age,degrees,friction){
  const angle=degrees*Math.PI/180;
  const drive=9.81*(Math.sin(angle)-friction*Math.cos(angle));
  if(drive<=0||age<=0)return {distance:0,speed:0};
  const length=105;
  const q=age*Math.sqrt(drive/length);
  return {distance:length*Math.log(Math.cosh(q)),speed:Math.sqrt(drive*length)*Math.tanh(q)};
}

function powderTile(seed){
  const tile=document.createElement('canvas');
  const size=tile.width=tile.height=144;
  const pen=tile.getContext('2d'),img=pen.createImageData(size,size);
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){
    const u=x/size,v=y/size;
    const f=cloudField(u*.62,v,seed);
    const r=Math.hypot(u-.5,v-.5)*2;
    const density=Math.min(1,Math.max(0,(.57+.57*f-r)*2.55));
    const c=194+77*f-40*v;
    const k=(y*size+x)*4;
    img.data.set([c-13,c+1,c+13,255*density*(1-r*.63)],k);
  }
  pen.putImageData(img,0,0);
  return tile;
}
let powder;
function avalancheLayer(p,t,x,gain,wind,degrees,start){
  powder??=[powderTile(731),powderTile(112),powderTile(592)];
  const clock=8*wrap(t/8),fade=Math.min(1,(8-clock)*1.35);
  const source=start*7.2;
  for(let i=0;i<480;i++){
    const [a,b,c,d,e,f]=cloud[(i*19)%cloud.length];
    // Material at the fracture line releases first. Later releases
    // produce a thin, ragged tail rather than an expanding white disc.
    const lane=Math.sin(a*12.6)+.48*Math.sin(a*23.2);
    const age=clock-3.6*b*b-.46*Math.abs(a-.5)-.28*lane;
    if(age<=0)continue;
    const delay=Math.min(age,1.8*d*d);
    const front=avalancheMotion(age,degrees,.31+.12*c);
    const release=avalancheMotion(age-delay,degrees,.31+.12*c);
    const across=(a-.5)*(145+front.distance*4.5)+lane*front.distance*.32;
    const along=front.distance*7.2;
    const x0=x+across+.31*along+14*Math.sin(.015*along+a*3);
    const y0=source+along+24*Math.abs(a-.5)+26*Math.sin(a*9+e);
    const opacity=gain*fade*Math.min(1,age*1.8,clock*2.6);
    const r=(7+front.speed*1.49)*(.51+.81*e);
    p.globalAlpha=opacity*.58;
    p.drawImage(powder[i%3],x0-r,y0-r,2*r,2*r);
    if(front.speed<1)continue;
    // Suspended snow decelerates with a short time constant and is
    // advected by the same horizontal air current as the precipitation.
    const tau=.42+.28*f;
    const inertia=-tau*Math.expm1(-delay/tau);
    const track=7.2*(release.distance+release.speed*inertia);
    const spread=(a-.5)*(145+.63*track)+track*lane*.045;
    const px=x+spread+.31*track+wind*.036*7.2*(delay-inertia)+13*Math.sin(age+e*6);
    const py=source+track-26*delay+30*(c-.5)+20*Math.sin(a*9+e);
    const radius=r*(1.15+delay*1.43);
    p.globalAlpha=opacity*.27*Math.min(1,release.speed*.17)*Math.exp(-delay*.76);
    p.drawImage(powder[(i+1)%3],px-radius,py-radius,2*radius,2*radius);
  }
}
