from pathlib import Path
from playwright.sync_api import sync_playwright
import json
url=Path('docs/3d-research/rain3d-proto.html').resolve().as_uri()+'?mode=storm'
boxes=[{'min':[-8,0,4],'max':[-5,5.25,8]},{'min':[5,0,6],'max':[8,4.5,10]}]
with sync_playwright() as p:
 b=p.chromium.launch(executable_path=p.chromium.executable_path,args=['--enable-unsafe-swiftshader','--ignore-gpu-blocklist'])
 for geometry in [[],boxes]:
  page=b.new_page();page.add_init_script('window.rainSceneGeometry='+json.dumps(geometry))
  page.goto(url,timeout=120000)
  result=page.evaluate('''()=>{let rows=[];for(let t=0;t<=24;t+=.5){particleSolver.seek(t);let a=fluid.inspect(),u=[];for(let z=5;z<11;z++)for(let x=20;x<24;x++){let v=a.slice[z*32+x];if(v)u.push(v[0]);}rows.push({time:t,mean:u.reduce((a,b)=>a+b,0)/u.length,max:Math.max(...u),positive:u.filter(x=>x>.3).length/u.length,leak:a.wall.wallLeak});}return rows}''')
  print(json.dumps({'geometry':bool(geometry),'rows':result}),flush=True)
  page.close()
