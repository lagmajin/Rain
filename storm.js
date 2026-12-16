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
  const w=tile.width=768,h=tile.height=288;
  const ctx=tile.getContext('2d'),img=ctx.createImageData(w,h);
  const field=new Float32Array(w*h);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++)field[y*w+x]=cloudField(x/w,y/h,seed);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const index=y*w+x,n=field[index],v=y/h;
    const optical=Math.min(1,Math.max(0,(n+.32-v)*4.5));
    const sample=field[Math.min(h-1,y+6)*w+(x+4)%w];
    const shade=Math.max(14,Math.min(150,71+45*v-67*n+155*(n-sample)));
    img.data[index*4]=shade*.83;
    img.data[index*4+1]=shade;
    img.data[index*4+2]=shade*1.13+11;
    img.data[index*4+3]=255*optical*optical*(3-2*optical)*Math.min(1,(1-v)*10);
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
  banks??=[makeCloudBank(9312),makeCloudBank(6004)];
  const views=[];
  for(let i=0;i<2;i++){
    const width=1120+i*305,height=425-i*96;
    const offset=wrap(center-.5+t*(wind*.00024-.002)*(1+i*.55))*width;
    views.push([width,height,offset]);
    ctx.globalAlpha=gain*(i?.83:.95);
    for(let x=offset-width;x<w;x+=width)
      ctx.drawImage(banks[i],x,-34+9*Math.sin(t*.49+i),width+.5,height);
  }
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
    const fw=Math.round(w);
    if(cloudFlash.width!==fw||cloudFlash.height!==425){cloudFlash.width=fw;cloudFlash.height=425;}
    const f=cloudFlash.getContext('2d');
    f.globalCompositeOperation='source-over';f.clearRect(0,0,fw,425);
    for(let i=0;i<2;i++){
      const [width,height,offset]=views[i];
      f.globalAlpha=i?.83:.95;
      for(let j=offset-width;j<w;j+=width)
        f.drawImage(banks[i],j,-34+9*Math.sin(t*.49+i),width+.5,height);
    }
    f.globalCompositeOperation='source-atop';
    const m=f.createRadialGradient(x,78,0,x,78,Math.max(220,w*.48));
    m.addColorStop(0,'rgba(238,244,255,.95)');
    m.addColorStop(.45,'rgba(182,200,255,.58)');
    m.addColorStop(1,'rgba(120,140,220,0)');
    f.globalAlpha=1;f.fillStyle=m;f.fillRect(0,0,fw,425);
    f.globalCompositeOperation='source-over';
    ctx.globalCompositeOperation='screen';
    ctx.globalAlpha=Math.min(1,light*flicker*gain*1.1);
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
  for(let y=0;y<n;y++)for(let x=0;x<n;x++){
    const u=(x+.5)*2/n-1,v=(y+.5)*2/n-1;
    const r=Math.hypot(u,v);
    if(r>1||r<.046)continue;
    const theta=Math.atan2(v,u)/(Math.PI*2);
    const twist=theta+Math.log(r)*.42;
    const detail=cloudField(twist,r*2.2,inner?44:716);
    const filament=.5+.5*Math.cos((3*twist+detail*.37)*2*Math.PI);
    const wall=inner?Math.exp(-((r-.24)**2)/.012):0;
    const optical=Math.max(0,Math.min(1,(detail-.42)*2.05+filament*.56+wall*.46));
    const fade=Math.min(1,(1-r)*3.4,Math.max(0,(r-(inner?.124:.065))*21));
    const value=82+122*optical+16*wall;
    const k=(y*n+x)*4;
    image.data[k]=value*.86;image.data[k+1]=value*.92;image.data[k+2]=value+14;
    image.data[k+3]=255*fade*optical;
  }
  pen.putImageData(image,0,0);
  return tile;
}
let spiral;
function cycloneLayer(p,t,x,gain,wind){
  spiral??=[spiralBank(false),spiralBank(true)];
  p.translate(x,322);p.scale(1,.68);
  for(let i=0;i<2;i++){
    const r=i?338:732;
    p.save();
    p.rotate(t*wind*.0035*(i?2.4:1));
    p.globalAlpha=gain*(i?.9:.76);
    p.drawImage(spiral[i],-r,-r,2*r,2*r);
    p.restore();
  }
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
