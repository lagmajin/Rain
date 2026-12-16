'use strict';

// Approximate terminal velocity in m/s for a drop diameter in millimetres.
// Atlas et al. fit, with a linear continuation for drizzle below 0.5 mm.
function terminalSpeed(mm){
  return mm<.5 ? 4.04*mm : 9.65-10.3*Math.exp(-.6*mm);
}

// The displacement and shutter trail use the same wind field. Larger drops
// lag behind gusts. Integrating analytically makes seeking deterministic.
// With withAccel the shared pair [displacement, second derivative] is
// returned, so the streak bend reuses the same sine terms.
const airDerivative=new Float64Array(2);
function airPath(time,flow,phase,mm,wind,gust,coherence=0,withAccel=false){
  const response=1/(1+.24*mm);
  const t=time-.095*mm;
  const s1=Math.sin(t*1.42+flow),s2=Math.sin(t*3.3+flow*1.7),s3=Math.sin(t*6.7+phase);
  const wave=.52*s1+.16*s2+.043*s3;
  const local=(.62+Math.abs(wind))*wave+.28*Math.sin(phase)*time;
  // A broad front has almost the same phase across nearby depth layers.
  // Smaller eddies still vary, so adjacent drops never lock into one line.
  let front=0,frontAccel=0;
  if(coherence){
    const f1=Math.sin(.82*t+.055*flow),f2=Math.sin(2.23*t+.12*flow);
    const k=coherence*(.4+Math.abs(wind));
    front=k*(.71*f1+.072*f2);
    if(withAccel)frontAccel=k*(.71*(-.82*.82)*f1+.072*(-2.23*2.23)*f2);
  }
  const value=wind*time*(.71+.37*response)
    +gust*response*((1-.87*coherence)*local+front);
  if(!withAccel)return value;
  const localAccel=(.62+Math.abs(wind))*
    (.52*(-1.42*1.42)*s1+.16*(-3.3*3.3)*s2+.043*(-6.7*6.7)*s3);
  airDerivative[0]=value;
  airDerivative[1]=gust*response*((1-.87*coherence)*localAccel+frontAccel);
  return airDerivative;
}

// Same curve as airPath with the per-drop constants and the frame wind factors
// already folded in, so repeated calls do not redo them. Evaluation order is
// kept identical, so the result is bit-for-bit the same.
function airPathFast(time,flow,phase,wind,gust,coherence,withAccel,tshift,sinCoef,absCoef,frontScale,frontK,gResp,wTerm){
  const t=time-tshift;
  const s1=Math.sin(t*1.42+flow),s2=Math.sin(t*3.3+flow*1.7),s3=Math.sin(t*6.7+phase);
  const wave=.52*s1+.16*s2+.043*s3;
  const local=absCoef*wave+sinCoef*time;
  let front=0,frontAccel=0;
  if(coherence){
    const f1=Math.sin(.82*t+.055*flow),f2=Math.sin(2.23*t+.12*flow);
    front=frontK*(.71*f1+.072*f2);
    if(withAccel)frontAccel=frontK*(.71*(-.82*.82)*f1+.072*(-2.23*2.23)*f2);
  }
  const value=wind*time*wTerm+gResp*(frontScale*local+front);
  if(!withAccel)return value;
  const localAccel=absCoef*(.52*(-1.42*1.42)*s1+.16*(-3.3*3.3)*s2+.043*(-6.7*6.7)*s3);
  airDerivative[0]=value;
  airDerivative[1]=gResp*(frontScale*localAccel+frontAccel);
  return airDerivative;
}

