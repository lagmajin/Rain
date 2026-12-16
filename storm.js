'use strict';

// Local, seeded noise. Horizontal wrapping allows a seamless pan. Do not
// consume the editor's random stream; the first seek may be any frame.
function cloudNoise(x,y,count,seed){
  const hash=(i,j)=>{
    let z=Math.imul(((i%count)+count)%count,1597334677)^Math.imul(j,3812015801)^seed;
    z=Math.imul(z^(z>>>16),2246822507);
    return ((z^(z>>>13))>>>0)/4294967296;
  };
  const i=Math.floor(x),j=Math.floor(y);
  let a=x-i,b=y-j;
  a=a*a*(3-2*a);b=b*b*(3-2*b);
  return (1-b)*((1-a)*hash(i,j)+a*hash(i+1,j))+b*((1-a)*hash(i,j+1)+a*hash(i+1,j+1));
}
function cloudField(u,v,seed){
  const warp=cloudNoise(u*4,v*3,4,seed+198)-.5;
  let sum=0,weight=.5;
  for(let n=4;n<=256;n*=2){
    sum+=weight*cloudNoise((u+warp*.068)*n,(v+warp*.19)*n*.42,n,seed+n);
    weight*=.56;
  }
  return sum;
}
function makeCloudBank(seed){
  const tile=document.createElement('canvas');
  const w=tile.width=1024,h=tile.height=384;
  const ctx=tile.getContext('2d'),img=ctx.createImageData(w,h);
  const field=new Float32Array(w*h),detail=new Float32Array(w*h);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const u=x/w,v=y/h;
    field[y*w+x]=cloudField(u,v,seed);
    detail[y*w+x]=cloudField(u*2.3,v*2.1,seed+91);
  }
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const index=y*w+x,n=field[index],d=detail[index],v=y/h;
    const optical=Math.min(1,Math.max(0,(n+.34-v)*4.2));
    // Light from the upper left rakes across the billows so dense cells get
    // a bright crown and a dark underside instead of a flat noise sheet.
    const gx=field[y*w+(x+3)%w]-field[y*w+(x-3+w)%w];
    const gy=field[Math.min(h-1,y+3)*w+x]-field[Math.max(0,y-3)*w+x];
    const lit=Math.max(0,Math.min(1,.5+.5*(gx*.9-gy*.7)*8));
    const billow=Math.pow(Math.max(0,optical),.72);
    const shade=Math.max(10,Math.min(196,28+94*billow+42*(n-.5)+46*lit+16*(1-v)));
    const edge=.74+.26*Math.max(0,Math.min(1,(d-.25)*1.8));
    img.data[index*4]=shade*(.73+.10*lit);
    img.data[index*4+1]=shade*(.82+.07*lit);
    img.data[index*4+2]=shade*1.05+13;
    img.data[index*4+3]=255*Math.pow(optical,.86)*(3-2*optical)*edge*Math.min(1,(1-v)*8);
  }
  ctx.putImageData(img,0,0);
  return tile;
}
function stormEvent(t,center){
  const event=Math.floor(t/5);
  const age=t-5*event-1.65-.65*Math.sin(event*4.72);
  const fraction=Math.min(.94,Math.max(.06,center+.14*Math.sin(event*15)));
  const light=age<0||age>1.4?0:Math.exp(-age*4);
  return {event,age,fraction,light};
}
let banks,cloudFlash;
function stormSky(ctx,w,t,gain,center,wind,bolt){
  banks??=[makeCloudBank(9312),makeCloudBank(6004),makeCloudBank(4471)];
  const layers=[
    [1280,470,-46,.55,1.0,.6],
    [1060,400,-30,.72,1.55,.9],
    [820,320,-18,.86,2.1,1.2]
  ];
  const views=[];
  for(let i=0;i<layers.length;i++){
    const [width,height,top,alpha,speed,sway]=layers[i];
    const offset=wrap(center-.5+t*(wind*.00024-.002)*speed)*width;
    const y=top+sway*9*Math.sin(t*.49+i*1.3);
    views.push([width,height,offset,y]);
    ctx.globalAlpha=gain*alpha;
    for(let x=offset-width;x<w;x+=width)
      ctx.drawImage(banks[i],x,y,width+.5,height);
  }
  // A faint dark base under the cloud deck grounds the storm in the sky.
  ctx.globalCompositeOperation='source-over';
  const base=ctx.createLinearGradient(0,0,0,340);
  base.addColorStop(0,'rgba(16,24,40,0)');base.addColorStop(.62,'rgba(16,24,40,.16)');base.addColorStop(1,'rgba(16,24,40,0)');
  ctx.globalAlpha=gain*.7;ctx.fillStyle=base;ctx.fillRect(0,0,w,340);
  const {light,fraction,age}=stormEvent(t,center);
  const flicker=1+.3*Math.exp(-age*9)*Math.sin(age*140);
  const precursor=age<0&&age>-.48?Math.sin((age+.48)*3.272):0;
  const glow=bolt?Math.max(light*flicker,.22*precursor):.24*Math.pow(.5+.5*Math.cos(t*1.48),4);
  if(!glow)return;
  const x=fraction*w;
  // A cloud-to-cloud flash lights the cloud texture near the channel instead
  // of only adding a smooth glow.
  if(bolt&&light>0){
    cloudFlash??=document.createElement('canvas');
    const fw=Math.round(w),fh=470;
    if(cloudFlash.width!==fw||cloudFlash.height!==fh){cloudFlash.width=fw;cloudFlash.height=fh;}
    const f=cloudFlash.getContext('2d');
    f.globalCompositeOperation='source-over';f.clearRect(0,0,fw,fh);
    for(let i=0;i<views.length;i++){
      const [width,height,offset,y]=views[i];
      f.globalAlpha=layers[i][3];
      for(let j=offset-width;j<w;j+=width)
        f.drawImage(banks[i],j,y,width+.5,height);
    }
    f.globalCompositeOperation='source-atop';
    const m=f.createRadialGradient(x,78,0,x,78,Math.max(240,w*.5));
    m.addColorStop(0,'rgba(238,244,255,.86)');
    m.addColorStop(.45,'rgba(182,200,255,.52)');
    m.addColorStop(1,'rgba(120,140,220,0)');
    f.globalAlpha=1;f.fillStyle=m;f.fillRect(0,0,fw,fh);
    f.globalCompositeOperation='source-over';
    ctx.globalCompositeOperation='screen';
    ctx.globalAlpha=Math.min(1,light*flicker*gain*.85);
    ctx.drawImage(cloudFlash,0,0);
  }
  ctx.globalCompositeOperation='screen';
  const g=ctx.createRadialGradient(x,92,0,x,92,330);
  g.addColorStop(0,'#eae9ff');g.addColorStop(.46,'#8c92cf99');g.addColorStop(1,'#4c527900');
  ctx.globalAlpha=glow*gain;ctx.fillStyle=g;ctx.fillRect(0,0,w,330);
}

