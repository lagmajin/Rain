"""Validate lens controls on the same deterministic scene and time."""
from pathlib import Path
import sys

from playwright.sync_api import sync_playwright

url = Path(__file__).with_name('rain3d-proto.html').resolve().as_uri() + '?mode=storm&lens=0&aimX=5&aimY=3&fov=86.77228'
with sync_playwright() as p:
    flags = ['--ignore-gpu-blocklist']
    if sys.platform == 'win32':
        flags.append('--use-angle=d3d11')
    browser = p.chromium.launch(args=flags, ignore_default_args=['--disable-gpu'])
    page = browser.new_page()
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.goto(url, timeout=120000)
    assert not page.is_checked('#lens-enabled')
    assert page.is_disabled('#lens-drops') and page.is_disabled('#lens-fog')
    page.check('#lens-enabled')
    assert page.evaluate('rainLens.enabled') and page.is_enabled('#lens-drops') and page.is_enabled('#lens-fog')
    page.click('#lens-play')
    page.wait_for_function('lastRenderTime>0', timeout=30000)
    page.click('#lens-play')
    assert page.inner_text('#lens-play') == '再生'
    result = page.evaluate('''()=>{
      renderAt(8);
      const hits=[...rainLensHits.entries()].sort((a,b)=>a[0]-b[0]);
      if(!hits.length)throw Error('No rain crossed glass');
      const [slot,[first]]=hits[0],wet=updateLensWater(slot/60);
      if(!wet.drops.some(d=>Math.hypot(d.x-first.x,d.y-first.y)<1e-7))
        throw Error('Droplet not deposited at intersection');
      if(updateLensWater((slot-1)/60).drops.length)throw Error('Droplet before contact');
      function inspect(tick){
        particleSolver.seek(tick/stepHz);
        particleSolver.bindImpact();
        const buf=gl.getVertexAttrib(1,gl.VERTEX_ATTRIB_ARRAY_BUFFER_BINDING);
        gl.bindBuffer(gl.ARRAY_BUFFER,buf);
        const row=new Float32Array(22);
        gl.getBufferSubData(gl.ARRAY_BUFFER,88*first.id,row);
        const w=rainWaterMM3();
        if(Math.abs(w.residual)>.001||Math.abs(w.glassResidual)>.0001)
          throw Error('Unbalanced water ledger '+JSON.stringify(w));
        return {row,w};
      }
      const before=inspect(first.tick-1),at=inspect(first.tick),after=inspect(slot*2);
      const sphere=Math.PI/6*first.diameter**3;
      if(at.row[19]>=0||at.row[1]<H_TOP-.02||at.row[3]===before.row[3]||
         at.row[14]!==before.row[14])throw Error('Capture did not replace rain generation cleanly');
      if(Math.abs(at.w.glassInput-before.w.glassInput-sphere)>.0001||
         Math.abs(after.w.glass.drops-sphere)>.0001)throw Error('First impact transfer');
      const replay=inspect(8*stepHz);
      inspect(first.tick);
      if(JSON.stringify(inspect(8*stepHz).w)!==JSON.stringify(replay.w))throw Error('Ledger seek mismatch');
      function frame(enabled,drops,fog){
        Object.assign(rainLens,{enabled,drops,fog});renderAt(5);
        const pixels=new Uint8Array(W*H*4);
        gl.readPixels(0,0,W,H,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
        return pixels;
      }
      function difference(a,b){let sum=0,changed=0,max=0;
        for(let i=0;i<a.length;i+=4)for(let c=0;c<3;c++){
          const d=Math.abs(a[i+c]-b[i+c]);sum+=d;max=Math.max(max,d);if(d>0)changed++;}
        return {mean:sum/(W*H*3),changed,max};}
      const off=frame(false,0,0), offWithSettings=frame(false,1,1);
      const clean=frame(true,0,0), drops=frame(true,1,0), fog=frame(true,0,1);
      // Hold the HDR scene fixed and change only lens time. Subtract the
      // no-drops result so scene motion and film grain are not the signal.
      frame(true,1,0);
      function composite(t,amount,blur=2.2,thickness=.62){const state=updateLensWater(t),a=new Float32Array(192),motion=new Float32Array(192);
        for(let i=0;i<state.renderDrops.length;i++){const d=state.renderDrops[i];a.set([d.x,d.y,d.r,d.phase],i*4);
          motion.set([d.vx,d.vy,d.stretch,d.wobble],i*4);}
        bindTarget(null);gl.useProgram(compP);gl.uniform1i(loc(compP,'uLensParticleCount'),state.renderDrops.length);
        gl.uniform4fv(loc(compP,'uLensParticles[0]'),a);gl.uniform4fv(loc(compP,'uLensMotion[0]'),motion);
        gl.uniform1f(loc(compP,'uT'),t);
        gl.uniform1f(loc(compP,'uLensBlurPx'),blur);gl.uniform1f(loc(compP,'uLensThickness'),thickness);
        gl.uniform1f(loc(compP,'uLensDrops'),amount);drawFullscreen();
        const pixels=new Uint8Array(W*H*4);gl.readPixels(0,0,W,H,gl.RGBA,gl.UNSIGNED_BYTE,pixels);return pixels;}
      const t0=composite(5,1),base0=composite(5,0),t1=composite(8,1),base1=composite(8,0);
      const sharp=composite(5,1,0,.62),soft=composite(5,1,3,.62),thin=composite(5,1,0,.02);
      let moving=0;for(let i=0;i<t0.length;i+=4)for(let c=0;c<3;c++)
        if(Math.abs((t1[i+c]-base1[i+c])-(t0[i+c]-base0[i+c]))>2)moving++;
      const surface=updateLensWater(8),track=new Float32Array(lensTrailRT.w*lensTrailRT.h*4);
      gl.bindFramebuffer(gl.FRAMEBUFFER,lensTrailRT.fbo);
      gl.readPixels(0,0,lensTrailRT.w,lensTrailRT.h,gl.RGBA,gl.FLOAT,track);
      let trackPixels=0;for(let i=0;i<track.length;i+=4)if(track[i]>.001)trackPixels++;
      // A known HDR source checks the baked aperture response independently
      // of whether a real lamp happens to land on a bright source pixel.
      bindTarget(mainRT);gl.clearBufferfv(gl.COLOR,0,new Float32Array([.02,.02,.02,1]));
      gl.enable(gl.SCISSOR_TEST);gl.scissor(W/2-2,H/2-2,5,5);
      gl.clearBufferfv(gl.COLOR,0,new Float32Array([4,4,4,1]));gl.disable(gl.SCISSOR_TEST);
      bindTarget(null);gl.useProgram(compP);const sources=new Float32Array(32);sources.set([.5,.5,1,0]);
      gl.uniform4fv(loc(compP,'uLensLights[0]'),sources);gl.uniform1f(loc(compP,'uLensDrops'),0);
      function aperture(amount){gl.uniform1f(loc(compP,'uLensDiffraction'),amount);drawFullscreen();
        const a=new Uint8Array(W*H*4);gl.readPixels(0,0,W,H,gl.RGBA,gl.UNSIGNED_BYTE,a);return a;}
      const noAperture=aperture(0),withAperture=aperture(1);
      const diffraction=difference(noAperture,withAperture);
      const again=frame(false,0,0);
      surfaceState.grime=1;const dirty=frame(false,0,0);
      surfaceState.grime=0;const cleanAgain=frame(false,0,0);
      surfaceState.farRain=0;const noFarRain=frame(false,0,0);
      surfaceState.farRain=1.25;const farAgain=frame(false,0,0);
      return {offInvariant:difference(off,offWithSettings),optics:difference(off,clean),
        drops:difference(clean,drops),fog:difference(clean,fog),replay:difference(off,again),
        grime:difference(off,dirty),grimeReset:difference(off,cleanAgain),far:difference(off,noFarRain),farReset:difference(off,farAgain),
        lensBlur:difference(sharp,soft),lensThickness:difference(sharp,thin),
        moving,trackPixels,mergeCount:surface.merges,diffraction,error:gl.getError()};
    }''')
    print(result)
    assert not errors, errors
    assert result['error'] == 0
    assert result['offInvariant']['max'] == 0 and result['replay']['max'] == 0
    assert result['grime']['changed'] > 100 and result['grimeReset']['max'] == 0
    assert result['far']['changed'] > 100 and result['farReset']['max'] == 0
    assert result['optics']['mean'] > .1
    assert result['drops']['changed'] > 100 and result['fog']['mean'] > .01
    assert result['moving'] > 100, 'lens droplets did not move on a fixed scene'
    assert result['lensBlur']['changed']>100 and result['lensThickness']['changed']>100
    assert result['trackPixels'] > 0, 'lens droplets left no visible track field'
    assert result['diffraction']['changed'] > 0, 'diffraction response did not affect the HDR source'
    browser.close()
