'use strict';

// Track a user-drawn polygon by matching texture inside it. The template has
// both a fixed reference and a slowly updated copy to limit long-term drift.
// Sorted, disjoint half-open intervals use the movie's time in seconds.
// An effect returns on the first frame of the following visible shot.
function validIntervals(ranges){
  return ranges===undefined||Array.isArray(ranges)&&ranges.length<=2000&&
    ranges.every((r,i)=>Array.isArray(r)&&r.length===2&&r.every(Number.isFinite)&&
      r[0]>=0&&r[1]>r[0]&&(!i||ranges[i-1][1]<r[0]));
}
function inInterval(ranges,t){
  let lo=0,hi=ranges?.length??0;
  while(lo<hi){
    const i=(lo+hi)>>1;
    if(ranges[i][1]<=t)lo=i+1;
    else hi=i;
  }
  return lo<(ranges?.length??0)&&t>=ranges[lo][0];
}
function editIntervals(ranges=[],start,end,add=true){
  const out=[];
  for(const [a,b] of ranges){
    if(b<start||a>end){out.push([a,b]);continue}
    if(add){start=Math.min(a,start);end=Math.max(b,end)}
    else{
      if(a<start)out.push([a,start]);
      if(b>end)out.push([end,b]);
    }
  }
  if(add)out.push([start,end]);
  return out.sort((a,b)=>a[0]-b[0]);
}

function maskCenter(points){
  const x=points.map(p=>p[0]), y=points.map(p=>p[1]);
  return [(Math.min(...x)+Math.max(...x))/2,(Math.min(...y)+Math.max(...y))/2];
}

function maskPose(keys,t){
  const zero=[0,0,0,1];
  if(!keys?.length)return zero;
  if(t<=keys[0][0])return keys[0];
  if(t>=keys.at(-1)[0])return keys.at(-1);
  let lo=0,hi=keys.length-1;
  while(hi-lo>1){
    const mid=(lo+hi)>>1;
    if(keys[mid][0]<=t)lo=mid;
    else hi=mid;
  }
  const a=keys[lo],b=keys[hi],f=(t-a[0])/(b[0]-a[0]);
  const result=a.slice(0,4).map((v,j)=>v+f*(b[j]-v));
  if(a.length===5||b.length===5)result.push((1-f)*(a[4]??0)+f*(b[4]??0));
  return result;
}

// Rotation in degrees is stored as an optional fifth value for compatibility
// with translation-only profiles. Transform in image pixels, not UV space.
function projectPoint(x,y,cx,cy,pose,w,h){
  const [,dx,dy,scale,degrees=0]=pose;
  const angle=degrees*Math.PI/180;
  const u=(x-cx)*w*scale,v=(y-cy)*h*scale;
  return [(cx+dx)*w+u*Math.cos(angle)-v*Math.sin(angle),
          (cy+dy)*h+u*Math.sin(angle)+v*Math.cos(angle)];
}

function moveOutline(points,pose,w=1,h=1){
  const [cx,cy]=maskCenter(points);
  if(!pose[4])return points.map(([x,y])=>[cx+pose[1]+(x-cx)*pose[3],cy+pose[2]+(y-cy)*pose[3]]);
  return points.map(([x,y])=>{
    const [u,v]=projectPoint(x,y,cx,cy,pose,w,h);
    return [u/w,v/h];
  });
}

function containsPoint(points,x,y){
  let inside=false;
  for(let i=0,j=points.length-1;i<points.length;j=i++){
    const [a,b]=points[i],[c,d]=points[j];
    if((y>b)!==(y>d) && x<a+(c-a)*(y-b)/(d-b))inside=!inside;
  }
  return inside;
}

// A broader search with a faster updating appearance model. More tolerant
// of rapid lateral motion, but less conservative around similar textures.
const wideSearch=Object.freeze({grid:13,mix:.02,adapt:.353,penalty:.175,
  scaleCost:.011,inertia:.573,range:.404,scaleStep:.023,refine:true});

// Skip all four neighbors of a bilinear sample if any is covered.
function covered(mask,k,w){
  return mask[k]||mask[k+1]||mask[k+w]||mask[k+w+1];
}

