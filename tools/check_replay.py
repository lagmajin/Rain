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
          window.frameHash=async frame=>{
            pos=frame/30;
            await trackingSeek(video,frameTime(pos,video.duration));
            draw();
            const pixels=ctx.getImageData(0,0,canvas.width,canvas.height).data;
            const hash=await crypto.subtle.digest('SHA-256',pixels);
            return Array.from(new Uint8Array(hash));
          };
        }''')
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
            expected = {i: page.evaluate('frameHash',i) for i in indices}
            assert len({tuple(digest) for digest in expected.values()}) == frames
            page.evaluate('()=>{foreground.load([]);preset(!snow)}')
            page.evaluate('v=>applyWeatherProfile(v)',config)
            order = indices.copy()
            random.Random(117).shuffle(order)
            for i in order:
                assert page.evaluate('frameHash',i) == expected[i], (mode,i)
            assert not errors, errors
            print(mode,frames,'frame hashes reproduced',flush=True)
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
