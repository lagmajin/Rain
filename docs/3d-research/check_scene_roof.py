from pathlib import Path
from playwright.sync_api import sync_playwright
import json
url=Path('docs/3d-research/rain3d-proto.html').resolve().as_uri()+'?mode=storm'
box={'min':[-4,0,4],'max':[4,6,10]}
with sync_playwright() as p:
 b=p.chromium.launch(executable_path=p.chromium.executable_path,args=['--enable-unsafe-swiftshader','--ignore-gpu-blocklist'])
 results=[]
 for use in [False,True]:
  page=b.new_page()
  if use:page.add_init_script('window.rainSceneGeometry='+json.dumps([box]))
  page.goto(url,timeout=120000)
  result=page.evaluate('''()=>{renderAt(10);particleSolver.bindImpact();let a=new Float32Array(COUNT*22);gl.bindBuffer(gl.ARRAY_BUFFER,gl.getVertexAttrib(1,gl.VERTEX_ATTRIB_ARRAY_BUFFER_BINDING));gl.getBufferSubData(gl.ARRAY_BUFFER,0,a);let hits=0,recent=0,outside=0;for(let i=0;i<COUNT;i++){let j=22*i+12,x=a[j],z=a[j+1],t=a[j+2];if(t>8){if(x>=-4&&x<4&&z>=4&&z<10){hits++;recent++}else outside++}}return {hits,recent,outside,error:gl.getError()}}''')
  print(use,result,flush=True)
  results.append(result)
  page.close()

 assert results[0]['hits']>100 and results[1]['hits']==0
 assert results[1]['outside']>100 and all(r['error']==0 for r in results)
