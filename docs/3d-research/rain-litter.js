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

function pineStones(heights,depths){
  let seed=37;
  const rnd=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
  const positions=[],colors=[],w=1024,h=768;
  const field=new Float32Array(w*h*2),coarse=new Float32Array(256*192);
  const at=(arr,x,z)=>arr[Math.floor((z-1)*8)*128+Math.floor((x+8)*8)];
  function soil(x,z){
    const u=(x+8)*8-.5,v=(z-1)*8-.5,i=Math.floor(u),j=Math.floor(v);
    const f=u-i,g=v-j,k=j*128+i;
    return (1-g)*((1-f)*heights[k]+f*heights[k+1])+g*((1-f)*heights[k+128]+f*heights[k+129]);
  }
  // Project the upper envelope of the actual triangles into the wave grid.
  function tri(a,b,c,tint){
    positions.push(...a,...b,...c);colors.push(...tint,...tint,...tint);
    const ux=b[0]-a[0],uz=b[2]-a[2],vx=c[0]-a[0],vz=c[2]-a[2],det=ux*vz-uz*vx;
    if(Math.abs(det)<1e-10)return;
    const lo=Math.floor((8+Math.min(a[0],b[0],c[0]))*64),hi=(8+Math.max(a[0],b[0],c[0]))*64;
    const top=Math.floor((Math.min(a[2],b[2],c[2])-1)*64),end=(Math.max(a[2],b[2],c[2])-1)*64;
    for(let j=top;j<end;j++)for(let i=lo;i<hi;i++){
      const x=(i+.5)/64-8,z=(j+.5)/64+1,dx=x-a[0],dz=z-a[2];
      const u=(dx*vz-dz*vx)/det,v=(ux*dz-uz*dx)/det;
      if(u<0||v<0||u+v>1)continue;
      const height=a[1]+u*(b[1]-a[1])+v*(c[1]-a[1])-soil(x,z),k=2*(j*w+i);
      if(height>field[k]){field[k]=height;field[k+1]=tint[0];}
    }
  }
  let count=0;
  for(let i=0;i<2300;i++){
    const z=1.25+6*rnd(),x=(rnd()-.5)*Math.min(13,2.1*z);
    if(i>=350&&at(depths,x,z)<.001)continue;
    count++;
    const y=soil(x,z),a=rnd()*6.283,s=Math.sin(a),c=Math.cos(a);
    const r=.016+(i<350?.062:.041)*rnd()**2,thick=r*(.27+.46*rnd());
    const tone=.30+.23*rnd(),aspect=.58+.36*rnd();
    const point=(u,h,v)=>[x+r*(c*u-s*v),y+h,z+r*(s*u+c*v)];
    const ring=(scale,height)=>Array.from({length:8},(_,j)=>{
      const t=j*Math.PI/4,k=scale*(.84+.3*rnd());
      return point(Math.cos(t)*k,height,Math.sin(t)*k*aspect);
    });
    const base=ring(1,-.009),rim=ring(.93,thick*.37),cap=ring(.59,thick*.83);
    const top=point(.1,thick,-.07),bottom=point(0,-.018,0);
    for(let j=0;j<8;j++){
      const k=(j+1)%8,t=tone*(.87+.18*rnd()),color=[t,t*.94,t*.86];
      for(const [l,u] of [[base,rim],[rim,cap]]){
        tri(l[j],u[j],u[k],color);tri(l[j],u[k],l[k],color);
      }
      tri(top,cap[k],cap[j],color);tri(bottom,base[j],base[k],color);
    }
  }
  for(let j=0;j<h;j++)for(let i=0;i<w;i++)
    coarse[(j>>2)*256+(i>>2)]+=field[2*(j*w+i)]/16;
  return {positions,colors,count,field,coarse};
}
