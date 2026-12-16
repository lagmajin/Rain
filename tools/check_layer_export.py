"""Render short masked layer clips, then fully decode them in a temporary directory."""
import argparse
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
from playwright.sync_api import sync_playwright
from render import local_app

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

def static_check(name,height,fps,duration):
    """Without ffmpeg, render real frames in the browser and check the layer."""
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
          window._snaps=[];
          window.snap=async t=>{
            pos=t;
            await trackingSeek(video,frameTime(pos,video.duration));
            draw();
            window._snaps.push(ctx.getImageData(0,0,canvas.width,canvas.height).data);
            return window._snaps.length-1;
          };
          window.cmp=([a,b])=>{
            const x=window._snaps[a],y=window._snaps[b];
            let changed=0,max=0;
            for(let i=0;i<x.length;i+=4){
              let d=0;
              for(let c=0;c<3;c++){const v=Math.abs(x[i+c]-y[i+c]);if(v>d)d=v;}
              if(d){changed++;if(d>max)max=d;}
            }
            return {changed,max,total:x.length/4};
          };
        }""",[fps,height])
        base=page.evaluate('t=>snap(t)',1.0)
        page.evaluate('v=>applyWeatherProfile(v)',profile)
        a=page.evaluate('t=>snap(t)',1.0)
        b=page.evaluate('t=>snap(t)',1.5)
        s=page.evaluate('cmp',[base,a])
        assert s['max']>8 and s['changed']>20,(name,'layer',s)
        s=page.evaluate('cmp',[a,b])
        assert s['max']>8 and s['changed']>20 or name=='arc',(name,'motion',s)
        assert not errors,errors
        browser.close()
    print(name,height,fps,duration,'static frames OK',flush=True)


if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('kinds',nargs='+',choices=['hail','sleet','clouds','ice','slide','cyclone','dust','arc','frost'])
    parser.add_argument('--height',type=int,choices=[720,1080,2160],default=720)
    parser.add_argument('--fps',type=int,choices=[24,30,60],default=30)
    parser.add_argument('--duration',type=int,choices=range(1,10),default=1)
    args=parser.parse_args()
    for kind in args.kinds:
        if shutil.which('ffmpeg') and shutil.which('ffprobe'):
            with tempfile.TemporaryDirectory() as folder:
                export(kind,args.height,args.fps,args.duration,Path(folder))
        else:
            static_check(kind,args.height,args.fps,args.duration)
