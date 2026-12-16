"""Local integration checks for mask tracking and deterministic rendering."""
from pathlib import Path
import json
import shutil
from playwright.sync_api import sync_playwright
from render import local_app


def run():
    with local_app() as url,sync_playwright() as pw:
        b=pw.chromium.launch(executable_path=shutil.which('chromium'))
        tab=b.new_page()
        errors=[]
        tab.on('pageerror',lambda e:errors.append(str(e)))
        tab.goto(url)
        tab.evaluate("""()=>{
          window._snaps=[];
          window.snapCanvas=()=>{window._snaps.push(ctx.getImageData(0,0,canvas.width,canvas.height).data);return window._snaps.length-1};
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
        def snap(): return tab.evaluate('snapCanvas()')
        def stats(a,b): return tab.evaluate('snapCompare',[a,b])
        # A redraw can differ by a few levels from GPU rounding and video
        # presentation timing. Allow that noise, but reject real changes.
        def same(a,b):
            s=stats(a,b)
            return s['max']<=4 and s['sum']/max(1,s['changed'])<=2.5
        def different(a,b):
            s=stats(a,b)
            return s['max']>8 and s['changed']>20
        tab.click('#cabin')
        tab.wait_for_function('video.readyState>=2 && !document.querySelector("#cabin").disabled')
        assert tab.evaluate('foreground.save()[0].keys.length')>1
        init=tab.evaluate('foreground.save()')
        assert tab.locator('#keyRail i').count()>1
        tab.click('#track')
        tab.click('#abortTrack')
        tab.wait_for_function('!trackingActive')
        assert '中止' in tab.inner_text('#motionInfo')
        assert tab.evaluate('foreground.save()')==init
        tab.click('#clearMotion')
        assert tab.evaluate('foreground.save()[0].keys')==[]
        tab.click('#undoMotion')
        assert tab.evaluate('foreground.save()')==init
        tab.click('#clearMotion')
        tab.evaluate('to=1.2')
        tab.click('#track')
        tab.wait_for_function('!trackingActive',timeout=120000)
        assert '終了点' in tab.inner_text('#motionInfo'),tab.inner_text('#motionInfo')
        keys=tab.evaluate('foreground.save()[0].keys')
        assert 2<=len(keys)<=20 and .06<keys[-1][1]<.13,keys
        assert abs(keys[-1][0]-1.2)<.001
        tab.click('#goTo')
        assert tab.evaluate('pos')==1.2
        tab.click('#goFrom')
        assert tab.evaluate('pos')==0
        tab.click('#nudge [data-x="1"]',modifiers=['Shift'])
        assert abs(tab.evaluate('foreground.save()[0].keys[0][1]*canvas.width')-10)<1e-6
        tab.click('#undoMotion')
        assert tab.evaluate('foreground.save()[0].keys')==keys
        tab.check('#wideSearch')
        tab.click('#bothWays')
        tab.wait_for_function('!trackingActive',timeout=120000)
        assert '終了点まで' in tab.inner_text('#motionInfo'),tab.inner_text('#motionInfo')
        dual=tab.evaluate('foreground.save()[0].keys')
        for i in [0,-1]:
            assert all(abs(a-b)<1e-8 for a,b in zip(dual[i],keys[i]))
        tab.evaluate('''()=>{
            const shapes=foreground.save();
            shapes[0].review=[.2,.8];
            foreground.load(shapes);
        }''')
        assert tab.locator('#keyRail b').count()==2
        tab.click('#reviewNext')
        assert tab.evaluate('pos')==.2
        tab.click('#addKey')
        assert tab.evaluate('foreground.save()[0].review')==[.8]
        tab.click('#undoMotion')
        assert tab.evaluate('foreground.save()[0].review')==[.2,.8]
        tab.evaluate('seek(0)')
        tab.click('#nextKey')
        assert tab.evaluate('pos')>0
        tab.click('#prevKey')
        assert tab.evaluate('pos')==0
        tab.click('#clearMotion')
        tab.evaluate('seek(.8)')
        tab.fill('#keyScale','130')
        assert tab.evaluate('Math.abs(maskPose(foreground.save()[0].keys,.4)[3]-1.15)<1e-6')
        config=tab.evaluate('weatherProfile()')
        tab.click('#delKey')
        assert len(tab.evaluate('foreground.save()[0].keys'))==1
        tab.evaluate('v=>applyWeatherProfile(v)',config)
        assert tab.evaluate('weatherProfile()')==config
        for invalid in [[[0,0,0,0]],[[1,0,0,1],[0,0,0,1]],[[0,0,0]],None]:
            assert not tab.evaluate('keys=>foreground.valid([{depth:2,points:[[0,0],[0,1],[1,0]],keys}])',invalid)
        tab.click('#snow')
        tab.click('#cabin')
        tab.wait_for_function('snow && video.readyState>=2 && !document.querySelector("#cabin").disabled')
        assert tab.evaluate('foreground.save()[0].contact')>0
        tab.evaluate('seek(4)')
        tab.wait_for_function('!video.seeking')
        tab.uncheck('#guide')
        original=snap()
        tab.fill('#contact','0')
        assert different(snap(),original)
        tab.fill('#contact','88')
        for i in [8,11]:
            assert tab.evaluate('i=>!!sliders[i].offsetWidth',i)
            tab.evaluate('i=>{sliders[i].value=.5; sliders[i].oninput()}',i)
            assert different(snap(),original)
            tab.evaluate('i=>{sliders[i].value=i===8?16:4.8; sliders[i].oninput()}',i)
            assert same(snap(),original)
        tab.click('#winter')
        tab.wait_for_function('useBridge && !video.src && snow && !document.querySelector("#winter").disabled')
        assert tab.evaluate('canvas.width===1280 && pos===0 && foreground.save().length===12')
        tab.click('#scene')
        tab.wait_for_function('!useBridge && foreground.save().length===0')
        tab.click('#cabin')
        tab.wait_for_function('video.readyState>=2 && canvas.width===1920 && !document.querySelector("#cabin").disabled')
        tab.click('#swing')
        tab.wait_for_function('video.readyState>=2 && document.querySelector("#rotateTrack").checked && !document.querySelector("#swing").disabled')
        source=tab.evaluate('weatherProfile()')
        assert max(k[4] for k in source['foreground'][0]['keys'])>8
        tab.evaluate('seek(.5)')
        tab.fill('#keyAngle','-12.5')
        assert tab.evaluate('maskPose(foreground.save()[0].keys,pos)[4]')==-12.5
        tab.click('#undoMotion')
        assert tab.evaluate('weatherProfile()')==source
        tab.evaluate('seek(0)')
        tab.click('#clearMotion')
        tab.uncheck('#wideSearch')
        tab.evaluate('to=1.2')
        tab.click('#track')
        tab.wait_for_function('!trackingActive',timeout=150000)
        assert abs(tab.evaluate('maskPose(foreground.save()[0].keys,.5)[4]')-9.6)<1
        tab.click('#bothWays')
        tab.wait_for_function('!trackingActive',timeout=150000)
        assert '終了点まで' in tab.inner_text('#motionInfo')
        assert abs(tab.evaluate('maskPose(foreground.save()[0].keys,.5)[4]')-9.6)<1
        tab.click('#rain')
        tab.click('#swing')
        tab.wait_for_function('video.readyState>=2 && !snow && !document.querySelector("#swing").disabled')
        tab.uncheck('#guide')
        assert tab.evaluate('weatherProfile().foreground[0].runoff')==93
        tab.evaluate('seek(5)')
        tab.wait_for_function('!video.seeking')
        drips=snap()
        tab.fill('#runoff','0')
        assert different(snap(),drips)
        tab.fill('#runoff','93')
        assert same(snap(),drips)
        assert not tab.evaluate('foreground.valid([{...foreground.save()[0],runoff:101}])')
        assert not errors,errors
        print('Tracking, cancellation, motion edits, profile validation and snow passed')


if __name__=='__main__':
    run()
