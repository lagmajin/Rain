"""Exercise the editor and exported media against a generated, local test movie."""
import json
from pathlib import Path
import shutil
import subprocess
import tempfile
from playwright.sync_api import sync_playwright
from render import local_app


def check_editor(url,folder):
    with sync_playwright() as pw:
        browser=pw.chromium.launch(executable_path=shutil.which('chromium'))
        tab=browser.new_page()
        errors=[]
        tab.on('pageerror',lambda error:errors.append(str(error)))
        tab.goto(url)
        tab.evaluate("""()=>{
          window._snaps=[];
          window.snap=()=>{window._snaps.push(ctx.getImageData(0,0,canvas.width,canvas.height).data);return window._snaps.length-1};
          window.snapCompare=([a,b])=>{
            const x=window._snaps[a],y=window._snaps[b];
            let changed=0,max=0,sum=0;
            for(let i=0;i<x.length;i+=4){
              let d=0;
              for(let c=0;c<3;c++){const v=Math.abs(x[i+c]-y[i+c]);if(v>d)d=v;}
              if(d){changed++;sum+=d;if(d>max)max=d;}
            }
            return {changed,max,sum,total:x.length/4};
          };
        }""")
        def snapshot(t): return tab.evaluate('t=>{seek(t);return snap()}',t)
        def stats(a,b): return tab.evaluate('snapCompare',[a,b])
        # GPU rounding can shift a few levels between redraws. Allow that
        # numeric jitter, but reject real changes.
        def same(a,b):
            s=stats(a,b)
            return s['max']<=4 and s['sum']/max(1,s['changed'])<=2.5
        def different(a,b):
            s=stats(a,b)
            return s['max']>8 and s['changed']>20
        def same_px(a,b):
            diffs=[abs(x-y) for x,y in zip(a,b)]
            return max(diffs)<=8 and sum(diffs)/max(1,sum(d>0 for d in diffs))<=2.5
        def different_px(a,b):
            diffs=[abs(x-y) for x,y in zip(a,b)]
            return max(diffs)>8
        tab.click('#scene')
        tab.wait_for_function('useBridge')
        tab.click('#front')
        assert tab.input_value('#coherence')=='87'
        coherent=snapshot(2.41)
        tab.fill('#coherence','0')
        assert different(snapshot(2.41),coherent)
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
        assert same_px(center(1),center(2))
        tab.uncheck('#maskEnabled')
        assert different_px(center(1),center(2))
        tab.check('#maskEnabled')
        tab.fill('#maskDistance','18')
        assert different_px(center(1),center(2))
        tab.fill('#maskDistance','2')
        tab.evaluate('sliders[10].value=40')
        original=snapshot(3.21)
        assert different(original,snapshot(4.2))
        assert same(original,snapshot(3.21))
        config=folder/'settings.json'
        with tab.expect_download() as saved:
            tab.click('#saveProfile')
        saved.value.save_as(config)
        tab.click('#snow')
        assert different(original,snapshot(3.21))
        snow_profile=json.loads((Path(__file__).resolve().parents[1]/'bridge-snow.json').read_text())
        tab.evaluate('v=>applyWeatherProfile(v)',snow_profile)
        snowy=snapshot(3.21)
        tab.fill('#cover','0')
        assert different(snapshot(3.21),snowy)
        tab.fill('#cover',str(snow_profile['cover']))
        assert same(snapshot(3.21),snowy)
        assert tab.evaluate('weatherProfile().cover')==snow_profile['cover']
        tab.set_input_files('#loadProfile',config)
        tab.wait_for_function('!snow')
        assert same(original,snapshot(3.21))
        tab.set_input_files('#loadProfile',{'name':'bad.json','mimeType':'application/json','buffer':b'{}'})
        tab.wait_for_function("document.querySelector('#msg').textContent.includes('JSON')")
        assert same(original,snapshot(3.21))
        tab.fill('#wet','0')
        assert different(original,snapshot(3.21))
        tab.click('#eye')
        assert not tab.is_visible('#trail')
        tab.click('#camera')
        tab.click('#freeze')
        short=snapshot(1)
        tab.click('#trail')
        assert different(short,snapshot(1))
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


