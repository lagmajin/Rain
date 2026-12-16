// Precompute optical kernels once. Flakes are clusters with different silhouettes.
function makeOptics(){
  const tile=(w,h)=>{
    const c=document.createElement('canvas');
    c.width=w;c.height=h;return c;
  };
  const streak=tile(32,128), pen=streak.getContext('2d');
  const pixels=pen.createImageData(32,128);
  for(let y=0;y<128;y++)for(let x=0;x<32;x++){
    const u=(x-15.5)/6, v=y/127;
    const a=Math.exp(-u*u*1.5)*Math.sin(Math.PI*v)**.55*(.57+.43*v);
    pixels.data.set([225,239,255,255*a],4*(32*y+x));
  }
  pen.putImageData(pixels,0,0);
  const flakes=Array.from({length:16},()=>{
    const c=tile(64,64), p=c.getContext('2d');
    p.fillStyle='#f5faff';
    for(let j=0;j<12;j++){
      const angle=random()*6.283, radius=random()*18;
      p.beginPath();
      p.arc(32+radius*Math.cos(angle),32+radius*Math.sin(angle),3+random()*7,0,7);
      p.fill();
    }
    return [1,4,9].map(sigma=>{
      const dest=tile(64,64), q=dest.getContext('2d');
      q.filter='blur('+sigma+'px)';q.drawImage(c,0,0);return dest;
    });
  });
  return {streak,flakes,...rainOptics(tile)};
}

