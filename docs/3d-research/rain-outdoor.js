// Static outdoor paths in metres. Two pressure bands, illustrative
// reflection / transmission coefficients. No diffuse room tail.
function outdoorPaths(ear,sources,boxes,ground='soil',speed=343,air=[.001,.045]){
  const materials={soil:[.43,.14,0,0],stone:[.87,.73,.14,.025],
    wood:[.63,.38,.48,.16],foliage:[.22,.12,.86,.49],water:[.95,.9,0,0]};
  const mat=name=>materials[name]||materials.stone;
  const dist=(a,b)=>Math.hypot(...a.map((x,i)=>x-b[i]));
  function transmit(a,b,skip,blocked){
    const gain=[1,1];
    for(const box of boxes){
      if(box===skip)continue;
      let lo=.0001,hi=.9999;
      for(let k=0;k<3;k++){
        const d=b[k]-a[k];
        if(Math.abs(d)<1e-8){
          if(a[k]<box.min[k]||a[k]>box.max[k]){hi=-1;break;}
        }else{
          const x=(box.min[k]-a[k])/d,y=(box.max[k]-a[k])/d;
          lo=Math.max(lo,Math.min(x,y));hi=Math.min(hi,Math.max(x,y));
        }
      }
      if(lo<hi&&blocked)blocked.push(box);
      if(lo<hi)for(let k=0;k<2;k++)gain[k]*=mat(box.material)[2+k];
    }
    return gain;
  }
  return sources.map(src=>{
    const paths=[];
    function path(point,material,box,scale){
      const d=dist(src,point)+(material?dist(point,ear):0);
      const a=transmit(src,point,box),b=material?transmit(point,ear,box):[1,1];
      const gain=a.map((v,k)=>v*b[k]*scale*(material?mat(material)[k]:1)*
        10**(-air[k]*d/20)/Math.max(1,d));
      paths.push({delay:d/speed,gain,echo:!!material,
        pan:material?(ear[0]-point[0])/Math.max(.1,dist(ear,point)):0});
    }
    path(ear,null,null,1);
    if(ground&&ear[1]>0&&src[1]>0){
      const t=src[1]/(src[1]+ear[1]);
      const p=src.map((x,i)=>x+t*(ear[i]-x));p[1]=0;
      path(p,ground,null,1);
    }
    // One rough scattering patch per visible box. Clamp to a shared
    // outward face so the bounce never traverses the reflector itself.
    for(const box of boxes){
      const p=box.min.map((x,k)=>Math.max(x,Math.min(box.max[k],(src[k]+ear[k])*.5)));
      let face=-1;
      for(const k of [0,2,1]){
        if(Math.max(src[k],ear[k])<box.min[k]){face=k;p[k]=box.min[k];break;}
        if(Math.min(src[k],ear[k])>box.max[k]){face=k;p[k]=box.max[k];break;}
      }
      if(face<0)continue;
      const area=box.max.reduce((v,x,k)=>k===face?v:v*(x-box.min[k]),1);
      path(p,box.material||'stone',box,Math.min(.75,.24*Math.sqrt(area)));
    }
    const extra=[],blocked=[];
    transmit(src,ear,null,blocked);
    const direct=dist(src,ear);
    function route(points,kind,factors){
      let prev=src,d=0;
      const g=factors.slice();
      for(const end of [...points,ear]){
        const tr=transmit(prev,end,null);
        d+=dist(prev,end);prev=end;
        for(let k=0;k<2;k++)g[k]*=tr[k];
      }
      const last=points[points.length-1];
      const gain=g.map((v,k)=>{
        // Smooth two-band edge loss from excess length in wavelengths.
        const loss=kind==='edge'?1/Math.sqrt(1+32*Math.max(0,d-direct)*[220,3500][k]/speed):1;
        return v*loss*10**(-air[k]*d/20)/Math.max(1,d);
      });
      extra.push({echo:true,kind,delay:d/speed,gain,
        pan:(ear[0]-last[0])/Math.max(.1,dist(ear,last))});
    }
    for(const box of blocked){
      const axis=[0,1,2].filter(k=>Math.min(src[k],ear[k])<box.min[k]&&Math.max(src[k],ear[k])>box.max[k])
        .sort((a,b)=>Math.abs(src[b]-ear[b])-Math.abs(src[a]-ear[a]))[0];
      if(axis===undefined)continue;
      for(const side of [0,1,2])if(side!==axis)for(const sign of [-1,1]){
        if(ground&&side===1&&sign<0&&box.min[1]<=0)continue;
        const edge=sign<0?box.min[side]-.001:box.max[side]+.001;
        const ends=[box.min[axis]-.001,box.max[axis]+.001];
        if(src[axis]>ear[axis])ends.reverse();
        const pts=ends.map(x=>src.map((v,k)=>k===side?edge:v+(ear[k]-v)*(x-src[axis])/(ear[axis]-src[axis])));
        route(pts,'edge',[.54,.42]);
      }
    }
    // Two diffuse bounces on mutually visible patches, including the ground.
    const patches=[];
    for(const box of boxes){
      const center=box.min.map((v,k)=>(v+box.max[k])*.5);
      for(const k of [0,2,1])for(const sign of [-1,1]){
        const p=center.slice();p[k]=sign<0?box.min[k]-.001:box.max[k]+.001;
        const faces=q=>sign*(q[k]-p[k])>0;
        if(!faces(src)&&!faces(ear))continue;
        const area=box.max.reduce((v,x,i)=>k===i?v:v*(x-box.min[i]),1);
        patches.push({p,faces,box,g:mat(box.material).map(v=>v*Math.min(.87,.39*Math.sqrt(area)))});
      }
    }
    patches.sort((a,b)=>dist(src,a.p)+dist(ear,a.p)-dist(src,b.p)-dist(ear,b.p));
    for(const a of patches.slice(0,16)){
      if(!a.faces(src))continue;
      if(ground&&a.p[1]>0){
        const q=ear.map((x,k)=>x+(a.p[k]-x)*ear[1]/(ear[1]+a.p[1]));q[1]=0;
        if(a.faces(q))route([a.p,q],'double',a.g.slice(0,2).map((v,k)=>v*mat(ground)[k]));
      }
      for(const b of patches.slice(0,16)){
        if(a.box===b.box||!a.faces(b.p)||!b.faces(a.p)||!b.faces(ear))continue;
        route([a.p,b.p],'double',a.g.slice(0,2).map((v,k)=>v*b.g[k]));
      }
    }
    // Expand visible face pairs to order three and four. Keep this budget
    // separate so the original path set stays identical during A/B tests.
    const higher=[],faces=patches.slice(0,12);
    function extend(chain,g){
      const last=chain[chain.length-1];
      if(chain.length>=3&&last.faces(ear)){
        route(chain.map(a=>a.p),'order'+chain.length,g);
        higher.push(extra.pop());
      }
      if(chain.length===4)return;
      for(const b of faces)if(last.box!==b.box&&last.faces(b.p)&&b.faces(last.p))
        extend([...chain,b],g.map((v,k)=>v*b.g[k]));
    }
    for(const a of faces)if(a.faces(src))extend([a],a.g.slice(0,2));
    const strongest=list=>list.sort((a,b)=>b.gain[0]-a.gain[0]).slice(0,12);
    const result=[paths[0],...strongest(paths.slice(1)),...strongest(extra)];
    const edges=result.filter(p=>p.kind==='edge');
    if(edges.length){
      const ratio=waveTransmission(src,ear,boxes,speed);
      const volume=waveTransmission3D(src,ear,boxes,speed);
      if(ratio!==null){
        const norm=Math.hypot(...edges.map(p=>p.gain[0]));
        for(const p of edges)p.wave=p.gain[0]*ratio*10**(-air[0]*direct/20)/(Math.max(1,direct)*Math.max(norm,.000001));
        if(volume!==null)for(const p of edges)
          p.volume=p.gain[0]*volume*10**(-air[0]*direct/20)/(Math.max(1,direct)*Math.max(norm,.000001));
        result[0].wave=0;
      }
    }
    return result.concat(strongest(higher.filter(p=>p.kind==='order3')).slice(0,8),
      strongest(higher.filter(p=>p.kind==='order4')).slice(0,4));
  });
}

