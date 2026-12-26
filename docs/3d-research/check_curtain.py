"""Inspect actual GPU density, wall masks, replay and a no-advection control."""
from pathlib import Path
from playwright.sync_api import sync_playwright
import json
url=Path(__file__).with_name('rain3d-proto.html').resolve().as_uri()+'?mode=storm'
sample="""t=>{
  renderAt(t);
  const d=new Float32Array(64*2048*4);
  gl.bindFramebuffer(gl.FRAMEBUFFER,rainVolume.field.fbo);
  gl.readPixels(0,0,64,2048,gl.RGBA,gl.FLOAT,d);
  gl.bindFramebuffer(gl.FRAMEBUFFER,null);
  let sum=0,energy=0,maxWall=0,n=0,change=0;
  for(let z=0;z<64;z++)for(let y=0;y<32;y++)for(let x=0;x<64;x++){
    let i=4*(x+64*(y+32*z)),v=d[i];
    if(!Number.isFinite(v)||v<0)throw Error('invalid density');
    if(fluid.blocks.some(([l,r,h,f,b])=>x>=2*l&&x<2*r&&y<2*h&&z>=2*f&&z<2*b)){
      maxWall=Math.max(v,maxWall);continue;
    }
    change+=Math.abs(v-d[i+1]);sum+=v;energy+=v*v;n++;
  }
  if(gl.getError()||maxWall!==0||sum<=0||change<=0)throw Error('invalid transport');
  return {mean:sum/n,rms:Math.sqrt(energy/n),maxWall,change:change/n,water:rainWaterMM3()};
}"""
with sync_playwright() as pw:
    b=pw.chromium.launch(executable_path=pw.chromium.executable_path,args=['--enable-unsafe-swiftshader','--ignore-gpu-blocklist'])
    results={}
    for mode in ('wind','still'):
        tab=b.new_page()
        tab.goto(url+'&density='+mode,timeout=120000)
        x=tab.evaluate(sample,7)
        y=tab.evaluate(sample,17)
        assert tab.evaluate(sample,7)==x
        results[mode]=y
        tab.close()
    assert results['wind']['water']==results['still']['water']
    assert results['wind']['mean']!=results['still']['mean']
    print(json.dumps(results,indent=2))
