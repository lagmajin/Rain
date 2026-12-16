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
          window.knownPixels={};
          window.layerPixels=async frame=>{
            pos=frame/fps;
            await trackingSeek(video,frameTime(pos,video.duration));
            draw();
            return ctx.getImageData(0,0,canvas.width,canvas.height).data;
          };
          window.layerCompare=(a,b)=>{
            let changed=0,max=0,sum=0;
            for(let i=0;i<a.length;i+=4){
              let d=0;
              for(let c=0;c<3;c++){const v=Math.abs(a[i+c]-b[i+c]);if(v>d)d=v;}
              if(d){changed++;sum+=d;if(d>max)max=d;}
            }
            return {changed,max,sum,total:a.length/4};
          };
          window.layerDistinct=()=>{
            const keys=Object.keys(window.knownPixels),out=[];
            for(let i=0;i<keys.length;i++)for(let j=i+1;j<keys.length;j++){
              const s=window.layerCompare(window.knownPixels[keys[i]],window.knownPixels[keys[j]]);
              out.push([keys[i],keys[j],s.max,s.changed/s.total]);
            }
            return out;
          };
        }""",[fps,height])
        page.evaluate('v=>applyWeatherProfile(v)',profile)
        assert page.evaluate('weatherProfile()')==profile
        indices=[round(i*(10*fps-1)/(frames-1)) for i in range(frames)]
        rng=random.Random(71)
        # GPU rasterisation can differ by a few levels between seek orders.
        # Allow that numeric jitter, but reject any real layer or frame change.
        def same(s):
            return s['max']<=4 and s['sum']/max(1,s['changed'])<=2.5
        for phase in ['linear','shuffled']:
            if phase=='shuffled':
                page.evaluate('()=>{foreground.load([]);setLayer();preset(true)}')
                page.evaluate('v=>applyWeatherProfile(v)',profile)
                rng.shuffle(indices)
            for n,i in enumerate(indices):
                if phase=='linear':
                    page.evaluate('i=>{window.knownPixels[i]=null}',i)
                    page.evaluate('async i=>{window.knownPixels[i]=await window.layerPixels(i)}',i)
                else:
                    stats=page.evaluate('async i=>window.layerCompare(await window.layerPixels(i),window.knownPixels[i])',i)
                    assert same(stats),(kind,i,stats)
                if not n%60:
                    print(kind,height,phase,n,'/',frames,flush=True)
            assert not errors,errors
        pairs=page.evaluate('layerDistinct()')
        assert all(mx>6 or frac>.005 for _,_,mx,frac in pairs),(kind,pairs)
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
