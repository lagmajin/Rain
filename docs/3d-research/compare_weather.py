"""Measure unchanged camera crops across presets and the two published reference sets."""
from pathlib import Path
import json, urllib.request
import compare_night as night
import compare_road_video as road

scenes=['storm67','storm68','street68','rain68','streetRain68','light68','drizzle68']
def changes(frames,roi):
    return [round(road.measure(frames,roi,k)['changingPct'],2) for k in (70,165)]
result={}
request=urllib.request.Request(night.URL,headers={'User-Agent':'RainRenderingStudy/1.0 (https://github.com/lagmajin/rendering-notes)'})
with urllib.request.urlopen(request,timeout=60) as r:
    result['HK']=night.measure(night.align(night.clip(r.read(),0)))
for name,source,w,h,roi in road.REFERENCES:
    result[name]=changes(road.decode(road.BASE+source,w,h),roi)
for name in scenes:
    src=f'preview/{name}.mp4'
    start=15 if name in scenes[:3] else 2.8
    a=night.clip(src,start)
    result[name]=dict(**night.measure(a[:,6:96,60:256]),start=start,
        road=changes(road.decode(src,400,155),(58,6,229,142)))
Path('preview/weather68.json').write_text(json.dumps(result,indent=2))
for name,r in result.items():
    print(name,[round(float(x),3) if not isinstance(x,list) else x for x in r.values()] if isinstance(r,dict) else r)
