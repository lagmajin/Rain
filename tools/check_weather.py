"""Exercise all additional layers against the editor's profile and seek path."""
from playwright.sync_api import sync_playwright
from render import local_app
import shutil

with local_app() as url,sync_playwright() as pw:
    b=pw.chromium.launch(executable_path=shutil.which('chromium'))
    page=b.new_page()
    errors=[]
    page.on('pageerror',lambda e:errors.append(str(e)))
    page.goto(url)
    page.wait_for_function("typeof weatherProfile==='function'")
    page.evaluate("""()=>{
      canvas.width=640;canvas.height=360;
      window.layerFrame=t=>{pos=t;draw();return canvas.toDataURL()};
    }""")
    initial=page.evaluate('weatherProfile()')
    page.check('#dry')
    assert page.locator('aside button[aria-pressed=true]').count()==0
    base=page.evaluate('layerFrame(2)')
    seen=set()
    for name in page.evaluate('Object.keys(layerNotes)'):
        page.select_option('#phenomenon',name)
        profile=page.evaluate('weatherProfile()')
        assert profile['layer']['kind']==name
        frame=page.evaluate('layerFrame(2)')
        assert frame!=base and frame not in seen,name
        seen.add(frame)
        assert page.evaluate('layerFrame(4)')!=frame or name=='arc',name
        page.evaluate('v=>applyWeatherProfile(v)',profile)
        assert page.evaluate('layerFrame(2)')==frame,name
        assert page.evaluate('weatherProfile()')==profile
        print(name,'passed',flush=True)
    page.evaluate('v=>applyWeatherProfile(v)',initial)
    assert initial==page.evaluate('weatherProfile()')
    for preset in ['heavy','whiteout','snow','rain']:
        page.click('#'+preset)
        assert page.get_attribute('#'+preset,'aria-pressed')=='true'
        assert page.evaluate('snow')==(preset in ['whiteout','snow'])
    assert page.evaluate("""()=>{try{applyWeatherProfile({...weatherProfile(),layer:{kind:'bad'}})}catch{return true}}""")
    page.click('#heavy')
    page.select_option('#phenomenon','clouds')
    page.check('#bolt')
    composite=page.evaluate('weatherProfile()')
    before=page.evaluate('layerFrame(1.72)')
    page.click('#reset')
    assert 'layer' not in page.evaluate('weatherProfile()')
    page.evaluate('v=>applyWeatherProfile(v)',composite)
    assert before==page.evaluate('layerFrame(1.72)')
    page.uncheck('#bolt')
    assert before!=page.evaluate('layerFrame(1.72)')
    assert not errors,errors
    print('Weather checks passed')
    b.close()