class TextureTracker{
  constructor(frame,width,height,points,options={}){
    this.options={refine:true,grid:15,mix:.22,adapt:.1,penalty:.035,scaleCost:.012,
      inertia:.52,range:.22,scaleStep:.045,...options};
    this.w=width;this.h=height;
    const [cx,cy]=maskCenter(points);
    this.x=this.baseX=cx*width;
    this.y=this.baseY=cy*height;
    this.vx=this.vy=0;
    this.scale=1;this.angle=0;
    const halfW=Math.max(...points.map(p=>Math.abs(p[0]-cx)*width));
    const halfH=Math.max(...points.map(p=>Math.abs(p[1]-cy)*height));
    this.radius=Math.min(halfW,halfH);
    const xs=[],ys=[],n=this.options.grid;
    for(let j=0;j<n;j++)for(let i=0;i<n;i++){
      const u=halfW*(2*(i+.5)/n-1),v=halfH*(2*(j+.5)/n-1);
      if(frame.blocked&&covered(frame.blocked,Math.floor(this.y+v-.5)*width+Math.floor(this.x+u-.5),width))continue;
      if(containsPoint(points,cx+u/width,cy+v/height)){
        xs.push(u);ys.push(v);
      }
    }
    if(this.radius<3 || xs.length<20)throw new Error('もう少し大きく、面積のある範囲を囲んでください。');
    this.xs=Float32Array.from(xs);
    this.ys=Float32Array.from(ys);
    this.patch=new Float32Array(xs.length);
    this.template=new Float32Array(xs.length);
    this.anchor=new Float32Array(xs.length);
    if(!this.extract(frame,this.x,this.y,1))throw new Error('明暗の差がある部分も含めて囲んでください。');
    if(this.options.refine){
      this.detail=new TextureTracker(frame,width,height,points,{grid:this.options.rotate?39:31,refine:false});
    }
    this.anchor.set(this.patch);
    this.template.set(this.patch);
  }

  extract(frame,x,y,s,angle=0){
    const c=s*Math.cos(angle),d=s*Math.sin(angle);
    const {w,h,xs,ys,patch}=this;
    const blocked=frame.blocked;
    let sum=0,sq=0,clipped=0,count=0;
    for(let i=0;i<patch.length;i++){
      let px=x+xs[i]*c-ys[i]*d-.5,py=y+ys[i]*c+xs[i]*d-.5;
      if(px<0||py<0||px>=w-1||py>=h-1){
        clipped++;
        px=Math.max(0,Math.min(w-1.01,px));py=Math.max(0,Math.min(h-1.01,py));
      }
      const ix=Math.floor(px),iy=Math.floor(py);
      const k=iy*w+ix,u=px-ix,v=py-iy;
      if(blocked&&covered(blocked,k,w)){patch[i]=NaN;continue}
      count++;
      const val=(frame[k]*(1-u)+frame[k+1]*u)*(1-v)+(frame[k+w]*(1-u)+frame[k+w+1]*u)*v;
      patch[i]=val;sum+=val;sq+=val*val;
    }
    this.visible=count;
    if(count<Math.max(16,patch.length*.07))return false;
    const mean=sum/count;
    const variance=sq/count-mean*mean;
    if(clipped>patch.length*.3 || variance<12)return false;
    const inv=1/Math.sqrt(variance);
    for(let i=0;i<patch.length;i++)patch[i]=(patch[i]-mean)*inv;
    return true;
  }

  // The visible subset of the reference no longer has zero mean or unit
  // variance. Normalize it again before comparing with the current frame.
  similarity(reference){
    const {patch,visible}=this;
    let dot=0;
    if(visible===patch.length){
      for(let i=0;i<patch.length;i++)dot+=patch[i]*reference[i];
      return dot/visible;
    }
    let sum=0,squares=0;
    for(let i=0;i<patch.length;i++){
      if(Number.isNaN(patch[i]))continue;
      const r=reference[i];
      sum+=r;squares+=r*r;dot+=r*patch[i];
    }
    const norm=visible*squares-sum*sum;
    return norm>1e-6?dot/Math.sqrt(norm):-1;
  }