// Wrap the cloud noise around a logarithmic spiral. Cache two optically
// distinct strata so the eyewall rotates faster than the outer rain bands.
function spiralBank(inner){
  const tile=document.createElement('canvas');
  const n=tile.width=tile.height=inner?512:1024;
  const pen=tile.getContext('2d'),image=pen.createImageData(n,n);
  const field=new Float32Array(n*n);
  for(let y=0;y<n;y++)for(let x=0;x<n;x++){
    const u=(x+.5)*2/n-1,v=(y+.5)*2/n-1,r=Math.hypot(u,v);
    if(r>1||r<.046)continue;
    const theta=Math.atan2(v,u)/(Math.PI*2);
    const twist=theta+Math.log(r)*.42;
    field[y*n+x]=cloudField(twist,r*2.2,inner?44:716);
  }
  for(let y=0;y<n;y++)for(let x=0;x<n;x++){
    const u=(x+.5)*2/n-1,v=(y+.5)*2/n-1,r=Math.hypot(u,v);
    if(r>1||r<.046)continue;
    const idx=y*n+x,detail=field[idx];
    const theta=Math.atan2(v,u)/(Math.PI*2);
    const twist=theta+Math.log(r)*.42;
    const dx=field[y*n+(x+2)%n]-field[y*n+(x-2+n)%n];
    const dy=field[Math.min(n-1,y+2)*n+x]-field[Math.max(0,y-2)*n+x];
    const lit=Math.max(0,Math.min(1,.5+.5*(dx*.8-dy*.6)*10));
    const filament=.5+.5*Math.cos((3*twist+detail*.37)*2*Math.PI);
    const wall=inner?Math.exp(-((r-.24)**2)/.012):0;
    const optical=Math.max(0,Math.min(1,(detail-.42)*2.05+filament*.56+wall*.46));
    const fade=Math.min(1,(1-r)*3.4,Math.max(0,(r-(inner?.124:.065))*21));
    const moat=Math.exp(-((r-.13)**2)/.003);
    const value=Math.max(24,Math.min(210,(56+112*optical+26*wall+38*lit-28*moat)*(1.04-.30*Math.max(0,r-.52))));
    const k=idx*4;
    image.data[k]=value*(.80+.06*lit);image.data[k+1]=value*(.88+.04*lit);image.data[k+2]=value*1.06+12;
    image.data[k+3]=255*fade*optical;
  }
  pen.putImageData(image,0,0);
  return tile;
}
let spiral;
function cycloneLayer(p,t,x,gain,wind){
  spiral??=[spiralBank(false),spiralBank(true)];
  p.save();
  p.translate(x,322);p.scale(1,.68);
  const eye=p.createRadialGradient(0,0,0,0,0,170);
  eye.addColorStop(0,'rgba(8,14,26,.78)');eye.addColorStop(.5,'rgba(10,18,32,.42)');eye.addColorStop(1,'rgba(10,18,32,0)');
  p.globalAlpha=gain;p.fillStyle=eye;p.beginPath();p.arc(0,0,170,0,7);p.fill();
  for(let i=0;i<2;i++){
    const r=i?338:732;
    p.save();
    p.rotate(t*wind*.0035*(i?2.4:1));
    p.globalAlpha=gain*(i?.9:.76);
    p.drawImage(spiral[i],-r,-r,2*r,2*r);
    p.restore();
  }
  const veil=p.createRadialGradient(0,0,260,0,0,760);
  veil.addColorStop(0,'rgba(150,165,185,0)');veil.addColorStop(.72,'rgba(150,165,185,.10)');veil.addColorStop(1,'rgba(150,165,185,0)');
  p.globalAlpha=gain;p.fillStyle=veil;p.beginPath();p.arc(0,0,760,0,7);p.fill();
  p.restore();
}

