"""Compare raw pixels across profile reloads and out-of-order source seeks."""
import argparse
import json
from pathlib import Path
import random
import shutil

from playwright.sync_api import sync_playwright

from render import local_app


def check(frames, clip='alpine', physics=False):
    root = Path(__file__).resolve().parents[1]
    with local_app() as url, sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=shutil.which('chromium'))
        page = browser.new_page()
        errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.goto(url)
        page.set_input_files('#file', root / f'samples/{clip}.mp4')
        page.wait_for_function('video.readyState>=2 && canvas.width===1920')
        page.evaluate('''()=>{
          trackingActive=true;
          window.expected={};
          window.framePixels=async frame=>{
            pos=frame/30;
            await trackingSeek(video,frameTime(pos,video.duration));
            draw();
            return ctx.getImageData(0,0,canvas.width,canvas.height).data;
          };
          window.frameCompare=(a,b)=>{
            let changed=0,max=0,sum=0;
            for(let i=0;i<a.length;i+=4){
              let d=0;
              for(let c=0;c<3;c++){const v=Math.abs(a[i+c]-b[i+c]);if(v>d)d=v;}
              if(d){changed++;sum+=d;if(d>max)max=d;}
            }
            return {changed,max,sum,total:a.length/4};
          };
          window.frameDistinct=()=>{
            const keys=Object.keys(window.expected),out=[];
            for(let i=0;i<keys.length;i++)for(let j=i+1;j<keys.length;j++){
              const s=window.frameCompare(window.expected[keys[i]],window.expected[keys[j]]);
              out.push([keys[i],keys[j],s.max,s.changed/s.total]);
            }
            return out;
          };
        }''')
        # GPU rasterisation can differ by a few levels between seek orders.
        # Allow that numeric jitter, but reject any real frame change.
        def same(s):
            return s['max']<=4 and s['sum']/max(1,s['changed'])<=2.5
        timelines = {}
        for mode in ['rain','snow']:
            name = 'particle' if physics and clip == 'crossing' else clip
            config = json.loads((root/f'{name}-{mode}.json').read_text())
            if physics:
                config['physics'] = True
            page.evaluate('v=>applyWeatherProfile(v)',config)
            timelines[mode] = page.evaluate('weatherProfile()')
            assert timelines[mode] == config
        indices = [round(i*299/(frames-1)) for i in range(frames)]
        for mode, config in timelines.items():
            page.evaluate('v=>applyWeatherProfile(v)',config)
            page.evaluate('()=>{window.expected={}}')
            for i in indices:
                page.evaluate('async i=>{window.expected[i]=await window.framePixels(i)}',i)
            pairs = page.evaluate('frameDistinct()')
            assert all(mx>6 or frac>.005 for _,_,mx,frac in pairs),(mode,pairs)
            page.evaluate('()=>{foreground.load([]);preset(!snow)}')
            page.evaluate('v=>applyWeatherProfile(v)',config)
            order = indices.copy()
            random.Random(117).shuffle(order)
            for i in order:
                stats = page.evaluate('async i=>window.frameCompare(await window.framePixels(i),window.expected[i])',i)
                assert same(stats), (mode,i,stats)
            assert not errors, errors
            print(mode,frames,'frames reproduced',flush=True)
        browser.close()


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--frames',type=int,default=4)
    parser.add_argument('--clip',choices=['alpine','swing','crossing'],default='alpine')
    parser.add_argument('--physics',action='store_true')
    args = parser.parse_args()
    if not 2 <= args.frames <= 300:
        parser.error('Choose 2 to 300 frames')
    check(args.frames,args.clip,args.physics)
