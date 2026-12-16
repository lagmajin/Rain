'use strict';

// Polygons live in normalized image coordinates, independent of letterboxing.
function foregroundEditor(canvas,redraw,pause){
  const el=id=>document.getElementById(id);
  const original=document.createElement('canvas');
  const layer=document.createElement('canvas');
  const enabled=el('maskEnabled');
  enabled.onchange=redraw;
  const distance=el('maskDistance');
  let shapes=[],draft=null;
  const maxShapes=12,maxPoints=48;
  const list=el('maskList'),show=el('guide'),info=el('motionInfo');
  let selected=-1,moving=false,undo=null,controller=null;
  const current=()=>shapes[selected];
  const properties=['runoff','contact','feather'];
  for(const prop of properties){
    el(prop).oninput=e=>{
      if(!current())return;
      current()[prop]=+e.target.value;
      el(prop+'Value').value=e.target.value+(prop==='feather'?' px':'%');
      redraw();
    };
  }
  const pointsAt=shape=>moveOutline(shape.points,maskPose(shape.keys,pos),canvas.width,canvas.height);
  const keys=()=>current()?.keys||[];
  const keyAt=()=>keys().findIndex(k=>Math.abs(k[0]-pos)<.001);
  function setSelection(i){
    selected=i;
    undo=null;moving=false;draft=null;info.textContent='';
    distance.value=current()?.depth??2;
    for(const prop of properties){
      el(prop).value=current()?.[prop]??0;
      el(prop+'Value').value=el(prop).value+(prop==='feather'?' px':'%');
    }
    update();
  }
  list.onchange=()=>{setSelection(+list.value);redraw()};
  show.onchange=redraw;
  function syncMotion(){
    if(!current())return;
    const [,,,scale,angle=0]=maskPose(keys(),pos);
    el('keyAngle').value=angle;
    el('angleLabel').value=angle.toFixed(1)+'°';
    el('keyScale').value=Math.round(scale*100);
    el('scaleLabel').value=el('keyScale').value+'%';
    const index=keyAt();
    const status=inInterval(current().hidden,pos)?'非表示 ・ ':inInterval(current().estimated,pos)?'補間中 ・ ':'';
    el('keyStatus').textContent=status+pos.toFixed(3)+' 秒 ・ '+(index<0?'':(index+1)+' / ')+keys().length+' 点';
  }
  function snapshot(){
    const {keys,review,hidden,estimated}=current();
    undo={keys,review,hidden,estimated};
  }
  function setHidden(hide){
    if(!current()||to<=from)return;
    pause();
    const next=editIntervals(current().hidden,from,to,hide);
    if(!validIntervals(next)){info.textContent='非表示区間は2,000件までです。';return}
    snapshot();
    current().hidden=next;
    info.textContent=from.toFixed(2)+'〜'+to.toFixed(2)+' 秒の輪郭を'+(hide?'非表示にしました。':'表示しました。');
    update();redraw();
  }
  el('hideSpan').onclick=()=>setHidden(true);
  el('restoreSpan').onclick=()=>setHidden(false);
  el('gapNext').onclick=()=>{
    const spans=(current()?.estimated||[]).filter(r=>r[0]<lengthSec);
    if(!spans.length)return;
    const span=spans.find(r=>r[0]>pos+.001)??spans[0];
    pause();show.checked=true;seek(span[0]);
    info.textContent=span[0].toFixed(2)+'〜'+span[1].toFixed(2)+' 秒は推定位置です。';
  };
  el('reviewNext').onclick=()=>{
    const times=current()?.review?.filter(t=>t<=lengthSec);
    if(times?.length){pause();show.checked=true;seek(times.find(t=>t>pos+.001)??times[0])}
  };
  function storeMotion(next){
    if(!validKeys(next)){info.textContent='記録できる点の上限です。';return}
    snapshot();
    current().keys=next;
    if(!next.length)current().estimated=[];
    current().review=next.length?current().review?.filter(t=>Math.abs(t-pos)>.001):[];
    update();redraw();
  }
  function record(change){
    if(!current())return;
    const k=[pos,...maskPose(keys(),pos).slice(1)];
    const initial=keys().length===0&&pos>.001?[[0,0,0,1]]:[];
    change(k);
    storeMotion([...initial,...keys().filter(p=>Math.abs(p[0]-pos)>=.001),k].sort((a,b)=>a[0]-b[0]));
  }
  el('moveKey').onclick=()=>{
    pause();moving=!moving;
    if(moving)show.checked=true;
    info.textContent=moving?'映像内で新しい中心位置をクリックしてください。':'';
    update();redraw();
  };
  el('goFrom').onclick=()=>{pause();seek(from)};
  el('goTo').onclick=()=>{pause();seek(to)};
  el('nudge').onclick=event=>{
    const button=event.target.closest('button');
    if(!button||!current())return;
    pause();moving=false;show.checked=true;
    const step=event.shiftKey?10:1;
    record(k=>{
      k[1]+=step*Number(button.dataset.x||0)/canvas.width;
      k[2]+=step*Number(button.dataset.y||0)/canvas.height;
    });
  };
  el('addKey').onclick=()=>{pause();record(()=>{})};
  // A single drag is one edit, even if the slider fires many input events.
  for(const [id,axis,factor] of [['keyScale',3,.01],['keyAngle',4,1]]){
    const slider=el(id);
    let drag=null;
    slider.onpointerdown=()=>{
      if(running)pause();
      drag={shape:current(),keys:current()?.keys,review:current()?.review};
    };
    slider.onlostpointercapture=()=>{drag=null};
    slider.oninput=event=>{
      const value=+event.target.value*factor;
      if(running)pause();
      record(k=>k[axis]=value);
      if(drag?.shape===current())undo={keys:drag.keys,review:drag.review};
    };
  }
  el('prevKey').onclick=()=>{
    pause();const prev=keys().findLast(k=>k[0]<pos-.001);
    if(prev)seek(Math.min(prev[0],lengthSec));
  };
  el('nextKey').onclick=()=>{
    pause();const next=keys().find(k=>k[0]>pos+.001);
    if(next)seek(Math.min(next[0],lengthSec));
  };
  el('delKey').onclick=()=>{
    pause();const index=keyAt();
    if(index>=0)storeMotion(keys().filter((_,i)=>i!==index));
    else info.textContent='前へ・次へで記録点に移動してください。';
  };
  el('clearMotion').onclick=()=>{pause();if(keys().length)storeMotion([])};
  el('undoMotion').onclick=()=>{
    if(!undo)return;
    pause();
    for(const [name,value] of Object.entries(undo)){
      if(value===undefined)delete current()[name];
      else current()[name]=value;
    }
    undo=null;update();redraw();
  };
  el('abortTrack').onclick=()=>controller?.abort();
  el('track').onclick=()=>runTrack(false);
  el('bothWays').onclick=()=>runTrack(true);
  async function runTrack(bidirectional){
    if(!current()||controller)return;
    pause();moving=false;update();
    controller=new AbortController();
    const start=bidirectional?from:pos;
    trackingActive=true;lock(true);
    el('track').hidden=true;el('abortTrack').hidden=false;el('abortTrack').disabled=false;
    info.textContent='追従を開始しています…';
    try{
      const result=await trackRegion(video,current(),start,to,controller.signal,(n,total)=>{
        info.textContent='追従中 '+Math.round(n/total*100)+'%';
      },bidirectional,el('wideSearch').checked,el('rotateTrack').checked,
        el('excludeNear').checked?shapes.filter(s=>s.depth<current().depth):[]);
      snapshot();
      current().keys=result.keys;
      current().review=result.review;
      current().estimated=result.estimated;
      pos=result.lost?result.last:start;
      show.checked=true;
      info.textContent=result.lost?'見失ったため '+pos.toFixed(2)+' 秒で停止しました。中心を補正して再開できます。':'終了点まで追従しました。再生して輪郭を確認してください。';
      if(result.gaps)info.textContent='両側から追えなかった部分は補間しました。紫の区間をご確認ください。';
    }catch(error){
      info.textContent=controller.signal.aborted?'中止しました。元の動きを保持しています。':error.message;
    }finally{
      if(video.src)try{await trackingSeek(video,frameTime(pos,video.duration))}catch{info.textContent='再生位置に戻れませんでした。'}
      trackingActive=false;lock(false);controller=null;
      el('track').hidden=false;el('abortTrack').hidden=true;
      update();refresh();
    }
  };
  function valid(list){
    return Array.isArray(list)&&list.length<=maxShapes&&list.every(shape=>
      shape && (shape.contact===undefined||(Number.isFinite(shape.contact)&&shape.contact>=0&&shape.contact<=100)) &&
      (shape.feather===undefined||(Number.isFinite(shape.feather)&&shape.feather>=0&&shape.feather<=16)) &&
      (shape.runoff===undefined||(Number.isFinite(shape.runoff)&&shape.runoff>=0&&shape.runoff<=100)) &&
      (shape.review===undefined||(Array.isArray(shape.review)&&shape.review.length<=12000&&
        shape.review.every((t,i)=>Number.isFinite(t)&&t>=0&&(!i||t>shape.review[i-1])))) &&
      validIntervals(shape.hidden)&&validIntervals(shape.estimated)&&validKeys(shape.keys) && Number.isFinite(shape.depth)&&shape.depth>=0&&shape.depth<=18 &&
      Array.isArray(shape.points)&&shape.points.length>=3&&shape.points.length<=maxPoints &&
      shape.points.every(p=>Array.isArray(p)&&p.length===2&&
        p.every(n=>Number.isFinite(n)&&n>=0&&n<=1)));
  }
  function outline(points){
    const path=new Path2D();
    for(const [x,y] of points)path.lineTo(x*canvas.width,y*canvas.height);
    path.closePath();
    return path;
  }
  function update(){
    const editing=draft!==null;
    list.replaceChildren(...shapes.map((shape,i)=>new Option('輪郭 '+(i+1)+' ・ '+shape.depth+' m',i)));
    list.hidden=editing||!shapes.length;
    list.value=String(selected);
    el('motionPanel').hidden=editing||!current();
    el('moveKey').textContent=moving?'キャンセル':'中心を指定';
    syncMotion();
    canvas.style.cursor=editing||moving?'crosshair':'';
    el('maskStart').textContent=editing?'キャンセル':'輪郭を追加';
    el('maskApply').hidden=!editing;
    el('maskUndo').textContent=editing?'1点戻す':'輪郭を削除';
    el('maskStatus').textContent=editing?
      '映像上で輪郭を順に指定（'+draft.length+' / '+maxPoints+'点）。3点以上で確定できます。':
      shapes.length+'個の輪郭';
    el('maskDepth').value=distance.value+' m';
    const rail=el('keyRail');
    rail.replaceChildren();
    const markers=(current()?.review||[]).filter(t=>t<=lengthSec);
    el('reviewNext').hidden=!markers.length;
    el('reviewNext').textContent='次の確認点へ（赤・'+markers.length+'か所）';
    el('gapNext').hidden=!current()?.estimated?.some(r=>r[0]<lengthSec);
    if(current() && lengthSec>0){
      for(const kind of ['estimated','hidden']){
        for(const [start,end] of current()[kind]||[]){
          if(start>=lengthSec)break;
          const band=document.createElement('span');
          band.className=kind;
          band.style.left=start/lengthSec*100+'%';
          band.style.width=(Math.min(end,lengthSec)-start)/lengthSec*100+'%';
          rail.append(band);
        }
      }
      let prev=-1;
      for(const [time] of keys()){
        const fraction=time/lengthSec;
        if(fraction>1||fraction-prev<.005)continue;
        prev=fraction;
        const tick=document.createElement('i');
        tick.style.left=fraction*100+'%';
        rail.append(tick);
      }
      let prior=-1;
      for(const time of markers){
        if(time/lengthSec-prior<.005)continue;
        prior=time/lengthSec;
        const mark=document.createElement('b');
        mark.style.left=prior*100+'%';
        rail.append(mark);
      }
    }
  }
  function load(list,active=true){
    if(!valid(list))throw new Error('Invalid foreground');
    enabled.checked=active;
    shapes=structuredClone(list);
    show.checked=false;setSelection(shapes.length-1);
  }
  function cancel(){
    draft=null;
    moving=false;distance.value=current()?.depth??2;
    update();
  }
  el('maskPanel').ontoggle=()=>{
    if(!el('maskPanel').open&&!trackingActive){
      show.checked=false;cancel();redraw();
    }
  };
  el('maskStart').onclick=()=>{
    if(draft!==null)cancel();
    else{
      if(shapes.length>=maxShapes){
        el('maskStatus').textContent='輪郭は12個まで追加できます。';return;
      }
      pause();moving=false;draft=[];update();
    }
    redraw();
  };
  el('maskApply').onclick=()=>{
    if(!draft||draft.length<3)return;
    enabled.checked=true;
    shapes.push({depth:+distance.value,points:draft});
    setSelection(shapes.length-1);redraw();
  };
  el('maskUndo').onclick=()=>{
    if(draft!==null){draft.pop();update()}
    else if(current()){shapes.splice(selected,1);setSelection(Math.min(selected,shapes.length-1))}
    redraw();
  };
  distance.oninput=()=>{
    if(draft===null && shapes.length)current().depth=+distance.value;
    update();redraw();
  };
  canvas.addEventListener('click',event=>{
    if(trackingActive || (!moving && (draft===null||draft.length>=maxPoints)))return;
    const box=canvas.getBoundingClientRect();
    const scale=Math.min(box.width/canvas.width,box.height/canvas.height);
    const x=.5+(event.clientX-box.left-box.width/2)/(scale*canvas.width);
    const y=.5+(event.clientY-box.top-box.height/2)/(scale*canvas.height);
    if(x<0||y<0||x>1||y>1)return;
    if(moving){
      moving=false;
      const [a,b]=maskCenter(current().points);
      record(k=>{k[1]=x-a;k[2]=y-b});
      info.textContent='中心位置を記録しました。';
      return;
    }
    const snap=n=>n<.008?0:n>.992?1:n;
    draft.push([snap(x),snap(y)]);update();redraw();
  });
  function guide(ctx){
    syncMotion();
    if(draft===null&&!show.checked)return;
    ctx.save();
    ctx.globalAlpha=1;
    ctx.lineWidth=canvas.height/320;
    ctx.strokeStyle='#91ffe7';
    ctx.fillStyle='#67efd439';
    for(const points of [...shapes.filter(s=>!inInterval(s.hidden,pos)).map(pointsAt),draft||[]]){
      const path=outline(points);
      ctx.fill(path);ctx.stroke(path);
    }
    ctx.fillStyle='#fff';
    if(current()&&!draft&&!inInterval(current().hidden,pos)){
      const pts=pointsAt(current());
      const path=outline(pts);
      const blockers=shapes.filter(s=>s.depth<current().depth&&!inInterval(s.hidden,pos));
      if(blockers.length){
        // Keep the inferred outline visible behind intervening objects.
        ctx.save();
        ctx.setLineDash([canvas.height/85,canvas.height/110]);
        ctx.strokeStyle='#d5adff';ctx.stroke(path);
        ctx.restore();
        // Subtract individually so overlapping blockers stay excluded.
        for(const blocker of blockers){
          const cut=outline(pointsAt(blocker));
          cut.rect(0,0,canvas.width,canvas.height);
          ctx.clip(cut,'evenodd');
        }
      }
      ctx.strokeStyle='#ffc865';ctx.stroke(path);
      const [cx,cy]=maskCenter(current().points);
      const [,dx,dy]=maskPose(keys(),pos);
      const x=cx+dx,y=cy+dy;
      ctx.beginPath();ctx.arc(x*canvas.width,y*canvas.height,canvas.height/125,0,7);ctx.fill();
    }
    for(const [x,y] of draft||[]){
      ctx.beginPath();ctx.arc(x*canvas.width,y*canvas.height,canvas.height/145,0,7);ctx.fill();
    }
    ctx.restore();
  }
  function capture(){
    if(!enabled.checked||!shapes.length)return;
    if(original.width!==canvas.width||original.height!==canvas.height){
      original.width=canvas.width;original.height=canvas.height;
    }
    original.getContext('2d').drawImage(canvas,0,0);
  }
  function restorePlane(pen,depth,weather){
    pen.globalAlpha=1;
    pen.drawImage(original,0,0);
    pen.globalAlpha=weather.fogAlpha*(1-Math.exp(-depth/7));
    pen.fillStyle=weather.fog;
    pen.fillRect(0,0,canvas.width,canvas.height);
    if(weather.bolt)lightning(canvas.width,canvas.height,weather.t,weather.horizon,true,pen);
  }
  function restoreShape(ctx,shape,vertices,weather){
    const path=outline(vertices);
    const {width:w,height:h}=canvas;
    const sigma=(shape.feather??0)*h/1080;
    if(!sigma||!('filter' in ctx)){
      ctx.save();
      ctx.clip(path);
      restorePlane(ctx,shape.depth,weather);
      ctx.restore();
      return;
    }
    // Blur the matte only. Keep the source texture and the foreground
    // lighting sharp. Reuse a single buffer and restrict work to its bounds.
    const pad=Math.ceil(sigma*4)+2;
    const xs=vertices.map(p=>p[0]*w),ys=vertices.map(p=>p[1]*h);
    const x=Math.max(0,Math.floor(Math.min(...xs))-pad);
    const y=Math.max(0,Math.floor(Math.min(...ys))-pad);
    const width=Math.min(w,Math.ceil(Math.max(...xs))+pad)-x;
    const height=Math.min(h,Math.ceil(Math.max(...ys))+pad)-y;
    if(width<=0||height<=0)return;
    if(layer.width!==w||layer.height!==h){layer.width=w;layer.height=h}
    const pen=layer.getContext('2d');
    pen.save();
    pen.beginPath();pen.rect(x,y,width,height);pen.clip();
    pen.clearRect(x,y,width,height);
    restorePlane(pen,shape.depth,weather);
    pen.globalAlpha=1;
    pen.fillStyle='#fff';
    pen.globalCompositeOperation='destination-in';
    pen.filter='blur('+sigma+'px)';
    pen.fill(path);
    pen.restore();
    ctx.save();ctx.globalAlpha=1;
    ctx.drawImage(layer,x,y,width,height,x,y,width,height);
    ctx.restore();
  }
  function composite(ctx,render,weather){
    // Paint each distance interval once, restoring the unweathered foreground
    // at its own plane. The near interval and lens effects stay in front.
    if(!enabled.checked)return render(0,Infinity);
    const active=shapes.filter(s=>!inInterval(s.hidden,pos));
    const planes=[...new Set(active.map(s=>s.depth))].sort((a,b)=>b-a);
    let far=Infinity;
    for(const depth of planes){
      render(depth,far);
      for(const shape of active){
        if(shape.depth!==depth)continue;
        const vertices=pointsAt(shape);
        restoreShape(ctx,shape,vertices,weather);
        if(weather.pendants){
          const {strength,center,wind}=weather.pendants;
          pendantIce(ctx,shape,weather.t,strength,center,wind);
        }
        if(weather.dry)continue;
        precipitationContact(ctx,shape,vertices,weather);
        roofRunoff(ctx,shape,weather);
      }
      far=depth;
    }
    if(far>0)render(0,far);
  }
  update();
  return {valid,load,cancel,capture,composite,guide,save:()=>structuredClone(shapes)};
}
