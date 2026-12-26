"""Dimensionless quasi-static two-polarity DBM with cloud space charge."""
import argparse,json,subprocess
from pathlib import Path
import numpy as np
from scipy.ndimage import convolve, maximum_filter
from PIL import Image,ImageDraw,ImageFilter,ImageChops
from lightning_dbm import K

def relax_tip(v, rho, free, parity, center, radius=8, rounds=20):
    """Re-equilibrate a new conductor locally, keeping an outer halo fixed."""
    box = tuple(slice(max(0,i-radius-1),min(n,i+radius+2))
                for i,n in zip(center,v.shape))
    patch = v[box]
    mask = free[box].copy()
    for axis,(i,n) in enumerate(zip(center,v.shape)):
        planes = np.moveaxis(mask,axis,0)
        if i > radius:
            planes[0] = False
        if i+radius+1 < n:
            planes[-1] = False
    colors = [mask & (parity[box]==c) for c in (0,1)]
    for _ in range(rounds):
        for select in colors:
            avg=(convolve(patch,K,mode='nearest')+rho[box])/6
            np.copyto(patch,avg,where=select)
    return rounds * int(mask.sum())


def simulate(n=36,steps=750,seed=31,eta=2.,trigger=.025,tol=2e-4, potential_mode="full", observe=None, replay=None):
    if potential_mode not in ("full","neural","tip"):
        raise ValueError(potential_mode)
    tip = potential_mode == "tip"
    neural = potential_mode != "full"
    local_updates = learned_steps = 0
    previous = None
    if neural:
        raw = Path(__file__).with_name("field-weights.js").read_text()
        layers = json.loads(raw.split("=",1)[1].strip().rstrip(";"))["potential"] + [1.,1.]
    sweeps = 0
    rng=np.random.default_rng(seed)
    x,y,z=np.indices((n,n,n)); s=n/36
    def cloud(cx,cy,cz,sx,sy,sz):
        return np.exp(-.5*(((x-cx)/sx)**2+((y-cy)/sy)**2+((z-cz)/sz)**2))
    rho=(-.0012*cloud(n*.5,n*.78,n*.5,n*.21,n*.09,n*.21)
         +.0006*cloud(n*.49,n*.94,n*.5,n*.23,n*.06,n*.23)
         +.0002*cloud(n*.52,n*.61,n*.5,n*.15,n*.06,n*.15))
    down=np.zeros((n,n,n),bool); up=down.copy()
    down[n//2,int(n*.72),n//2]=1
    v=np.zeros((n,n,n)); parity=(x+y+z)%2; ground=y==0
    edges=[]; residuals=[]; connected=False; start=None; sources=[]
    for step in range(steps):
        fixed=ground|down|up
        free=~fixed
        v[down]=-1;v[up|ground]=0
        if tip and previous is not None:
            for center in np.argwhere(fixed & ~previous):
                local_updates += relax_tip(v,rho,free,parity,center)
        previous = fixed
        for it in range(3000):
            sweeps += 1
            # Bound inference to the first 100 sweeps, then use plain physics.
            omega = layers[(it-1)%10] if neural and (not tip or step) and 0 < it <= 100 else 1.
            learned_steps += int(omega != 1.)
            for c in (0,1):
                avg=(convolve(v,K,mode='nearest')+rho)/6
                select=free&(parity==c)
                if omega != 1.:
                    avg = v + omega*(avg-v)
                v[select]=avg[select]
            if it%10==0:
                residual=np.max(np.abs(((convolve(v,K,mode='nearest')+rho)/6-v)[free]),initial=0)
                if residual<tol:break
        if residual>=tol:raise RuntimeError('Poisson solver did not converge')
        residuals.append(float(residual))
        if observe is not None:
            observe(step,v,len(edges))
        if replay is not None:
            reference,counts = replay
            if step+1 == len(counts):
                break
            for e in reference[counts[step]:counts[step+1]]:
                (up if e['kind']=='up' else down)[tuple(e['b'])]=True
            continue
        field=-v[:,1,:]
        # Distinct field peaks represent independent ground initiation sites.
        # Recompute after each initiation, so the established channel can screen
        # nearby sites. Threshold and minimum spacing are dimensionless.
        if len(sources)<4:
            peaks=(field==maximum_filter(field,size=5,mode='nearest')) & (field>=trigger)
            for ix,iz in np.argwhere(peaks)[np.argsort(-field[peaks])]:
                if any((ix-a)**2+(iz-b)**2<25 for a,b in sources):continue
                if up[ix,1,iz] or down[ix,1,iz]:continue
                up[ix,1,iz]=True
                sources.append((int(ix),int(iz)))
                edges.append(dict(a=[int(ix),0,int(iz)],b=[int(ix),1,int(iz)],kind='up'))
                if start is None:start=step
                break
        options=[]
        for kind,active,other in [('down',down,up),('up',up,down)]:
            if not active.any():continue
            adj=convolve(active.astype(np.float32),K,mode='constant')
            candidates=(adj>0)&~(down|up|ground)
            cells=np.argwhere(candidates)
            for q in cells:
                q=tuple(map(int,q)); delta=(v[q]+1) if kind=='down' else -v[q]
                weight=max(0.,delta)**eta*adj[q]
                if weight>0:options.append((kind,q,weight))
        if not options:break
        weights=np.array([o[2] for o in options]);kind,q,_=options[rng.choice(len(options),p=weights/weights.sum())]
        active=down if kind=='down' else up
        near=[]
        for axis in range(3):
            for direction in (-1,1):
                p=list(q);p[axis]+=direction
                if 0<=p[axis]<n and active[tuple(p)]:near.append(p)
        parent=near[int(rng.integers(len(near)))]
        active[q]=True
        edges.append(dict(a=parent,b=list(q),kind=kind))
        touching=convolve((up if kind=='down' else down).astype(np.uint8),K,mode='constant')
        if touching[q]:
            other=up if kind=='down' else down
            for axis in range(3):
                for direction in (-1,1):
                    p=list(q);p[axis]+=direction
                    if 0<=p[axis]<n and other[tuple(p)]:
                        edges.append(dict(a=list(q),b=p,kind='connection'));connected=True;break
                if connected:break
            break
    return dict(local_updates=local_updates,learned_steps=learned_steps,potential_mode=potential_mode,sweeps=sweeps,n=n,eta=eta,seed=seed,trigger=trigger,edges=edges,connected=connected,
                upward_start=start,upward_sources=sources,residual_max=max(residuals),charge='three gaussian regions, dimensionless')

def stroke_distances(data,cell_m=50.):
    # Only the connected component containing the winning grounded leader.
    import heapq
    edges=data['edges']
    connection=next((e for e in edges if e['kind']=='connection'),None)
    if not connection:return {}
    graph={}
    for e in edges:
        a,b=tuple(e['a']),tuple(e['b'])
        graph.setdefault(a,[]).append(b);graph.setdefault(b,[]).append(a)
    # Walk from the connection to its actual ground, never an unrelated root.
    stack=[tuple(connection['a'])];seen=set(stack);ground=None
    while stack:
        a=stack.pop()
        if a[1]==0:ground=a;break
        for b in graph.get(a,[]):
            if b not in seen:seen.add(b);stack.append(b)
    if ground is None:raise ValueError('connected leader has no ground')
    dist={ground:0.};queue=[(0.,ground)]
    while queue:
        t,a=heapq.heappop(queue)
        if t!=dist[a]:continue
        for b in graph[a]:
            q=t+cell_m
            if q<dist.get(b,float('inf')):
                dist[b]=q;heapq.heappush(queue,(q,b))
    return dist

def render(data,out,cell_m=50.,speed=1.e8):
    if not (np.isfinite(cell_m) and cell_m>0 and np.isfinite(speed) and speed>0):
        raise ValueError('cell size and stroke speed must be finite and positive')
    n=data['n'];edges=data['edges'];W,H=960,720
    ff=subprocess.Popen(['ffmpeg','-loglevel','error','-y','-f','rawvideo','-pix_fmt','rgb24','-s',f'{W}x{H}','-r','30','-i','-','-c:v','libx264','-crf','19','-pix_fmt','yuv420p','-movflags','+faststart',str(out)],stdin=subprocess.PIPE)
    # Stable node offsets only affect visualisation. Adjacent segments share
    # exactly the same displaced vertex and the physical grid remains unchanged.
    def point(p):
        x,y,z=p
        if y:
            seed=int(x*73856093 ^ y*19349663 ^ z*83492791 ^ data['seed'])
            r=np.random.default_rng(seed)
            x,z=np.array([x,z]) + r.uniform(-.37,.37,2)
            y=y+r.uniform(-.30,.30)
        return (int(W*.5+(x-n/2)*14+(z-n/2)*5),int(H*.86-y*16+(z-n/2)*3))
    distances=stroke_distances(data,cell_m)
    max_dist=max(distances.values(),default=0.)
    # Observationally motivated propagation speed, with a display-only slow
    # clock. The actual growing-leader timestamps are not part of the DBM.
    front_duration=max_dist/speed
    point_cache={tuple(p):point(p) for e in edges for p in (e['a'],e['b'])}
    for frame in range(300):
        im=Image.new('RGB',(W,H),(6,10,20));layer=Image.new('RGB',(W,H));d=ImageDraw.Draw(layer)
        count=min(len(edges),int(frame/180*len(edges)))
        for e in edges[:count]:
            color={'down':(30,51,85),'up':(40,38,40),'connection':(55,55,62)}[e['kind']]
            d.line((point_cache[tuple(e['a'])],point_cache[tuple(e['b'])]),fill=color,width=1)
        if count<len(edges) and count:
            # Recent advancing ends glow briefly. Brightness is illustrative.
            for e in edges[max(0,count-4):count]:
                pos=point_cache[tuple(e['b'])]
                d.line((point_cache[tuple(e['a'])],pos),fill=(155,185,230),width=2)
                d.ellipse((pos[0]-2,pos[1]-2,pos[0]+2,pos[1]+2),fill=(230,240,255))
        if count==len(edges) and distances:
            # One second of video represents propagation through the connected
            # component. The front distance is path length, not vertical height.
            elapsed=(frame-180)/30*front_duration
            for e in edges:
                a,b=tuple(e['a']),tuple(e['b'])
                if a not in distances or b not in distances:continue
                arrival=min(distances[a],distances[b])/speed
                age=elapsed-arrival
                if age<0:continue
                intensity=(1-np.exp(-age/1.5e-6))*np.exp(-age/65e-6)
                intensity=min(1.,max(0.,intensity))
                c=tuple(int(x*intensity) for x in (230,240,255))
                d.line((point_cache[a],point_cache[b]),fill=c,width=3)
        im=ImageChops.add(im,layer.filter(ImageFilter.GaussianBlur(4)));im=ImageChops.add(im,layer)
        d=ImageDraw.Draw(im);d.line((50,int(H*.86),W-50,int(H*.86)),fill=(70,80,90))
        label='LEADER DEVELOPMENT' if count<len(edges) else 'RETURN STROKE (SLOW MOTION)'
        d.text((24,20),label,fill=(200,215,230))
        ff.stdin.write(im.tobytes())
    ff.stdin.close()
    if ff.wait():raise RuntimeError('ffmpeg failed')

if __name__=='__main__':
    ap=argparse.ArgumentParser();ap.add_argument('--potential-mode',choices=['full','neural','tip'],default='full');ap.add_argument('--seed',type=int,default=31)
    ap.add_argument('--cell-m',type=float,default=50.)
    ap.add_argument('--stroke-speed',type=float,default=1.e8)
    ap.add_argument('--output',type=Path,default=Path('preview/lightning-attachment.mp4'))
    a=ap.parse_args();a.output.parent.mkdir(parents=True,exist_ok=True)
    data=simulate(seed=a.seed,potential_mode=a.potential_mode);a.output.with_suffix('.json').write_text(json.dumps(data,indent=2))
    render(data,a.output,cell_m=a.cell_m,speed=a.stroke_speed)
    print('edges',len(data['edges']),'up start',data['upward_start'],'connected',data['connected'],'residual',data['residual_max'])


