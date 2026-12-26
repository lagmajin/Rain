"""Run with python check_rain_motion.py [output-directory] and Playwright Chromium."""
import csv
import json
import math
import sys
import argparse
from pathlib import Path
from playwright.sync_api import sync_playwright


def verify_station(context, report):
    """Optional live check of the cached JMA transcription. Never overwrite data."""
    source = context.new_page()
    source.goto(report["sources"]["chiba"], wait_until="domcontentloaded")
    values = source.locator("tr.mtx").evaluate_all(
        "rs => rs.map(r=>Array.from(r.cells,c=>c.textContent.trim()))")
    indexed = {r[0]: r for r in values if len(r) >= 9}
    assert len(report["stationWindows"]) == 12
    for record in report["stationWindows"]:
        row = indexed[record["end"]]
        assert [float(row[i]) for i in (6, 8)] == [record["mean"], record["peak"]], row
    source.goto(report["sources"]["hagibis"], wait_until="domcontentloaded")
    values = source.locator("tr.mtx").evaluate_all(
        "rs => rs.map(r=>Array.from(r.cells,c=>c.textContent.trim()))")
    day = [(r[0],float(r[6]),float(r[8])) for r in values if len(r)>8 and ":" in r[0]]
    h = report["holdout"]["hagibis"]
    assert len(day)==144 and max(day,key=lambda r:r[2])==(h["endJST"][-5:],h["mean"],h["peak"])
    source.close()
    print("JMA: 12 intervals and Hagibis daily peak verified")


