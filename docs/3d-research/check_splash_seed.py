"""Perturb only the spray shader's copy of the impact time by 1 ULP."""
from pathlib import Path
import json
from playwright.sync_api import sync_playwright

root=Path(__file__).parent
source=(root/'rain-fall.js').read_text()
def variant(old,flip):
    text=source
    if old:
        text=text.replace('uint(abs(generation))*2654435761u','floatBitsToUint(parentHit.z)')
    if flip:
        # Keep primary impacts and their event IDs intact. Perturb only the
        # RNG input and the residual integration interval, after event selection.
        text=text.replace('floatBitsToUint(parentHit.z)','(floatBitsToUint(parentHit.z)^1u)')
        text=text.replace('dt=endTime-parentHit.z;', 'dt=endTime-uintBitsToFloat(floatBitsToUint(parentHit.z)^1u);')
    return text

with sync_playwright() as pw:
    b=pw.chromium.launch(executable_path=pw.chromium.executable_path,args=['--enable-unsafe-swiftshader','--ignore-gpu-blocklist'])
    results=[]
    for old in (True,False):
        for flip in (False,True):
            page=b.new_page()
            page.route('**/rain-fall.js',lambda r:r.fulfill(body=variant(old,flip),content_type='text/javascript'))
            page.goto((root/'rain3d-proto.html').resolve().as_uri()+'?mode=storm',timeout=120000)
            r=page.evaluate("""()=>{
              particleSolver.seek(17);
              const v=rainWaterMM3();
              if(gl.getError())throw Error('WebGL error');
              return {...v,gpu:gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL)};
            }""")
            print(json.dumps(dict(legacy=old,flip=flip,**r)),flush=True)
            results.append(r)
            page.close()
    assert len({x['gpu'] for x in results})==1
    assert all(abs(x['residual'])<.01 for x in results)
    a,b,c,d=results
    assert abs(c['lift']-d['lift'])<abs(a['lift']-b['lift'])
