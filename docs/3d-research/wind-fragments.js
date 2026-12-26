// Independent windborne solids. SI units, with illustrative areal masses
// (kg/m²), drag and wet response, not measured material coefficients.
// Length range, aspect ratio, areal mass, drag, flexibility, buoyancy, tint.
const fragmentTypes={
  grass:[.025,.104,.105,.058,1.1,.85,1,[.53,.70,.29]],
  leaf:[.021,.079,.42,.085,1.25,1,1,[.65,.73,.34]],
  twig:[.036,.115,.074,.76,.83,.04,1,[.49,.32,.18]],
  bark:[.016,.066,.35,.37,.95,.22,1,[.53,.30,.17]],
  seed:[.011,.042,.28,.042,1.35,.82,1,[.82,.69,.42]],
  fleck:[.004,.018,.52,.055,1.1,.4,1,[.48,.43,.34]],
  paper:[.026,.107,.63,.08,1.19,.6,1,[.88,.83,.69]],
  film:[.031,.14,.57,.024,1.35,1,1,[.7,.81,.9]],
  wrapper:[.025,.09,.52,.065,1.1,.63,1,[.92,.43,.18]],
  carton:[.025,.091,.67,.34,1.07,.12,1,[.73,.48,.25]],
  receipt:[.05,.146,.23,.066,1.24,.91,1,[.87,.88,.79]],
  can:[.082,.123,.54,2.1,.72,0,0,[.43,.58,.68]]
};
const fragmentPresets={
  forest:'grass leaf grass twig leaf bark seed fleck fleck'.split(' '),
  urban:'paper receipt film wrapper fleck carton paper film leaf can wrapper fleck'.split(' ')
};

