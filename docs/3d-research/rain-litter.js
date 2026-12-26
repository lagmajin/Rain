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
  const normals=[],clusters=[];
  // Separate worn cobbles from angular chips. Share each radial profile
  // across the rings so a chipped edge continues down the side.
  const signedPow=(v,e)=>Math.sign(v)*Math.abs(v)**e;
  for(let i=0;i<1950;i++){
    let z=1.25+6*rnd(),x=(rnd()-.5)*Math.min(13,2.1*z);
    const chip=clusters.length&&rnd()<.46;
    if(chip){
      const [cx,cz]=clusters[Math.floor(rnd()*clusters.length)];
      x=cx+(rnd()-rnd())*.48;z=cz+(rnd()-rnd())*.31;
      if(z<1.2)continue;
    }
    if(i>=280&&at(depths,x,z)<.001)continue;
    if(!chip&&rnd()<.24)clusters.push([x,z]);
    count++;
    const y=soil(x,z),a=rnd()*6.283,s=Math.sin(a),c=Math.cos(a);
    const r=chip?.009+.019*rnd():.015+.059*rnd()**2;
    const worn=rnd()<.58,aspect=.42+.53*rnd(),power=worn?.92:.56+.27*rnd();
    const thick=r*(.22+.42*rnd()),buried=thick*(.08+.44*rnd());
    const tilt=(rnd()-.5)*.56,skew=(rnd()-.5)*.46;
    const tone=.21+.23*rnd(),warm=rnd()-.5;
    const color=[tone*(1+.24*warm),tone*.95,tone*(.91-.23*warm)];
    const point=(u,v,t)=>[x+r*(c*u-s*v),y+thick*(t+u*tilt)-buried,z+r*(s*u+c*v)];
    const sides=r<.025?7:worn?14:10;
    const profile=Array.from({length:sides},(_,j)=>{
      const t=(j+.34*rnd())*2*Math.PI/sides;
      const k=1+(rnd()-.5)*(worn?.12:.34);
      return [k*signedPow(Math.cos(t),power),k*aspect*signedPow(Math.sin(t),power)];
    });
    const ring=(scale,height)=>profile.map(([u,v])=>
      point(u*scale+skew*height,v*scale*(1+.13*u),height+.1*(rnd()-.5)));
    const rings=[ring(.87,-.65),ring(1,.17),ring(worn?.82:.92,.63),ring(worn?.46:.68,.91)];
    const top=point(skew,0,1),bottom=point(0,0,-.9);
    const sums=new Map(),vertices=[];
    function face(a,b,c){
      tri(a,b,c,color);
      const u=b.map((v,k)=>v-a[k]),v=c.map((q,k)=>q-a[k]);
      const normal=[u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]];
      for(const p of [a,b,c]){
        if(!sums.has(p))sums.set(p,[0,0,0]);
        const n=sums.get(p);
        for(let k=0;k<3;k++)n[k]+=normal[k];
        vertices.push(p);
      }
    }
    for(let j=0;j<sides;j++){
      const k=(j+1)%sides;
      for(let m=1;m<rings.length;m++){
        const l=rings[m-1],u=rings[m];
        face(l[j],u[j],u[k]);face(l[j],u[k],l[k]);
      }
      face(top,rings[3][k],rings[3][j]);face(bottom,rings[0][j],rings[0][k]);
    }
    // Normalize once per shared vertex before expanding the triangle list.
    for(const n of sums.values()){
      const len=Math.hypot(...n)||1;
      for(let k=0;k<3;k++)n[k]/=len;
    }
    for(const p of vertices)normals.push(...sums.get(p),worn?.88:.46);
  }
  for(let j=0;j<h;j++)for(let i=0;i<w;i++)
    coarse[(j>>2)*256+(i>>2)]+=field[2*(j*w+i)]/16;
  return {positions,colors,rockNormals:normals,count,field,coarse};
}