function rainOptics(tile){
  const drop=tile(48,48),p=drop.getContext('2d');
  const glass=p.createRadialGradient(24,24,0,24,24,23);
  glass.addColorStop(0,'#d4ecff42');
  glass.addColorStop(.48,'#8297a866');
  glass.addColorStop(.68,'#273746b0');
  glass.addColorStop(.78,'#d3ebffae');
  glass.addColorStop(1,'#ffffff00');
  p.fillStyle=glass;p.fillRect(0,0,48,48);
  // A short rim glint and inner highlight read as water rather than a ring.
  p.strokeStyle='rgba(247,252,255,.68)';p.lineCap='round';p.lineWidth=2.8;
  p.beginPath();p.arc(24,24,15.5,-2.35,-1.05);p.stroke();
  p.fillStyle='rgba(255,255,255,.78)';p.beginPath();p.ellipse(18,16.5,3.2,1.7,-.55,0,7);p.fill();
  p.fillStyle='rgba(255,255,255,.9)';p.beginPath();p.ellipse(29,33.5,4.2,2.2,-.4,0,7);p.fill();
  // The meter stays on the GPU: the scene is drawn into it there, and only
  // the tiny 64x36 result is read back for the light grid.
  const meter=tile(64,36).getContext('2d');
  const lens=tile(64,64), q=lens.getContext('2d');
  q.filter='blur(3.4px)';q.drawImage(drop,2,2,60,60);
  // Half-resolution sample plate: beads are blurred anyway, and the smaller
  // readback is four times cheaper each frame.
  const plate=tile(320,180).getContext('2d',{willReadFrequently:true});
  // Beads are only a few pixels wide on screen, so a 24x24 refraction map
  // looks the same as 48x48 and costs a quarter of the per-pixel work.
  const bead=tile(24,24);
  const beadPen=bead.getContext('2d');
  const patch=beadPen.createImageData(24,24);
  // Precompute a curved refraction map in local coordinates as a flat
  // array: [pixel index, u, v, highlight, shade] per sample.
  const rays=[];
  for(let y=0;y<24;y++)for(let x=0;x<24;x++){
    const u=(x-11.5)/12,v=(y-11.5)/12;
    const r2=u*u+v*v;
    if(r2>=1)continue;
    const bend=1/Math.sqrt(1.3-r2);
    const highlight=Math.exp(-((u+.31)**2+(v+.59)**2)*23);
    const shade=.93+.27*v-.23*r2;
    rays.push(4*(y*24+x),u*bend,v*bend,highlight*82,shade);
    patch.data[4*(y*24+x)+3]=215*Math.min(1,(1-r2)*3);
  }
  // Tiny condensation beads: a dark meniscus with a sharp corner glint.
  const mist=tile(24,24), mp=mist.getContext('2d');
  const rim=mp.createRadialGradient(11,10,0,12,12,12);
  rim.addColorStop(0,'rgba(228,244,255,.5)');
  rim.addColorStop(.4,'rgba(130,172,205,.2)');
  rim.addColorStop(.68,'rgba(12,26,42,.52)');
  rim.addColorStop(.86,'rgba(205,232,255,.48)');
  rim.addColorStop(1,'rgba(255,255,255,0)');
  mp.fillStyle=rim;mp.beginPath();mp.arc(12,12,11.5,0,7);mp.fill();
  const glint=mp.createRadialGradient(8,7,0,8,7,4.5);
  glint.addColorStop(0,'rgba(255,255,255,.92)');glint.addColorStop(1,'rgba(255,255,255,0)');
  mp.fillStyle=glint;mp.beginPath();mp.arc(8,7,4.5,0,7);mp.fill();
  return {drop,lens,meter,plate,bead,beadPen,patch,rays:new Float32Array(rays),mist};
}

// A still landscape gives the same light every frame, so keep the last grid.
// Video frames and landscape swaps miss the cache and are sampled again.
let lightCache=null;
function invalidateLight(){lightCache=null;}
function sampleLight(ctx,optics,scene,fogAlpha=0){
  const video=scene&&scene.tagName==='VIDEO';
  if(lightCache && lightCache.scene===scene && lightCache.fog===fogAlpha
    && (!video || lightCache.time===scene.currentTime))return lightCache.light;
  const m=optics.meter;
  // Sample the background source directly. Reading the main canvas back
  // would stall on the GPU and copy the whole frame every time.
  m.globalAlpha=1;
  m.drawImage(scene,0,0,64,36);
  if(fogAlpha>0){
    m.globalAlpha=fogAlpha;m.fillStyle='#c4d5e7';m.fillRect(0,0,64,36);
  }
  const source=m.getImageData(0,0,64,36).data;
  const light=new Float32Array(64*36);
  // Spread local highlights over nearby rain, strongest against dark backgrounds.
  for(let i=0;i<light.length;i++){
    const level=source[i*4+1]/255;
    if(level<.55)continue;
    const x=i%64,y=Math.floor(i/64);
    for(let j=Math.max(0,y-5);j<=Math.min(35,y+5);j++){
      for(let k=Math.max(0,x-5);k<=Math.min(63,x+5);k++){
        const r2=(j-y)**2+(k-x)**2;
        light[j*64+k]+=(level-.55)**2/(1+r2);
      }
    }
  }
  lightCache={scene,fog:fogAlpha,time:video?scene.currentTime:null,light:{source,light}};
  return lightCache.light;
}

