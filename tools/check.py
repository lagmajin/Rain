"""Exercise the editor and exported media against a generated, local test movie."""
import json
from pathlib import Path
import shutil
import subprocess
import tempfile
from playwright.sync_api import sync_playwright
from render import local_app


def snapshot(page,t):
    return page.evaluate('t=>{seek(t);return canvas.toDataURL()}',t)


def check_editor(url,folder):
    with sync_playwright() as pw:
        browser=pw.chromium.launch(executable_path=shutil.which('chromium'))
        tab=browser.new_page()
        errors=[]
        tab.on('pageerror',lambda error:errors.append(str(error)))
        tab.goto(url)
        tab.click('#scene')
        tab.wait_for_function('useBridge')
        tab.click('#front')
        assert tab.input_value('#coherence')=='87'
        coherent=snapshot(tab,2.41)
        tab.fill('#coherence','0')
        assert snapshot(tab,2.41)!=coherent
        tab.fill('#coherence','87')
        tab.click('#maskPanel summary')
        tab.click('#maskStart')
        tab.fill('#maskDistance','0')
        tab.evaluate('''()=>{
          const r=canvas.getBoundingClientRect();
          const s=Math.min(r.width/canvas.width,r.height/canvas.height);
          for(const [x,y] of [[.2,.2],[.8,.2],[.8,.8],[.2,.8]]){
            canvas.dispatchEvent(new MouseEvent('click',{
              clientX:r.left+r.width/2+(x-.5)*canvas.width*s,
              clientY:r.top+r.height/2+(y-.5)*canvas.height*s
            }));
          }
        }''')
        tab.click('#maskApply')
        assert tab.evaluate('foreground.save().length')==1
        def center(t):
            return tab.evaluate('''n=>{
                seek(n);
                return Array.from(ctx.getImageData(600,320,32,32).data)
            }''',t)
        assert center(1)==center(2)
        tab.uncheck('#maskEnabled')
        assert center(1)!=center(2)
        tab.check('#maskEnabled')
        tab.fill('#maskDistance','18')
        assert center(1)!=center(2)
        tab.fill('#maskDistance','2')
        tab.evaluate('sliders[10].value=40')
        original=snapshot(tab,3.21)
        assert original!=snapshot(tab,4.2)
        assert original==snapshot(tab,3.21)
        config=folder/'settings.json'
        with tab.expect_download() as saved:
            tab.click('#saveProfile')
        saved.value.save_as(config)
        tab.click('#snow')
        assert original!=snapshot(tab,3.21)
        snow_profile=json.loads((Path(__file__).resolve().parents[1]/'bridge-snow.json').read_text())
        tab.evaluate('v=>applyWeatherProfile(v)',snow_profile)
        snowy=snapshot(tab,3.21)
        tab.fill('#cover','0')
        assert snapshot(tab,3.21)!=snowy
        tab.fill('#cover',str(snow_profile['cover']))
        assert snapshot(tab,3.21)==snowy
        assert tab.evaluate('weatherProfile().cover')==snow_profile['cover']
        tab.set_input_files('#loadProfile',config)
        tab.wait_for_function('!snow')
        assert original==snapshot(tab,3.21)
        tab.set_input_files('#loadProfile',{'name':'bad.json','mimeType':'application/json','buffer':b'{}'})
        tab.wait_for_function("document.querySelector('#msg').textContent.includes('JSON')")
        assert original==snapshot(tab,3.21)
        tab.fill('#wet','0')
        assert original!=snapshot(tab,3.21)
        tab.click('#eye')
        assert not tab.is_visible('#trail')
        tab.click('#camera')
        tab.click('#freeze')
        short=snapshot(tab,1)
        tab.click('#trail')
        assert short!=snapshot(tab,1)
        tab.click('section summary')
        for mode in ['squall','steady','glass']:
            tab.click('[data-clip="'+mode+'"]')
            tab.wait_for_function('example.videoWidth===1280 && example.currentTime>.08',timeout=15000)
        assert not errors,errors
        browser.close()
        return config


def check_render(folder,config):
    import sys
    source=folder/'source.mp4'
    output=folder/'output.mp4'
    subprocess.run(['ffmpeg','-v','error','-f','lavfi','-i','testsrc2=s=640x360:r=30',
                    '-f','lavfi','-i','sine','-t','2','-c:v','libx264',str(source)],check=True)
    subprocess.run([sys.executable,str(Path(__file__).with_name('render.py')),str(output),
                    '--input',str(source),'--profile',str(config),'--start','0.5',
                    '--duration','1','--fps','30'],check=True)
    streams=json.loads(subprocess.check_output(['ffprobe','-v','error','-of','json',
        '-count_frames','-show_entries','stream=codec_name,nb_read_frames,duration',str(output)]))['streams']
    assert streams[0]['codec_name']=='h264' and int(streams[0]['nb_read_frames'])==30
    assert streams[1]['codec_name']=='aac' and int(streams[1]['nb_read_frames'])>0
    assert all(abs(float(s['duration'])-1)<.05 for s in streams)


if __name__=='__main__':
    with tempfile.TemporaryDirectory() as root, local_app() as url:
        folder=Path(root)
        config=check_editor(url,folder)
        check_render(folder,config)
        print('Editor, settings, sample playback and MP4 checks passed')
