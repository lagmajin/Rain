"""Replay layers on a masked clip, comparing raw pixels after random seeks."""
import argparse
import json
import random
import shutil
from pathlib import Path
from playwright.sync_api import sync_playwright
from render import local_app

def verify(kind, frames, fps, dry, height):
    root=Path(__file__).resolve().parents[1]
    profile=json.loads((root/'particle-rain.json').read_text())
    profile['lightning']=kind=='clouds'
    profile['layer']=dict(kind=kind,dry=dry,gain=83,x=44)
    if kind=='ice':
        profile['layer']['attached']=True
    if kind=='hail':
        profile['layer']['bounce']=32
    if kind=='sleet':
        profile['layer']['temperature']=.7
    with local_app() as url, sync_playwright() as pw:
        browser=pw.chromium.launch(executable_path=shutil.which('chromium'))
        page=browser.new_page()
        errors=[]
        page.on('pageerror',lambda e:errors.append(str(e)))
        page.goto(url)
        page.set_input_files('#file',root/'samples/crossing.mp4')
        page.wait_for_function('video.readyState>=2 && canvas.width===1920')
        page.evaluate("""([fps,h])=>{
          trackingActive=true;
          canvas.height=h;canvas.width=Math.round(h*16/9);
          window.layerHash=async frame=>{
            pos=frame/fps;
            await trackingSeek(video,frameTime(pos,video.duration));
            draw();
            const pixels=ctx.getImageData(0,0,canvas.width,canvas.height).data;
            return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',pixels)));
          };
        }""",[fps,height])
        page.evaluate('v=>applyWeatherProfile(v)',profile)
        assert page.evaluate('weatherProfile()')==profile
        indices=[round(i*(10*fps-1)/(frames-1)) for i in range(frames)]
        rng=random.Random(71)
        known={}
        for phase in ['linear','shuffled']:
            if phase=='shuffled':
                page.evaluate('()=>{foreground.load([]);setLayer();preset(true)}')
                page.evaluate('v=>applyWeatherProfile(v)',profile)
                rng.shuffle(indices)
            for n,i in enumerate(indices):
                digest=tuple(page.evaluate('layerHash',i))
                if phase=='linear':
                    known[i]=digest
                else:
                    assert digest==known[i],(kind,i)
                if not n%60:
                    print(kind,height,phase,n,'/',frames,flush=True)
            assert not errors,errors
        assert len(set(known.values()))==frames
        print(kind,'frames verified',frames,flush=True)
        browser.close()

if __name__=='__main__':
    p=argparse.ArgumentParser()
    p.add_argument('kind',choices=['hail','sleet','clouds','cyclone','dust','slide','arc','ice','frost'])
    p.add_argument('--fps',type=int,choices=[24,30,60],default=30)
    p.add_argument('--frames',type=int,default=8)
    p.add_argument('--height',type=int,choices=[720,1080,2160],default=1080)
    p.add_argument('--dry',action='store_true')
    args=p.parse_args()
    if not 2<=args.frames<=10*args.fps:
        p.error('frames must fit a 10 second timeline')
    verify(**vars(args))
