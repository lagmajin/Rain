"""Check capture, deposition, recycling and deterministic backward seeks."""
from pathlib import Path
import sys
from playwright.sync_api import sync_playwright

url=Path(__file__).with_name('rain3d-proto.html').resolve().as_uri()+'?mode=storm&grime=1'
with sync_playwright() as p:
    flags=['--ignore-gpu-blocklist']+(['--use-angle=d3d11'] if sys.platform=='win32' else [])
    browser=p.chromium.launch(args=flags,ignore_default_args=['--disable-gpu'])
    page=browser.new_page()
    page.goto(url,timeout=120000)
    saved={}
    for t in [0,3,7,3,7,12]:
        result=page.evaluate('''t=>{
          particleSolver.seek(t);const pollutant=rainPollutionUg(),water=rainWaterMM3();
          const error=gl.getError();return {pollutant,water,error};}''',t)
        v=result['pollutant']
        assert result['error']==0 and v['captured']>0 and v['road']>0 and v['airborne']>0
        assert abs(v['residual'])<v['captured']*.0001, result
        assert abs(result['water']['residual'])<result['water']['lift']*.002, result
        assert abs(v['surfaceWater']-result['water']['road'])<result['water']['road']*.0001, result
        assert v['sprayAir']>0, result
        if t in saved: assert saved[t]==result, 'pollution, water or seek state changed'
        saved[t]=result
        print(t,result,flush=True)
    zero=page.evaluate('''()=>{surfaceState.grime=0;return rainPollutionUg();}''')
    assert all(zero[k]==0 for k in ('airborne','sprayAir','sprayWall','captured','other','road','residual'))
    transport=page.evaluate('pollution.testTransport()')
    assert transport['error']==0 and abs(transport['dirt']-2)<1e-5 and abs(transport['water']-15625)<.01
    assert transport['cx']>.015 and abs(transport['cz'])<1e-5, transport
    reverse=page.evaluate('pollution.testTransport(-1)')
    flat=page.evaluate('pollution.testTransport(0)')
    assert reverse['cx']<0 and abs(flat['cx'])<1e-5 and flat['spread']>0, (reverse,flat)
    samples=page.evaluate('''()=>{let births=0,returns=0,wall=0,sizes=[],velocities=[],slots=[0,0,0,0];
      for(let k=1;k<=30;k++){particleSolver.seek(12+k/120);
        const a=new Float32Array(sprayCount*4);gl.bindBuffer(gl.ARRAY_BUFFER,pollution.sprayBuffer(particleSolver.committedIndex));
        gl.getBufferSubData(gl.ARRAY_BUFFER,0,a);
        const beads=new Float32Array(sprayCount*12);gl.bindBuffer(gl.ARRAY_BUFFER,particleSolver.committedBeads);
        gl.getBufferSubData(gl.ARRAY_BUFFER,0,beads);
        for(let i=0;i<a.length;i+=4){if(a[i+3]>0){births++;slots[(i/4)%4]++;const j=i*3;sizes.push(beads[j+7]);velocities.push(beads[j+4]);}
          if(a[i+1]>0)returns++;if(a[i+2]>0)wall++;}}
      return {births,returns,wall,slots,sizeRange:Math.max(...sizes)-Math.min(...sizes),velocityRange:Math.max(...velocities)-Math.min(...velocities)};}''')
    assert samples['births']>0 and samples['returns']>0, samples
    assert samples['slots'][2]>0 and samples['slots'][3]>0, samples
    assert samples['sizeRange']>.03 and samples['velocityRange']>.05, samples
    print('dirty spray events',samples,flush=True)
    browser.close()
