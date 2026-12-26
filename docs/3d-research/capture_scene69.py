from pathlib import Path
from playwright.sync_api import sync_playwright
import base64,subprocess,json
url=Path('docs/3d-research/rain3d-proto.html').resolve().as_uri()+'?mode=storm&bg=vignaioli_night'
boxes=[{'min':[-8,0,4],'max':[-5,5.25,8.0]},{'min':[5,0,6],'max':[8,4.5,10]}]
ground={'positions':[-8,.02,1,8,.02,1,0,0,7,8,.02,1,8,.02,13,0,0,7,8,.02,13,-8,.02,13,0,0,7,-8,.02,13,-8,.02,1,0,0,7]}
with sync_playwright() as p:
 b=p.chromium.launch(executable_path=p.chromium.executable_path,args=['--enable-unsafe-swiftshader','--ignore-gpu-blocklist','--allow-file-access-from-files'])
 page=b.new_page()
 page.add_init_script('window.rainSceneGeometry='+json.dumps(boxes)+';window.rainGroundGeometry='+json.dumps(ground))
 page.goto(url,timeout=120000)
 page.on('pageerror',lambda e:print(e,flush=True))
 f=subprocess.Popen(['ffmpeg','-v','error','-y','-f','image2pipe','-framerate','60','-i','-','-pix_fmt','yuv420p','-crf','15','-movflags','+faststart','preview/street69.mp4'],stdin=subprocess.PIPE)
 for i in range(900):
  f.stdin.write(base64.b64decode(page.evaluate("t=>{renderAt(t);return canvas.toDataURL('image/jpeg',.97).split(',')[1]}",i/60)))
 f.stdin.close();assert f.wait()==0
 print(page.evaluate('()=>({blocks:fluid.blocks,wind:fluid.inspect(),water:rainWaterMM3(),error:gl.getError()})'),flush=True)