function createFragmentDynamics({mulberry,amount=1,seed=19341,kinds=fragmentPresets.forest,
  shutter=1/60,obstacles=[],canopy=[],supply,source,capacity=96}){
  let bodies=[],stats={emitted:0,tree:0,wall:0,ground:0,water:0,drift:0,caught:0,released:0,absorbedKg:0,peakMassRatio:1};
  function spawn(kind,x,y,z,vx,vy,vz,id){
    const r=mulberry(id),[lo,hi,aspect,density,cd,flex,floats,tint]=fragmentTypes[kind];
    const length=lo+(hi-lo)*r()**1.75,width=length*aspect*(.8+.4*r());
    const area=length*width,mass=area*density*(.7+.65*r());
    const phase=r()*6.283;
    const retention=({paper:1.7,receipt:1.4,carton:1.25,bark:.42,twig:.21,film:.12,can:.015,
      wrapper:.16,grass:.5,leaf:.42,seed:.74,fleck:.65})[kind];
    const p={x,y,z,vx,vy,vz,kind,length,width,mass,dryMass:mass,retention,area,cd,flex,floats,
      cooldown:0,hold:null,
      phase,angle:phase,roll:r()*6.28,spin:(r()-.5)*(6+19*flex),
      color:tint.map(c=>c*(.63+.48*r())),age:0,mode:'air',life:6+r()*4};
    bodies.push(p);stats.emitted++;
    return p;
  }
  function contact(p,shape){
    let nx,nz,dist;
    if(shape.trunk){
      const {x,z,h,r}=shape;
      if(p.y>h)return;
      const u=p.y*.1,bend=u*u*(2.4-1.4*u);
      nx=p.x-x-.022*p.y-(shape.swayX||0)*bend;
      nz=p.z-z-.035*p.y-(shape.swayZ||0)*bend;
      const d=Math.hypot(nx,nz)||1e-6;
      dist=r*(1-.87*p.y/h)*(1+.4*Math.max(0,1-p.y/.22))+.35*p.width-d;
      if(dist<=0)return;
      nx/=d;nz/=d;
    }else{
      const {min:a,max:b}=shape;
      if(p.y<a[1]||p.y>b[1])return;
      const k=.35*p.width,ds=[p.x-a[0]+k,b[0]-p.x+k,p.z-a[2]+k,b[2]-p.z+k];
      dist=Math.min(...ds);
      if(dist<=0)return;
      const j=ds.indexOf(dist);nx=[-1,1,0,0][j];nz=[0,0,-1,1][j];
    }
    p.x+=nx*(dist+.001);p.z+=nz*(dist+.001);
    const vn=p.vx*nx+p.vz*nz;
    if(vn>=0)return;
    p.vx=(p.vx-1.25*vn*nx)*.74;p.vz=(p.vz-1.25*vn*nz)*.74;
    p.spin+=vn*2;
    stats[shape.trunk?'tree':'wall']++;
  }
  function hook(p){
    if(p.mode!=='air'||p.cooldown>0||!canopy.length)return false;
    // Segment capsules in world space. Store only stable indices in snapshots.
    for(let i=0;i<canopy.length;i++){
      const {a,b,radius}=canopy[i],r=radius+.38*p.length;
      if(p.y<Math.min(a[1],b[1])-r||p.y>Math.max(a[1],b[1])+r||
         p.x<Math.min(a[0],b[0])-r||p.x>Math.max(a[0],b[0])+r||
         p.z<Math.min(a[2],b[2])-r||p.z>Math.max(a[2],b[2])+r)continue;
      const dx=b[0]-a[0],dy=b[1]-a[1],dz=b[2]-a[2];
      const u=Math.max(0,Math.min(1,((p.x-a[0])*dx+(p.y-a[1])*dy+(p.z-a[2])*dz)/
        Math.max(1e-9,dx*dx+dy*dy+dz*dz)));
      const x=a[0]+u*dx,y=a[1]+u*dy,z=a[2]+u*dz;
      if(Math.hypot(p.x-x,p.y-y,p.z-z)>r)continue;
      // Heavy, fast pieces deflect rather than fastening to foliage.
      if(p.mass*Math.hypot(p.vx,p.vy,p.vz)>p.area*(2.4+1.3*p.flex)){
        p.vy-=.4;p.vx*=.78;p.vz*=.78;p.cooldown=.12;return false;
      }
      // A central snag requires more work to loosen than an edge catch.
      const engagement=1-Math.min(1,Math.hypot(p.x-x,p.y-y,p.z-z)/r);
      p.hold={i,u,strain:0,engagement};
      p.x=x;p.y=y;p.z=z;p.mode='caught';p.vx=p.vy=p.vz=0;
      stats.caught++;return true;
    }
    return false;
  }
  function attached(p,air,dt){
    const h=p.hold,{a,b}=canopy[h.i];
    const at=j=>a[j]+(b[j]-a[j])*h.u;
    p.vx=(at(0)-p.x)/dt;p.vy=(at(1)-p.y)/dt;p.vz=(at(2)-p.z)/dt;
    p.x=at(0);p.y=at(1);p.z=at(2);
    const relative=Math.hypot(air[0]-p.vx,air[1]-p.vy,air[2]-p.vz);

    p.spin*=Math.exp(-dt*6);
    p.roll+=dt*relative*.65;
    const drag=.6*p.cd*p.area*relative**2;
    const grip=p.area*(2.8+2.4*p.flex+1.2*Math.sin(p.phase))*(1+2*h.engagement);
    // Accumulate overload relative to the moving anchor. A lull lets the
    // branch relax. Bound the response to a single noisy velocity sample.
    const load=Math.hypot(drag,p.mass*9.81)/grip;
    const rate=Math.min(12,Math.max(0,load-.94))/(.84+.86*h.engagement+.4*p.flex);
    h.strain=h.strain*Math.exp(-dt*(load<1?2.8:.36))+dt*rate;
    if(h.strain>1){
      p.mode='air';p.hold=null;p.cooldown=.38;p.spin+=relative;
      stats.released++;return false;
    }
    return true;
  }
  function step(t,dt){
    if(source&&bodies.length<capacity&&amount>0&&kinds.length){
      const r=mulberry(Math.imul(Math.round(t/dt),7331)+seed);
      const src=source(t,r);
      if(src&&r()<dt*amount*src.rate){
        spawn(kinds[Math.floor(r()*kinds.length)],...src.pos,...src.velocity,Math.floor(r()*4294967296));
      }
    }
    if(!bodies.length)return;
    // Supply one wind and surface sample per body per wind update.
    const fields=supply(bodies,t);
    for(let i=0;i<bodies.length;i++){
      const p=bodies[i],{air,bed,depth,current}=fields[i];
      // External liquid flux in kg/m²/s, optional. Bounded absorption
      // affects gravity load and the drag/mass ratio, not just color.
      const capacityKg=p.dryMass*p.retention;
      const flux=Math.max(0,fields[i].waterFlux??0)+(p.mode==='water'?.35:0);
      const added=(capacityKg-(p.mass-p.dryMass))*
        -Math.expm1(-flux*dt*p.area*(.2+.68*p.flex)/capacityKg);
      p.mass+=added;stats.absorbedKg+=added;
      stats.peakMassRatio=Math.max(stats.peakMassRatio,p.mass/p.dryMass);
      p.cooldown-=dt;
      if(p.hold&&attached(p,air,dt)){p.age+=dt;continue;}
      const radius=p.kind==='can'?p.width*.5:.002;
      const floor=bed+radius,wet=depth>.002&&p.floats;
      const n=Math.max(2,Math.ceil(dt*Math.hypot(p.vx,p.vz)/.05)),h=dt/n;
      for(let j=0;j<n;j++){
        p.age+=h;
        if(p.mode==='water'&&wet){
          const f=1-Math.exp(-h*13);
          p.vx+=(current[0]-p.vx)*f;p.vz+=(current[1]-p.vz)*f;
          p.y=floor+depth;p.vy=0;p.spin*=Math.exp(-3*h);
          stats.drift+=h*Math.hypot(p.vx,p.vz);
        }else if(p.mode!=='air'&&p.y<=floor+.012&&!wet){
          p.mode='ground';p.y=floor;p.vy=0;
          const drag=Math.exp(-(p.kind==='can'?2.2:8)*h);
          p.vx*=drag;p.vz*=drag;p.spin*=drag;
        }else{
          const dx=air[0]-p.vx,dy=air[1]-p.vy,dz=air[2]-p.vz;
          const speed=Math.hypot(dx,dy,dz);
          const normal=Math.sin(p.roll)*(dy*Math.cos(p.angle)-dx*Math.sin(p.angle))+dz*Math.cos(p.roll);
          const facing=.26+.74*Math.abs(normal)/(speed+.001);
          const k=.6*p.cd*p.area*facing*speed*h/p.mass;
          const gain=k/(1+k);
          p.vx+=gain*dx;p.vz+=gain*dz;
          p.vy+=gain*(dy+.30*p.flex*normal)-9.81*h;
          p.spin+=h*(8*p.flex*normal-.85*p.spin);
          p.roll+=h*(p.spin*.58+speed*p.flex*2);
          p.mode='air';
        }
        p.angle+=h*p.spin;
        p.x+=p.vx*h;p.z+=p.vz*h;p.y+=p.vy*h;
        for(const obstacle of obstacles)contact(p,obstacle);
        if(hook(p))break;
        if(p.y<=floor+(wet?depth:0)){
          const mode=wet?'water':'ground';
          if(mode!==p.mode)stats[mode]++;
          p.y=floor+(wet?depth:0);
          if(mode==='ground'&&p.vy< -1.4&&p.flex<.3){
            p.vy*=-.24;p.vx*=.62;p.vz*=.62;p.spin*=-.62;
          }else{
            if(p.mode==='air'){p.vx*=.16;p.vz*=.16;p.spin*=.3;}
            p.mode=mode;p.vy=0;
          }
        }
      }
    }
    bodies=bodies.filter(p=>p.age<p.life&&Math.abs(p.x)<10&&p.z>.55&&p.z<26&&p.y<11.9);
  }
  return {step,spawn,get stats(){return {...stats,live:bodies.length};},
    snapshot:()=>structuredClone({bodies,stats}),
    restore(s){({bodies,stats}=structuredClone(s));},
    sample(t){return fragmentGeometry(bodies,shutter,t);}};
}

