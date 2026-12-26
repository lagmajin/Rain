"""Render matched weather/background tests. Run from the project root."""
import base64,subprocess,sys
from pathlib import Path
from playwright.sync_api import sync_playwright
scenes={
 'storm68':('mode=storm',1440),
 'street68':('mode=storm&bg=vignaioli_night',1440),
 'rain68':('mode=rain',540),
 'streetRain68':('mode=rain&bg=vignaioli_night',540),
 'light68':('mode=drizzle&bg=vignaioli_night',540),
 'drizzle68':('mode=drizzle&bg=vignaioli_night&cameraHeight=1.35&fov=50&aimX=0',540)}
with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=pw.chromium.executable_path,args=['--enable-unsafe-swiftshader','--ignore-gpu-blocklist','--allow-file-access-from-files'])
    for name in sys.argv[1:] or scenes:
        opts,n=scenes[name]
        page=browser.new_page()
        page.on('pageerror',lambda e:print(e,flush=True))
        page.goto(Path(__file__).with_name('rain3d-proto.html').resolve().as_uri()+'?'+opts,timeout=120000)
        state=page.evaluate('rain3dInfo')
        assert bool(state['bg'])==('bg=' in opts)
        print(name,state['bg'],state['weather'],state['camera'],flush=True)
        f=subprocess.Popen(['ffmpeg','-loglevel','error','-y','-f','image2pipe','-framerate','60','-i','-','-pix_fmt','yuv420p','-crf','15','-movflags','+faststart','preview/'+name+'.mp4'],stdin=subprocess.PIPE)
        try:
            for i in range(n):
                f.stdin.write(base64.b64decode(page.evaluate("t=>{renderAt(t);return canvas.toDataURL('image/jpeg',.97).split(',')[1]}",i/60)))
            assert page.evaluate("gl.getError()===0")
            print(name,page.evaluate("rainWaterMM3()"),flush=True)
        finally:
            f.stdin.close()
            assert f.wait()==0
            page.close()
