// Precompute optical kernels once. Flakes are clusters with different silhouettes.
function makeOptics(){
  const tile=(w,h)=>{
    const c=document.createElement('canvas');
    c.width=w;c.height=h;return c;
  };
  // One streak silhouette in two tints: a dark refraction against a bright
  // sky and a bright glint against a dark background. The two are mixed by
  // the background lightness behind each drop.
  const streakTile=color=>{
    const c=tile(32,128), pen=c.getContext('2d'), pixels=pen.createImageData(32,128);
    for(let y=0;y<128;y++)for(let x=0;x<32;x++){
      const u=(x-15.5)/6, v=y/127;
      const a=Math.exp(-u*u*1.5)*Math.sin(Math.PI*v)**.55*(.57+.43*v);
      pixels.data.set([color[0],color[1],color[2],255*a],4*(32*y+x));
    }
    pen.putImageData(pixels,0,0);
    return c;
  };
  const streak=streakTile([226,240,255]), darkStreak=streakTile([18,27,40]);
  const flakes=Array.from({length:16},()=>{
    const c=tile(64,64), p=c.getContext('2d');
    p.fillStyle='#f5faff';
    for(let j=0;j<12;j++){
      const angle=random()*6.283, radius=random()*18;
      p.beginPath();
      p.arc(32+radius*Math.cos(angle),32+radius*Math.sin(angle),3+random()*7,0,7);
      p.fill();
    }
    // A denser inner body gives the flake a bright core that the blur
    // levels turn into a soft rim instead of a flat disc.
    p.fillStyle='#ffffff';
    for(let j=0;j<8;j++){
      const angle=random()*6.283, radius=random()*11;
      p.beginPath();
      p.arc(32+radius*Math.cos(angle),32+radius*Math.sin(angle),2+random()*4,0,7);
      p.fill();
    }
    return [1,4,9].map(sigma=>{
      const dest=tile(64,64), q=dest.getContext('2d');
      q.filter='blur('+sigma+'px)';q.drawImage(c,0,0);return dest;
    });
  });
  return {streak,darkStreak,flakes,...rainOptics(tile)};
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
// Geometry of the undisturbed drop field depends only on the cloud, the
// canvas height and the size and speed sliders. Keep it between frames.
let baseCache=null, baseCacheKey='';
function baseDropCache(cloud,snow,size,speed,h){
  const key=(snow?'s':'r')+':'+size+':'+speed+':'+h;
  if(baseCache && baseCache.cloud===cloud && baseCache.key===key)return baseCache;
  const n=cloud.length, unit=h/720, focal=h*1.16;
  const make=()=>new Float64Array(n);
  const depth=make(),pixels=make(),mm=make(),terminal=make(),overscan=make(),period=make(),
    flow=make(),phase=make(),response=make(),tshift=make(),sinPhase=make(),
    expDepth=make(),a=make(),b=make(),d=make(),e=make();
  for(let i=0;i<n;i++){
    const row=cloud[i],ai=row[0],bi=row[1],c=row[2],di=row[3],ei=row[4],f=row[5];
    a[i]=ai;b[i]=bi;d[i]=di;e[i]=ei;
    const dep=.72+17*c**1.55;
    depth[i]=dep;
    const px=focal/dep;
    pixels[i]=px;
    const sizeMm=Math.min(5.5,(.35+3.7*di**2.4)*size*.01);
    mm[i]=sizeMm;
    const term=(snow?.44+.95*di:terminalSpeed(sizeMm))*speed*.01;
    terminal[i]=term;
    const over=snow?0:Math.max(0,term*px*.04-80*unit);
    overscan[i]=over;
    period[i]=(h+unit*360+over)/(px*term);
    const ph=6.283*f;
    phase[i]=ph;
    flow[i]=snow?dep*.12:dep*.32+ai*1.4;
    response[i]=1/(1+.24*sizeMm);
    tshift[i]=.095*sizeMm;
    sinPhase[i]=Math.sin(ph);
    expDepth[i]=Math.exp(-dep*.035);
  }
  baseCache={cloud,key,depth,pixels,mm,terminal,overscan,period,flow,phase,response,tshift,sinPhase,expDepth,a,b,d,e};
  return baseCache;
}
// Thin far streaks are batched into a few stroked paths. A 1-pixel tile and
// a round-capped line look the same, and one stroke replaces thousands of
// scaled drawImage calls and transforms.
const streakBuckets=new Map();
const widePasses=[[2.1,.20],[1.15,.28],[.5,.32]];
function addStreak(color,alpha,wide,width,widthIndex,tailX,tailY,midX,midY,u,v){
  if(alpha<.02)return;
  const level=Math.max(1,Math.min(16,Math.round(alpha*16)));
  const key=color*2000+wide*1000+level*32+widthIndex;
  let bucket=streakBuckets.get(key);
  if(!bucket)streakBuckets.set(key,bucket={color,wide,alpha:level/16,width,pts:[]});
  bucket.pts.push(tailX,tailY,midX,midY,u,v);
}
function atmosphere(ctx,t,snow,settings,blend,optics,cloud,variation=0,eyeMode=false,roadWidth=200,wet=0,coherence=0,near=0,far=Infinity,light=null,physics=false,flash=0){
  streakBuckets.clear();
  const [density,wind,speed,size,opacity,blur,mist,ground,shutter,turbulence,,focusDistance]=settings;
  const gust=turbulence*.01;
  // Aerial haze dims far drops, so rain in mist recedes behind the fog layer.
  const depthFog=mist*.01*(1-.34*blend)*.72;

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
  const absWind=.62+Math.abs(windSpeed);
  const frontScale=1-.87*coherence;
  const frontK=coherence*(.4+Math.abs(windSpeed));
  const base=baseDropCache(cloud,snow,size,speed,h);
  let pending=false,pA=0,pB=0,pC=0,pD=0,pE=0,pF=0;
  const flushTransform=()=>{if(pending){ctx.setTransform(pA,pB,pC,pD,pE,pF);pending=false;}};
  for(const group of batches){
    const burst=group!==batches[0];
    const amount=opacity*.01*(burst?1:blend);
    for(let jDrop=0;jDrop<group.count;jDrop++){
      const i=(group.key+jDrop)%cloud.length;
      let a,b,d,e,f,depth,pixels,mm,terminal,overscan,period,age,turn,phase,flow,tilt=0,lightExp=0;
      let tsh=0,sinC=0,gResp=0,wT=0;
      if(burst){
        const row=cloud[i];a=row[0];b=row[1];const c=row[2];d=row[3];e=row[4];f=row[5];
        // Camera height 1.65 m. Air volume extends beyond both frame edges.
        depth=group.depth+(.5-c)*group.spread;
        if(depth<=near||depth>far)continue;
        pixels=focal/depth;
        mm=Math.min(5.5,(1.55+1.9*d)*size*.01);
        terminal=(snow?.44+.95*d:terminalSpeed(mm))*speed*.01;
        // Keep the entire exposed trail alive when its leading edge has
        // left the frame. Use the maximum shutter to avoid retiming drops
        // as the camera settings change.
        overscan=snow?0:Math.max(0,terminal*pixels*.04-80*unit);
        period=(h+unit*360+overscan)/(pixels*terminal);
        const cycle=b+t/period;
        age=group.age;turn=Math.floor(cycle);
        phase=6.283*f;flow=snow?depth*.12:depth*.32+group.center*1.4;
        if(snow)tilt=(1.3+e*2)*t+phase;
        lightExp=Math.exp(-depth*.035);
      }else{
        depth=base.depth[i];
        if(depth<=near||depth>far)continue;
        pixels=base.pixels[i];mm=base.mm[i];terminal=base.terminal[i];overscan=base.overscan[i];
        period=base.period[i];
        const cycle=base.b[i]+t/period;
        age=wrap(cycle)*period;turn=Math.floor(cycle);
        phase=base.phase[i];flow=base.flow[i];
        a=base.a[i];b=base.b[i];d=base.d[i];e=base.e[i];f=0;
        if(snow)tilt=(1.3+e*2)*t+phase;
        lightExp=base.expDepth[i];
        const r=base.response[i];
        tsh=base.tshift[i];sinC=.28*base.sinPhase[i];
        gResp=gust*r;wT=.71+.37*r;
      }
      let path=0, accel=0;
      if(!snow){
        const air=burst?airPath(t,flow,phase,mm,windSpeed,gust,coherence,true):
          airPathFast(t,flow,phase,windSpeed,gust,coherence,true,tsh,sinC,absWind,frontScale,frontK,gResp,wT);
        path=air[0];accel=air[1];
      }
      const state=physics?simulateParticle(burst?cloud.length+i:i,
        burst?group.birth:(turn-b)*period,age,
        ((burst?group.center:wrap(a+turn*.618034))-.5)*w/pixels,
        terminal,windSpeed,gust,coherence,phase,depth,snow):null;
      const drift=state?state.x:snow?windSpeed*(windTravel(t,flow)-windTravel(t-age,flow)):
        path-(burst?airPath(t-age,flow,phase,mm,windSpeed,gust,coherence):
          airPathFast(t-age,flow,phase,windSpeed,gust,coherence,false,tsh,sinC,absWind,frontScale,frontK,gResp,wT));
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
        const impact=w*.5+(x-w*.5-pixels*(state?state.vx*elapsed:path-(burst?airPath(t-elapsed,flow,phase,mm,windSpeed,gust,coherence):
          airPathFast(t-elapsed,flow,phase,windSpeed,gust,coherence,false,tsh,sinC,absWind,frontScale,frontK,gResp,wT))))*hitZoom;
        const surface=horizon+1.65*pixels*hitZoom;
        if(d>=.34 && surface<=h && onRoad(impact,surface,w,h,horizon,roadWidth)){
          flushTransform();
          impactSpray(ctx,impact,surface,pixels,elapsed,mm,windSpeed,amount,wet,e);
        }
        if(elapsed>=(eyeMode?.015:shutter*.001))continue;
      }
      const u=w*.5+(x-w*.5)*zoom;
      const v=horizon+(y-horizon)*zoom;
      if(v < -100*unit || v>h+100*unit+overscan*zoom)continue;
      // Even a stopped-down lens blurs drops that pass close to the camera.
      const focus=Math.max(blur*.01,.2)*Math.abs(1/(depth+dz)-1/focusDistance);
      const lighting=(.56+.44*e)*lightExp;
      if(snow){
        const angle=tilt+.55*Math.sin(t*3+phase);
        const roll=.5+.5*Math.cos(angle*1.7);
        // Each flake gets its own size and brightness so the field does not
        // read as one repeated white dot.
        const grain=.5+.95*b;
        const radius=(unit*.64+pixels*zoom*(.0024+.0068*d)*size*.01+focus*unit*7.5)*grain;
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
        const aerial=1-depthFog*(1-Math.exp(-depth*.14));
        ctx.globalAlpha=Math.min(1,amount*lighting*(.54+.46*roll)*(.34+.9*b)/((1+focus*3.9)*stretch)*(1+flash*1.8)*aerial);
        ctx.setTransform(cos*radius*a11-sin*ry*a12,sin*radius*a11+cos*ry*a12,
          cos*radius*a12-sin*ry*a22,sin*radius*a12+cos*ry*a22,u-dx*.5,centerY-dy*.5);
        ctx.drawImage(optics.flakes[i%16][focus<.07?0:focus<.21?1:2],-1,-1,2,2);
      }else{
        const col=Math.max(0,Math.min(63,Math.floor(u/w*64)));
        const row=Math.max(0,Math.min(35,Math.floor(v/h*36)));
        const cell=row*64+col;
        const luminance=light.source[cell*4+1]/255;
        const highlight=Math.min(1,light.light[cell]);
        // Human persistence keeps the trail longer than a camera shutter,
        // and the eye sees it fade on bright backgrounds.
        const exposure=eyeMode?(.007+.011*(1-luminance)):shutter*.001;
        if(contact>=exposure)continue;
        const priorZoom=depth/(depth+(state?dz-state.vz*exposure:.09*Math.sin((t-exposure)*.91+phase)));
        const travel=state?state.vx*exposure:path-(burst?airPath(t-exposure,flow,phase,mm,windSpeed,gust,coherence):
          airPathFast(t-exposure,flow,phase,windSpeed,gust,coherence,false,tsh,sinC,absWind,frontScale,frontK,gResp,wT));
        const sx=u-w*.5-(x-w*.5-travel*pixels)*priorZoom;
        const sy=v-horizon-(y-horizon-(state?state.vy:terminal)*pixels*exposure)*priorZoom;
        if(v-Math.max(0,sy)>h+unit*24)continue;
        const length=Math.sqrt(sx*sx+sy*sy);
        const diameter=unit*.78+pixels*zoom*mm*.001;
        const defocus=focus*unit*(eyeMode?6:13)+(eyeMode?unit*.3:0);
        const radius=diameter*.72+defocus;
        const clarity=diameter/(diameter+defocus*1.4);
        // Near-camera drops are spread over their blurred footprint, so their
        // streak carries less light than a sharp drop of the same size.
        const near=Math.max(0,Math.min(1,(1.4-depth)));
        const contrast=eyeMode?Math.max(.1,1.16-luminance*1.65):1-.55*luminance;
        const glint=.82+.18*Math.sin(phase*4+v/h*8+flow);
        // A moving band shares a gust across adjacent drops. The phase
        // travels with the wind rather than changing randomly each frame.
        const band=(x/w-.5)*depth-.68*windSpeed*t;
        const wave=Math.sin(band*1.4+depth*.26)+.48*Math.sin(3.1*band+t*.8);
        const sheet=1+variation*.46*wave;
        const backlight=1+highlight*1.9*(1-luminance);
        // Real rain reads bright against dark scenery and turns into a faint
        // dark refraction against a bright sky. Use the scene behind the drop.
        const sky=Math.max(0,Math.min(1,(luminance-.32)/.48));
        // A lightning flash lights the drops from behind as well as the scene.
        const aerial=1-depthFog*(1-Math.exp(-depth*.14));
        const intensity=amount*lighting*contrast*glint*(.48+.22*mm)*clarity*sheet*backlight*(1-.34*sky)*(eyeMode?1.7:1)*(1+flash*2.4)*aerial;
        const round=Math.min(1,Math.max(0,1.45-length/(radius*3)));
        if(round>0 && !contact){
          // Surface tension keeps small drops round. Large drops flatten slightly.
          const ry=radius*(1-.05*Math.max(0,mm-1));
          ctx.globalAlpha=Math.min(1,intensity*round*1.95);
          flushTransform();
          ctx.drawImage(optics.drop,u-radius,v-ry,2*radius,2*ry);
        }
        if(round<1){
          const fade=Math.min(1,Math.sqrt(18*unit/length));
          // Very close drops pass the lens as large, faint, soft smears rather
          // than bright white strokes.
          const mA=sy/length,mB=-sx/length,mC=sx/length,mD=sy/length;
          // On impact retain only the part exposed before touching the road.
          const visible=1-contact/exposure;
          // A gust that changes during the exposure bends the trail slightly.
          // Offset the middle from the straight chord and paint the tile in
          // three slices along that shallow curve.
          const chord=state?0:-accel*exposure*exposure*.125;
          // Keep the gust bow small on short streaks so they do not curl into hooks.
          const bend=chord*pixels*5*(sy/length),cap=Math.min(3*unit,length*.28);
          const curve=visible<1?0:Math.max(-cap,Math.min(cap,bend));
          const soft=1-.25*near*near;
          const streakAlpha=Math.min(1,intensity*(1-round)*fade*1.15*soft);
          const breadth=diameter*2.25+defocus*2;
          const blob=near>.45 && defocus>unit*.75 && !contact;
          if(!blob){
            // Batched streaks draw later under the identity transform, so keep
            // this drop's matrix pending until a draw really needs it.
            pA=mA;pB=mB;pC=mC;pD=mD;pE=u;pF=v;pending=true;
            // Batch streaks as curved strokes grouped by colour, width and
            // opacity so the canvas is touched only a few dozen times. The
            // tile is a gaussian of sigma .108*breadth; thin strokes match
            // its light with one pass, wide ones get three passes for a soft
            // edge instead of a hard line.
            const tailX=u-sx*visible, tailY=v-sy*visible;
            const midX=(tailX+u)*.5+curve*sy/length, midY=(tailY+v)*.5-curve*sx/length;
            const width=Math.max(.45*unit,Math.round(breadth*.24/(.2*unit))*.2*unit);
            const widthIndex=Math.round(width/(.2*unit));
            const wide=width>1.4*unit?1:0;
            if(sky<.99)addStreak(0,streakAlpha*(1-sky),wide,width,widthIndex,tailX,tailY,midX,midY,u,v);
            if(sky>.01)addStreak(1,streakAlpha*sky*.5,wide,width,widthIndex,tailX,tailY,midX,midY,u,v);
            continue;
          }
          ctx.setTransform(mA,mB,mC,mD,u,v);
          pending=false;
          const paint=tile=>{
            if(Math.abs(curve)<.15*unit){
              ctx.drawImage(tile,0,0,tile.width,tile.height*visible,
                -breadth/2,-length,breadth,(length+radius*.5)*visible);
              return;
            }
            const height=length+radius*.5;
            for(let j=0;j<3;j++){
              const a=j/3,b=(j+1)/3,t0=(j+.5)/3;
              const shift=curve*4*t0*(1-t0);
              ctx.drawImage(tile,0,tile.height*a,tile.width,tile.height*(b-a),
                -breadth/2+shift,-length+height*a,breadth,height*(b-a));
            }
          };
          if(sky<.99){
            ctx.globalAlpha=streakAlpha*(1-sky);
            paint(optics.streak);
          }
          if(sky>.01){
            ctx.globalAlpha=streakAlpha*sky*.5;
            paint(optics.darkStreak);
          }
          ctx.resetTransform();
          // The closest drops read as a soft translucent bead at the head
          // of the smear rather than another sharp stroke.
          if(blob){
            const blob=radius*2.1;
            ctx.globalAlpha=Math.min(1,intensity*clarity*near*.9);
            ctx.drawImage(optics.lens,u-blob,v-blob,blob*2,blob*2);
          }
        }
      }
    }
  }
  if(streakBuckets.size){
    ctx.setTransform(1,0,0,1,0,0);
    ctx.lineCap='round';
    for(const bucket of streakBuckets.values()){
      const p=bucket.pts;
      ctx.strokeStyle=bucket.color?'#121b28':'#e2f0ff';
      ctx.beginPath();
      for(let i=0;i<p.length;i+=6){
        ctx.moveTo(p[i],p[i+1]);
        ctx.quadraticCurveTo(p[i+2],p[i+3],p[i+4],p[i+5]);
      }
      if(!bucket.wide){
        ctx.globalAlpha=bucket.alpha;
        ctx.lineWidth=bucket.width;
        ctx.stroke();
        continue;
      }
      for(const [scale,level] of widePasses){
        ctx.globalAlpha=bucket.alpha*level;
        ctx.lineWidth=bucket.width*scale;
        ctx.stroke();
      }
    }
  }
  ctx.restore();
}
