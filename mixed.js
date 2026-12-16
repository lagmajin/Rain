'use strict';

// Closed form for dv/dt = g (1 - v |v| / terminal²), positive down.
// Start just above the image at 85% of terminal speed. Solving the two
// signs separately also handles the upward leg after a collision.
function verticalPath(terminal,height,rebound){
  const tau=terminal/9.81,unit=tau*terminal;
  const initial=Math.atanh(.85),base=Math.log(Math.cosh(initial));
  const end=Math.acosh(Math.exp(height/unit+base));
  const hit=tau*(end-initial);
  const impact=terminal*Math.tanh(end);
  let duration=hit,incoming=impact;
  const hops=[];
  for(let n=0;n<3&&rebound>0;n++){
    const up=incoming*rebound;
    const angle=Math.atan(up/terminal);
    const apex=angle*tau;
    const lift=.5*Math.log1p((up/terminal)**2);
    const descent=Math.asinh(up/terminal);
    const span=apex+tau*descent;
    hops.push({start:duration,angle,apex,lift,span});
    incoming=terminal*Math.tanh(descent);
    duration+=span;
  }
  return {terminal,height,tau,unit,initial,base,hit,impact,hops,duration};
}

function flightSample(path,age){
  const {hit,initial,tau,unit,base,terminal,height,hops}=path;
  if(age<hit){
    const a=initial+age/tau;
    return {y:unit*(Math.log(Math.cosh(a))-base),vy:terminal*Math.tanh(a),bounces:0};
  }
  for(let i=0;i<hops.length;i++){
    const hop=hops[i],dt=age-hop.start;
    if(dt>=hop.span)continue;
    const a=(dt-hop.apex)/tau;
    const y=height-unit*(hop.lift-(a<0?-Math.log(Math.cos(a)):Math.log(Math.cosh(a))));
    return {y,vy:terminal*(a<0?Math.tan(a):Math.tanh(a)),bounces:i+1};
  }
  return null;
}

// For each sinusoidal gust solve dvx/dt = (air - vx) / tau in steady state.
// Its velocity lags the air by atan(omega*tau); integrate for the shutter.
function windIntegral(t,tau,omega,phase){
  const lag=omega*tau;
  const angle=omega*t+phase;
  return -(Math.cos(angle)+lag*Math.sin(angle))/(omega*(1+lag*lag));
}

// Wet-bulb temperature is an artistic proxy for melt fraction. A range of
// crystal sizes allows dry flakes and liquid drops at the same temperature.
function meltFraction(temperature,seed){
  const f=Math.max(0,Math.min(1,(temperature+1.65-2.6*seed)/1.45));
  return f*f*(3-2*f);
}

function mixedWeather(ctx,t,options,near,far){
  const {hail,gain,center,temperature,elasticity,wind,shutter,ground}=options;
  if(!gain)return;
  const scale=ctx.canvas.height/720,w=ctx.canvas.width/scale;
  const horizon=ground===100?365:ground*7.2;
  ctx.save();ctx.scale(scale,scale);ctx.lineCap='round';
  for(let i=0;i<(hail?1380:2100);i++){
    const [a,b,c,d,e,f]=cloud[i];
    const depth=1.05+15*c**1.38;
    if(depth<=near||depth>far)continue;
    const pixels=835/depth;
    const melt=hail?0:meltFraction(temperature,e);
    const diameter=hail?4+13*d*d:(6+10*d)*(1-.78*melt);
    const speed=hail?Math.sqrt(diameter)*3.6:(.66+.95*d)*(1-melt)+melt*terminalSpeed(diameter);
    const radius=.55+pixels*diameter*.0005;
    const floor=horizon+1.65*pixels;
    const bottom=Math.min(floor,850);
    const height=(bottom+100)/pixels;
    const bounce=elasticity*(.7+.3*e);
    const path=verticalPath(speed,height,hail&&floor<=850?bounce:0);
    const period=path.duration+.025;
    const clock=b+t/period,age=wrap(clock)*period,turn=Math.floor(clock);
    const q=flightSample(path,age);
    if(!q)continue;
    const phase=f*6.283,flow=.28*depth+a*1.6;
    const flutter=hail?0:(1-melt)*.094;
    const windScale=hail?.45:.97;
    const drift=u=>windScale*(wind*u+(.55+Math.abs(wind))*(
      .59*windIntegral(u,path.tau,1.47,flow)+.29*windIntegral(u,path.tau,3.7,phase)))
      +flutter*Math.sin(phase+u*(2+d));
    const impact=t-age+path.hit;
    // Friction slows lateral travel after the first bounce. Deflection
    // depends on the individual ice grain rather than the render frame.
    const lateral=u=>u<=impact?drift(u):
      drift(impact)+.53*(drift(u)-drift(impact))+(d-.5)*(u-impact)*.86;
    const x=wrap(a+turn*.618034+center-.5+(lateral(t)-drift(t-age))*pixels/(w+160))*(w+160)-80;
    const y=q.y*pixels-100;
    if(y<-75||y>795)continue;
    const dt=Math.min(age,shutter*.001);
    const dx=(lateral(t)-lateral(t-dt))*pixels;
    const prior=flightSample(path,age-dt);
    const dy=prior?(q.y-prior.y)*pixels:speed*dt*pixels;
    const intensity=gain*(.52+.46*f)*Math.exp(-depth*.042);
    const blur=Math.hypot(dx,dy);
    const fade=Math.min(1,(period-age-.025)*16);
    ctx.globalAlpha=intensity*Math.max(0,fade);
    if(hail){
      if(q.bounces){
        const lift=Math.max(0,floor-y);
        ctx.fillStyle='#182230';ctx.globalAlpha*=.45*Math.exp(-lift/26);
        ctx.beginPath();ctx.ellipse(x,floor,radius*1.5,.55*radius,0,0,Math.PI*2);ctx.fill();
      }
      ctx.globalAlpha=intensity*Math.max(0,fade)*Math.min(1,(radius*3+3)/(blur+1));
      ctx.strokeStyle='#c0d6e9';ctx.lineWidth=radius*1.8;
      ctx.beginPath();ctx.moveTo(x,y);
      if(prior&&prior.bounces!==q.bounces){
        const n=q.bounces-1;
        const crossing=path.hops[n].start;
        ctx.lineTo(x-(lateral(t)-lateral(t-age+crossing))*pixels,floor);
      }
      ctx.lineTo(x-dx,y-dy);ctx.stroke();
      ctx.fillStyle='#f5fcff';ctx.beginPath();
      ctx.ellipse(x-radius*.28,y-radius*.28,radius*.58,radius*.34,phase+7*t,0,Math.PI*2);ctx.fill();
    }else{
      if(melt>0){
        ctx.globalAlpha=intensity*melt*.76;ctx.lineWidth=radius*1.32;ctx.strokeStyle='#deefff';
        ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(x-dx,y-dy);ctx.stroke();
      }
      if(melt<1){
        ctx.globalAlpha=intensity*(1-melt)*Math.min(1,(4+radius*3)/(1+blur));
        ctx.fillStyle='#eff7ff';ctx.beginPath();
        ctx.ellipse(x-dx*.5,y-dy*.5,radius+blur*.27,radius*(.72+.22*Math.sin(phase+t*4)),
          blur>3?Math.atan2(dy,dx):phase+t*2,0,2*Math.PI);ctx.fill();
      }
    }
  }
  ctx.restore();
}
