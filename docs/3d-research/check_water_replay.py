"""Separate independent-run variability from optical pass feedback (check_optics.py)."""
from playwright.sync_api import sync_playwright
from pathlib import Path
import json

url=Path(__file__).with_name('rain3d-proto.html').resolve().as_uri()+'?mode=storm'
probe="""t=>{
  particleSolver.seek(t);
  const signature=a=>{
    let x=0;
    for(let i=0;i<a.length;i++)x=(Math.imul(x,31)+a[i])|0;
    return x;
  };
  const bed=new Float32Array(pool.bed.w*pool.bed.h*4);
  gl.bindFramebuffer(gl.FRAMEBUFFER,pool.bed.fbo);
  gl.readPixels(0,0,pool.bed.w,pool.bed.h,gl.RGBA,gl.FLOAT,bed);
  gl.bindFramebuffer(gl.FRAMEBUFFER,null);
  particleSolver.bindImpact();
  const primary=new Uint32Array(COUNT*22),beads=new Uint32Array(sprayCount*12);
  gl.bindBuffer(gl.ARRAY_BUFFER,gl.getVertexAttrib(1,gl.VERTEX_ATTRIB_ARRAY_BUFFER_BINDING));
  gl.getBufferSubData(gl.ARRAY_BUFFER,0,primary);
  gl.bindBuffer(gl.ARRAY_BUFFER,particleSolver.committedBeads);
  gl.getBufferSubData(gl.ARRAY_BUFFER,0,beads);
  const water=rainWaterMM3();
  renderAt(t);
  const after=rainWaterMM3();
  if(gl.getError()||JSON.stringify(after)!==JSON.stringify(water))throw Error('render changed committed state');
  return {time:t,bed:signature(new Uint32Array(bed.buffer)),primary:signature(primary),
    hitTime:signature(primary.filter((_,i)=>i%22===14)),beads:signature(beads),water,
    gpu:gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL)};
}"""
with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=pw.chromium.executable_path,args=['--enable-unsafe-swiftshader','--ignore-gpu-blocklist'])
    for opt in ['orders=3','orders=3','orders=1','orders=2','albedo=0']:
        tab=browser.new_page()
        tab.goto(url+'&'+opt,timeout=120000)
        for t in (0,17):
            row=tab.evaluate(probe,t)
            print(json.dumps({'opt':opt,**row}),flush=True)
            assert abs(row['water']['residual'])<.01
        tab.close()