def check(browser, mode, output, live):
    page = browser.new_page()
    errors = []
    page.on("pageerror", lambda exc: errors.append(str(exc)))
    url = Path(__file__).with_name("rain3d-proto.html").resolve().as_uri()
    page.goto(f"{url}?debug=1&mode={mode}")
    page.wait_for_function("!!window.rainMotion?.scan")
    rows = page.evaluate("rainMotion.scan()")
    with (output / f"{mode}-motion.csv").open("w", newline="") as stream:
        writer = csv.DictWriter(stream, fieldnames=rows[0].keys())
        writer.writeheader()
        writer.writerows(rows)
    report = page.evaluate("rainMotion.report")
    (output / f"{mode}-observations.json").write_text(
        json.dumps(report, indent=2, allow_nan=False), encoding="utf-8")
    if live and mode == "storm":
        verify_station(browser, report)
    strong_rows = [r for r in rows if r["front"]>.75]
    for item in report["holdout"]["sizeChecks"]:
        if not strong_rows:
            assert item["strong"] is None and item["slowingPct"] is None
            continue
        center = item["diameter_mm"]*10
        def total(key):
            return sum(r[f"d{i}_{key}"] for r in strong_rows for i in range(center-1,center+2))
        assert total("n")==item["strong"]["n"]
        assert math.isclose(100*(1-total("sum")/total("n")/item["vt"]),item["slowingPct"])
    assert all(0<=r["below8mm3"]<=r["d29_n"]+r["d30_n"]+r["d31_n"] for r in rows)
    assert report["impacts"]["count"]>0 and report["impacts"]["invalid"]==0
    assert sum(r["groundHits"] for r in rows)==report["impacts"]["count"]
    assert all(r["groundHits"]<=r["respawn"] for r in rows)
    assert len(report["split"]) == (4 if mode=="storm" else 0)
    for c in report["split"]:
        assert .55<=c["axisRatio"]<=1 and 0<c["tiltDeg"]<90
        assert c["omegaRadS"]>0 and math.isfinite(c["omegaRadS"])
        assert c["horizontalSlipRms"]>0
        assert math.isclose(c["vt"]-c["fall"],c["lift"]+c["relativeDeficit"],abs_tol=1e-10)
    obs = report["stationWindows"][6]
    assert obs["end"] == "04:30" and obs["peak"] == 57.5 and obs["mean"] == 35.1
    assert report["plane1m24s"]["all"]["n"] == sum(row["hits"] for row in rows)
    assert report["windInput600s"]["peak"] >= report["windInput600s"]["mean"] - 1e-9
    page.select_option("#period", "0")
    assert "36.70" in page.inner_text("#winds")
    page.select_option("#period", "6")
    with page.expect_download() as export:
        page.click("#report")
    assert json.loads(export.value.path().read_text(encoding="utf-8")) == report
    if mode == "storm":
        test = report["fixedDiameterTest"]
        assert test["meanDecreases"] and test["spreadIncreases"]
        assert report["observedBin"]["strong"]["n"] > 0
        assert report["modelHorizontalResponse"]["lagFrames"] > 0
        assert all(d["quiet"] and d["strong"] for d in report["bySize"])
        assert report["modelHorizontalResponse"] is not None
        assert report["plane1m24s"]["strong"]["n"] > 0
        print(report["windInput600s"], test, report["modelHorizontalResponse"])
    else:
        assert report["fixedDiameterTest"] is None
        assert report["modelHorizontalResponse"] is None
    grid = report["gridReport"]
    assert grid["dims"] == [32,16,32] and grid["samples"] == 48
    assert 0 < grid["rmsAfter"] < grid["rmsBefore"]*0.001
    assert grid["maxAfter"] < 1e-4
    assert grid["boundary"] == "street" and grid["maxLeak"] == 0
    assert all(r["wallFaces"] == 292 for r in rows if r["divAfter"] is not None)
    assert grid["verticalBoundary"] == "prescribed flux" and grid["peakTopOut_m3s"] > 0
    assert all(abs(r["topOut"]-r["sideIn"]) < 1e-8 for r in rows if r["topOut"] is not None)
    print(mode, grid)
    bins = report["bySize"]
    assert len(bins) == 18
    assert len(report["comparisons"]) == 6
    assert report["physics"]["spatial"] and report["physics"]["nonlinear"]
    if mode == "storm":
        assert all(c["model"]["n"] > 0 for c in report["comparisons"])
        assert report["transport"]["upward"] > report["transport"]["upwardForward"] > 0
        assert report["comparisons"][-1]["meanBias"] is None
    assert all(a["terminal_mps"] < b["terminal_mps"] and a["tau_s"] < b["tau_s"]
               for a, b in zip(bins, bins[1:]))
    assert all(sum(r[f"d{round(d['diameter_mm']*10)}_n"] for d in bins) == r["hits"]
               for r in rows)
    count = page.evaluate("rain3dInfo.drops")
    assert len(rows) == 1440
    assert all(abs(r["time_s"] - i / 60) < 1e-8 for i, r in enumerate(rows, 1))
    assert all(r["tracked"] + r["wrap"] + r["respawn"] == count for r in rows)
    assert all(r["tracked"] > 0.9 * count and r["respawn"] > 0 for r in rows)
    if mode == "storm":
        assert max(r["front"] for r in rows) > 0.8 and min(r["front"] for r in rows) == 0
        assert max(r["extraWind_mps"] for r in rows) > 5
    else:
        assert all(r["front"] == r["extraWind_mps"] == 0 for r in rows)
    # Seek out of order. Corrupt copies to ensure that failure paths are live.
    assert page.evaluate("""()=>{
      const {sample,analyze}=rainMotion;
      const a=sample(3.275);
      sample(17);
      if(!sample(3.275).every((x,i)=>x===a[i]))return false;
      const b=sample(3.275+1/60);
      const run=()=>analyze(a,b,3.275+1/60,1/60);
      const k=run().worstId*rainMotion.stride;
      b[k]+=1;
      if(run().pass || !run().overLimit)return false;
      b[k]=NaN;
      return !run().pass && run().invalid===1 && gl.getError()===0;
    }""")
    # Verify a 120 Hz crossing against the unwrapped endpoints. Normal
    # rain has no additional post-solve gust offset in displayed X.
    if mode=="rain":
        hits=page.evaluate("""()=>{
          const {sample,stride}=rainMotion;
          let count=0,maxError=0,other=0;
          for(const t of [1,2,3,4,5]){
            const a=sample(t),b=sample(t+1/stepHz);
            for(let k=0;k<b.length;k+=stride){
              if(a[k+22]===b[k+22]){
                if(a[k+3]!==b[k+3])other++;
                continue;
              }
              if(a[k+7]!==b[k+7])continue;
              const f=a[k+1]/(a[k+1]+H_TOP-b[k+1]);
              maxError=Math.max(maxError,Math.abs(t+f/stepHz-b[k+22]),
                Math.abs(a[k]+f*(b[k]-a[k])-b[k+20]),
                Math.abs(a[k+2]+f*(b[k+2]-a[k+2])-b[k+21]));
              count++;
            }
          }
          return {count,maxError,other};
        }""")
        assert hits["count"]>100 and hits["maxError"]<.0001 and hits["other"]>0,hits
        print("Impact interpolation",hits)
    if mode=="storm":
        wave_controls(page,output)
        water_controls(page,output)
        impact_direction_test(page,output)
    page.click("#peak")
    peak = max(rows, key=lambda r: r["max_mps"])
    assert abs(int(page.input_value("#time")) / 60 - peak["time_s"]) < 1e-8
    if mode == "storm":
        page.screenshot(path=str(output / "rain-debug.png"), full_page=True)
        lee = [r for r in rows if r["reverse"] is not None]
        peak_time = max(lee, key=lambda r:r["reverse"])["time_s"]
        page.eval_on_selector("#time", "(e,i)=>{e.value=i;e.dispatchEvent(new Event('input'))}", round(peak_time*60))
        page.locator("#wake").screenshot(path=str(output / "wake.png"))
        control = browser.new_page()
        control.goto(f"{url}?debug=1&mode=storm&boundary=ground")
        control.wait_for_function("!!window.rainMotion?.scan")
        ground = control.evaluate("""times=>times.map(t=>{
          particleSolver.seek(t);
          const f=fluid.inspect();
          return {...f.wall,divAfter:f.after};
        })""", [r["time_s"] for r in lee])
        assert control.evaluate("gl.getError()===0")
        control.close()
        assert all(r["wallFaces"] == r["floorLeak"] == 0 and r["divAfter"] < 1e-4 for r in ground)
        def summarize(data):
            return dict(meanX=sum(r["wakeX"] for r in data)/len(data),
                        peakReverse=max(r["backPeak"] for r in data),
                        maxFraction=max(r["reverse"] for r in data),
                        reverseSamples=sum(r["reverse"]>0 for r in data))
        street, bare = summarize(lee), summarize(ground)
        assert street["meanX"] > bare["meanX"] and street["maxFraction"] > bare["maxFraction"]
        summary = dict(street=street,ground=bare,peakAreaTime=peak_time)
        print(summary)
        (output / "wake.json").write_text(json.dumps(summary,indent=2))
    for layer in ["drop", "main", "refl", "bloom", "wave", "depth", "pool", ""]:
        page.select_option("#layer", layer)
    assert page.evaluate("gl.getError()===0") and not errors, errors
    page.close()
    failed = sum(not r["pass"] for r in rows)
    print(f"{mode}: {failed} flagged, max {peak['max_mps']:.5f} m/s at {peak['time_s']:.3f} s")
    return failed


