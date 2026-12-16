"""Verify the weather controls and foreground layering on a flat plate."""
from playwright.sync_api import sync_playwright
import shutil
from render import local_app

with local_app() as url, sync_playwright() as pw:
    b=pw.chromium.launch(executable_path=shutil.which('chromium'))
    page=b.new_page()
    errors=[]
    page.on('pageerror', lambda e:errors.append(str(e)))
    page.goto(url)
    page.evaluate("""()=>{
      g.fillStyle='#606060';g.fillRect(0,0,1280,720);
      canvas.width=640;canvas.height=360;pos=1.61;
      foreground.load([{depth:0,points:[[.35,0],[.65,0],[.65,1],[.35,1]]}]);
      window.capturePixels=()=>{
        draw();
        return [125,320,515].map(x=>Array.from(ctx.getImageData(x,20,1,1).data));
      };
    }""")
    page.check('#dry')
    page.select_option('#phenomenon','clouds')
    normal=page.evaluate('capturePixels()')
    assert normal[1]==[96,96,96,255] and normal[0]!=normal[1],normal
    page.fill('#fxGain','0')
    assert page.evaluate('capturePixels()')==[[96,96,96,255]]*3
    page.fill('#fxGain','90')
    page.check('#bolt')
    lit=page.evaluate('()=>{pos=1.7;return capturePixels()}')
    assert lit[1][0]>96,lit
    page.uncheck('#bolt')
    page.fill('#mixedWind','65')
    for name,selector,number,key in [('hail','#bounce','43','bounce'),('sleet','#temperature','-1.2','temperature')]:
        page.select_option('#phenomenon',name)
        page.fill(selector,number)
        page.fill('#mixedShutter','5.4')
        page.fill('#mixedGround','46')
        settings=page.evaluate('weatherProfile()')
        assert settings['settings'][1]==65
        assert settings['settings'][7:9]==[46,5.4]
        assert settings['layer'][key]==float(number)
        page.click('#reset')
        page.evaluate('v=>applyWeatherProfile(v)',settings)
        assert page.input_value(selector)==number
        assert page.input_value('#mixedWind')=='65'
        assert page.evaluate('weatherProfile()')==settings
        settings['layer'][key]=1000
        assert page.evaluate('v=>{try{applyWeatherProfile(v)}catch{return true}}',settings)
        assert page.input_value(selector)==number
    assert not errors,errors
    print('Foreground protection, reflected flash, shared wind and layer profile validation passed')
    b.close()
