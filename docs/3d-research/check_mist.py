"""Check 3D mist advection on the real wind grid and exact seek replay."""
from pathlib import Path
import sys
from playwright.sync_api import sync_playwright

with sync_playwright() as pw:
    flags = ['--ignore-gpu-blocklist', '--allow-file-access-from-files']
    if sys.platform == 'win32':
        flags.append('--use-angle=d3d11')
    browser = pw.chromium.launch(args=flags, ignore_default_args=['--disable-gpu'])
    page = browser.new_page()
    page.on('pageerror', lambda e: print(e))
    url = Path(__file__).with_name('rain3d-proto.html').resolve().as_uri()
    for mode in ('rain', 'storm'):
        page.goto(url+'?mode='+mode+'&boundary=ground&lens=0')
        result = page.evaluate("""()=>{
          const mist=windModel.mist;
          function read(){
            const rt=mist.field,a=new Float32Array(rt.w*rt.h*4);
            gl.bindFramebuffer(gl.FRAMEBUFFER,rt.fbo);
            gl.readPixels(0,0,rt.w,rt.h,gl.RGBA,gl.FLOAT,a);
            gl.bindFramebuffer(gl.FRAMEBUFFER,null);
            return a;
          }
          renderAt(1.25);
          const first=read(),water=JSON.stringify(rainWaterMM3());
          renderAt(2.5);renderAt(1.25);
          const replay=read().every((x,i)=>x===first[i])&&water===JSON.stringify(rainWaterMM3());
          // Isolate a packet 22 cm up. Freeze the actual velocity texture
          // and remove subsequent contacts. No synthetic horizontal drift.
          const rt=mist.field;
          gl.bindFramebuffer(gl.FRAMEBUFFER,rt.fbo);
          gl.clearBufferfv(gl.COLOR,0,new Float32Array(4));
          gl.enable(gl.SCISSOR_TEST);gl.scissor(47,3*96+47,3,3);
          gl.clearBufferfv(gl.COLOR,0,new Float32Array([1,0,0,0]));
          gl.disable(gl.SCISSOR_TEST);
          const dry=gl.createBuffer();
          gl.bindBuffer(gl.ARRAY_BUFFER,dry);
          gl.bufferData(gl.ARRAY_BUFFER,COUNT*88,gl.STATIC_DRAW);
          for(let i=1;i<=9;i++)mist.step(1.25+i/fluid.hz,[0,0,0],dry);
          const a=read();
          let sum=0,dx=0,dy=0,dz=0;
          for(let i=0;i<a.length/4;i++){
            const d=a[4*i];sum+=d;
            dx+=d*(i%96-48)/4.8;
            dz+=d*(Math.floor(i/96)%96-48)/4;
            dy+=d*(Math.floor(i/9216)-3)/16;
          }
          return {replay,active:first.some(x=>x>0),sum,dx:dx/sum,dy:dy/sum,dz:dz/sum,error:gl.getError()};
        }""")
        print(mode, result, flush=True)
        assert result['replay'] and result['active'] and not result['error']
        assert result['sum'] > 0 and abs(result['dx'])+abs(result['dz']) > .001
    browser.close()
