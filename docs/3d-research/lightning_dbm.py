"""Quasistatic 3D dielectric breakdown model. Dimensionless units."""
import argparse, json
from pathlib import Path
import numpy as np
from scipy.ndimage import convolve
from PIL import Image, ImageDraw, ImageFilter
import subprocess

K=np.zeros((3,3,3)); K[0,1,1]=K[2,1,1]=K[1,0,1]=K[1,2,1]=K[1,1,0]=K[1,1,2]=1

def simulate(n=36, steps=450, eta=2., seed=31, tolerance=2e-4, iterations=5000):
    rng=np.random.default_rng(seed)
    channel=np.zeros((n,n,n),bool)
    channel[n//2,n-2,n//2]=True
    v=np.broadcast_to(np.arange(n)[None,:,None]/(n-1),(n,n,n)).copy()
    edges=np.indices((n,n,n))
    boundary=(edges[1]==0)|(edges[1]==n-1)
    parity=edges.sum(axis=0)%2
    parents=[]; residuals=[]
    for step in range(steps):
        v[channel]=1.
        free=~(channel|boundary)
        for iteration in range(iterations):
            for color in (0,1):
                avg=convolve(v,K,mode='nearest')/6
                mask=free&(parity==color)
                v[mask]=avg[mask]
            if iteration%10==0:
                residual=np.max(np.abs((convolve(v,K,mode='nearest')/6-v)[free]),initial=0.)
                if residual<tolerance:break
        if residual>=tolerance:raise RuntimeError('field did not converge')
        residuals.append(float(residual))
        adj=convolve(channel.astype(np.float32),K,mode='constant')
        candidates=(adj>0)&~channel&~boundary
        xyz=np.argwhere(candidates)
        if not len(xyz):break
        weights=np.maximum(1-v[tuple(xyz.T)],0)**eta*adj[tuple(xyz.T)]
        if weights.sum()<=0:break
        cell=xyz[rng.choice(len(xyz),p=weights/weights.sum())]
        neighbors=[]
        for axis in range(3):
            for sign in (-1,1):
                q=cell.copy();q[axis]+=sign
                if 0<=q[axis]<n and channel[tuple(q)]:neighbors.append(q.copy())
        parent=neighbors[int(rng.integers(len(neighbors)))]
        parents.append([parent.tolist(),cell.tolist()])
        channel[tuple(cell)]=True
        if cell[1]==1:break
    return dict(n=n,eta=eta,seed=seed,edges=parents,residual_max=max(residuals,default=0),ground_reached=bool(np.any(channel[:,1,:])))

def render(data,out):
    n=data['n']; edges=data['edges']; W,H=960,720
    proc=subprocess.Popen(['ffmpeg','-loglevel','error','-y','-f','rawvideo','-pix_fmt','rgb24','-s',f'{W}x{H}','-r','30','-i','-','-c:v','libx264','-crf','19','-pix_fmt','yuv420p','-movflags','+faststart',str(out)],stdin=subprocess.PIPE)
    def project(p):
        x,y,z=p
        return (int(W*.5+(x-n/2)*13+(z-n/2)*5),int(H*.88-y*15+(z-n/2)*3))
    for frame in range(240):
        im=Image.new('RGB',(W,H),(5,9,18))
        layer=Image.new('RGB',(W,H)); d=ImageDraw.Draw(layer)
        count=min(len(edges),int((frame/180)*len(edges)))
        for a,b in edges[:count]:
            d.line((project(a),project(b)),fill=(80,150,220),width=3)
            d.line((project(a),project(b)),fill=(210,235,255),width=1)
        glow=layer.filter(ImageFilter.GaussianBlur(5))
        from PIL import ImageChops
        im=ImageChops.add(im,glow);im=ImageChops.add(im,layer)
        d=ImageDraw.Draw(im);d.text((25,20),f'3D dielectric breakdown | step {count}/{len(edges)} | eta={data["eta"]}',fill=(190,205,225))
        proc.stdin.write(im.tobytes())
    proc.stdin.close()
    if proc.wait():raise RuntimeError('ffmpeg failed')

if __name__=='__main__':
    ap=argparse.ArgumentParser()
    ap.add_argument('--output',type=Path,default=Path('preview/lightning-dbm.mp4'))
    ap.add_argument('--seed',type=int,default=31)
    a=ap.parse_args();a.output.parent.mkdir(parents=True,exist_ok=True)
    result=simulate(seed=a.seed);a.output.with_suffix('.json').write_text(json.dumps(result,indent=2))
    render(result,a.output)
    print(len(result['edges']), result['ground_reached'],result['residual_max'])
