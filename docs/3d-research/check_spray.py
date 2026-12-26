"""GPU replay and landing checks. Run from repo root with Playwright and numpy."""
import json
from pathlib import Path
import numpy as np
from playwright.sync_api import sync_playwright

URL = Path(__file__).with_name('rain3d-proto.html').resolve().as_uri()+'?mode=storm'
CHECK = """start=>{
  const read=t=>{
    particleSolver.seek(t);
    const a=new Float32Array(sprayCount*12);
    gl.bindBuffer(gl.ARRAY_BUFFER,particleSolver.beads);
    gl.getBufferSubData(gl.ARRAY_BUFFER,0,a);
    return a;
  };
  let a=read(start), events=[],best=-1,maxD=0,sample,heights=[];
  for(let k=1;k<=30;k++){
    const b=read(start+k/120);
    for(let j=0;j<b.length;j+=12){
      if(b[j+1]>0)heights.push(b[j+1]);
      if(b[j+11]<=0 || a[j+11]>0 || a[j+1]<=0)continue;
      const t=b[j+10],x=b[j+8],z=b[j+9];
      if(t<start+(k-1)/120-.00001||t>start+k/120+.00001||
         b[j+1]!==0||b[j]!==x||b[j+2]!==z||!Number.isFinite(x+z+t))throw Error('invalid crossing');
      events.push([j,b[j+3],x,z,t]);
      if(Math.abs(x)<4&&z>2.9&&z<6&&b[j+7]>maxD){
        best=j;sample=b.slice(j,j+12);maxD=b[j+7];
      }
    }
    a=b;
  }
  read(start-.1);
  if(!read(start+.25).every((x,i)=>x===a[i]))throw Error('seek mismatch');
  if(best<0)throw Error('missing return');
  // Feed one measured landing into the actual wave packet pass, without primary waves.
  const buf=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,buf);
  gl.bufferData(gl.ARRAY_BUFFER,sprayCount*48,gl.STATIC_DRAW);
  gl.bufferSubData(gl.ARRAY_BUFFER,0,sample);
  function wave(offset){
    bindTarget(rippleRT);gl.clearBufferfv(gl.COLOR,0,new Float32Array(4));
    gl.useProgram(rippleP);gl.uniform1f(loc(rippleP,'uT'),sample[10]+offset);
    drawReturns(rippleP,buf);
    const x=Math.floor((sample[8]+12)*64),z=Math.floor(sample[9]*64);
    const pixels=new Float32Array(32*32*4);
    gl.readPixels(x-16,z-16,32,32,gl.RGBA,gl.FLOAT,pixels);
    let sum=0,moment=0;
    for(let i=0;i<1024;i++){
      const w=pixels[4*i+3];sum+=w;
      moment+=w*Math.hypot(i%32-15.5,Math.floor(i/32)-15.5);
    }
    return [sum,sum?moment/sum/64:0];
  }
  const samples=[wave(-.01),wave(.04),wave(.12),wave(.4)];
  gl.deleteBuffer(buf);
  if(gl.getError()||samples[0][0]||samples[3][0]||!samples[1][0]||samples[2][1]<=samples[1][1])throw Error(JSON.stringify(samples));
  heights.sort((a,b)=>a-b);
  return {events,samples,p95Height:heights[Math.floor(.95*heights.length)]};
}"""
with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=pw.chromium.executable_path,args=['--enable-unsafe-swiftshader','--ignore-gpu-blocklist'])
    def run(flag):
        tab=browser.new_page()
        tab.goto(URL+'&sprayWind='+str(flag),timeout=90000)
        result=[tab.evaluate(CHECK,t) for t in [7,17]]
        tab.close()
        return result
    tests=zip(run(1),run(0))
    def match_events(windy,still):
        # Slot reuse is possible, so pair each event at most once and keep a
        # narrow tolerance for independent floating-point crossing times.
        a=windy.pop('events');b=still.pop('events');by_slot={}
        for i,birth,x,z,_ in b:by_slot.setdefault(i,[]).append((birth,x,z))
        delta=[]
        for i,birth,x,z,_ in a:
            candidates=by_slot.get(i,[])
            if not candidates:continue
            j=min(range(len(candidates)),key=lambda j:abs(candidates[j][0]-birth))
            if abs(candidates[j][0]-birth)>0.0001:continue
            _,u,v=candidates.pop(j);delta.append([x-u,z-v])
        return len(a),np.asarray(delta)
    results={}
    for t,(windy,still) in zip([7,17],tests):
        returns,delta=match_events(windy,still)
        shift=np.linalg.norm(delta,axis=1)*1000
        assert len(delta)>50 and shift.mean()>0
        results[t]=dict(wind=windy,still=still,returns=returns,matched=len(delta),
                        meanShift_mm=shift.mean(),p95Shift_mm=np.percentile(shift,95))
    print(json.dumps(results,indent=2))