function weatherPaths(){
  const boxes=window.rainAcousticBoxes||window.rainSceneGeometry||
    (sceneMeshes||[]).map(mesh=>{
      // Give open panels a small acoustic thickness without changing wind geometry.
      const min=[Infinity,Infinity,Infinity],max=min.map(()=>-Infinity);
      mesh.positions.forEach((x,i)=>{
        const k=i%3,v=x+(mesh.translation?.[k]||0);
        min[k]=Math.min(min[k],v);max[k]=Math.max(max[k],v);
      });
      for(let k=0;k<3;k++)if(max[k]-min[k]<.01){min[k]-=.005;max[k]+=.005;}
      return {min,max,material:mesh.acousticMaterial};
    });
  const geometry=boxes.slice();
  if(trees)for(const [x,z,h,r] of pineRoots)
    geometry.push({min:[x-r,0,z-r],max:[x+r,h,z+r],material:'wood'});
  const sources=window.rainAudioSources||[[3,.6,4],[-3,.6,4],[6.2,4,8],[-4.25,4,8]];
  return outdoorPaths(eye,sources,geometry,window.rainGroundMaterial??(naturalSoil?'soil':'stone'));
}

class OutdoorMix{
  constructor(rate,paths){
    this.k=1-Math.exp(-2*Math.PI*950/rate);
    this.sources=paths.map((list,i)=>{
      const taps=list.map(p=>({...p,n:Math.round(p.delay*rate)}));
      const size=1+Math.max(...taps.map(p=>p.n));
      return {taps,lo:new Float32Array(size),hi:new Float32Array(size),bass:new Float32Array(size),slow:0,pos:0,lp:0,
        level:i<2?5:9};
    });
    this.mix=1;this.detail=1;this.advanced=1;this.volume=1;
  }
  process(inputs,on,out,detail=true,advanced=true,volume=true){
    this.volume+=((volume?1:0)-this.volume)*.002;
    this.advanced+=((advanced?1:0)-this.advanced)*.002;
    this.detail+=((detail?1:0)-this.detail)*.002;
    this.mix+=((on?1:0)-this.mix)*.002;
    let l=0,r=0;
    for(let i=0;i<4;i++){
      const s=this.sources[i],x=inputs[i]*s.level;
      s.lp+=this.k*(x-s.lp);s.lo[s.pos]=s.lp;s.hi[s.pos]=x-s.lp;
      s.slow+=(x-s.slow)*.034;s.bass[s.pos]=s.slow;
      for(const p of s.taps){
        let j=s.pos-p.n;if(j<0)j+=s.lo.length;
        const blend=this.advanced*this.detail*this.mix;
        let v=s.lo[j]*p.gain[0]+s.hi[j]*p.gain[1];
        if(p.wave!==undefined)v+=blend*s.bass[j]*(p.wave+this.volume*((p.volume??p.wave)-p.wave)-p.gain[0]);
        if(p.kind)v*=this.detail;
        if(p.kind==='order3'||p.kind==='order4')v*=this.advanced;
        if(p.echo){
          l+=v*this.mix*.58*(1+p.pan);r+=v*this.mix*.58*(1-p.pan);
        }else if(i%2)r+=v;else l+=v;
      }
      if(++s.pos===s.lo.length)s.pos=0;
    }
    out[0]=l;out[1]=r;
  }
}
// Relative low-band transmission from a horizontal acoustic slice.
// Leapfrog pressure update, rigid obstacles, absorbing perimeter.
function waveTransmission(src,ear,boxes,c){
  const distance=Math.hypot(src[0]-ear[0],src[2]-ear[2]);
  const h=Math.max(.16,distance/100),dt=.65*h/c;
  const nx=Math.ceil(Math.abs(src[0]-ear[0])/h)+60,nz=Math.ceil(Math.abs(src[2]-ear[2])/h)+60;
  const x0=Math.min(src[0],ear[0])-30*h,z0=Math.min(src[2],ear[2])-30*h;
  const index=p=>Math.round((p[0]-x0)/h)+nx*Math.round((p[2]-z0)/h);
  const s=index(src),r=index(ear),y=(src[1]+ear[1])*.5;
  const mask=new Uint8Array(nx*nz),damping=new Float32Array(nx*nz);
  for(let z=1;z<nz-1;z++)for(let x=1;x<nx-1;x++){
    const i=z*nx+x;
    damping[i]=Math.exp(-.22*Math.max(0,1-Math.min(x,z,nx-1-x,nz-1-z)/20)**2);
    mask[i]=boxes.some(b=>y>=b.min[1]&&y<=b.max[1]&&x0+x*h>=b.min[0]-h*.5&&x0+x*h<=b.max[0]+h*.5&&z0+z*h>=b.min[2]-h*.5&&z0+z*h<=b.max[2]+h*.5);
  }
  if(mask[s]||mask[r]||distance<2*h)return null;
  function energy(solid){
    let prev=new Float32Array(nx*nz),now=prev.slice(),sum=0;
    const freq=Math.min(205,c/(10*h));
    for(let t=0;t*dt<distance/c+4/freq;t++){
      for(let z=1;z<nz-1;z++)for(let i=z*nx+1;i<(z+1)*nx-1;i++){
        if(solid&&mask[i])continue;
        const p=now[i];
        const lap=(solid&&mask[i-1]?p:now[i-1])+(solid&&mask[i+1]?p:now[i+1])+
          (solid&&mask[i-nx]?p:now[i-nx])+(solid&&mask[i+nx]?p:now[i+nx])-4*p;
        prev[i]=(2*p-prev[i]+.4225*lap)*damping[i];
      }
      const a=(Math.PI*(t*dt*freq-1.4))**2;
      prev[s]+=(1-2*a)*Math.exp(-a);
      sum+=prev[r]*prev[r];[prev,now]=[now,prev];
    }
    return sum;
  }
  return Math.min(1.3,Math.sqrt(energy(true)/Math.max(1e-12,energy(false))));
}