  step(frame){
    const {options:o,patch,anchor,template}=this;
    const x=this.x+this.vx*o.inertia,y=this.y+this.vy*o.inertia;
    const range=Math.min(36,Math.max(8,this.radius*this.scale*2*o.range));
    let best=-Infinity,result=null;
    const test=(px,py,s,angle=this.angle)=>{
      if(s<.35||s>3||!this.extract(frame,px,py,s,angle))return;
      const confidence=this.similarity(anchor)*o.mix+this.similarity(template)*(1-o.mix);
      const error=((px-x)**2+(py-y)**2)/(range*range);
      // A narrow visible strip is ambiguous. Prefer a nearby solution to
      // jumping to an unrelated edge when only a few columns remain.
      const penalty=this.visible===patch.length?o.penalty:1.2;
      const score=confidence-penalty*error-o.scaleCost*Math.abs(s/this.scale-1)/o.scaleStep;
      if(score>best){best=score;result={x:px,y:py,scale:s,confidence,angle,coverage:this.visible/patch.length}}
    };
    let stride=Math.max(1,range/5);
    for(let iy=-5;iy<=5;iy++)for(let ix=-5;ix<=5;ix++){
      test(x+ix*stride,y+iy*stride,this.scale);
    }
    for(let pass=0;pass<3&&result;pass++){
      const p=result;
      stride*=.5;
      for(let k=-1;k<=1;k++)for(let j=-1;j<=1;j++)for(let i=-1;i<=1;i++){
        test(p.x+i*stride,p.y+j*stride,p.scale*(1+k*o.scaleStep/(1<<pass)),p.angle);
      }
      if(o.rotate){
        const q=result,step=.045/(1<<pass);
        for(const k of [-2,-1,1,2])test(q.x,q.y,q.scale,q.angle+k*step);
      }
    }
    if(!result || result.confidence<.38)return null;
    // A dense second pass compares with the original texture to correct
    // cumulative drift on rigid objects. Skip when the appearance changes.
    if(this.detail && result.confidence>.65){
      const detail=this.detail;
      let peak=-Infinity, candidate=result;
      const inspect=(u,v,scale,angle)=>{
        if(scale<.35||scale>3||!detail.extract(frame,u,v,scale,angle))return;
        const similarity=detail.similarity(detail.anchor);
        if(similarity>peak){
          peak=similarity;candidate={x:u,y:v,scale,angle,confidence:result.confidence,coverage:detail.visible/detail.patch.length};
        }
      };
      if(o.rotate){
        // Repeated windows or edges can attract the coarse grid to an
        // adjacent feature. Check a wider neighborhood against the dense
        // reference before committing to subpixel adjustments.
        const {x:u,y:v,scale,angle}=result;
        inspect(u,v,scale,angle);
        if(peak<.95){
          for(let i=-4;i<=4;i++)for(let j=-4;j<=4;j++){
            if(i||j)inspect(u+2*i,v+2*j,scale,angle);
          }
        }
      }
      for(const step of (o.rotate?[1,.5,.25,.125,.0625,.03125]:[1,.5,.25,.125])){
        for(let axis=0;axis<(o.rotate?4:3);axis++){
          const {x:u,y:v,scale,angle}=candidate;
          for(let k=-1;k<=1;k++){
            inspect(u+(axis===0?k*step:0),v+(axis===1?k*step:0),scale+(axis===2?k*step/this.radius:0),angle+(axis===3?k*step/(scale*this.radius):0));
          }
        }
      }
      if(peak>.76)result=candidate;
    }
    const {x:px,y:py,scale,confidence,angle}=result;
    this.angle=angle;
    if(confidence>.56&&result.coverage===1&&this.extract(frame,px,py,scale,angle)&&this.visible===patch.length){
      let length=0;
      for(let i=0;i<patch.length;i++){
        template[i]+=o.adapt*(patch[i]-template[i]);
        length+=template[i]**2;
      }
      const gain=Math.sqrt(patch.length/length);
      for(let i=0;i<patch.length;i++)template[i]*=gain;
    }
    this.vx=px-this.x;this.vy=py-this.y;
    this.x=px;this.y=py;this.scale=scale;
    return {dx:(px-this.baseX)/this.w,dy:(py-this.baseY)/this.h,scale,angle,confidence,coverage:result.coverage};
  }
}

