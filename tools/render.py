"""Frame-accurate local MP4 rendering. No file is uploaded to a remote service."""
import argparse
import base64
import math
import json
from contextlib import contextmanager
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from threading import Thread
from pathlib import Path
import shutil
import subprocess
import tempfile
from playwright.sync_api import sync_playwright


@contextmanager
def local_app():
    root=Path(__file__).resolve().parents[1]
    handler=partial(SimpleHTTPRequestHandler,directory=str(root))
    with ThreadingHTTPServer(('127.0.0.1',0),handler) as server:
        thread=Thread(target=server.serve_forever,daemon=True)
        thread.start()
        try:
            yield 'http://127.0.0.1:'+str(server.server_port)
        finally:
            server.shutdown()
            thread.join()


def render(args):
    if args.output.exists():
        raise FileExistsError(args.output)
    if not 0 <= args.start or args.duration <= 0:
        raise ValueError('Invalid range')
    with local_app() as url, sync_playwright() as pw, tempfile.TemporaryDirectory(dir=args.output.parent) as tmp:
        browser=pw.chromium.launch(executable_path=shutil.which('chromium'))
        tab=browser.new_page()
        errors=[]
        tab.on('pageerror',lambda exc:errors.append(str(exc)))
        tab.goto(url)
        if args.input:
            tab.set_input_files('#file',args.input)
            tab.wait_for_function('video.readyState>=2 && canvas.width===video.videoWidth')
            if args.start+args.duration>tab.evaluate('video.duration')+1e-5:
                raise ValueError('Requested interval exceeds source duration')
        else:
            tab.click('#scene')
            tab.wait_for_function('useBridge')
        if args.profile:
            tab.evaluate('data=>applyWeatherProfile(data)',json.loads(args.profile.read_text()))
        else:
            tab.click('#'+(args.preset or 'steady'))
        if args.eye:
            tab.click('#eye')
        tab.evaluate('''([wetness,width,horizon,seedTime,lens,height,fps,shutter])=>{
          if(height){
            const ratio=canvas.width/canvas.height;
            canvas.width=2*Math.round(height*ratio/2);
            canvas.height=height;
          }
          // A physical camera cannot integrate longer than a frame.
          const limit=Math.floor(10000/fps)/10;
          sliders[8].value=Math.min(limit,shutter??+sliders[8].value);
          if(lens!==null)sliders[10].value=lens;
          if(wetness!==null)wet.value=wetness;
          if(width!==null)roadWidth.value=width;
          if(horizon!==null)sliders[7].value=horizon;
          // Render once per requested frame. Ignore the interactive
          // seeked handler while stepping the source manually.
          trackingActive=true;
          pos=seedTime;
          draw();
        }''',[args.wet,args.width,args.horizon,args.start,args.lens,args.height,args.fps,args.shutter])
        if errors:
            raise RuntimeError(errors)
        file=Path(tmp)/'video.mp4'
        command=['ffmpeg','-nostdin','-v','error','-f','image2pipe','-framerate',str(args.fps),'-i','-',
                 '-vf','pad=ceil(iw/2)*2:ceil(ih/2)*2','-c:v','libx264','-threads','3',
                 '-crf','16','-preset','veryfast','-pix_fmt','yuv420p','-movflags','+faststart',str(file)]
        count=math.ceil(args.duration*args.fps-1e-7)
        with subprocess.Popen(command,stdin=subprocess.PIPE) as proc:
            for frame in range(count):
                data=tab.evaluate('''async time=>{
                  if(video.src)await trackingSeek(video,frameTime(time,video.duration));
                  pos=time;draw();
                  return canvas.toDataURL('image/png').split(',')[1];
                }''',args.start+frame/args.fps)
                if errors:
                    raise RuntimeError(errors)
                proc.stdin.write(base64.b64decode(data))
                if frame%args.fps==0:
                    print(frame,'/',count,flush=True)
            proc.stdin.close()
            if proc.wait():
                raise RuntimeError('FFmpeg encoding failed')
        browser.close()
        if args.input:
            final=Path(tmp)/'audio.mp4'
            subprocess.run(['ffmpeg','-v','error','-nostdin','-i',str(file),'-ss',str(args.start),
                '-t',str(args.duration),'-i',str(args.input),'-map','0:v','-map','1:a:0?',
                '-c:v','copy','-c:a','aac','-b:a','192k','-movflags','+faststart',str(final)],check=True)
            file=final
        frames=subprocess.check_output(['ffprobe','-v','error','-select_streams','v:0',
            '-show_entries','stream=nb_frames','-of','csv=p=0',str(file)],text=True)
        if int(frames.strip())!=count:
            raise RuntimeError('Frame count mismatch')
        args.output.hardlink_to(file)
        print(args.output,count,'frames')


if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('output',type=Path)
    parser.add_argument('--input',type=Path)
    source=parser.add_mutually_exclusive_group()
    source.add_argument('--preset',choices=['steady','squall','front','rain','snow'])
    source.add_argument('--profile',type=Path)
    parser.add_argument('--eye',action='store_true')
    parser.add_argument('--start',type=float,default=0)
    parser.add_argument('--duration',type=float,default=6)
    parser.add_argument('--fps',type=int,choices=[24,25,30,50,60],default=30)
    parser.add_argument('--lens',type=int,choices=range(101),metavar='PERCENT')
    parser.add_argument('--shutter',type=float,metavar='MS')
    parser.add_argument('--height',type=int,choices=[480,720,1080,1440,2160])
    for key,maximum in [('wet',100),('width',200),('horizon',100)]:
        parser.add_argument('--'+key,type=int,choices=range(0 if key=='wet' else 10,maximum+1),metavar='PERCENT')
    args=parser.parse_args()
    if args.shutter is not None and not .1<=args.shutter<=40:
        parser.error('Exposure must be between 0.1 and 40 milliseconds')
    render(args)
