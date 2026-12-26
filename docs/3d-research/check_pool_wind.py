"""Exercise real MAC sampling and isolate wave transport with a uniform drift."""
from pathlib import Path
from playwright.sync_api import sync_playwright

probe = """()=>{
  const read=(rt,x,y,w,h)=>{
    const a=new Float32Array(w*h*4);
    gl.bindFramebuffer(gl.FRAMEBUFFER,rt.fbo);
    gl.readPixels(x,y,w,h,gl.RGBA,gl.FLOAT,a);
    gl.bindFramebuffer(gl.FRAMEBUFFER,null);
    if(gl.getError()||!a.every(Number.isFinite))throw Error('invalid surface read');
    return a;
  };
  const drift=t=>{
    particleSolver.seek(t);
    const m=pool.windMap, a=read(m,0,0,m.w,m.h);
    let mean=0;
    for(let j=0;j<a.length;j+=4)mean+=a[j];
    return mean/(m.w*m.h);
  };
  const balances=[];
  const measure=t=>{
    const velocity=drift(t), w=window.rainWaterMM3();
    balances.push([w.stored,w.outsideGrid,w.combinedResidual,pool.setup.budget().minDepthMM]);
    return velocity;
  };
  const air=[measure(1),measure(3.3),measure(1)];
  const trial=(model,rate,cells)=>{
    const {w,h}=model.surface;
    const depth=makeRT(w,h,true);
    let a=makeRT(w,h,true),b=makeRT(w,h,true);
    gl.disable(gl.RASTERIZER_DISCARD);
    function clear(rt,v){
      bindTarget(rt);gl.clearBufferfv(gl.COLOR,0,new Float32Array(v));
    }
    clear(depth,[.016,0,0,0]);
    return [-.14,0,.14].map(speed=>{
      clear(pool.windMap,[speed,0,0,0]);
      clear(a,[0,0,0,0]);
      gl.enable(gl.SCISSOR_TEST);
      gl.scissor(w/2-2,h/2-2,4,4);
      gl.clearBufferfv(gl.COLOR,0,new Float32Array([1,0,0,0]));
      gl.disable(gl.SCISSOR_TEST);
      for(let j=0;j<rate/4;j++){
        model.propagate(a,b,depth,Math.pow(.97,60/rate));
        [a,b]=[b,a];
      }
      const data=read(a,w/2-40,h/2-40,80,80);
      let total=0,moment=0;
      for(let k=0;k<data.length;k+=4){
        const e=Math.abs(data[k]);
        total+=e;moment+=e*((k/4)%80-39.5);
      }
      return moment/total/cells;
    });
  };
  // A rectangular pool at rest with dead-flat bathymetry. Reverse the
  // wind, then release the displaced water and check recovery.
  const basin=()=>{
    const bottom=makeRT(256,192,true);
    const wind=makeRT(128,96);
    const fill=(rt,v)=>{bindTarget(rt);gl.clearBufferfv(gl.COLOR,0,new Float32Array(v));};
    fill(bottom,[0,0,0,0]);
    gl.enable(gl.SCISSOR_TEST);gl.scissor(120,88,16,16);
    gl.clearBufferfv(gl.COLOR,0,new Float32Array([.016,0,0,0]));
    gl.disable(gl.SCISSOR_TEST);
    const sim=createWindSetup(gpu,bottom,wind);
    function run(speed,n){
      fill(wind,[speed,0,0,0]);
      for(let k=0;k<n;k++)sim.step();
      const data=read(sim.field,120,88,16,16);
      let mean=0,tilt=0,min=Infinity;
      for(let i=0;i<256;i++){
        const h=data[4*i];
        mean+=h/256;
        tilt+=(i%16<8?-h:h)/256;
        min=Math.min(min,h+data[4*i+3]);
      }
      return [mean,tilt,min];
    }
    const still=run(0,12),initial=sim.snapshot();
    const positive=run(.16,90),calm=run(0,240);
    sim.restore(initial);sim.free(initial);
    return [still,positive,calm,run(-.16,90)];
  };
  // Impulse and cross-flow tests over a flat bed with a raised obstacle.
  const obstruction=blocked=>{
    gl.disable(gl.RASTERIZER_DISCARD);
    function fill(rt,v,rect){
      bindTarget(rt);
      if(rect){gl.enable(gl.SCISSOR_TEST);gl.scissor(...rect);}
      gl.clearBufferfv(gl.COLOR,0,new Float32Array(v));
      gl.disable(gl.SCISSOR_TEST);
    }
    const bottom=makeRT(256,192,true),wind=makeRT(128,96);
    fill(bottom,[.016,-.016,0,0]);fill(wind,[.16,0,0,0]);
    if(blocked)fill(bottom,[0,.045,0,0],[127,95,2,2]);
    const sim=createWindSetup(gpu,bottom,wind,true);
    for(let i=0;i<35;i++)sim.step();
    const face=read(sim.field,126,95,1,1)[1];
    const flank=read(sim.field,126,96,1,1)[2];
    const {w,h}=pool.surface;
    const bed=makeRT(w,h,true);
    let a=makeRT(w,h,true),b=makeRT(w,h,true);
    fill(bed,[.016,0,0,0]);fill(pool.windMap,[0,0,0,0]);
    if(blocked)fill(bed,[0,0,0,0],[61,43,6,10]);
    fill(a,[1,0,0,0],[57,47,2,2]);
    let wake=0;
    for(let k=0;k<33;k++){
      pool.propagate(a,b,bed,.97);[a,b]=[b,a];
      if(k>18)wake+=Math.abs(read(a,68,47,1,1)[0]);
    }
    return {face,flank,wake,residual:sim.budget().residualL};
  };
  const shore=()=>{
    const bottom=makeRT(256,192,true),wind=makeRT(128,96);
    gl.disable(gl.RASTERIZER_DISCARD);
    function fill(rt,v){bindTarget(rt);gl.clearBufferfv(gl.COLOR,0,new Float32Array(v));}
    fill(bottom,[0,.04,0,0]);
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(112,88,32,16);fill(bottom,[0,.0006,0,0]);
    gl.scissor(120,88,16,16);fill(bottom,[.016,-.016,0,0]);
    gl.disable(gl.SCISSOR_TEST);
    const sim=createWindSetup(gpu,bottom,wind,true);
    function run(speed,n){
      fill(wind,[speed,0,0,0]);
      for(let k=0;k<n;k++)sim.step();
      return sim.budget();
    }
    return [run(0,10),run(.18,120),run(0,480)];
  };
  return {open:obstruction(false),rock:obstruction(true),balances,shore:shore(),basin:basin(),air,far:trial(pool,60,64),near:trial(pool.near,120,96)};
}"""