if(typeof module!=='undefined')module.exports={validIntervals,inInterval,editIntervals,bridgeHidden,wideSearch,TextureTracker,maskPose,moveOutline,stabilizeMotion,validKeys};

// The filter is symmetrical in time so a steady pan has no phase lag.
// Preserve corners: large residuals usually signal real acceleration.
function stabilizeMotion(keys,points,width,height){
  const [cx,cy]=maskCenter(points);
  const radius=Math.max(...points.map(([x,y])=>Math.hypot((x-cx)*width,(y-cy)*height)));
  const difference=(a,b)=>Math.hypot((a[1]-b[1])*width,(a[2]-b[2])*height)+radius*(Math.abs(a[3]-b[3])+
    a[3]*Math.abs((a[4]??0)-(b[4]??0))*Math.PI/180);
  const smooth=keys.map((k,i)=>{
    const span=Math.min(3,i,keys.length-1-i);
    // Uniform smoothing kernels are biased on irregularly sampled footage.
    if(span&&Math.abs(keys[i+1][0]+keys[i-1][0]-2*k[0])>.0005)return k;
    if(span===0||keys[i+1][0]-keys[i-1][0]>.15)return k;
    if(k.length===5){
      // Quadratic smoothing preserves turning points in a swinging motion.
      if(span<2||Math.abs(keys[i+2][0]+keys[i-2][0]-2*k[0])>.0005)return k;
      const fit=k.map((v,axis)=>axis===0?v:
        (17*v+12*((keys[i-1][axis]??0)+(keys[i+1][axis]??0))
          -3*((keys[i-2][axis]??0)+(keys[i+2][axis]??0)))/35);
      return difference(fit,k)<.5?fit:k;
    }
    const mean=k.map((v,i)=>i?0:v);
    for(let j=i-span;j<=i+span;j++){
      for(let axis=1;axis<k.length;axis++)mean[axis]+=(keys[j][axis]??0)/(2*span+1);
    }
    const residual=difference(k,mean);
    const weight=Math.min(1,Math.max(0,1.7-residual));
    return k.map((v,axis)=>v+(mean[axis]-v)*weight);
  });
  // Drop redundant keys only if every sampled corner is still within
  // 0.18 tracking pixels of the smoothed outline after interpolation.
  const keep=new Set([0,smooth.length-1]);
  const pending=[[0,smooth.length-1]];
  while(pending.length){
    const [left,right]=pending.pop();
    const pair=[smooth[left],smooth[right]];
    let max=.18,index=-1;
    for(let i=left+1;i<right;i++){
      const error=difference(smooth[i],maskPose(pair,smooth[i][0]));
      if(error>max){index=i;max=error}
    }
    if(index!==-1){
      keep.add(index);
      pending.push([left,index],[index,right]);
    }
  }
  return smooth.filter((k,i)=>keep.has(i));
}

function validKeys(keys){
  return keys===undefined || (Array.isArray(keys)&&keys.length<=12000&&keys.every((k,i)=>
    Array.isArray(k)&&(k.length===4||(k.length===5&&Math.abs(k[4])<=180))&&k.every(Number.isFinite)&&k[0]>=0&&
    (!i||keys[i-1][0]<k[0])&&Math.abs(k[1])<=2&&Math.abs(k[2])<=2&&k[3]>=.2&&k[3]<=5));
}

function frameTime(t,duration){
  return Math.max(0,Math.min(duration-.00001,t+.00005));
}

