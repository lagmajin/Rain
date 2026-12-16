'use strict';

// Linear air resistance, SI units, positive y down. The relaxation time
// makes gravity balance drag at the particle's calibrated terminal speed.
// Freeze the local air field over a tick and integrate drag exactly.
function advanceParticle(p,dt,time,fall,wind,gust,shared,phase,depth,snow){
  const tau=fall/9.81;
  const response=-Math.expm1(-dt/tau);
  const local=.7*p.x+.31*depth+.23*p.y;
  const wave=(1-shared)*(.68*Math.sin(time*2+local)+.24*Math.sin(time*4+phase))
    +shared*.87*Math.sin(.93*time+depth*.06);
  // Snow swings widely; rain picks up a smaller, faster crosswind ripple
  // with its own phase so neighbouring drops do not move in unison.
  const flutter=snow?.26*Math.sin(3*time+phase)+.085*Math.sin(5.3*time+phase*1.7)
    :.085*Math.sin(4.1*time+phase*2.3)+.03*Math.sin(7.3*time+phase);
  const airX=wind+gust*(.55+Math.abs(wind))*wave+flutter;
  const airY=9.81*tau+fall*.035*Math.min(1,gust)*Math.sin(time*2.4+local+phase);
  const airZ=(snow?.12:.055)*Math.min(1,gust)*Math.sin(1.7*time+phase)-p.z;
  const ax=(airX-p.vx)*response,ay=(airY-p.vy)*response,az=(airZ-p.vz)*response;
  p.x+=airX*dt-tau*ax;
  p.y+=airY*dt-tau*ay;
  p.z+=airZ*dt-tau*az;
  p.vx+=ax;p.vy+=ay;p.vz+=az;
}

// Cache only whole ticks. Fractional samples never feed back into motion.
// On backward seeks replay from this particle's birth, not the movie start.
const particleStates=[];
function simulateParticle(id,birth,age,origin,fall,wind,gust,shared,phase,depth,snow){
  const dt=Math.min(.125,Math.max(1/60,.06/fall));
  const ticks=Math.floor(age/dt);
  let p=particleStates[id];
  if(!p||p.birth!==birth||p.origin!==origin||p.fall!==fall||p.wind!==wind||
     p.gust!==gust||p.shared!==shared||p.depth!==depth||p.phase!==phase||
     p.snow!==snow||p.tick>ticks){
    p=particleStates[id]={birth,origin,fall,wind,gust,shared,phase,depth,snow,
      tick:0,x:origin,y:0,z:0,vx:wind,vy:fall,vz:0};
  }
  while(p.tick<ticks){
    advanceParticle(p,dt,birth+p.tick*dt,fall,wind,gust,shared,phase,depth,snow);
    p.tick++;
  }
  const result={x:p.x,y:p.y,z:p.z,vx:p.vx,vy:p.vy,vz:p.vz};
  advanceParticle(result,age-ticks*dt,birth+ticks*dt,fall,wind,gust,shared,phase,depth,snow);
  result.x-=origin;
  return result;
}
