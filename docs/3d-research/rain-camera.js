function createRainCamera({W,H,lamp,norm,cross,cameraHeight=1.65,setback=0,fovDegrees=44,aimX=.5,aimY=-.35}){
// ---- math ----
function perspective(fovy,asp,n,f){const t=1/Math.tan(fovy/2);return new Float32Array([t/asp,0,0,0, 0,t,0,0, 0,0,(f+n)/(n-f),-1, 0,0,2*f*n/(n-f),0])}
function lookAt(e,c,u){
  const z=[e[0]-c[0],e[1]-c[1],e[2]-c[2]],zl=Math.hypot(...z);z[0]/=zl;z[1]/=zl;z[2]/=zl;
  const x=[u[1]*z[2]-u[2]*z[1],u[2]*z[0]-u[0]*z[2],u[0]*z[1]-u[1]*z[0]],xl=Math.hypot(...x);x[0]/=xl;x[1]/=xl;x[2]/=xl;
  const y=[z[1]*x[2]-z[2]*x[1],z[2]*x[0]-z[0]*x[2],z[0]*x[1]-z[1]*x[0]];
  return new Float32Array([x[0],y[0],z[0],0, x[1],y[1],z[1],0, x[2],y[2],z[2],0, -(x[0]*e[0]+x[1]*e[1]+x[2]*e[2]),-(y[0]*e[0]+y[1]*e[1]+y[2]*e[2]),-(z[0]*e[0]+z[1]*e[1]+z[2]*e[2]),1]);
}
function mul(a,b){const o=new Float32Array(16);for(let c=0;c<4;c++)for(let r=0;r<4;r++){let s=0;for(let k=0;k<4;k++)s+=a[k*4+r]*b[c*4+k];o[c*4+r]=s}return o}
const eye=[0,cameraHeight,-setback], fov=fovDegrees*Math.PI/180;
const camTarget=[aimX,aimY,12]; // default pitch keeps wet road and lamp reflection in frame
const view=lookAt(eye,camTarget,[0,1,0]);
const proj=perspective(fov,W/H,0.08,250);
const vp=mul(proj,view);
const fwd=norm([camTarget[0]-eye[0],camTarget[1]-eye[1],camTarget[2]-eye[2]]);
const right=norm(cross(fwd,[0,1,0])), up=cross(right,fwd), tanH=Math.tan(fov/2);
const lampClip=[vp[0]*lamp[0]+vp[4]*lamp[1]+vp[8]*lamp[2]+vp[12], vp[1]*lamp[0]+vp[5]*lamp[1]+vp[9]*lamp[2]+vp[13], vp[3]*lamp[0]+vp[7]*lamp[1]+vp[11]*lamp[2]+vp[15]];
const lampUV=[lampClip[0]/lampClip[2]*0.5+0.5, lampClip[1]/lampClip[2]*0.5+0.5];
// mirrored camera (planar reflection about y=0)
const M=new Float32Array([1,0,0,0, 0,-1,0,0, 0,0,1,0, 0,0,0,1]);
const viewM=mul(view,M), vpM=mul(proj,viewM);
const eyeM=[eye[0],-eye[1],eye[2]], fwdM=[fwd[0],-fwd[1],fwd[2]], rightM=[right[0],-right[1],right[2]], upM=[up[0],-up[1],up[2]];
  return {eye,fov,vp,fwd,right,up,tanH,lampUV,vpM,eyeM,fwdM,rightM,upM};
}
