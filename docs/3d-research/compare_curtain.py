"""Compare 3 seconds of a published Mangkhut shot and fixed storm renders."""
import json
import subprocess
import urllib.request
from pathlib import Path
import cv2
import numpy as np

URL="https://upload.wikimedia.org/wikipedia/commons/a/a3/Ferocious_Typhoon_Barrels_Through_Rain-Soaked_Philippines.webm"

def clip(source,start):
    raw=isinstance(source,bytes)
    buf=subprocess.check_output(['ffmpeg','-v','error','-i','pipe:0' if raw else source,
          '-an','-ss',str(start),'-t','3','-vf','fps=30,scale=480:270:flags=area',
          '-pix_fmt','gray','-f','rawvideo','pipe:1'],input=source if raw else None)
    return np.frombuffer(buf,np.uint8).reshape(90,270,480)

def align(frames):
    target=frames[0,66:134,95:390]
    out=[]
    for frame in frames:
        score=cv2.matchTemplate(frame[30:170,45:440],target,cv2.TM_CCOEFF_NORMED)
        _,peak,_,(x,y)=cv2.minMaxLoc(score)
        if peak<.80:
            raise ValueError(('shot change or tracking failure',len(out),peak))
        out.append(frame[30+y:30+y+140,45+x:45+x+212])
    return np.array(out)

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
        roi=align(clip(r.read(),12.6))
    stats={'Mangkhut':measure(roi)}
    for v in [65,66]:
        src=f'preview/storm{v}.mp4'
        stats[str(v)]=measure(clip(src,15)[:,8:148,260:472])
    print(json.dumps(stats,indent=2))