if __name__=='__main__':
    with sync_playwright() as pw:
        browser=pw.chromium.launch(args=['--use-angle=d3d11','--ignore-gpu-blocklist','--allow-file-access-from-files'],
                                   ignore_default_args=['--disable-gpu'])
        page=browser.new_page()
        page.add_init_script('window.rainSceneMeshes=[];')
        url=Path(__file__).with_name('rain3d-proto.html').resolve().as_uri()
        page.goto(url+'?mode=storm&bg=misty_pines&showmesh=1&occupancy=texture&windMode=neural&controls=0',timeout=240000)
        result=page.evaluate(probe)
        print(result)
        ref,rock=result['open'],result['rock']
        assert ref['face']>0 and rock['face']==0 and rock['flank']>0
        assert abs(rock['residual'])<.001 and rock['wake']<.5*ref['wake']
        first,peak,replay=result['balances']
        assert 0<first[0]<peak[0] and abs(first[0]-replay[0])<1
        assert all(off>0 and abs(err)<1 and low>=-1e-5 for _,off,err,low in result['balances'])
        rest,surge,recovery=result['shore']
        assert rest['outsideL']==0 and surge['outsideL']>.01
        assert recovery['outsideL']<surge['outsideL']
        assert all(abs(b['residualL'])<.001 and b['minDepthMM']>=-1e-5 for b in result['shore'])
        still,forward,calm,back=result['basin']
        assert still[:2]==[0,0] and forward[1]>.1 and abs(back[1]+forward[1])<.01
        assert abs(calm[1])<.2*forward[1]
        assert all(abs(mean)<.01 and depth>=0 for mean,_,depth in result['basin'])
        a,b,c=result['air']
        assert b<a<0 and abs(c-a)<1e-4
        for key in ['near','far']:
            left,still,right=result[key]
            assert left<-.01 and right>.01 and abs(still)<.001 and abs(left+right)<.002
        browser.close()