function fragmentGeometry(bodies,shutter,t){
  const data=[],counts=Object.fromEntries(Object.keys(fragmentTypes).map(k=>[k,0]));
  for(const p of bodies){
    const {kind,length:L,width:W,phase,flex}=p;
    counts[kind]++;
    const air=p.mode==='air'||p.mode==='caught',can=kind==='can',steps=air?14:1;
    const fade=Math.min(1,p.age*14,(p.life-p.age)*3,(p.z-.55)*2);
    const alpha=fade*(kind==='film'?.36:.9);
    for(let k=0;k<steps;k++){
      const dt=shutter*.72*((k+.5)/steps-.5);
      const a=p.angle+p.spin*dt,b=p.roll+p.spin*.58*dt;
      const c=Math.cos(a),s=Math.sin(a),u=Math.sin(b),v=Math.cos(b);
      const light=(.58+.42*p.dryMass/p.mass)*(air?.047:.026)*(.52+1.2*Math.abs(v*s));
      const emit=([l,w,d],tone=1)=>{
        l*=L;w*=W;d*=air||can?W:.002;
        const x=air?c*l-s*(w*v-d*u):c*l-s*w;
        const y=air?s*l+c*(w*v-d*u):d;
        const z=air?w*u+d*v:s*l+c*w;
        data.push(p.x+p.vx*dt+x,p.y+p.vy*dt+y,p.z+p.vz*dt+z,
          ...p.color.map(q=>light*q*tone),alpha/steps);
      };
      function tri(a,b,c,h){emit(a,h);emit(b,h);emit(c,h);}
      if(can){
        const ring=(x,i)=>[x,.5*Math.sin(i*Math.PI/4),.5*Math.cos(i*Math.PI/4)];
        for(let i=0;i<8;i++){
          const m=i===2?3.2:.8;
          tri(ring(-.5,i),ring(.5,i),ring(.5,i+1),m);
          tri(ring(-.5,i),ring(-.5,i+1),ring(.5,i+1),m);
          for(const end of [-.5,.5])tri([end,0,0],ring(end,i),ring(end,i+1),1.7);
        }
        continue;
      }
      const botanical=['leaf','grass','seed'].includes(kind);
      const sections=kind==='fleck'?2:5;
      function pair(i){
        const f=i/sections,l=f-.5;
        const half=botanical?.49*Math.pow(Math.max(.015,Math.sin(f*Math.PI)),kind==='grass'?.34:.71):.44;
        const fold=flex*Math.sin(phase+f*4+(air?p.age*9:0));
        const skew=.085*Math.sin(i*7.3+phase);
        const curl=kind==='grass'?.7:.27;
        return [[l,skew-half,curl*fold],[l+.05*skew,skew+half,curl*fold+.15*Math.sin(i+phase)]];
      }
      let left=pair(0);
      for(let i=1;i<=sections;i++){
        const right=pair(i);
        const ink=(kind==='receipt'&&i%2===0)?.51:(kind==='wrapper'&&i===3?2.6:1);
        tri(left[0],left[1],right[0],ink);
        tri(right[0],left[1],right[1],ink*.82);
        left=right;
      }
    }
  }
  return {data,counts};
}
if(typeof module!=='undefined')module.exports={createFragmentDynamics,fragmentTypes,fragmentPresets};