def check_static_frames(url,config):
    """Without ffmpeg, still render real frames and check the layer response."""
    profile=json.loads(Path(config).read_text())
    with sync_playwright() as pw:
        browser=pw.chromium.launch(executable_path=shutil.which('chromium'))
        tab=browser.new_page()
        errors=[]
        tab.on('pageerror',lambda error:errors.append(str(error)))
        tab.goto(url)
        tab.click('#scene')
        tab.wait_for_function('useBridge')
        tab.evaluate('v=>applyWeatherProfile(v)',profile)
        tab.evaluate("""()=>{
          canvas.width=640;canvas.height=360;
          window._snaps=[];
          window.frameSnap=t=>{pos=t;draw();window._snaps.push(ctx.getImageData(0,0,canvas.width,canvas.height).data);return window._snaps.length-1};
          window.frameCompare=([a,b])=>{
            const x=window._snaps[a],y=window._snaps[b];
            let changed=0,max=0,sum=0;
            for(let i=0;i<x.length;i+=4){
              let d=0;
              for(let c=0;c<3;c++){const v=Math.abs(x[i+c]-y[i+c]);if(v>d)d=v;}
              if(d){changed++;sum+=d;if(d>max)max=d;}
            }
            return {changed,max,sum,total:x.length/4};
          };
        }""")
        a=tab.evaluate('t=>frameSnap(t)',1.2)
        b=tab.evaluate('t=>frameSnap(t)',1.6)
        s=tab.evaluate('frameCompare',[a,b])
        assert s['max']>8 and s['changed']>20,s
        tab.select_option('#phenomenon','clouds')
        c=tab.evaluate('t=>frameSnap(t)',1.2)
        s=tab.evaluate('frameCompare',[a,c])
        assert s['max']>8 and s['changed']>20,s
        # Mist, wetness and the bolt must drive the new light response.
        tab.evaluate("()=>{sliders[6].value=0;sliders[6].oninput()}")
        m0=tab.evaluate('t=>frameSnap(t)',1.2)
        tab.evaluate("()=>{sliders[6].value=80;sliders[6].oninput()}")
        m1=tab.evaluate('t=>frameSnap(t)',1.2)
        s=tab.evaluate('frameCompare',[m0,m1])
        assert s['max']>8 and s['changed']>20,('mist',s)
        tab.evaluate("()=>{document.querySelector('#wet').value=0;document.querySelector('#wet').oninput()}")
        w0=tab.evaluate('t=>frameSnap(t)',1.67)
        tab.evaluate("()=>{document.querySelector('#wet').value=95;document.querySelector('#wet').oninput()}")
        w1=tab.evaluate('t=>frameSnap(t)',1.67)
        s=tab.evaluate('frameCompare',[w0,w1])
        assert s['max']>8 and s['changed']>20,('wet',s)
        tab.uncheck('#bolt')
        n0=tab.evaluate('t=>frameSnap(t)',1.67)
        tab.check('#bolt')
        n1=tab.evaluate('t=>frameSnap(t)',1.67)
        s=tab.evaluate('frameCompare',[n0,n1])
        assert s['max']>8 and s['changed']>20,('bolt',s)
        assert not errors,errors
        browser.close()


if __name__=='__main__':
    with tempfile.TemporaryDirectory() as root, local_app() as url:
        folder=Path(root)
        config=check_editor(url,folder)
        if shutil.which('ffmpeg') and shutil.which('ffprobe'):
            check_render(folder,config)
            print('Editor, settings, sample playback and MP4 checks passed')
        else:
            check_static_frames(url,config)
            print('Editor, settings, sample playback and static frame checks passed (ffmpeg unavailable)')
