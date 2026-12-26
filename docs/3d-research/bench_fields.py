"""Time three independent wind solvers in rotating order, one browser/context."""
from pathlib import Path
from statistics import median
from playwright.sync_api import sync_playwright


def run():
    with sync_playwright() as pw:
        browser=pw.chromium.launch(args=['--ignore-gpu-blocklist','--allow-file-access-from-files','--use-angle=d3d11'],
                                   ignore_default_args=['--disable-gpu'])
        page=browser.new_page()
        page.add_init_script('window.rainSceneMeshes=[];')
        page.goto(Path(__file__).with_name('rain3d-proto.html').resolve().as_uri()+
                  '?mode=storm&bg=misty_pines&occupancy=texture&controls=0&mesh=voxel&showmesh=1',timeout=240000)
        results=page.evaluate("""()=>{
          const solvers=['','pressureIterations=30','windMode=neural'].map(q=>
            createRainFluid(gl,program,mulberry(flowSeed),fluidProfile,boundary,true,sceneGeometry,new URLSearchParams(q)));
          const samples=[[],[],[]];
          for(let r=-3;r<12;r++)for(let j=0;j<3;j++){
            const k=(r+j+3)%3,s=solvers[k];
            const t=performance.now();
            for(let i=0;i<48;i++)s.update([9,0,2],.6,[0,0,0]);
            s.inspect(true);
            if(r>=0)samples[k].push((performance.now()-t)/48);
          }
          if(gl.getError())throw Error('GL benchmark failed');
          return samples;
        }""")
        print('median ms/update (full, fixed30, neural)',list(map(median,results)))
        browser.close()


if __name__=='__main__':
    run()
