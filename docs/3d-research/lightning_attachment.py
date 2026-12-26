"""Dimensionless quasi-static two-polarity DBM with cloud space charge."""
import argparse,json,subprocess
from pathlib import Path
import numpy as np
from scipy.ndimage import convolve
from PIL import Image,ImageDraw,ImageFilter,ImageChops
from lightning_dbm import K

def simulate(n=36,steps=750,seed=31,eta=2.,trigger=.025,tol=2e-4):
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
    edges=[]; residuals=[]; connected=False; start=None
    for step in range(steps):
        fixed=ground|down|up
        free=~fixed
        v[down]=-1;v[up|ground]=0
        for it in range(3000):
            for c in (0,1):
                avg=(convolve(v,K,mode='nearest')+rho)/6
                select=free&(parity==c);v[select]=avg[select]
            if it%10==0:
                residual=np.max(np.abs(((convolve(v,K,mode='nearest')+rho)/6-v)[free]),initial=0)
                if residual<tol:break
        if residual>=tol:raise RuntimeError('Poisson solver did not converge')
        residuals.append(float(residual))
        field=-v[:,1,:]
        if start is None and field.max()>=trigger:
            ix,iz=np.unravel_index(np.argmax(field),field.shape)
            up[ix,1,iz]=True
            edges.append(dict(a=[int(ix),0,int(iz)],b=[int(ix),1,int(iz)],kind='up'))
            start=step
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
    return dict(n=n,eta=eta,seed=seed,trigger=trigger,edges=edges,connected=connected,
                upward_start=start,residual_max=max(residuals),charge='three gaussian regions, dimensionless')

def render(data,out):
    n=data['n'];edges=data['edges'];W,H=960,720
    ff=subprocess.Popen(['ffmpeg','-loglevel','error','-y','-f','rawvideo','-pix_fmt','rgb24','-s',f'{W}x{H}','-r','30','-i','-','-c:v','libx264','-crf','19','-pix_fmt','yuv420p','-movflags','+faststart',str(out)],stdin=subprocess.PIPE)
    def point(p):return (int(W*.5+(p[0]-n/2)*14+(p[2]-n/2)*5),int(H*.86-p[1]*16+(p[2]-n/2)*3))
    for frame in range(240):
        im=Image.new('RGB',(W,H),(6,10,20));layer=Image.new('RGB',(W,H));d=ImageDraw.Draw(layer)
        count=min(len(edges),int(frame/180*len(edges)))
        for e in edges[:count]:
            color={'down':(115,170,240),'up':(255,180,100),'connection':(255,255,255)}[e['kind']]
            d.line((point(e['a']),point(e['b'])),fill=color,width=2)
        im=ImageChops.add(im,layer.filter(ImageFilter.GaussianBlur(4)));im=ImageChops.add(im,layer)
        d=ImageDraw.Draw(im);d.line((50,int(H*.86),W-50,int(H*.86)),fill=(70,80,90))
        d.text((24,20),f'3D leader growth {count}/{len(edges)}    blue: downward   amber: upward',fill=(200,215,230))
        ff.stdin.write(im.tobytes())
    ff.stdin.close()
    if ff.wait():raise RuntimeError('ffmpeg failed')

if __name__=='__main__':
    ap=argparse.ArgumentParser();ap.add_argument('--seed',type=int,default=31)
    ap.add_argument('--output',type=Path,default=Path('preview/lightning-attachment.mp4'))
    a=ap.parse_args();a.output.parent.mkdir(parents=True,exist_ok=True)
    data=simulate(seed=a.seed);a.output.with_suffix('.json').write_text(json.dumps(data,indent=2))
    render(data,a.output)
    print('edges',len(data['edges']),'up start',data['upward_start'],'connected',data['connected'],'residual',data['residual_max'])