def sensitivity(browser, output):
    """Compare the same size bins, air forcing and timestamps for every case."""
    variants = {}
    url = Path(__file__).with_name("rain3d-proto.html").resolve().as_uri()
    for label, flags in [("v53", "fluid=0"), ("initial","profile=initial"),
                         ("decay","profile=decay"), ("reduced","profile=reduced"),
                         ("balanced",""), ("seed2","flowSeed=9174"), ("seed3","flowSeed=9175")]:
        page = browser.new_page()
        page.goto(f"{url}?debug=1&mode=storm&{flags}")
        page.wait_for_function("!!window.rainMotion?.scan")
        result = page.evaluate("""async()=>{
          const rows=await rainMotion.scan(), r=rainMotion.report;
          return {options:r.physics,test:r.fixedDiameterTest,plane:r.observedBin,
                  grid:r.gridReport,comparisons:r.comparisons,lag:r.modelHorizontalResponse,
                  flagged:rows.filter(x=>!x.pass).length};
        }""")
        page.close()
        if label != "v53":
            assert result["grid"]["maxAfter"] < 1e-4
        else:
            assert result["grid"] is None
        variants[label] = result
        print(label, result["plane"]["strong"], result["flagged"])
    (output / "fluid-comparison.json").write_text(json.dumps(variants, indent=2), encoding="utf-8")
    assert all(v["flagged"] == 0 for v in variants.values())
    assert variants["balanced"]["plane"]["strong"] != variants["v53"]["plane"]["strong"]


