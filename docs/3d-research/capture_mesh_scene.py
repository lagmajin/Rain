"""Render a world-space triangle scene using the same mesh for boundaries.

The JSON input is a mesh object or an array of mesh objects. Each object has
triangle-soup ``positions`` in metres and an optional ``translation``.
This produces a diagnostic render, not a calibrated real-video comparison.
"""
import argparse
import base64
import json
import platform
import subprocess
from pathlib import Path
from urllib.parse import urlencode

from playwright.sync_api import sync_playwright


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--wave-2d',action='store_true',help='use horizontal diffraction slice')
    ap.add_argument('--legacy-acoustics',action='store_true',help='use edge approximation and up to two reflections')
    ap.add_argument('--first-order',action='store_true',help='disable double reflections and edge diffraction')
    ap.add_argument('--no-reflections',action='store_true',help='omit reflected sound paths only')
    ap.add_argument('--fragment-trace',action='store_true',help='write screen-space fragment tracks and mass ratios')
    ap.add_argument('--debris-preset',choices=['forest','urban'])
    ap.add_argument('--debris-kinds',nargs='+',choices=['grass','leaf','twig','fleck','seed','bark',
                    'paper','receipt','carton','film','wrapper','can'])
    ap.add_argument('--debris-seed',type=int,default=19341)
    ap.add_argument('--no-pool-wind',action='store_true')
    ap.add_argument('--debris',type=float,help='windborne debris, 0 to 2')
    ap.add_argument('--sound',action='store_true',help='synthesize stereo weather audio')
    ap.add_argument('mesh', type=Path)
    ap.add_argument('output', type=Path)
    ap.add_argument('--ground', type=Path, help='JSON height-field triangle soup')
    ap.add_argument('--boundary', type=Path, help='JSON array of collision boxes, separate from visible geometry')
    ap.add_argument('--road-material', type=Path, help='JSON with color, normal and height image data URLs')
    ap.add_argument('--no-auto-ground', action='store_true', help='do not classify ground from scene meshes')
    ap.add_argument('--seconds', type=float, default=9)
    ap.add_argument('--fps', type=int, default=30)
    ap.add_argument('--start', type=float, default=0)
    ap.add_argument('--background', default='vignaioli_night')
    ap.add_argument('--setback',type=float,default=0,help='move camera back in metres, 0 to 4')
    ap.add_argument('--fov', type=float, default=44, help='vertical field of view in degrees')
    ap.add_argument('--wind-mode',choices=['full','neural'],default='full')
    ap.add_argument('--potential-mode',choices=['full','neural','tip'],default='full')
    ap.add_argument('--pressure-iterations',type=int,help='fixed-gain wind control, 16..512')
    ap.add_argument('--field-probe',action='store_true')
    ap.add_argument('--lightning', action='store_true', help='enable the standalone lightning demonstration')
    ap.add_argument('--mode', choices=('storm','rain','drizzle'), default='storm')
    ap.add_argument('--aim-x', type=float, default=.5)
    ap.add_argument('--aim-y', type=float, default=-.35)
    ap.add_argument('--drop-variety', type=float, default=1, help='visual per-drop variation, 0 to 1')
    ap.add_argument('--micro', type=float, default=1, help='unresolved rain scattering on meshes, 0 to 2')
    ap.add_argument('--subgrid', type=float, default=1, help='small-scale air motion, 0 to 1')
    ap.add_argument('--grime', type=float, default=0, help='visual pollution in rain and on wet ground, 0 to 1')
    ap.add_argument('--far-rain', type=float, default=1.25, help='distant rain appearance, 0 to 2')
    ap.add_argument('--lens', choices=('on', 'off'), default='on', help='camera lens effects')
    ap.add_argument('--lens-drops', type=float, default=.65, help='water on the lens, 0 to 1')
    ap.add_argument('--lens-fog', type=float, default=.12, help='lens mist or condensation, 0 to 1')
    ap.add_argument('--lens-diffraction', type=float, default=1, help='aperture response, 0 to 1')
    ap.add_argument('--software', action='store_true', help='use SwiftShader instead of a hardware GPU')
    args = ap.parse_args()
    if args.seconds <= 0 or args.fps <= 0 or args.start < 0:
        ap.error('seconds and fps must be positive; start cannot be negative')
    if round(args.seconds * args.fps) < 1:
        ap.error('duration and fps must produce at least one frame')
    if not 0 <= args.drop_variety <= 1 or not 0 <= args.micro <= 2 or not 0 <= args.subgrid <= 1 or not 0 <= args.grime <= 1 or not 0 <= args.far_rain <= 2:
        ap.error('drop variety and subgrid must be 0 to 1, and micro must be 0 to 2')
    if not 0 <= args.lens_drops <= 1 or not 0 <= args.lens_fog <= 1 or not 0 <= args.lens_diffraction <= 1:
        ap.error('lens drops, fog and diffraction must be 0 to 1')
    meshes = json.loads(args.mesh.read_text(encoding='utf-8-sig'))
    if isinstance(meshes, dict):
        meshes = [meshes]
    if not isinstance(meshes, list) or (not meshes and args.background != 'misty_pines'):
        ap.error('mesh must be a nonempty mesh object or array')
    ground = json.loads(args.ground.read_text(encoding='utf-8-sig')) if args.ground else None
    boundary = json.loads(args.boundary.read_text(encoding='utf-8-sig')) if args.boundary else None
    road_material = json.loads(args.road_material.read_text(encoding='utf-8-sig')) if args.road_material else None
    if road_material is not None and (not isinstance(road_material,dict) or not all(road_material.get(k) for k in ('color','normal','height'))):
        ap.error('road material must contain color, normal and height')
    if boundary is not None and (not isinstance(boundary,list) or not boundary):
        ap.error('boundary must be a nonempty array of min/max boxes')
    params = dict(windMode=args.wind_mode,lightning=1 if args.lightning else 0, mode=args.mode, mesh='voxel', occupancy='texture', showmesh=1, bg=args.background,
                  setback=args.setback,fov=args.fov, aimX=args.aim_x, aimY=args.aim_y,
                  dropVariety=args.drop_variety, micro=args.micro, subgrid=args.subgrid, grime=args.grime, farRain=args.far_rain,
                  lens=1 if args.lens=='on' else 0, lensDrops=args.lens_drops, lensFog=args.lens_fog,
                  lensDiffraction=args.lens_diffraction,
                  controls=0)
    if args.pressure_iterations is not None:
        if args.wind_mode!='full' or not 16 <= args.pressure_iterations <= 512:
            ap.error('pressure iterations require full mode and 16..512')
        params['pressureIterations']=args.pressure_iterations
    if not args.no_auto_ground:
        params['autoground'] = 1
    if args.no_pool_wind:
        params['poolWind']=0
    if args.debris_preset:
        params['debrisPreset']=args.debris_preset
    if args.debris_kinds:
        params['debrisKinds']=','.join(args.debris_kinds)
    params['debrisSeed']=args.debris_seed
    if args.debris is not None:
        if not 0<=args.debris<=2:ap.error("debris must be 0 to 2")
        params["debris"]=args.debris
    url = Path(__file__).with_name('rain3d-proto.html').resolve().as_uri() + '?' + urlencode(params)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as playwright:
        launch_args = ['--ignore-gpu-blocklist', '--allow-file-access-from-files']
        if args.software:
            launch_args.append('--enable-unsafe-swiftshader')
        elif platform.system() == 'Windows':
            launch_args.append('--use-angle=d3d11')
        browser = playwright.chromium.launch(args=launch_args,
                                             ignore_default_args=[] if args.software else ['--disable-gpu'])
        page = browser.new_page()
        errors = []
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.add_init_script('window.rainSceneMeshes=' + json.dumps(meshes, separators=(',', ':')) +
                             ';window.rainGroundGeometry=' + json.dumps(ground, separators=(',', ':')) +
                             ';window.rainSceneGeometry=' + json.dumps(boundary, separators=(',', ':')) +
                             ';window.rainRoadMaterial=' + json.dumps(road_material, separators=(',', ':')))
        if args.lightning and args.potential_mode!='full':
            from lightning_attachment import simulate
            bolt=simulate(potential_mode=args.potential_mode)
            page.add_init_script('window.rainBolt='+json.dumps(bolt)+';')
        if args.field_probe:
            from field_probe import FieldProbe
            probe=FieldProbe()
        page.goto(url, timeout=240000)
        if errors:
            raise RuntimeError('; '.join(errors))
        page.wait_for_function('()=>!sceneView || !sceneView.textureStatus.pending', timeout=120000)
        page.wait_for_function('()=>roadMaterialStatus.pending===0', timeout=120000)
        road_errors = page.evaluate('()=>roadMaterialStatus.errors')
        if road_errors:
            raise RuntimeError('; '.join(road_errors))
        if args.background == 'misty_pines' and not page.evaluate('()=>bgReady'):
            raise RuntimeError('Missing forest HDR')
        texture_errors = page.evaluate('()=>sceneView?.textureStatus.errors || []')
        if texture_errors:
            raise RuntimeError('; '.join(texture_errors))
        if not page.evaluate('()=>Array.isArray(sceneMeshes) && (!sceneMeshes.length || !!sceneView) && gl.getError()===gl.NO_ERROR'):
            raise RuntimeError('Scene view failed to initialize')
        counts = page.evaluate('''()=>({groundTriangles:classifiedScene?.ground?.positions.length/9||0,
          obstacles:sceneMeshes?.length||0,explicitGround:!!window.rainGroundGeometry,
          groundCoverage,proceduralFallback:groundFallback})''')
        print('Scene input:', counts, flush=True)
        if counts['proceduralFallback'] and counts['groundCoverage'] < .5:
            print('Warning: most ground is missing; uncovered areas use procedural puddles.', flush=True)
        elif counts['groundCoverage'] is None:
            print('Warning: no ground mesh detected; all puddles use the procedural fallback.', flush=True)
        cmd = ['ffmpeg', '-v', 'error', '-y', '-f', 'image2pipe', '-framerate', str(args.fps),
               '-i', '-', '-pix_fmt', 'yuv420p', '-crf', '16', '-movflags', '+faststart', str(args.output)]
        if args.sound:
            page.evaluate('''([echo,detail,advanced,volume])=>{window.probe=forestProbe();window.mixer=new ForestSound(48000,weatherPaths(),echo,detail,advanced,volume);
                window.stats={water:0,leaves:0,peakRustle:0};}''',[not args.no_reflections,not args.first_order,not args.legacy_acoustics,not args.wave_2d])
            audio=bytearray()
        tracks=[]
        budgets=[]
        encoder = subprocess.Popen(cmd, stdin=subprocess.PIPE)
        try:
            for frame in range(round(args.seconds * args.fps)):
                data = page.evaluate("t=>{renderAt(t);return canvas.toDataURL('image/jpeg',.97).split(',')[1]}",
                                     args.start + frame / args.fps)
                if args.field_probe and frame % max(1,round(args.fps/4))==0:
                    probe.sample(page)
                if frame%max(1,round(args.fps/2))==0 or frame+1==round(args.seconds*args.fps):
                    budgets.append(page.evaluate('()=>pool?.setup?.budget()'))
                if args.fragment_trace:
                    tracks.append(page.evaluate("""()=> (windModel.fragments?.snapshot().bodies??[]).map(p=>{
                      const clip=r=>vp[r]*p.x+vp[r+4]*p.y+vp[r+8]*p.z+vp[r+12];
                      return {id:p.phase,kind:p.kind,mode:p.mode,ratio:p.mass/p.dryMass,
                              x:W*.5*(1+clip(0)/clip(3)),y:H*.5*(1-clip(1)/clip(3))};
                    })"""))
                encoder.stdin.write(base64.b64decode(data))
                if args.sound:
                    count=round((frame+1)*48000/args.fps)-round(frame*48000/args.fps)
                    pcm=page.evaluate('''([n,dt])=>{
                      const signal=probe(lastRenderTime,dt);
                      for(const hit of signal.hits)stats[hit[0]?'water':'leaves']++;
                      stats.peakRustle=Math.max(stats.peakRustle,signal.rustle);
                      mixer.update(signal,dt);
                      const a=new Float32Array(n),b=new Float32Array(n),out=new Int16Array(2*n);
                      mixer.fill(a,b);
                      for(let i=0;i<n;i++){out[2*i]=a[i]*32767;out[2*i+1]=b[i]*32767;}
                      let s='';for(const byte of new Uint8Array(out.buffer))s+=String.fromCharCode(byte);
                      return btoa(s);
                    }''',[count,1/args.fps])
                    audio.extend(base64.b64decode(pcm))
            if args.sound:
                print('Sound:',page.evaluate('window.stats'),flush=True)
            if args.lens == 'on' and args.lens_drops > 0:
                stats = page.evaluate('''()=>{const s=rainLensWater.state();return {time:s.time,
                  drops:s.drops.length,merges:s.merges,trails:s.trails.length,
                  events:s.events,film:s.film,pending:s.pending,evaporated:s.evaporated,expired:s.expired,discarded:s.discarded,
                  reclaimed:s.reclaimed,recoveries:s.recoveries,
                  volumeProxyResidual:s.created-s.exited-s.live-s.film-s.pending-s.evaporated-s.expired-s.discarded};}''')
                print('Lens surface:', stats, flush=True)
                print('Glass contacts (s, px, px):',page.evaluate('''()=>[...rainLensHits.values()].flat()
                    .map(h=>[h.tick/stepHz,Math.round(h.x*H),Math.round((1-h.y)*H)])'''),flush=True)
            print('Pollution (µg):', page.evaluate('rainPollutionUg()'), flush=True)
            if args.field_probe:
                probe.finish(page,args.output)
            if args.fragment_trace:
                args.output.with_suffix('.tracks.json').write_text(json.dumps(dict(fps=args.fps,frames=tracks)))
            if budgets and budgets[0]:
                print('Basin budget:',json.dumps(budgets),flush=True)
            print('Fragments:',page.evaluate('windModel.fragments?.stats'),flush=True)
            print('Water (mm³):', page.evaluate('rainWaterMM3()'), flush=True)
        finally:
            encoder.stdin.close()
            code = encoder.wait()
            browser.close()
        if code:
            raise RuntimeError(f'ffmpeg exited with status {code}')
        if args.sound:
            import tempfile
            with tempfile.TemporaryDirectory(dir=args.output.parent) as tmp:
                dest=Path(tmp)/'mixed.mp4'
                subprocess.run(['ffmpeg','-v','error','-i',str(args.output),'-f','s16le','-ar','48000','-ac','2','-i','-',
                                '-c:v','copy','-c:a','aac','-b:a','192k','-movflags','+faststart',str(dest)],input=audio,check=True)
                dest.replace(args.output)


if __name__ == '__main__':
    main()
