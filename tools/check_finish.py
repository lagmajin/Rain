"""Verify state-driven exposure, highlight bloom and tone response."""
from playwright.sync_api import sync_playwright
import shutil
from render import local_app

with local_app() as url, sync_playwright() as pw:
    b=pw.chromium.launch(executable_path=shutil.which('chromium'))
    page=b.new_page(viewport={'width':1400,'height':900})
    errors=[]
    page.on('pageerror', lambda e:errors.append(str(e)))
    page.goto(url)
    page.wait_for_function("typeof finishGrade==='function'")
    page.click('#scene'); page.wait_for_function('useBridge')
    page.click('#rain'); page.click('#squall')
    page.select_option('#phenomenon','clouds')
    page.fill('#fxGain','80'); page.fill('#fxX','44')
    page.check('#bolt')
    page.evaluate("""()=>{
      pos=1.67;
      window.finishSnap=()=>{
        draw();
        const c=document.createElement('canvas');c.width=160;c.height=90;
        const x=c.getContext('2d');x.drawImage(canvas,0,0,160,90);
        return Array.from(x.getImageData(0,0,160,90).data);
      };
      window.finishStats=a=>{
        let s=0,s2=0,h=0,clip=0,n=a.length/4;
        for(let i=0;i<a.length;i+=4){
          const l=(a[i]*.2126+a[i+1]*.7152+a[i+2]*.0722)/255;
          s+=l;s2+=l*l;if(l>.78)h++;if(Math.max(a[i],a[i+1],a[i+2])>=250)clip++;
        }
        const avg=s/n;
        return {avg,hi:h/n,clip:clip/n,std:Math.sqrt(Math.max(0,s2/n-avg*avg))};
      };
      window.finishDiff=([a,b])=>{
        let max=0,sum=0,c=0;
        for(let i=0;i<a.length;i++){const d=Math.abs(a[i]-b[i]);sum+=d;if(d>max)max=d;if(d>4)c++}
        return {max,mean:sum/a.length,changed:c/(a.length/4)};
      };
      window.bloomSummary=()=>{
        const d=bloomB.getContext('2d').getImageData(0,0,bloomB.width,bloomB.height).data;
        let n=0,m=0;
        for(let i=0;i<d.length;i+=4){const v=Math.max(d[i],d[i+1],d[i+2]);if(v>2)n++;if(v>m)m=v}
        return {n,m,total:bloomB.width*bloomB.height};
      };
    }""")
    # Pure finish state: exposure, tone and bloom must move with scene inputs.
    state=page.evaluate("""()=>{
      const g=(avg,hi,flash,tone)=>finishGrade(avg,hi,flash,tone);
      const dark=g(.25,0,0,1), mid=g(.44,0,0,0), bright=g(.58,.02,0,2);
      const noflash=g(.58,.02,0,1), flash=g(.58,.02,1,1);
      const snow=g(.6,0,0,3), dust=g(.5,0,0,2), cyclone=g(.43,0,0,4);
      const again=g(.58,.02,1,1);
      return {dark,mid,bright,noflash,flash,snow,dust,cyclone,again,
        maskDark:finishBloomMask(.2,.6),maskMid:finishBloomMask(.65,.6),
        maskHot:finishBloomMask(.95,.6),maskFull:finishBloomMask(1,.6)};
    }""")
    assert state['dark']['exposure']>state['mid']['exposure']>state['bright']['exposure'],state
    assert state['flash']['exposure']<state['noflash']['exposure']*.85,state
    assert state['flash']['bloom']>state['noflash']['bloom'],state
    assert state['flash']['halation']>state['noflash']['halation'],state
    assert state['flash']==state['again'],state
    assert state['maskDark']==0 and 0<state['maskMid']<state['maskHot']<state['maskFull']==1,state
    assert state['dust']['contrast']<state['mid']['contrast'],state
    assert state['dust']['saturation']<state['mid']['saturation'],state
    assert state['snow']['saturation']<state['mid']['saturation'],state
    assert state['dust']['exposure']!=state['snow']['exposure']!=state['cyclone']['exposure'],state
    # Same frame and a finish off/on round-trip reproduce within GPU rounding.
    a=page.evaluate('finishSnap()')
    b2=page.evaluate('finishSnap()')
    d=page.evaluate('finishDiff',[a,b2])
    assert d['max']<=4 and d['mean']<=2.5,('determinism',d)
    page.uncheck('#finish')
    page.evaluate('finishSnap()')
    page.check('#finish')
    c=page.evaluate('finishSnap()')
    d=page.evaluate('finishDiff',[a,c])
    assert d['max']<=4 and d['mean']<=2.5,('roundtrip',d)
    # The bloom buffer keeps only genuinely bright source pixels.
    bloom=page.evaluate('bloomSummary()')
    assert bloom['m']>40 and 10<bloom['n']<bloom['total']*.6,bloom
    # A lightning frame: raw highlights drop under the measured exposure.
    page.uncheck('#finish')
    raw=page.evaluate('finishSnap()')
    page.check('#finish')
    fin=page.evaluate('finishSnap()')
    sr=page.evaluate('finishStats',raw)
    sf=page.evaluate('finishStats',fin)
    assert sr['avg']>sf['avg']+.04,('flash exposure',sr,sf)
    assert sr['hi']>sf['hi']*1.8 and sf['hi']<.09,('flash highlights',sr,sf)
    # Storm tone lifts contrast over the unfiltered frame.
    page.uncheck('#bolt')
    storm=page.evaluate('finishSnap()')
    ss=page.evaluate('finishStats',storm)
    page.uncheck('#finish')
    rawStorm=page.evaluate('finishSnap()')
    rs=page.evaluate('finishStats',rawStorm)
    page.check('#finish')
    assert ss['std']>rs['std'],('tone contrast',rs,ss)
    # Wet-road highlights: wetness drives specular brightness and bloom.
    page.check('#bolt')
    page.evaluate("()=>{wet.value=0;wet.oninput()}")
    dryRoad=page.evaluate('finishSnap()')
    page.evaluate("()=>{wet.value=95;wet.oninput()}")
    wetRoad=page.evaluate('finishSnap()')
    d=page.evaluate('finishDiff',[dryRoad,wetRoad])
    assert d['mean']>1 and d['changed']>.1,('wet state',d)
    # Dust and snow keep a bright, restrained exposure with their own target.
    page.uncheck('#bolt'); page.select_option('#phenomenon','dust')
    page.fill('#fxGain','75'); page.fill('#fxX','50')
    page.evaluate("()=>{pos=2;wet.value=20;wet.oninput()}")
    ds=page.evaluate('finishStats(finishSnap())')
    assert .42<ds['avg']<.6,('dust exposure',ds)
    page.evaluate("()=>{preset(true);document.querySelector('#phenomenon').value='';cover.value=66;cover.oninput();wet.value=0;wet.oninput();sliders[6].value=30;sliders[6].oninput();pos=2}")
    sn=page.evaluate('finishStats(finishSnap())')
    assert .42<sn['avg']<.6,('snow exposure',sn)
    assert not errors,errors
    print('Exposure, highlight bloom and tone checks passed')
    b.close()