def water_controls(page,output):
    stats=page.evaluate("""()=>{
      const w=160,h=8;
      function field(fn){
        const rt=makeRT(w,h,true);
        const data=new Float32Array(w*h*2);
        for(let i=0;i<w*h;i++)data[2*i]=fn(i%w);
        gl.bindTexture(gl.TEXTURE_2D,rt.tex);
        gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,w,h,gl.RG,gl.FLOAT,data);
        return rt;
      }
      function test(depth,wall){
        let a=field(x=>Math.exp(-.5*((x-64)/2)**2)), b=field(()=>0);
        const bed=field(x=>x===wall?0:depth);
        const trace=[];
        for(let step=1;step<=64;step++){
          pool.propagate(a,b,bed,1);
          [a,b]=[b,a];
          if(step%16)continue;
          const v=new Float32Array(w*4);
          gl.readPixels(0,4,w,1,gl.RGBA,gl.FLOAT,v);
          let peak=65,leak=0;
          for(let x=65;x<w;x++){
            if(x>=wall)leak=Math.max(leak,Math.abs(v[4*x]));
            if(v[4*x]>v[4*peak])peak=x;
          }
          trace.push({step,peak,leak,amplitude:v[4*peak]});
        }
        [a,b,bed].forEach(pool.free);
        return trace;
      }
      const shallow=test(.008,w),deep=test(.032,w),wall=test(.032,90);
      gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.bindVertexArray(null);
      const read=t=>{
        renderAt(t);
        gl.bindFramebuffer(gl.FRAMEBUFFER,pool.surface.fbo);
        const v=new Float32Array(128*128*4);
        gl.readPixels(448,256,128,128,gl.RGBA,gl.FLOAT,v);
        gl.bindFramebuffer(gl.FRAMEBUFFER,null);
        return v;
      };
      const a=read(2.5);read(4);const b=read(2.5);
      return {shallow,deep,wall,repeat:a.every((v,i)=>v===b[i]),active:a.some((v,i)=>i%4===0&&Math.abs(v)>.01),error:gl.getError()};
    }""")
    (output/"water-controls.json").write_text(json.dumps(stats,indent=2))
    assert stats["repeat"] and stats["active"] and not stats["error"],stats
    for k,d in [("shallow",.008),("deep",.032)]:
        speed=(stats[k][-1]["peak"]-64)/64*60/64
        assert abs(speed-math.sqrt(9.80665*d))<.03,stats
    assert stats["wall"][-1]["peak"]<stats["wall"][-2]["peak"] and stats["wall"][-1]["amplitude"]>.2,stats
    assert all(x["leak"]==0 for x in stats["wall"]),stats


def impact_direction_test(page,output):
    """Hold diameter, impact point, depth and vertical velocity fixed."""
    stats=page.evaluate("""()=>{
      const saved=pool.snapshot(), buf=gl.createBuffer();
      const data=new Float32Array(COUNT*22);
      gl.bindFramebuffer(gl.FRAMEBUFFER,pool.bed.fbo);
      const bed=new Float32Array(256*256*4);
      gl.readPixels(384,256,256,256,gl.RGBA,gl.FLOAT,bed);
      let x=0,y=0;
      for(let i=12;i<244&&!x;i++)for(let j=12;j<244;j++){
        if([-1,0,1].every(k=>bed[(i*256+j+k)*4]>.025)){x=j+384;y=i+256;break;}
      }
      if(!x)throw Error('Missing wet test patch');
      data.set([(x+.5)/64-8,(y+.5)/64+1,1,6],12);
      function sample(vx){
        gl.disable(gl.RASTERIZER_DISCARD);
        gl.bindFramebuffer(gl.FRAMEBUFFER,pool.surface.fbo);
        gl.clearBufferfv(gl.COLOR,0,new Float32Array(4));
        gl.bindBuffer(gl.ARRAY_BUFFER,buf);
        data[20]=vx;
        gl.bufferData(gl.ARRAY_BUFFER,data,gl.DYNAMIC_DRAW);
        pool.step(1,buf);
        gl.bindFramebuffer(gl.FRAMEBUFFER,pool.surface.fbo);
        const p=new Float32Array(12);
        gl.readPixels(x-1,y,3,1,gl.RGBA,gl.FLOAT,p);
        return p[8]-p[0];
      }
      const left=sample(-8),normal=sample(0),right=sample(8);
      // Drop the temporary impact attributes before freeing the source.
      // The next full-screen propagation uses this same VAO.
      gl.disableVertexAttribArray(1);gl.disableVertexAttribArray(3);
      pool.restore(saved);pool.free(saved);gl.deleteBuffer(buf);
      gl.disable(gl.RASTERIZER_DISCARD);gl.bindVertexArray(null);
      return {left,normal,right,error:gl.getError()};
    }""")
    (output/"direction.json").write_text(json.dumps(stats,indent=2))
    assert stats["error"]==0 and stats["left"]<-.01 and stats["right"]>.01,stats
    assert abs(stats["normal"])<.002 and abs(stats["left"]+stats["right"])<.002,stats


