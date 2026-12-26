from pathlib import Path
from playwright.sync_api import sync_playwright
import numpy as np
from scipy.signal import butter,sosfilt
from scipy.io.wavfile import write
import sys
seconds=float(sys.argv[1])
with sync_playwright() as pw:
    browser=pw.chromium.launch(args=['--allow-file-access-from-files','--ignore-gpu-blocklist','--use-angle=d3d11'],ignore_default_args=['--disable-gpu'])
    page=browser.new_page()
    page.add_init_script('window.rainSceneMeshes=[]')
    url=Path(__file__).with_name('rain3d-proto.html').resolve().as_uri()+'?mode=storm&bg=misty_pines&showmesh=1&occupancy=texture&controls=0&lens=0'
    page.goto(url)
    speeds=page.evaluate('n=>Array.from({length:n},(_,i)=>squall(i/30).speed)',int(seconds*30)+1)
    print('gust range',min(speeds),max(speeds),flush=True)
    if '--check' in sys.argv:
        for wake in [1,0]:
            if not wake: page.goto(url+'&wake=0')
            print(page.evaluate("""()=>{renderAt(5);let r=fluid.inspect(),v=rainVolume.field;
            gl.bindFramebuffer(gl.FRAMEBUFFER,v.fbo);
            let a=new Float32Array(64*2048*4);gl.readPixels(0,0,64,2048,gl.RGBA,gl.FLOAT,a);
            let rho=0;for(let z=9;z<14;z++)for(let x=39;x<46;x++)rho+=a[4*(x+64*(3+32*z))]/35;
            return [fluid.blocks,r.wall,rho,gl.getError()]}"""),flush=True)
    browser.close()
sr=48000
t=np.arange(round(seconds*sr))/sr
g=np.clip(np.interp(t,np.arange(len(speeds))/30,speeds)/10,0,1.4)
rng=np.random.default_rng(735)
def band(lo,hi,signal=None):
    if signal is None: signal=rng.standard_normal(len(t))
    x=sosfilt(butter(2,[lo,hi],fs=sr,btype='band',output='sos'),signal)
    return x/max(x.std(),1e-8)
wind=band(45,230)
def channel():
    taps=(rng.random(len(t))<.009)*rng.standard_normal(len(t))
    rain=.021*band(550,8500)+.017*band(280,1900)+.008*band(1200,5500,taps)
    return rain*(1+.32*g)+(.014+.055*g)*(.8*wind+.38*band(90,540))+.014*g*band(430,2200)
fade=np.clip(np.minimum(t,seconds-t)/.12,0,1)
write(sys.argv[2],sr,(np.tanh(np.stack([channel(),channel()],1)*1.45)*fade[:,None]*32767).astype('int16'))
