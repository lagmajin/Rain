"""Render short masked layer clips, then fully decode them in a temporary directory."""
import argparse
import json
from pathlib import Path
import subprocess
import sys
import tempfile

def export(name,height,fps,duration,folder):
    root=Path(__file__).resolve().parents[1]
    profile=json.loads((root/'particle-rain.json').read_text())
    profile['layer']=dict(kind=name,dry=False,gain=82,x=52)
    profile['lightning']=name=='clouds'
    if name=='hail':
        profile['layer']['bounce']=35
    elif name=='sleet':
        profile['layer']['temperature']=.6
    elif name=='ice':
        profile['layer']['attached']=True
    cfg=folder/'layer.json'
    cfg.write_text(json.dumps(profile))
    filename=folder/(name+'.mp4')
    subprocess.run([sys.executable,str(root/'tools/render.py'),str(filename),
                    '--input',str(root/'samples/crossing.mp4'),'--profile',str(cfg),
                    '--start','1','--height',str(height),'--duration',str(duration),
                    '--fps',str(fps)],check=True)
    result=json.loads(subprocess.check_output(['ffprobe','-v','error','-select_streams','v:0',
        '-show_entries','stream=width,height,nb_frames,avg_frame_rate','-of','json',str(filename)]))
    stream=result['streams'][0]
    assert stream['width']==height*16//9 and stream['height']==height
    assert int(stream['nb_frames'])==fps*duration and stream['avg_frame_rate']==f'{fps}/1'
    subprocess.run(['ffmpeg','-v','error','-threads','2','-xerror','-i',str(filename),
                    '-f','null','-'],check=True)
    print(name,height,fps,duration,'decoded OK',flush=True)

if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('kinds',nargs='+',choices=['hail','sleet','clouds','ice','slide','cyclone','dust','arc','frost'])
    parser.add_argument('--height',type=int,choices=[720,1080,2160],default=720)
    parser.add_argument('--fps',type=int,choices=[24,30,60],default=30)
    parser.add_argument('--duration',type=int,choices=range(1,10),default=1)
    args=parser.parse_args()
    for kind in args.kinds:
        with tempfile.TemporaryDirectory() as folder:
            export(kind,args.height,args.fps,args.duration,Path(folder))
