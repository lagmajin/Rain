"""Compare short clips in display space. Run from repo root with Python, cv2, numpy, ffmpeg.
Public reference files are decoded in memory. No video or audio is exported.
"""
import json
import subprocess
import urllib.request
from pathlib import Path
import cv2
import numpy as np

BASE = 'https://upload.wikimedia.org/wikipedia/commons/'
REFERENCES = [
    ('Bexley', '5/5f/Puddles_of_rain.webm', 304, 540, (32,75,232,244)),
    ('Gnangarra', 'e/eb/Rain_falling_on_road_-_gnangarra.webm', 800, 450, (190,130,420,244)),
]


def decode(path, w, h):
    public = path.startswith(BASE)
    data = None
    if public:
        request = urllib.request.Request(path, headers={
            'User-Agent': 'RainRenderingStudy/1.0 (https://github.com/lagmajin/rendering-notes)'})
        with urllib.request.urlopen(request, timeout=45) as response:
            data = response.read()
    crop = '' if public else 'crop=640:248:168:472,'
    pixels = subprocess.check_output([
        'ffmpeg','-v','error','-i','pipe:0' if public else path,'-an','-t','9',
        '-vf',f'fps=25,{crop}scale={w}:{h}:flags=area','-pix_fmt','gray','-f','rawvideo','pipe:1'
    ],input=data)
    return np.frombuffer(pixels,np.uint8).reshape(-1,h,w)


def measure(frames,roi,start):
    x,y,w,h = roi
    clip = frames[start:start+50,y:y+h,x:x+w].astype(np.float32)
    assert clip.shape == (50,h,w)
    # Reject broad illumination changes and the fixed texture of the road.
    detail = clip-np.stack([cv2.GaussianBlur(a,(0,0),4) for a in clip])
    detail -= detail.mean(axis=0)
    change = abs(np.diff(detail,axis=0))
    def correlation(lag):
        a,b = detail[lag:],detail[:-lag]
        return (a*b).mean()/np.sqrt((a*a).mean()*(b*b).mean())
    # Frame-to-frame motion and extent of contiguous moving regions.
    active = change>3
    clusters = []
    for m in active:
        _,_,stats,_ = cv2.connectedComponentsWithStats(m.astype(np.uint8))
        clusters.extend(stats[1:,cv2.CC_STAT_AREA].tolist())
    return dict(mean=float(clip.mean()), detailRms=float(detail.std()),
                changingPct=float(active.mean()*100), p95=float(np.percentile(change,95)),
                bright20Pct=float((detail>20).mean()*100),
                areaOver20Pct=float(100*sum(k for k in clusters if k>20)/max(1,sum(clusters))),
                **{f'corr{40*lag}ms':float(correlation(lag)) for lag in [1,2,4]})


if __name__=='__main__':
    results = {}
    for name,source,w,h,roi in REFERENCES+[(f'v{v}',f'preview/storm{v}.mp4',400,155,(58,6,229,142)) for v in (61,62,63,64,65)]:
        frames = decode(BASE+source if not source.startswith('preview/') else source,w,h)
        results[name] = {str(start/25):measure(frames,roi,start) for start in (70,165)}
    Path('preview/road-comparison65.json').write_text(json.dumps(results,indent=2))
    for name,windows in results.items():
        for t,r in windows.items():
            print(name,t,*[round(x,2) for x in r.values()])
