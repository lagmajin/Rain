// Metres, shared by the catchment solver, visible soil and leaf drift.
function pineSoil(){
  const h=new Float32Array(128*96);
  // Stationary clods and eroded banks at two scales, shared by water and soil.
  function relief(x,z){
    const a=Math.floor(x),b=Math.floor(z);
    const f=x-a,g=z-b,u=f*f*(3-2*f),v=g*g*(3-2*g);
    function sample(i,j){
      let k=Math.imul(i,374761393)+Math.imul(j,668265263);
      k=Math.imul(k^(k>>>13),1274126177);
      return ((k^(k>>>16))>>>0)/4294967296-.5;
    }
    return (1-v)*((1-u)*sample(a,b)+u*sample(a+1,b))
      +v*((1-u)*sample(a,b+1)+u*sample(a+1,b+1));
  }
  for(let i=0;i<h.length;i++){
    const x=(i%128+.5)/8-8,z=(Math.floor(i/128)+.5)/8+1;
    // Isolated hollows on cross-cutting ridges, no central drainage axis.
    const u=x+.13*Math.sin(5*z+2*x),v=z+.1*Math.sin(4*x-z);
    const hollow=(a,b,w,d)=>Math.exp(-(((u-a)/w)**2+((v-b)/d)**2));
    const bank=relief(2.6*x+.7*z,2.2*z-.4*x);
    const clod=relief(6.3*x,5.9*z);
    h[i]=.066+.037*bank+.021*clod+.024*Math.max(0,bank+clod-.18)
      +.009*Math.sin(2.7*z+1.3*x)+.008*Math.cos(3.1*x-1.5*z)
      +.004*Math.sin(9*z+7*x)+.003*Math.cos(13*x-8*z)
      -.041*hollow(-1.25,3.35,.91,.58)-.047*hollow(.95,4.55,1.13,.7)
      -.026*hollow(2.64,3.1,.56,.46)-.021*hollow(-2.85,5.6,1.2,.54);
  }
  return h;
}

function pineStones(heights){
  let seed=37;
  const rnd=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
  const positions=[],colors=[];
  for(let i=0;i<350;i++){
    const z=1.2+6*rnd(),x=(rnd()-.5)*Math.min(13,2.1*z);
    const y=heights[Math.floor((z-1)*8)*128+Math.floor((x+8)*8)];
    const a=rnd()*6.283,s=Math.sin(a),c=Math.cos(a),r=.012+.065*rnd()**3;
    const tone=rnd(),tint=[.24+tone*.23,.23+tone*.21,.22+tone*.18];
    const point=(u,h,v)=>[x+r*(c*u-s*v),y+r*h,z+r*(s*u+c*v)];
    const tri=(p,q,b,k)=>{
      positions.push(...p,...q,...b);
      for(let j=0;j<3;j++)colors.push(...tint.map(v=>v*k));
    };
      const top=point(.13,.45+rnd()*.6,.08);
      const ring=Array.from({length:8},(_,i)=>point(Math.cos(i*.785)*(.7+.4*rnd()),-.16,Math.sin(i*.785)*.8));
      for(let i=0;i<8;i++)tri(top,ring[i],ring[(i+1)%8],.65+.5*rnd());
  }
  return {positions,colors};
}