async function trackingSeek(media,time,signal){
  signal?.throwIfAborted();
  if(!media.seeking&&Math.abs(media.currentTime-time)<.00001)return;
  await new Promise((resolve,reject)=>{
    function finish(){
      clearTimeout(timer);
      signal?.removeEventListener("abort",cancel);
      media.removeEventListener('seeked',done);
      media.removeEventListener('error',bad);
    }
    function bad(){finish();reject(new Error('動画のフレームを読み込めません。'))}
    function done(){finish();resolve()}
    function cancel(){finish();reject(signal.reason)}
    const timer=setTimeout(()=>{
      finish();
      reject(new Error('動画の読み込みがタイムアウトしました。再生位置を確認してください。'));
    },60000);
    signal?.addEventListener('abort',cancel);
    media.addEventListener('error',bad);
    media.addEventListener('seeked',done);
    media.currentTime=time;
  });
  // Chromium may dispatch seeked before the newly decoded frame replaces
  // the previous one. Check the presentation timestamp when available.
  // Bound the wait because a VFR clip may legitimately hold an older frame.
  if(typeof VideoFrame==='function'){
    for(let i=0;i<4;i++){
      try{
        const frame=new VideoFrame(media);
        const lag=time-frame.timestamp/1e6;
        frame.close();
        if(lag>=-.0001&&lag<.005)return;
      }catch{/* The first decoded image may not be available yet. */}
      await new Promise(resolve=>setTimeout(resolve,8));
    }
  }else await new Promise(resolve=>setTimeout(resolve,16));
}

// Blend short extrapolations from each visible end. Limit their reach so a
// long hidden interval cannot amplify the last velocity indefinitely.
function bridgeHidden(keys,step,gapIndex){
  const filled=[];
  for(let i=0;i<keys.length;i++){
    const left=keys[i],right=keys[i+1];
    filled.push(left);
    if(!right)break;
    const span=right[0]-left[0],count=Math.round(span/step);
    if(count<2||i+1!==gapIndex)continue;
    const a=keys[Math.max(i-3,0)],b=keys[Math.min(i+4,keys.length-1)];
    if(a===left||b===right||span>3)continue;
    const travel=dt=>-.24*Math.expm1(-dt/.24);
    const limits=[null,[-2,2],[-2,2],[.2,5],[-180,180]];
    for(let n=1;n<count;n++){
      const u=n/count;
      const middle=[left[0]+span*u];
      for(let j=1;j<Math.max(left.length,right.length);j++){
        const x=left[j]??0,y=right[j]??0;
        const lead=(x-(a[j]??0))/(left[0]-a[0]);
        const tail=((b[j]??0)-y)/(b[0]-right[0]);
        // Preserve constant velocity exactly. Only the deviation from it
        // decays, so long gaps do not stall or reverse the visible motion.
        const velocity=(y-x)/span;
        const value=x+(y-x)*u+(lead-velocity)*travel(span*u)*(1-u)**2
          -(tail-velocity)*travel(span*(1-u))*u*u;
        middle.push(Math.min(limits[j][1],Math.max(limits[j][0],value)));
      }
      filled.push(middle);
    }
  }
  return filled;
}