// Integral of a nonnegative gust multiplier. The same current transports
// airborne sand and near-ground grains, without accumulating frame error.
function sandTravel(t,wind,phase){
  return wind*.008*(t-.23*Math.cos(1.2*t+phase)-.035*Math.cos(3.7*t+phase));
}

// Wind-torn sheets of dust, cached as a seamless horizontal strip.
function makeDustBank(seed){
  const tile=document.createElement('canvas');
  const w=tile.width=768,h=tile.height=288;
  const ctx=tile.getContext('2d'),img=ctx.createImageData(w,h);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const u=x/w,v=y/h;
    const n=cloudField(u+cloudField(u,v*1.4,seed+7)*.05,v*.95,seed)+.42*cloudField(u*3,v*2.05,seed+41);
    const band=Math.pow(Math.max(0,Math.sin(Math.PI*v)),.72);
    const density=Math.max(0,Math.min(1,(n-.47)*2.35));
    const k=4*(y*w+x);
    img.data[k]=204+32*density;
    img.data[k+1]=158+38*density;
    img.data[k+2]=102+32*density;
    img.data[k+3]=255*.62*band*density*density*(3-2*density);
  }
  ctx.putImageData(img,0,0);
  return tile;
}
let dustBank;
function dustHaze(ctx,w,t,gain,center,wind){
  dustBank??=makeDustBank(317);
  const width=1120,offset=wrap(center-.5+t*(wind*.00024-.002)*.62)*width;
  ctx.save();
  ctx.globalAlpha=gain*.62;
  for(let x=offset-width;x<w;x+=width)
    ctx.drawImage(dustBank,x,165+8*Math.sin(t*.37),width+.5,430);
  ctx.restore();
}

// Soft moving ribbons of mist break up the flat fog gradient in wet weather.
function makeMistBank(seed,r,g,b){
  const tile=document.createElement('canvas');
  const w=tile.width=768,h=tile.height=256;
  const ctx=tile.getContext('2d'),img=ctx.createImageData(w,h);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const u=x/w,v=y/h;
    const n=cloudField(u,v*.9,seed)+.34*cloudField(u*2,v*1.7,seed+17);
    const band=Math.pow(Math.max(0,Math.sin(Math.PI*v)),.58);
    const density=Math.max(0,Math.min(1,(n-.44)*2.1));
    const k=4*(y*w+x);
    img.data[k]=r;img.data[k+1]=g;img.data[k+2]=b;
    img.data[k+3]=255*.4*band*density*density*(3-2*density);
  }
  ctx.putImageData(img,0,0);
  return tile;
}
// Distance-weighted airlight near the horizon fades distant foliage, hills
// and road toward the sky colour. Driven by mist and the scene tone.
function aerialPerspective(ctx,w,h,horizon,fogAlpha,tone=0){
  const peak=Math.min(.55,fogAlpha*.85);
  if(peak<=.004)return;
  const col=tone===1?'150,166,188':tone===2?'214,186,146':'196,214,230';
  const hy=Math.max(.02,Math.min(.98,horizon));
  const g=ctx.createLinearGradient(0,0,0,h);
  g.addColorStop(0,`rgba(${col},0)`);
  if(hy>.46)g.addColorStop(hy-.46,`rgba(${col},0)`);
  g.addColorStop(hy,`rgba(${col},${peak})`);
  if(hy<.66)g.addColorStop(hy+.34,`rgba(${col},0)`);
  g.addColorStop(1,`rgba(${col},0)`);
  ctx.save();ctx.globalCompositeOperation='source-over';ctx.globalAlpha=1;
  ctx.fillStyle=g;ctx.fillRect(0,0,w,h);ctx.restore();
}

