"""Verify the committed 120 Hz water balance, including backward seeks."""
import json
from pathlib import Path
from playwright.sync_api import sync_playwright

url=Path(__file__).with_name('rain3d-proto.html').resolve().as_uri()+'?mode=storm'
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=p.chromium.executable_path,args=['--enable-unsafe-swiftshader','--ignore-gpu-blocklist'])
    page=browser.new_page()
    page.goto(url, timeout=120000)
    saved={}
    for t in [0,3,7,17,24,7,3,3.001]:
        result=page.evaluate("""t=>{
          particleSolver.seek(t);
          const v=rainWaterMM3();
          if(gl.getError())throw Error('WebGL error');
          return v;
        }""",t)
        assert result['rain']>0 and result['road']>0 and result['lift']>0 and result['air']>0
        assert 0<=result['returned']<=result['lift']<.026*result['rain']
        assert abs(result['residual'])<result['lift']*(2e-5 if result['direct'] else .002)
        if int(t) in saved:
            assert saved[int(t)]==result,'snapshot or fractional clock changed volume'
        saved[t]=result
        print(t,json.dumps(result),flush=True)