async function trackRegion(media,shape,start,end,signal,onProgress,bidirectional=false,wide=false,rotate=false,nearer=[]){
  if(!media.src||!media.videoWidth)throw new Error('先に動画を開いてください。');
  if(end-start<.04)throw new Error('終了点より前に再生位置を移動してください。');
  if(bidirectional && ![start,end].every(t=>shape.keys?.some(k=>Math.abs(k[0]-t)<.001))){
    throw new Error('開始点と終了点の両方で位置を記録してください。');
  }
  const steps=Math.ceil((end-start)*15);
  const before=(shape.keys||[]).filter(k=>k[0]<start-.001);
  const after=(shape.keys||[]).filter(k=>k[0]>end+.001);
  if(steps+before.length+after.length+1>12000)throw new Error('追従区間を短くしてください（1輪郭につき最大12,000点）。');
  const sampler=document.createElement('canvas');
  const unit=(rotate?512:384)/Math.max(media.videoWidth,media.videoHeight);
  sampler.width=Math.round(media.videoWidth*unit);
  sampler.height=Math.round(media.videoHeight*unit);
  const {width:w,height:h}=sampler;
  const pen=sampler.getContext('2d',{willReadFrequently:true});
  const gray=new Uint8Array(w*h);
  let finalPTS=end;
  const stamps=[];
  const getFrame=async (t,n)=>{
    // At 30 fps the timestamps 1/30 and 2/30 cannot be represented as
    // whole microseconds. Seek just inside the frame to avoid the prior one.
    await trackingSeek(media,frameTime(t,media.duration),signal);
    signal.throwIfAborted();
    pen.clearRect(0,0,w,h);
    pen.drawImage(media,0,0,w,h);
    if(!pen.getImageData(w>>1,h>>1,1,1).data[3]){
      await trackingSeek(media,Math.min(t+.001,media.duration),signal);
      signal.throwIfAborted();
      pen.drawImage(media,0,0,w,h);
    }
    // Sample times do not generally fall on frame boundaries (e.g. 24
    // or 25 fps material). Use the actual PTS, preserving manual endpoints.
    if(n>0&&typeof VideoFrame==='function'){
      try{
        const frame=new VideoFrame(media);
        const stamp=frame.timestamp/1e6;
        frame.close();
        if(stamp>time(n-1)+.001&&stamp<t-.0001){
          if(n<steps)stamps[n]=stamp;
          else if(end>=media.duration-.0001)finalPTS=stamp;
        }
      }catch{/* Browsers without PTS access use the requested time. */}
    }
    const raw=pen.getImageData(0,0,w,h).data;
    for(let i=0;i<gray.length;i++)gray[i]=(raw[i*4]*54+raw[i*4+1]*183+raw[i*4+2]*19)>>8;
    return gray;
  };
  // Reuse small gray frames in the reverse pass without retaining entire
  // long movies. Longer intervals are decoded in both directions.
  const cache=bidirectional&&w*h*(steps+1)<48*1024*1024?[]:null;
  const blocked=nearer.length?new Uint8Array(w*h):null;
  const at=async n=>{
    signal.throwIfAborted();
    const t=time(n);
    let data=cache?.[n];
    if(!data){
      data=await getFrame(t,n);
      if(cache)cache[n]=data.slice();
    }
    if(blocked){
      // One scratch mask is enough: a frame is consumed before the next
      // seek. Rebuild the mask on the reverse pass, including cached frames.
      pen.clearRect(0,0,w,h);
      pen.lineWidth=2;
      for(const other of nearer){
        if(inInterval(other.hidden,t))continue;
        const contour=moveOutline(other.points,maskPose(other.keys,stamps[n]??t),w,h);
        pen.beginPath();
        for(const [x,y] of contour)pen.lineTo(x*w,y*h);
        pen.closePath();pen.fill();pen.stroke();
      }
      const raw=pen.getImageData(0,0,w,h).data;
      for(let i=0;i<blocked.length;i++)blocked[i]=raw[i*4+3];
      data.blocked=blocked;
    }
    return data;
  };
  const time=n=>n===steps?end:start+(end-start)*n/steps;
  const estimate=async reverse=>{
    const first=reverse?steps:0;
    const initial=maskPose(shape.keys,time(first));
    const outline=moveOutline(shape.points,initial,w,h);
    const tracker=new TextureTracker(await at(first),w,h,outline,{...(wide?wideSearch:{}),rotate});
    // The rotated bounding box can have a different center than the pivot.
    const [cx,cy]=maskCenter(shape.points),[ax,ay]=maskCenter(outline);
    const u=(cx+initial[1]-ax)*w,v=(cy+initial[2]-ay)*h;
    const path=[];
    const firstPose=[time(first),...initial.slice(1)];
    if(rotate&&firstPose.length===4)firstPose.push(0);
    path[first]={pose:firstPose,reliability:1};
    let quality=1;
    for(let i=1;i<=steps;i++){
      const n=reverse?steps-i:i;
      const result=tracker.step(await at(n));
      // End this pass before it starts following the moving occluder.
      // The reverse pass can approach from the opposite visible side.
      if(!result||result.coverage<.08||(result.coverage<.4&&result.confidence<.8))break;
      const scale=initial[3]*result.scale;
      const c=result.scale*Math.cos(result.angle),d=result.scale*Math.sin(result.angle);
      const dx=initial[1]+result.dx+((c-1)*u-d*v)/w;
      const dy=initial[2]+result.dy+(d*u+(c-1)*v)/h;
      const angle=(initial[4]??0)+result.angle*180/Math.PI;
      if(Math.abs(angle)>180)break;
      if(scale<.2||scale>5||Math.abs(dx)>2||Math.abs(dy)>2)break;
      quality=Math.min(quality*.98+.02,result.confidence);
      const pose=[time(n),dx,dy,scale];
      if(rotate||initial.length===5)pose.push(angle);
      path[n]={pose,reliability:quality*Math.sqrt(result.coverage)};
      if(i%3===0||i===steps)onProgress((reverse?steps:0)+i,steps*(bidirectional?2:1));
      if(reverse&&cache&&i%8===0)await new Promise(resolve=>setTimeout(resolve,0));
    }
    return path;
  };
  const forward=await estimate(false);
  const reverse=bidirectional?await estimate(true):null;
  signal.throwIfAborted();
  const keys=[];
  const review=[];
  let gaps=0,gapIndex=-1;
  const xs=shape.points.map(p=>p[0]),ys=shape.points.map(p=>p[1]);
  const diagonal=Math.hypot((Math.max(...xs)-Math.min(...xs))*w,(Math.max(...ys)-Math.min(...ys))*h);
  for(let n=0;n<=steps;n++){
    const f=forward[n],r=reverse?.[n];
    const disagree=f&&r&&(
      Math.hypot((f.pose[1]-r.pose[1])*w,(f.pose[2]-r.pose[2])*h)>
        diagonal*.08*(f.pose[3]+r.pose[3]) ||
      Math.abs((f.pose[4]??0)-(r.pose[4]??0))>12 ||
      Math.abs(Math.log(f.pose[3]/r.pose[3]))>.18);
    if(n>0&&n<steps&&(disagree||Math.max(f?.reliability??0,r?.reliability??0)<.65)
      &&time(n)-(review.at(-1)??-1)>=.6)review.push(time(n));
    if(f&&r){
      const a=(steps-n)*f.reliability**3,b=n*r.reliability**3;
      const pose=[time(n),...f.pose.slice(1,4).map((v,k)=>(a*v+b*r.pose[k+1])/(a+b))];
      if(f.pose.length===5||r.pose.length===5)pose.push((a*(f.pose[4]??0)+b*(r.pose[4]??0))/(a+b));
      keys.push(pose);
    }else if(f||r)keys.push((f||r).pose);
    else if(bidirectional){gapIndex=keys.length;gaps++}
    else break;
  }
  if(keys.length<2 || (bidirectional && keys.length===2 && steps>1)){
    throw new Error('位置を確認し、特徴のある範囲を囲み直してください。');
  }
  for(let i=1;i<keys.length;i++){
    const key=keys[i];
    const n=Math.round((key[0]-start)*steps/(end-start));
    if(stamps[n]!==undefined)key[0]=stamps[n];
  }
  const last=keys.at(-1)[0];
  const lost=!bidirectional&&keys.length!==steps+1;
  const tail=lost?(shape.keys||[]).filter(k=>k[0]>last+.001):after;
  if(!lost&&finalPTS<end)keys.at(-1)[0]=finalPTS;
  let estimated=editIntervals(shape.estimated,start,last,false);
  if(gaps)estimated=editIntervals(estimated,keys[gapIndex-1][0],keys[gapIndex][0]);
  if(!validIntervals(estimated))throw new Error('補間区間が多すぎます。区間を短くしてください。');
  const path=gaps&&nearer.length?bridgeHidden(keys,(end-start)/steps,gapIndex):keys;
  const motion=stabilizeMotion(path,shape.points,w,h);
  if(!lost&&finalPTS<end){
    const final=motion.at(-1);
    motion.push([end,...final.slice(1)]);
  }
  const combined=[...before,...motion,...tail];
  if(!validKeys(combined))throw new Error('追従点の上限を超えました。');
  const outside=(shape.review||[]).filter(t=>t<start-.001||t>last+.001);
  const markers=[...outside,...review.filter(t=>t<last)];
  if(lost)markers.push(last);
  return {keys:combined,last,lost,gaps,estimated,review:markers.sort((a,b)=>a-b).slice(0,12000)};
}