def wave_controls(page,output):
    # Same shader, two 3 mm impacts separated by 12.5 cm, then a real frame.
    stats=page.evaluate("""()=>{
      const patch=()=>{
        const out=new Float32Array(64*64*4);
        gl.readPixels(736,352,64,64,gl.RGBA,gl.FLOAT,out);
        return out;
      };
      bindTarget(rippleRT);
      gl.useProgram(rippleP);gl.uniform1f(loc(rippleP,'uT'),1);
      gl.enable(gl.BLEND);gl.blendFunc(gl.ONE,gl.ONE);
      gl.disableVertexAttribArray(1);gl.disableVertexAttribArray(2);
      gl.vertexAttrib3f(2,diameters.indexOf(3),0,0);
      function draw(x){
        gl.vertexAttrib4f(1,x,6,.81,6);
        gl.drawArrays(gl.TRIANGLE_STRIP,0,4);
      }
      const clear=()=>gl.clearBufferfv(gl.COLOR,0,new Float32Array(4));
      clear();draw(-.0625);const left=patch();
      clear();draw(.0625);const right=patch();
      draw(-.0625);const sum=patch();
      let amplify=0,cancel=0,error=0;
      for(let j=2;j<sum.length;j+=4){
        const a=left[j],b=right[j],h=sum[j];
        error=Math.max(error,Math.abs(a+b-h));
        if(Math.abs(h)>Math.max(Math.abs(a),Math.abs(b))+.05)amplify++;
        if(Math.abs(a)+Math.abs(b)-Math.abs(h)>.1)cancel++;
      }
      renderAt(3);
      gl.bindFramebuffer(gl.FRAMEBUFFER,rippleRT.fbo);
      const real=new Float32Array(768*432*4);
      gl.readPixels(384,168,768,432,gl.RGBA,gl.FLOAT,real);
      gl.bindFramebuffer(gl.FRAMEBUFFER,null);
      let realCancel=0;
      for(let i=2;i<real.length;i+=4)if(real[i+1]-Math.abs(real[i])>.1)realCancel++;
      return {amplify,cancel,error,realCancel,glError:gl.getError()};
    }""")
    assert stats["amplify"]>0 and stats["cancel"]>0 and stats["realCancel"]>0,stats
    assert stats["error"]<.003 and not stats["glError"],stats
    (output/"wave-controls.json").write_text(json.dumps(stats,indent=2))


def response_controls(browser,output):
    url=Path(__file__).with_name("rain3d-proto.html").resolve().as_uri()
    results={}
    for q in ("lag","fixed","instant"):
        for axis in ("lag","fixed","instant"):
            key=f"{q}-{axis}"
            page=browser.new_page()
            page.goto(f"{url}?mode=storm&debug=1&deformation={q}&attitude={axis}")
            page.wait_for_function("!!window.rainMotion?.scan")
            run=page.evaluate("""async()=>{
              const rows=await rainMotion.scan(),r=rainMotion.report;
              return {split:r.split,reference:r.holdout.sizeChecks,physics:r.physics,
                failed:rows.filter(x=>!x.pass).length,
                wake:rows.filter(x=>x.wakeX!=null).map(x=>[x.reverse,x.wakeX,x.backPeak])};
            }""")
            page.close()
            results[key]=run
            (output/"response-controls.json").write_text(json.dumps(results,indent=2))
            assert run["physics"]["attitude"]==axis and run["physics"]["deformation"]==q
            assert run["failed"]==0 and len(run["wake"])==48
            assert run["wake"]==results["lag-lag"]["wake"],key
            print(key,[round(x["fall"],5) for x in run["split"]],flush=True)
            for x in run["split"]:
                assert (x["tiltDeg"]==0)==(axis=="fixed")
                assert all(.4<v<1.6 for v in x["areaFactors"])


