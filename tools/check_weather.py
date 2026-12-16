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
      window._snaps=[];
      window.layerSnap=t=>{pos=t;draw();window._snaps.push(ctx.getImageData(0,0,canvas.width,canvas.height).data);return window._snaps.length-1};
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
    # GPU rasterisation can differ by a few levels between redraws. Treat that
    # as equal, but still reject real layer changes and distinct frames.
    def same(a,b):
        s=page.evaluate('snapCompare',[a,b])
        return s['max']<=4 and s['sum']/max(1,s['changed'])<=2.5
    def different(a,b):
        s=page.evaluate('snapCompare',[a,b])
        return s['max']>8 and s['changed']>20
    def snap(t): return page.evaluate('t=>layerSnap(t)',t)
    initial=page.evaluate('weatherProfile()')
    page.check('#dry')
    assert page.locator('aside button[aria-pressed=true]').count()==0
    base=snap(2)
    seen=[]
    for name in page.evaluate('Object.keys(layerNotes)'):
        page.select_option('#phenomenon',name)
        profile=page.evaluate('weatherProfile()')
        assert profile['layer']['kind']==name
        frame=snap(2)
        assert different(frame,base) and all(different(frame,old) for old in seen),name
        seen.append(frame)
        assert different(snap(4),frame) or name=='arc',name
        page.evaluate('v=>applyWeatherProfile(v)',profile)
        assert same(snap(2),frame),name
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
    before=snap(1.72)
    page.click('#reset')
    assert 'layer' not in page.evaluate('weatherProfile()')
    page.evaluate('v=>applyWeatherProfile(v)',composite)
    assert same(snap(1.72),before)
    page.uncheck('#bolt')
    assert different(snap(1.72),before)
    # The haze and shaft passes must change with their inputs, not paint a
    # constant overlay. Check them directly on a small offscreen frame.
    state=page.evaluate("""()=>{
      const c=document.createElement('canvas');c.width=160;c.height=90;
      const x=c.getContext('2d');
      const snap=()=>Array.from(x.getImageData(0,0,160,90).data);
      const diff=(a,b)=>{let n=0,m=0;for(let i=0;i<a.length;i++){const d=Math.abs(a[i]-b[i]);if(d){n++;if(d>m)m=d}}return [n,m]};
      const reset=()=>{x.fillStyle='#404850';x.fillRect(0,0,160,90);return snap()};
      const base=reset();
      aerialPerspective(x,160,90,.33,0,1);const hazeOff=snap();
      aerialPerspective(x,160,90,.33,.5,1);const hazeOn=snap();
      reset();
      lightShafts(x,160,90,1.2,.33,0,20,0,0,null);const shaftOff=snap();
      lightShafts(x,160,90,1.2,.33,.5,20,0,0,null);const shaftOn=snap();
      reset();
      lightShafts(x,160,90,1.2,.33,.5,20,0,.8,.5);const shaftFlash=snap();
      reset();
      lightShafts(x,160,90,1.2,.33,.5,20,2,0,null);const shaftDust=snap();
      return {hazeOff:diff(base,hazeOff),hazeOn:diff(base,hazeOn),shaftOff:diff(base,shaftOff),shaftOn:diff(base,shaftOn),shaftFlash:diff(shaftOn,shaftFlash),shaftTone:diff(shaftOn,shaftDust)};
    }""")
    assert state['hazeOff'][1]==0 and state['hazeOn'][1]>8,state
    assert state['shaftOff'][1]==0 and state['shaftOn'][1]>2,state
    assert state['shaftFlash'][1]>2 and state['shaftTone'][1]>2,state
    assert not errors,errors
    print('Weather checks passed')
    b.close()
