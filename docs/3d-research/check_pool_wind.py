"""Exercise real MAC sampling and isolate wave transport with a uniform drift."""
from pathlib import Path
from playwright.sync_api import sync_playwright

probe = """()=>{
  const read=(rt,x,y,w,h)=>{
    const a=new Float32Array(w*h*4);
    gl.bindFramebuffer(gl.FRAMEBUFFER,rt.fbo);
    gl.readPixels(x,y,w,h,gl.RGBA,gl.FLOAT,a);
    gl.bindFramebuffer(gl.FRAMEBUFFER,null);
    if(gl.getError()||!a.every(Number.isFinite))throw Error('invalid surface read');
    return a;
  };
  const drift=t=>{
    particleSolver.seek(t);
    const m=pool.windMap, a=read(m,0,0,m.w,m.h);
    let mean=0;
    for(let j=0;j<a.length;j+=4)mean+=a[j];
    return mean/(m.w*m.h);
  };
  const air=[drift(1),drift(3.3),drift(1)];
  const trial=(model,rate,cells)=>{
    const {w,h}=model.surface;
    const depth=makeRT(w,h,true);
    let a=makeRT(w,h,true),b=makeRT(w,h,true);
    gl.disable(gl.RASTERIZER_DISCARD);
    function clear(rt,v){
      bindTarget(rt);gl.clearBufferfv(gl.COLOR,0,new Float32Array(v));
    }
    clear(depth,[.016,0,0,0]);
    return [-.14,0,.14].map(speed=>{
      clear(pool.windMap,[speed,0,0,0]);
      clear(a,[0,0,0,0]);
      gl.enable(gl.SCISSOR_TEST);
      gl.scissor(w/2-2,h/2-2,4,4);
      gl.clearBufferfv(gl.COLOR,0,new Float32Array([1,0,0,0]));
      gl.disable(gl.SCISSOR_TEST);
      for(let j=0;j<rate/4;j++){
        model.propagate(a,b,depth,Math.pow(.97,60/rate));
        [a,b]=[b,a];
      }
      const data=read(a,w/2-40,h/2-40,80,80);
      let total=0,moment=0;
      for(let k=0;k<data.length;k+=4){
        const e=Math.abs(data[k]);
        total+=e;moment+=e*((k/4)%80-39.5);
      }
      return moment/total/cells;
    });
  };
  return {air,far:trial(pool,60,64),near:trial(pool.near,120,96)};
}"""

if __name__=='__main__':
    with sync_playwright() as pw:
        browser=pw.chromium.launch(args=['--use-angle=d3d11','--ignore-gpu-blocklist','--allow-file-access-from-files'],
                                   ignore_default_args=['--disable-gpu'])
        page=browser.new_page()
        page.add_init_script('window.rainSceneMeshes=[];')
        url=Path(__file__).with_name('rain3d-proto.html').resolve().as_uri()
        page.goto(url+'?mode=storm&bg=misty_pines&showmesh=1&occupancy=texture&windMode=neural&controls=0',timeout=240000)
        result=page.evaluate(probe)
        print(result)
        a,b,c=result['air']
        assert b<a<0 and abs(c-a)<1e-4
        for key in ['near','far']:
            left,still,right=result[key]
            assert left<-.01 and right>.01 and abs(still)<.001 and abs(left+right)<.002
        browser.close()
