"""Fit Rain Studio presets to transient streak statistics. Reference paths stay local.
Run against a local server with Playwright, Chromium, NumPy and FFmpeg installed.
"""
import argparse
import base64
import json
import subprocess
import time
from pathlib import Path

import numpy as np
from playwright.sync_api import sync_playwright


def measure(frames):
    # Suppress static detail and slow exposure shifts, then search for the
    # direction with strongest correlation at each vertical separation.
    metrics = []
    for i in range(2, len(frames)-2, 2):
        residual = frames[i] - np.median(frames[i-2:i+3], axis=0)
        z = np.clip(residual-5, 0, 60)
        z -= z.mean()
        y, x = np.where(z[32:-32,32:-32] > 10)
        if len(x) < 40:
            continue
        stride = max(1, len(x)//800)
        x, y = x[::stride]+32, y[::stride]+32
        offsets = np.arange(-23,24)
        corr = [(z[y+dy,x+offsets[:,None]]).mean(1) for dy in [0,3,6,12,22]]
        angle = np.degrees(np.arctan(offsets[corr[2].argmax()]/6))
        metrics.append([angle, *(c.max()/corr[0].max() for c in corr[1:]), z.std()])
    if len(metrics)<3:
        raise ValueError('Too few streaks to measure')
    angles = np.percentile(np.array(metrics)[:,0], [10,90])
    return np.r_[np.median(metrics,axis=0),angles]


def read(path):
    data = subprocess.check_output(['ffmpeg','-v','error','-i',str(path),'-vf',
        'fps=8,scale=720:480:force_original_aspect_ratio=increase,crop=720:480',
        '-frames:v','48','-pix_fmt','gray','-f','rawvideo','-'])
    return np.frombuffer(data,np.uint8).reshape(-1,480,720)


def score(stats,target):
    # Moving vegetation and car lights also affect residual brightness.
    # Downweight brightness and use robust loss for outlier angles.
    delta=(stats-target)/[10,.12,.12,.12,.1,4,15,15]
    return float(np.mean(np.sqrt(1+delta**2)-1))


def search(args):
    rng=np.random.default_rng(302)
    target=measure(read(args.reference))
    print(args.preset, 'target', target,flush=True)
    deadline=time.monotonic()+args.minutes*60
    with sync_playwright() as pw:
        browser=pw.chromium.launch(executable_path='/usr/bin/chromium', args=['--no-sandbox'])
        page=browser.new_page()
        page.goto(args.url)
        page.click('#scene')
        page.wait_for_function('useBridge')
        page.click('#'+args.preset)
        base=np.array(page.evaluate('sliders.map(s=>+s.value).concat(+variation.value)'))
        pool=[]
        widths=np.array([12,13,14,17,10,12,0,0,4,21,0,1,12])
        if args.preset=='steady':
            widths[1]=3
        for i in range(args.trials):
            if time.monotonic()>=deadline:
                break
            params=base
            if i:
                parent=pool[rng.integers(len(pool))][1] if pool and i%8 else base
                params=np.round(parent+widths*rng.normal(size=len(base))*rng.uniform(.3,1.2)).astype(int)
            actual=page.evaluate('''v=>{
              sliders.forEach((s,k)=>s.value=v[k]);variation.value=v.at(-1);
              return sliders.map(s=>+s.value).concat(+variation.value)
            }''',params.tolist())
            frames=[]
            for j in range(args.frames):
                raw=page.evaluate("""t=>{
                  pos=t; draw();
                  const p=window.meterCanvas||(window.meterCanvas=document.createElement('canvas'));
                  p.width=720;p.height=480;
                  const c=p.getContext('2d');
                  c.drawImage(canvas,-67,0,854,480);
                  const d=c.getImageData(0,0,720,480).data;
                  let s='';
                  for(let i=0;i<d.length;i+=4)s+=String.fromCharCode((d[i]*54+d[i+1]*183+d[i+2]*19)>>8);
                  return btoa(s)
                }""",j/8)
                frames.append(np.frombuffer(base64.b64decode(raw),np.uint8).reshape(480,720))
            try:
                stats=measure(np.array(frames))
            except ValueError:
                continue
            loss=score(stats,target)
            # Discard otherwise plausible matches that make rain nearly invisible.
            if args.min_contrast:
                loss+=max(0,args.min_contrast-stats[5])**2*.22
            pool.append((loss,np.array(actual)))
            pool=sorted(pool,key=lambda p:p[0])[:10]
            print(json.dumps(dict(trial=i,loss=loss,params=actual,stats=stats.tolist())),flush=True)
        browser.close()


if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('preset',choices=['steady','squall'])
    parser.add_argument('reference',type=Path)
    parser.add_argument('--url',default='http://127.0.0.1:8000')
    parser.add_argument('--minutes',type=float,default=10)
    parser.add_argument('--frames',type=int,default=24)
    parser.add_argument('--trials',type=int,default=1000)
    parser.add_argument('--min-contrast',type=float,default=0)
    search(parser.parse_args())
