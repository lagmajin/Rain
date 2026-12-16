"""Exercise intervals, profile persistence and masked tracking on the crossing shot."""
import shutil
from playwright.sync_api import sync_playwright
from render import local_app


def check():
    with local_app() as url, sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=shutil.which('chromium'))
        page = browser.new_page()
        errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.goto(url)
        # Check a constant background at both sides of a half-frame matte.
        samples = page.evaluate('''()=>{
          g.fillStyle='#222';g.fillRect(0,0,1280,720);
          sliders[0].value=0;sliders[6].value=100;sliders[7].value=100;
          variation.value=0;pos=1.8;
          return [false,true].flatMap(bolt=>[0,12].map(feather=>{
            $('#bolt').checked=bolt;
            foreground.load([{depth:0,feather,points:[[.5,.2],[.75,.2],[.75,.8],[.5,.8]]}]);
            draw();
            return [-40,-10,-1,0,10,40].map(x=>ctx.getImageData(640+x,360,1,1).data[1]);
          }));
        }''')
        for hard, soft in [samples[:2],samples[2:]]:
            assert hard[0]==soft[0] and hard[-1]==soft[-1]
            assert hard[2]-hard[3]>50 and 0<soft[2]-soft[3]<12
            assert all(a>b for a,b in zip(soft,soft[1:]))
        page.click('#snow')
        page.click('#crossing')
        page.wait_for_function('video.readyState>=2 && !document.querySelector("#crossing").disabled')
        initial = page.evaluate('weatherProfile()')
        front, back = initial['foreground']
        assert front['depth'] < back['depth']
        assert page.locator('#keyRail .estimated').count() == 1
        page.fill('#feather','8.5')
        assert page.evaluate('foreground.save()[1].feather')==8.5
        page.fill('#feather','1')
        assert page.evaluate('weatherProfile()')==initial
        for invalid in [{'feather':17},{'estimated':[[4,3]]},{'hidden':[[0,3],[1,2]]}]:
            assert not page.evaluate('v=>foreground.valid([{...foreground.save()[1],...v}])',invalid)
        page.click('#gapNext')
        assert page.evaluate('pos') == back['estimated'][0][0]
        page.uncheck('#guide')
        page.evaluate('from=2;to=4;seek(3)')
        page.wait_for_function('!video.seeking')
        visible = page.evaluate('canvas.toDataURL()')
        page.click('#hideSpan')
        hidden = page.evaluate('canvas.toDataURL()')
        assert hidden != visible
        saved = page.evaluate('weatherProfile()')
        assert saved['foreground'][1]['hidden'] == [[2,4]]
        assert page.locator('#keyRail .hidden').count() == 1
        page.click('#undoMotion')
        assert page.evaluate('weatherProfile()') == initial
        assert page.evaluate('canvas.toDataURL()') == visible
        page.evaluate('v=>applyWeatherProfile(v)',saved)
        assert page.evaluate('canvas.toDataURL()') == hidden
        page.evaluate('from=2.5;to=3.5')
        page.click('#restoreSpan')
        assert page.evaluate('foreground.save()[1].hidden') == [[2,2.5],[3.5,4]]
        assert page.evaluate('canvas.toDataURL()') == visible
        page.evaluate('v=>applyWeatherProfile(v)',initial)
        page.evaluate('from=0;to=10;seek(0)')
        page.click('#bothWays')
        page.wait_for_function('!trackingActive',timeout=420000)
        result = page.evaluate('foreground.save()')
        assert result[0] == front
        assert '補間' in page.inner_text('#motionInfo'), page.inner_text('#motionInfo')
        start, end = result[1]['estimated'][0]
        assert 3.9 < start < 4.6 and 5.4 < end < 6.2
        page.click('#undoMotion')
        assert page.evaluate('weatherProfile()') == initial
        assert not errors, errors
        print('Crossing sample, hidden ranges, profile, bidirectional tracking and undo passed')
        browser.close()


if __name__ == '__main__':
    check()
