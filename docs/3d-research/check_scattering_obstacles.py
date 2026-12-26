from pathlib import Path
from playwright.sync_api import sync_playwright
import json
url=Path('docs/3d-research/rain3d-proto.html').resolve().as_uri()+'?mode=storm'
box={'min':[-1.875,1.5,4.5],'max':[-.625,3,6.25]}
with sync_playwright() as p:
 b=p.chromium.launch(executable_path=p.chromium.executable_path,args=['--enable-unsafe-swiftshader','--ignore-gpu-blocklist'])
 for mode in ['', '&occupancy=texture']:
  t=b.new_page();t.add_init_script('window.rainSceneGeometry='+json.dumps([box]));t.goto(url+mode,timeout=120000)
  r=t.evaluate('''()=>{renderAt(3);gl.bindFramebuffer(gl.FRAMEBUFFER,scattering.field.fbo);let a=new Float32Array(32*512*4);gl.readPixels(0,0,32,512,gl.RGBA,gl.FLOAT,a);let inside=0,outside=0;for(let z=0;z<32;z++)for(let y=0;y<16;y++)for(let x=0;x<32;x++){let i=4*(x+32*(y+16*z)),v=a[i]+a[i+1]+a[i+2];if(x>=13&&x<15&&y>=2&&y<4&&z>=4&&z<6)inside+=Math.abs(v);else outside+=v;}return {inside,outside,error:gl.getError()}}''');print(mode or 'conditions',r,flush=True);assert r['inside']==0 and r['outside']>0 and r['error']==0;t.close()