// Soft beams of light through rain and mist. Near beams are wider, softer and
// faster than far ones so the shafts read as volume between camera and scene.
function lightShafts(ctx,w,h,t,horizon,fogAlpha,wind,tone,flash,boltX){
  const storm=tone===1,dust=tone===2;
  const strength=Math.max(Math.min(.75,fogAlpha*1.15),flash*.55);
  if(strength<=.015)return;
  const unit=h/720,top=horizon*h;
  ctx.save();
  ctx.globalCompositeOperation='screen';
  for(let i=0;i<8;i++){
    const [a,b,c,d]=cloud[(i*37+11)%cloud.length];
    const depth=.35+.65*((i*.618)%1);
    const drift=wrap(a+t*(wind*.00018-.0015)*(.35+1.15*depth)+.025*Math.sin(t*.23+i));
    const x0=w*(.04+.92*drift);
    const angle=(i%2?1:-1)*(.12+.26*b)+wind*.0005;
    const len=h*(.45+.45*c)*(.72+.45*depth);
    const spread=w*(.022+.055*d)*(.7+1.1*depth);
    const pulse=.55+.45*Math.sin(t*.31+i*2.1)**2;
    const alpha=strength*(.18+.20*pulse)*(.55+.65*depth)*(storm?1.15:dust?.72:1.25);
    const x1=x0+Math.sin(angle)*len,y1=Math.min(h*1.08,top+len);
    const col=storm?'186,204,255':dust?'255,214,150':'220,236,255';
    const g=ctx.createLinearGradient(x0,0,x1,y1);
    g.addColorStop(0,`rgba(${col},0)`);
    g.addColorStop(.14,`rgba(${col},${alpha})`);
    g.addColorStop(.62,`rgba(${col},${alpha*.42})`);
    g.addColorStop(1,`rgba(${col},0)`);
    ctx.fillStyle=g;
    if('filter' in ctx)ctx.filter='blur('+Math.max(2,Math.round((4+9*depth)*unit))+'px)';
    const nx=Math.cos(angle)*spread,ny=Math.sin(angle)*spread;
    ctx.beginPath();
    ctx.moveTo(x0-nx*.16,0);ctx.lineTo(x0+nx*.16,0);
    ctx.lineTo(x1+nx,y1);ctx.lineTo(x1-nx,y1);ctx.closePath();ctx.fill();
  }
  if('filter' in ctx)ctx.filter='blur('+Math.max(2,Math.round(6*unit))+'px)';
  if(flash>.02&&boltX!==null){
    for(let i=0;i<4;i++){
      const [a,b,c]=cloud[(i*53+7)%cloud.length];
      const angle=(i-1.5)*.22+(b-.5)*.12;
      const len=h*(.62+.25*c),spread=w*(.035+.05*b);
      const x0=boltX+(a-.5)*w*.04,x1=x0+Math.sin(angle)*len,y1=Math.min(h*1.06,top+len);
      const alpha=flash*(.16+.10*b);
      const g=ctx.createLinearGradient(x0,0,x1,y1);
      g.addColorStop(0,`rgba(210,226,255,${alpha})`);
      g.addColorStop(.55,`rgba(190,210,255,${alpha*.45})`);
      g.addColorStop(1,'rgba(180,200,255,0)');
      ctx.fillStyle=g;
      const nx=Math.cos(angle)*spread,ny=Math.sin(angle)*spread;
      ctx.beginPath();
      ctx.moveTo(x0-nx*.2,0);ctx.lineTo(x0+nx*.2,0);
      ctx.lineTo(x1+nx,y1);ctx.lineTo(x1-nx,y1);ctx.closePath();ctx.fill();
    }
  }
  ctx.restore();
}
let mistBank,mistBankStorm,mistBankDust;
function mistHaze(ctx,w,h,t,fogAlpha,wind,tone=0){
  if(fogAlpha<=0)return;
  if(tone===1)mistBankStorm??=makeMistBank(613,124,138,160);
  else if(tone===2)mistBankDust??=makeMistBank(613,196,164,120);
  else mistBank??=makeMistBank(613,198,214,232);
  const bank=tone===1?mistBankStorm:tone===2?mistBankDust:mistBank;
  const width=w*1.15,offset=wrap(t*(wind*.00024-.002)*.7)*width;
  ctx.save();
  ctx.globalAlpha=Math.min(.5,fogAlpha*.85);
  for(let x=offset-width;x<w;x+=width)
    ctx.drawImage(bank,x,h*.08,width+.5,h*.84);
  ctx.restore();
}
