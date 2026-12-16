'use strict';

// Approximate terminal velocity in m/s for a drop diameter in millimetres.
// Atlas et al. fit, with a linear continuation for drizzle below 0.5 mm.
function terminalSpeed(mm){
  return mm<.5 ? 4.04*mm : 9.65-10.3*Math.exp(-.6*mm);
}

// The displacement and shutter trail use the same wind field. Larger drops
// lag behind gusts. Integrating analytically makes seeking deterministic.
function airPath(time,flow,phase,mm,wind,gust,coherence=0){
  const response=1/(1+.24*mm);
  const t=time-.095*mm;
  const wave=.52*Math.sin(t*1.42+flow)+.16*Math.sin(t*3.3+flow*1.7)
    +.043*Math.sin(t*6.7+phase);
  const local=(.62+Math.abs(wind))*wave+.28*Math.sin(phase)*time;
  // A broad front has almost the same phase across nearby depth layers.
  // Smaller eddies still vary, so adjacent drops never lock into one line.
  const front=coherence*(.4+Math.abs(wind))*(
    .71*Math.sin(.82*t+.055*flow)+.072*Math.sin(2.23*t+.12*flow));
  return wind*time*(.71+.37*response)
    +gust*response*((1-.87*coherence)*local+front);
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
  p.strokeStyle='#f7fcff';p.lineCap='round';p.lineWidth=5;
  p.beginPath();p.arc(24,24,13,3.8,4.95);p.stroke();
  p.fillStyle='white';p.beginPath();p.ellipse(29,34,6,3,-.4,0,7);p.fill();
  const meter=tile(64,36).getContext('2d',{willReadFrequently:true});
  const lens=tile(64,64), q=lens.getContext('2d');
  q.filter='blur(3.4px)';q.drawImage(drop,2,2,60,60);
  const plate=tile(640,360).getContext('2d',{willReadFrequently:true});
  const bead=tile(48,48);
  const patch=bead.getContext('2d').createImageData(48,48);
  // Precompute a curved refraction map in local coordinates.
  const rays=[];
  for(let y=0;y<48;y++)for(let x=0;x<48;x++){
    const u=(x-23.5)/24,v=(y-23.5)/24;
    const r2=u*u+v*v;
    if(r2>=1)continue;
    const bend=1/Math.sqrt(1.3-r2);
    const highlight=Math.exp(-((u+.31)**2+(v+.59)**2)*23);
    const shade=.93+.27*v-.23*r2;
    rays.push([4*(y*48+x),u*bend,v*bend,highlight*82,shade]);
    patch.data[4*(y*48+x)+3]=215*Math.min(1,(1-r2)*3);
  }
  return {drop,lens,meter,plate,bead,patch,rays};
}

function sampleLight(ctx,optics){
  const m=optics.meter;
  m.drawImage(ctx.canvas,0,0,64,36);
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
  return {source,light};
}

// Water on the front glass. Sample the current image before compositing
// so neighbouring beads cannot recursively magnify one another.
function wetLens(ctx,t,optics,cloud,strength,wind){
  if(strength<=0)return;
  const {width:w,height:h}=ctx.canvas;
  const {plate,bead,patch,rays}=optics;
  plate.drawImage(ctx.canvas,0,0,640,360);
  const pixels=plate.getImageData(0,0,640,360).data;
  ctx.save();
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
    const track=s=>x0+s*wind*.00066+.52*r*(Math.sin(s/h*39+f*6)-Math.sin(f*6));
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
    }
    if(y>h+2*r || x < -2*r || x>w+2*r)continue;
    ctx.save();
    ctx.translate(x,y);
    ctx.scale(r,r*(1+.15*f+slip*c*.46));
    if(r>h*.005){
      // Inverted, curved sampling of nearby light through a convex bead.
      const radius=24+33*c;
      const cx=x/w*639,cy=y/h*359;
      const data=patch.data;
      for(const [index,u,v,spec,shade] of rays){
        const px=Math.max(0,Math.min(639,Math.round(cx-u*radius)));
        const py=Math.max(0,Math.min(359,Math.round(cy-v*radius)));
        const k=4*(py*640+px);
        for(let j=0;j<3;j++)data[index+j]=pixels[k+j]*shade+spec;
      }
      bead.getContext('2d').putImageData(patch,0,0);
      ctx.globalAlpha=alpha;
      ctx.drawImage(bead,-1,-1,2,2);
    }
    ctx.globalAlpha=alpha*.54;
    ctx.drawImage(optics.lens,-1.18,-1.18,2.36,2.36);
    ctx.restore();
  }
  ctx.restore();
}
