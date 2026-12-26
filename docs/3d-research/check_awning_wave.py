from pathlib import Path
from playwright.sync_api import sync_playwright
import json
url=Path('docs/3d-research/rain3d-proto.html').resolve().as_uri()+'?mode=storm'
with sync_playwright() as p:
 b=p.chromium.launch(executable_path=p.chromium.executable_path,args=['--enable-unsafe-swiftshader','--ignore-gpu-blocklist'])
 t=b.new_page();t.add_init_script('window.rainSceneGeometry='+json.dumps([{'min':[-4,3,4],'max':[4,4.5,10]}]));t.goto(url,timeout=120000)
 print(t.evaluate('''()=>{renderAt(10);particleSolver.bindImpact();let a=new Float32Array(COUNT*22);gl.bindBuffer(gl.ARRAY_BUFFER,gl.getVertexAttrib(1,gl.VERTEX_ATTRIB_ARRAY_BUFFER_BINDING));gl.getBufferSubData(gl.ARRAY_BUFFER,0,a);let bed=new Float32Array(1024*768*4),wave=new Float32Array(1024*768*4);gl.bindFramebuffer(gl.FRAMEBUFFER,pool.bed.fbo);gl.readPixels(0,0,1024,768,gl.RGBA,gl.FLOAT,bed);gl.bindFramebuffer(gl.FRAMEBUFFER,pool.surface.fbo);gl.readPixels(0,0,1024,768,gl.RGBA,gl.FLOAT,wave);let hits=0,wet=0,active=0;for(let i=0;i<COUNT;i++){let j=22*i+12,x=a[j],z=a[j+1],time=a[j+2];if(x>=-4&&x<4&&z>=4&&z<10&&time>9.9){hits++;let px=Math.floor((x+8)*64),pz=Math.floor((z-1)*64),k=(pz*1024+px)*4;if(bed[k]>.001){wet++;if(Math.abs(wave[k])>1e-6||Math.abs(wave[k+1])>1e-6)active++}}}return {hits,wet,active,error:gl.getError()}}'''))