// Horizontal wind integrated over time, with gusts coherent across nearby depths.
function windTravel(t,phase){
  return t+.33*Math.sin(1.25*t+phase)+.065*Math.sin(3.1*t+phase);
}
// Reconstruct short showers from the playhead so backwards seeks reproduce them.
// Each group shares a gust and depth, but its drops separate as they fall.
function rainGroups(time,rate,density,variation,cloud){
  const groups=[];
  if(!variation || !density)return groups;
  const clock=time*rate;
  const slot=Math.floor(clock/1.28);
  for(let n=slot-2;n<=slot;n++){
    const key=(n*373%cloud.length+cloud.length)%cloud.length;
    const [a,b,c,d,e,f]=cloud[key];
    const age=clock-1.28*n-.04-.75*b;
    if(age<0 || age>2.25)continue;
    groups.push({
      key, birth:(1.28*n+.04+.75*b)/rate, age:age/rate, center:.14+.72*wrap(a+n*.381966), depth:3.2+4.2*c,
      spread:.21+.58*d, velocity:6.8+1.6*e,
      count:Math.round(density*(1.25+3.7*f)*variation)
    });
  }
  return groups;
}
function atmosphere(ctx,t,snow,settings,blend,optics,cloud,variation=0,eyeMode=false,roadWidth=200,wet=0,coherence=0,near=0,far=Infinity,light=null,physics=false){
  const [density,wind,speed,size,opacity,blur,,ground,shutter,turbulence,,focusDistance]=settings;
  const gust=turbulence*.01;

  const {width:w,height:h}=ctx.canvas, unit=h/720, focal=h*1.16;
  const horizon=(ground===100?.5:ground/100)*h;
  const windSpeed=wind*.036;
  const count=blend===0?0:density*(snow?64:95);
  ctx.save();
  ctx.strokeStyle='#d9ebfc';
  const groups=snow?[]:rainGroups(t,speed*.01,density,variation,cloud);
  // Crosswinds spread a tight group across a wider front.
  for(const group of groups){
    const shear=Math.max(0,Math.abs(windSpeed)-1)*gust;
    group.spread+=.42*shear;
    group.count=Math.round(group.count/(1+.6*shear));
  }
  const batches=[{count,key:0},...groups];
  for(const group of batches){
    const burst=group!==batches[0];
    const amount=opacity*.01*(burst?1:blend);
    for(let jDrop=0;jDrop<group.count;jDrop++){
      const i=(group.key+jDrop)%cloud.length;
      const [a,b,c,d,e,f]=cloud[i];
      // Camera height 1.65 m. Air volume extends beyond both frame edges.
      const depth=burst?group.depth+(.5-c)*group.spread:.72+17*c**1.55;
      if(depth<=near||depth>far)continue;
      const pixels=focal/depth;
      const mm=Math.min(5.5,(burst?1.55+1.9*d:.35+3.7*d**2.4)*size*.01);
      const terminal=(snow?.44+.95*d:terminalSpeed(mm))*speed*.01;
      // Keep the entire exposed trail alive when its leading edge has
      // left the frame. Use the maximum shutter to avoid retiming drops
      // as the camera settings change.
      const overscan=snow?0:Math.max(0,terminal*pixels*.04-80*unit);
      const period=(h+unit*360+overscan)/(pixels*terminal);
      const cycle=b+t/period, age=burst?group.age:wrap(cycle)*period;
      const turn=Math.floor(cycle);
      const phase=6.283*f, flow=snow?depth*.12:depth*.32+(burst?group.center:a)*1.4;
      const tilt=(1.3+e*2)*t+phase;
      const path=snow?0:airPath(t,flow,phase,mm,windSpeed,gust,coherence);
      const state=physics?simulateParticle(burst?cloud.length+i:i,
        burst?group.birth:(turn-b)*period,age,
        ((burst?group.center:wrap(a+turn*.618034))-.5)*w/pixels,
        terminal,windSpeed,gust,coherence,phase,depth,snow):null;
      const drift=state?state.x:snow?windSpeed*(windTravel(t,flow)-windTravel(t-age,flow)):
        path-airPath(t-age,flow,phase,mm,windSpeed,gust,coherence);
      const margin=snow?160*unit:Math.max(unit*160,
        (Math.abs(windSpeed)+gust*(Math.abs(windSpeed)+.62)*1.6)*pixels*.04+unit*80);
      const width=w+margin*2;
      const lateral=snow&&!state?.13*Math.sin(tilt)+.065*Math.sin(t*2.1+phase):0;
      // Center each gust in the frame at mid-fall, including in strong crosswinds.
      const midTime=burst?t-age+.47*group.depth/(group.velocity*speed*.01):0;
      const offset=burst?airPath(midTime,flow,phase,mm,windSpeed,gust,coherence)-airPath(t-age,flow,phase,mm,windSpeed,gust,coherence):0;
      const x=burst?w*group.center+pixels*(drift-offset+(a+b-1)*group.spread):
        wrap(a+turn*.618034+(drift+lateral)*pixels/width)*width-margin;
      if(x < -margin || x>w+margin)continue;
      const y=(state?state.y:age*terminal)*pixels-(burst?unit*130+pixels*(b+f)*group.spread:180*unit);
      const floor=horizon+1.65*pixels;
      const dz=state?state.z:snow?Math.min(.26,depth*.12)*Math.sin(t*1.16+phase):.09*Math.sin(t*.91+phase);
      const zoom=depth/(depth+dz);
      let contact=0;
      if(ground<100 && y>=floor){
        const elapsed=(y-floor)/((state?state.vy:terminal)*pixels);
        if(snow||elapsed>.15)continue;
        contact=elapsed;
        const hitZoom=depth/(depth+(state?dz-state.vz*elapsed:.09*Math.sin((t-elapsed)*.91+phase)));
        const impact=w*.5+(x-w*.5-pixels*(state?state.vx*elapsed:path-airPath(t-elapsed,flow,phase,mm,windSpeed,gust,coherence)))*hitZoom;
        const surface=horizon+1.65*pixels*hitZoom;
        if(d>=.34 && surface<=h && onRoad(impact,surface,w,h,horizon,roadWidth)){
          impactSpray(ctx,impact,surface,pixels,elapsed,mm,windSpeed,amount,wet,e);
        }
        if(elapsed>=(eyeMode?.015:shutter*.001))continue;
      }
      const u=w*.5+(x-w*.5)*zoom;
      const v=horizon+(y-horizon)*zoom;
      if(v < -100*unit || v>h+100*unit+overscan*zoom)continue;
      const focus=blur*.01*Math.abs(1/(depth+dz)-1/focusDistance);
      const lighting=(.56+.44*e)*Math.exp(-depth*.035);
      if(snow){
        const angle=tilt+.55*Math.sin(t*3+phase);
        const roll=.5+.5*Math.cos(angle*1.7);
        const radius=unit*.64+pixels*zoom*(.003+.009*d)*size*.01+focus*unit*9;
        // Integrate the flake over the shutter using the same flutter,
        // wind and perspective as its instantaneous projected position.
        const dt=shutter*.001;
        const past=t-dt;
        const previousTilt=tilt-dt*(1.3+e*2);
        const previousLateral=.13*Math.sin(previousTilt)+.065*Math.sin(past*2.1+phase);
        const across=state?state.vx*dt:windSpeed*(windTravel(t,flow)-windTravel(past,flow))+lateral-previousLateral;
        const z0=depth/(depth+(state?dz-state.vz*dt:Math.min(.26,depth*.12)*Math.sin(past*1.16+phase)));
        const dx=u-w*.5-(x-w*.5-across*pixels)*z0;
        const centerY=v+Math.sin(tilt)*pixels*.024;
        const dy=centerY-horizon-(y-horizon-(state?state.vy:terminal)*pixels*dt)*z0-Math.sin(previousTilt)*pixels*.024;
        const cos=Math.cos(angle),sin=Math.sin(angle);
        const ry=radius*(.51+.49*roll);
        // Match the second moment of a linear exposure with a directional
        // stretch. Inverse area compensation preserves flake brightness.
        const mx=(dx*cos+dy*sin)/radius,my=(dy*cos-dx*sin)/ry;
        const stretch=Math.sqrt(1+(mx*mx+my*my)*.68);
        const k=.68/(stretch+1);
        const a11=1+k*mx*mx,a22=1+k*my*my,a12=k*mx*my;
        ctx.globalAlpha=amount*lighting*(.54+.46*roll)/((1+focus*3.4)*stretch);
        ctx.setTransform(cos*radius*a11-sin*ry*a12,sin*radius*a11+cos*ry*a12,
          cos*radius*a12-sin*ry*a22,sin*radius*a12+cos*ry*a22,u-dx*.5,centerY-dy*.5);
        ctx.drawImage(optics.flakes[i%16][focus<.07?0:focus<.21?1:2],-1,-1,2,2);
        ctx.resetTransform();
      }else{
        const col=Math.max(0,Math.min(63,Math.floor(u/w*64)));
        const row=Math.max(0,Math.min(35,Math.floor(v/h*36)));
        const cell=row*64+col;
        const luminance=light.source[cell*4+1]/255;
        const highlight=Math.min(1,light.light[cell]);
        const exposure=eyeMode?(.006+.009*luminance):shutter*.001;
        if(contact>=exposure)continue;
        const priorZoom=depth/(depth+(state?dz-state.vz*exposure:.09*Math.sin((t-exposure)*.91+phase)));
        const travel=state?state.vx*exposure:path-airPath(t-exposure,flow,phase,mm,windSpeed,gust,coherence);
        const sx=u-w*.5-(x-w*.5-travel*pixels)*priorZoom;
        const sy=v-horizon-(y-horizon-(state?state.vy:terminal)*pixels*exposure)*priorZoom;
        if(v-Math.max(0,sy)>h+unit*24)continue;
        const length=Math.hypot(sx,sy);
        const diameter=unit*.78+pixels*zoom*mm*.001;
        const defocus=focus*unit*(eyeMode?6:13);
        const radius=diameter*.72+defocus;
        const clarity=diameter/(diameter+defocus*1.4);
        const contrast=eyeMode?Math.max(.1,1.16-luminance*1.65):1-.55*luminance;
        const glint=.82+.18*Math.sin(phase*4+v/h*8+flow);
        // A moving band shares a gust across adjacent drops. The phase
        // travels with the wind rather than changing randomly each frame.
        const band=(x/w-.5)*depth-.68*windSpeed*t;
        const wave=Math.sin(band*1.4+depth*.26)+.48*Math.sin(3.1*band+t*.8);
        const sheet=1+variation*.46*wave;
        const backlight=1+highlight*1.9*(1-luminance);
        const intensity=amount*lighting*contrast*glint*(.48+.22*mm)*clarity*sheet*backlight;
        const round=Math.min(1,Math.max(0,1.45-length/(radius*3)));
        if(round>0 && !contact){
          // Surface tension keeps small drops round. Large drops flatten slightly.
          const ry=radius*(1-.05*Math.max(0,mm-1));
          ctx.globalAlpha=Math.min(1,intensity*round*1.95);
          ctx.drawImage(optics.drop,u-radius,v-ry,2*radius,2*ry);
        }
        if(round<1){
          const breadth=diameter*2.25+defocus*2;
          const fade=Math.min(1,Math.sqrt(18*unit/length));
          ctx.globalAlpha=Math.min(1,intensity*(1-round)*fade*1.15);
          ctx.setTransform(sy/length,-sx/length,sx/length,sy/length,u,v);
          // On impact retain only the part exposed before touching the road.
          const visible=1-contact/exposure;
          const trail=optics.streak;
          ctx.drawImage(trail,0,0,trail.width,trail.height*visible,
            -breadth/2,-length,breadth,(length+radius*.5)*visible);
          ctx.resetTransform();
        }
      }
    }
  }
  ctx.restore();
}