def shape_controls(browser,output):
    url = Path(__file__).with_name("rain3d-proto.html").resolve().as_uri()
    controls={}
    for option in ("dynamic","fixed","off"):
        page=browser.new_page()
        page.goto(f"{url}?mode=storm&debug=1&shape={option}")
        page.wait_for_function("!!window.rainMotion?.scan")
        run=page.evaluate("""async()=>{
          const rows=await rainMotion.scan(), r=rainMotion.report;
          return {split:r.split,reference:r.holdout.sizeChecks,impacts:r.impacts,
            failed:rows.filter(x=>!x.pass).length,
            wake:rows.filter(x=>x.reverse!=null).map(x=>[x.reverse,x.wakeX,x.backPeak])};
        }""")
        assert run["failed"]==0 and run["impacts"]["invalid"]==0
        controls[option]=run
        page.close()
    dyn,fixed,old=controls.values()
    for option, row in controls.items():
        assert len(row["wake"])==48
        for i,(a,b) in enumerate(zip(dyn["wake"],row["wake"])):
            assert a==b,(option,i,a,b)
    assert dyn["split"][2]["tiltDeg"]>0 and fixed["split"][2]["tiltDeg"]==0
    assert dyn["split"][2]["fall"]!=old["split"][2]["fall"]
    (output/"shape-controls.json").write_text(json.dumps(controls,indent=2))


def drag_controls(browser, output):
    url = Path(__file__).with_name("rain3d-proto.html").resolve().as_uri()
    results = {}
    for option in ("size","full","axial"):
        page = browser.new_page()
        page.goto(f"{url}?mode=storm&debug=1&coupling={option}")
        page.wait_for_function("!!window.rainMotion?.scan")
        results[option] = page.evaluate("""async()=>{
          const rows=await rainMotion.scan();
          return {split:rainMotion.report.split,failed:rows.filter(r=>!r.pass).length,
            wake:rows.filter(r=>r.reverse!=null).map(r=>[r.wakeX,r.reverse,r.backPeak])};
        }""")
        assert results[option]["failed"]==0
        page.close()
    new,old,axis = (results[k] for k in ("size","full","axial"))
    assert new["wake"]==old["wake"]==axis["wake"]
    assert abs(new["split"][0]["fall"]-old["split"][0]["fall"])<.01
    for i in (1,2):
        assert old["split"][i]["fall"]<new["split"][i]["fall"]<axis["split"][i]["fall"]
    (output/"drag-controls.json").write_text(json.dumps(results,indent=2))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("output", nargs="?", default="motion-report")
    parser.add_argument("--verify-jma", action="store_true", help="Compare cached winds with JMA online")
    parser.add_argument("--sensitivity", action="store_true", help="Run wind model and forcing comparisons")
    parser.add_argument("--drag-controls", action="store_true")
    parser.add_argument("--shape-controls", action="store_true")
    parser.add_argument("--response-controls", action="store_true")
    args = parser.parse_args()
    output_dir = Path(args.output).resolve()
    output_dir.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as pw:
        chromium = pw.chromium.launch(executable_path=pw.chromium.executable_path,
                                      args=["--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"])
        failed_count = sum(check(chromium, m, output_dir, args.verify_jma) for m in ("storm", "rain"))
        if args.sensitivity:
            sensitivity(chromium, output_dir)
        if args.response_controls:
            response_controls(chromium,output_dir)
        if args.shape_controls:
            shape_controls(chromium,output_dir)
        if args.drag_controls:
            drag_controls(chromium,output_dir)
        chromium.close()
    sys.exit(int(failed_count > 0))
