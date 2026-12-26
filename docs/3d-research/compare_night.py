"""Compare 3 seconds of a published Hong Kong night shot and fixed storm renders."""
import json
import subprocess
import urllib.request
from pathlib import Path
import cv2
import numpy as np

URL="https://upload.wikimedia.org/wikipedia/commons/8/8b/%E9%A6%99%E6%B8%AF%E5%A4%A9%E6%96%87%E5%8F%B0%E5%8F%91%E5%87%BA%E5%8D%81%E5%8F%B7%E9%A3%93%E9%A3%8E%E4%BF%A1%E5%8F%B7.webm"
def clip(source,start):
    raw=isinstance(source,bytes)
    buf=subprocess.check_output(['ffmpeg','-v','error','-i','pipe:0' if raw else source,
          '-an','-ss',str(start),'-t','3','-vf','fps=30,scale=480:270:flags=area',
          '-pix_fmt','gray','-f','rawvideo','pipe:1'],input=source if raw else None)
    return np.frombuffer(buf,np.uint8).reshape(90,270,480)

def align(frames):
    # Estimate subpixel camera translation on the storefronts and lamp.
    anchor=frames[0,10:160,92:350].copy()
    warp=np.eye(2,3,dtype=np.float32)
    out=[]
    for f in frames:
        score,warp=cv2.findTransformECC(anchor,f[10:160,92:350].copy(),warp,
            cv2.MOTION_TRANSLATION,(cv2.TERM_CRITERIA_COUNT|cv2.TERM_CRITERIA_EPS,40,1e-5))
        if score<.82:
            raise ValueError(('tracking',len(out),score))
        out.append(cv2.warpAffine(f,warp,(480,270),flags=cv2.INTER_LINEAR|cv2.WARP_INVERSE_MAP))
    return np.stack(out)[:,24:114,121:317]

def measure(roi):
    # Coarse tile means suppress individual drops. Subtract row means to
    # reject lighting changes common to all columns, then difference 100 ms.
    a=np.stack([cv2.resize(f,(12,4),interpolation=cv2.INTER_AREA) for f in roi.astype('float32')])
    d=a[3:]-a[:-3]
    d-=d.mean(axis=2,keepdims=True)
    corr=np.corrcoef(d.transpose(1,0,2).reshape(4,-1))
    return dict(adjacent=float(np.diag(corr,1).mean()),topBottom=float(corr[0,-1]),
                rms100ms=float(np.sqrt((d*d).mean())),gray=float(a.mean()))

if __name__=='__main__':
    req=urllib.request.Request(URL,headers={'User-Agent':'RainRenderingStudy/1.0 (https://github.com/lagmajin/rendering-notes)'})
    with urllib.request.urlopen(req,timeout=60) as r:
        roi=align(clip(r.read(),0))
    stats={'HK':measure(roi)}
    for v in [66,67]:
        frames=clip(f'preview/storm{v}.mp4',15)
        stats[str(v)]=measure(frames[:,6:96,60:256])
    print(json.dumps(stats,indent=2))
