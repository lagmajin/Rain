from pathlib import Path
from playwright.sync_api import sync_playwright
import json
v=[[-1.875,1.5,4.5],[-.625,1.5,4.5],[-.625,3,4.5],[-1.875,3,4.5],[-1.875,1.5,6.25],[-.625,1.5,6.25],[-.625,3,6.25],[-1.875,3,6.25]]
f=[[0,1,2],[0,2,3],[4,6,5],[4,7,6],[0,4,5],[0,5,1],[1,5,6],[1,6,2],[2,6,7],[2,7,3],[3,7,4],[3,4,0]]
mesh={'positions':[v[i][j] for face in f for i in face for j in range(3)]};box={'min':v[0],'max':v[6]}
url=Path('docs/3d-research/rain3d-proto.html').resolve().as_uri()+'?mode=storm'
with sync_playwright() as p:
 b=p.chromium.launch(executable_path=p.chromium.executable_path,args=['--enable-unsafe-swiftshader','--ignore-gpu-blocklist']);out=[]
 for mode in ['box','solid']:
  t=b.new_page();t.add_init_script(('window.rainSceneGeometry='+json.dumps([box])) if mode=='box' else ('window.rainSceneMeshes='+json.dumps([mesh])))
  t.goto(url+('&mesh=solid' if mode=='solid' else ''),timeout=120000)
  r=t.evaluate('''()=>{particleSolver.seek(8);let f=fluid.inspect();return {blocks:fluid.blocks,wall:f.wall,rms:f.rms,error:gl.getError()}}''');out.append(r);print(mode,r,flush=True);t.close()
 print('rms difference',max(abs(a-b) for a,b in zip(out[0]['rms'],out[1]['rms'])))