// 3D pressure impulse, six neighbours, rigid voxel faces. Free-field
// normalization excludes ground reflection (handled by the path mixer).
function waveTransmission3D(src,ear,boxes,c=343){
  const d=Math.hypot(...src.map((v,k)=>v-ear[k]));
  const h=Math.max(.19,d/62),dt=.55*h/c,freq=Math.min(205,c/(8*h));
  const origin=src.map((x,k)=>Math.min(x,ear[k])-22*h);
  const [nx,ny,nz]=src.map((x,k)=>Math.ceil(Math.abs(x-ear[k])/h)+45);
  const plane=nx*ny,n=plane*nz;
  const index=p=>p.reduce((v,x,k)=>v+Math.round((x-origin[k])/h)*[1,nx,plane][k],0);
  const s=index(src),r=index(ear),solid=new Uint8Array(n),atten=new Float32Array(n);
  for(const b of boxes){
    const lo=b.min.map((x,k)=>Math.max(1,Math.round((x-origin[k])/h)));
    if(b.min[1]<=0)lo[1]=1; // No passage under grounded obstacles.
    const hi=b.max.map((x,k)=>Math.min([nx,ny,nz][k]-2,Math.round((x-origin[k])/h)));
    if(lo[0]>hi[0])continue;
    for(let z=lo[2];z<=hi[2];z++)for(let y=lo[1];y<=hi[1];y++){
      const row=z*plane+y*nx;
      solid.fill(1,row+lo[0],row+hi[0]+1);
    }
  }
  if(solid[s]||solid[r]||d<2*h)return null;
  for(let z=1;z<nz-1;z++)for(let y=1;y<ny-1;y++)for(let x=1;x<nx-1;x++){
    const border=Math.min(x,y,z,nx-1-x,ny-1-y,nz-1-z);
    atten[x+y*nx+z*plane]=Math.exp(-.25*Math.max(0,1-border/15)**2);
  }
  function energy(mask){
    let old=new Float32Array(n),p=old.slice(),sum=0;
    for(let t=0;t*dt<d/c+4/freq;t++){
      for(let z=1;z<nz-1;z++)for(let y=1;y<ny-1;y++){
        const end=z*plane+y*nx+nx-1;
        for(let i=end-nx+2;i<end;i++){
          if(mask[i])continue;
          const v=p[i];
          const lap=(mask[i-1]?v:p[i-1])+(mask[i+1]?v:p[i+1])+
            (mask[i-nx]?v:p[i-nx])+(mask[i+nx]?v:p[i+nx])+
            (mask[i-plane]?v:p[i-plane])+(mask[i+plane]?v:p[i+plane])-6*v;
          old[i]=(2*v-old[i]+.3025*lap)*atten[i];
        }
      }
      const a=(Math.PI*(t*dt*freq-1.4))**2;
      old[s]+=(1-2*a)*Math.exp(-a);sum+=old[r]*old[r];[old,p]=[p,old];
    }
    return sum;
  }
  return Math.min(1.3,Math.sqrt(energy(solid)/Math.max(1e-12,energy(new Uint8Array(n)))));
}
