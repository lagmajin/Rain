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
        original=tab.evaluate('canvas.toDataURL()')
        tab.fill('#contact','0')
        assert tab.evaluate('canvas.toDataURL()')!=original
        tab.fill('#contact','88')
        for i in [8,11]:
            assert tab.evaluate('i=>!!sliders[i].offsetWidth',i)
            tab.evaluate('i=>{sliders[i].value=.5; sliders[i].oninput()}',i)
            assert tab.evaluate('canvas.toDataURL()')!=original
            tab.evaluate('i=>{sliders[i].value=i===8?16:4.8; sliders[i].oninput()}',i)
            assert tab.evaluate('canvas.toDataURL()')==original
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
        drips=tab.evaluate('canvas.toDataURL()')
        tab.fill('#runoff','0')
        assert tab.evaluate('canvas.toDataURL()')!=drips
        tab.fill('#runoff','93')
        assert tab.evaluate('canvas.toDataURL()')==drips
        assert not tab.evaluate('foreground.valid([{...foreground.save()[0],runoff:101}])')
        assert not errors,errors
        print('Tracking, cancellation, motion edits, profile validation and snow passed')


if __name__=='__main__':
    run()
