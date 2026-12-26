"""Check incident-light orders on identical simulation states."""
from pathlib import Path
from playwright.sync_api import sync_playwright
import json
url=Path(__file__).with_name('rain3d-proto.html').resolve().as_uri()+'?mode=storm'
sample="""opt=>{
  const settings=rainOptics(new URLSearchParams(opt));
  const pass=scatteringFor(settings);
  renderAt(17,pass);
  let indirect=0;
  if(pass){
    gl.bindFramebuffer(gl.FRAMEBUFFER,pass.field.fbo);
    const d=new Float32Array(32*512*4);
    gl.readPixels(0,0,32,512,gl.RGBA,gl.FLOAT,d);
    for(let k=0;k<d.length;k+=4) {
      if(!(d[k]>=0&&d[k+1]>=0&&d[k+2]>=0))throw Error('invalid source');
      indirect+=d[k]+d[k+1]+d[k+2];
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER,null);
  }
  const v=rainWaterMM3();
  if(gl.getError())throw Error('WebGL error');
  return {indirect,water:v,settings,
    gpu:gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL)};
}"""
with sync_playwright() as pw:
    b=pw.chromium.launch(executable_path=pw.chromium.executable_path,args=['--enable-unsafe-swiftshader','--ignore-gpu-blocklist'])
    tests=[]
    tab=b.new_page()
    tab.goto(url,timeout=120000)
    before=tab.evaluate("()=>{particleSolver.seek(17);return rainWaterMM3()}")

    for opt in ['orders=1','orders=2','orders=3','albedo=0']:
        result=tab.evaluate(sample,opt)
        print(json.dumps(result),flush=True)
        tests.append(result)
        assert result["water"]==before
    assert len({x['gpu'] for x in tests})==1, 'GPU backend changed between runs'
    assert all(x['water']==tests[0]['water'] for x in tests)
    a,b,c,d=[x['indirect'] for x in tests]
    assert a==d==0 and 0<b<c