// Water on the front glass. Sample the current image before compositing
// so neighbouring beads cannot recursively magnify one another.
function wetLens(ctx,t,optics,cloud,strength,wind){
  if(strength<=0)return;
  const {width:w,height:h}=ctx.canvas;
  const {plate,bead,beadPen,patch,rays,mist}=optics;
  plate.drawImage(ctx.canvas,0,0,320,180);
  const pixels=plate.getImageData(0,0,320,180).data;
  ctx.save();
  // Fine condensation beads stay on the glass between the larger drops.
  for(let i=0;i<strength*180;i++){
    const [a,b,c,d,e]=cloud[8000+i];
    const mr=h*(.0014+.0058*c*c*c);
    if(mr<.35)continue;
    const bloom=.78+.22*Math.sin(t*.35+d*7+e*11);
    ctx.globalAlpha=strength*(.26+.36*d)*bloom;
    ctx.drawImage(mist,w*a-mr,h*b-mr,mr*2,mr*2);
  }
  for(let i=0;i<strength*85;i++){
    const [a,b,c,d,e,f]=cloud[7300+i];
    const life=3+6*d;
    const clock=t/life+e, age=wrap(clock), cycle=Math.floor(clock);
    const r=h*(.002+.019*c**4)*Math.min(1,age*55);
    if(r<.5)continue;
    const x0=w*wrap(a+cycle*.3819), y0=h*wrap(b+cycle*.618);
    const slip=Math.max(0,age-.31);
    const distance=h*slip**2*c**6*1.6;
    // Express the curve as a function of distance. A sliding drop can leave
    // a stationary film even after seeking directly to the middle of a shot.
    const wave=Math.sin(f*6);
    const track=s=>x0+s*wind*.00066+.52*r*(Math.sin(s/h*39+f*6)-wave);
    const x=track(distance), y=y0+distance;
    const alpha=Math.min(1,(1-age)*6)*.82;
    if(distance>r*.6){
      const tail=Math.min(distance,h*.19);
      const stroke=ctx.createLinearGradient(0,y-tail,0,y);
      stroke.addColorStop(0,'#d9f6ff00');
      stroke.addColorStop(.8,'#badef025');
      stroke.addColorStop(1,'#27456130');
      ctx.globalAlpha=alpha;
      ctx.strokeStyle=stroke;ctx.lineWidth=r*.63;
      ctx.beginPath();
      for(let j=0;j<=16;j++){
        const s=distance-tail*(1-j/16);
        ctx.lineTo(track(s),y0+s);
      }
      ctx.stroke();
      // The film breaks into small beads behind the sliding drop.
      const beads=Math.min(5,Math.floor(tail/(r*.9)));
      for(let j=1;j<=beads;j++){
        const s=distance-tail*j/(beads+1), rr=r*(.34-.035*j);
        ctx.globalAlpha=alpha*(.62-.08*j);
        ctx.drawImage(mist,track(s)-rr,y0+s-rr,rr*2,rr*2);
      }
    }
    if(y>h+2*r || x < -2*r || x>w+2*r)continue;
    ctx.save();
    ctx.translate(x,y);
    ctx.scale(r,r*(1+.15*f+slip*c*.46));
    if(r>h*.005){
      // Inverted, curved sampling of nearby light through a convex bead.
      const radius=(24+33*c)*.5;
      const cx=x/w*319,cy=y/h*179;
      const data=patch.data;
      for(let ri=0;ri<rays.length;ri+=5){
        const index=rays[ri],u=rays[ri+1],v=rays[ri+2],spec=rays[ri+3],shade=rays[ri+4];
        let px=Math.round(cx-u*radius),py=Math.round(cy-v*radius);
        px=px<0?0:px>319?319:px;
        py=py<0?0:py>179?179:py;
        const k=4*(py*320+px);
        // Blue refracts a little more than red, leaving a faint colour fringe.
        let rx=Math.round(cx-u*radius*.965),ry=Math.round(cy-v*radius*.965);
        let bx=Math.round(cx-u*radius*1.035),by=Math.round(cy-v*radius*1.035);
        rx=rx<0?0:rx>319?319:rx;ry=ry<0?0:ry>179?179:ry;
        bx=bx<0?0:bx>319?319:bx;by=by<0?0:by>179?179:by;
        data[index]=pixels[4*(ry*320+rx)]*shade+spec;
        data[index+1]=pixels[k+1]*shade+spec;
        data[index+2]=pixels[4*(by*320+bx)]*shade+spec;
      }
      beadPen.putImageData(patch,0,0);
      ctx.globalAlpha=alpha;
      ctx.drawImage(bead,-1,-1,2,2);
    }
    ctx.globalAlpha=alpha*.54;
    ctx.drawImage(optics.lens,-1.18,-1.18,2.36,2.36);
    ctx.restore();
  }
  ctx.restore();
}
