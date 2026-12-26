"""Isolated negative CG flash. Geometric detail and exposure are illustrative."""
import json, subprocess, argparse
from pathlib import Path
from collections import defaultdict
import cv2 as cv
import numpy as np
from lightning_attachment import stroke_distances, simulate

W,H=1280,720

def channels(data):
    D=stroke_distances(data)
    if not D: raise ValueError("requires ground attachment")
    rng=np.random.default_rng(data['seed'])
    adj=defaultdict(list)
    edges=[]
    for e in data['edges']:
        a,b=tuple(e['a']),tuple(e['b'])
        adj[a].append(b);adj[b].append(a)
        edges.append((a,b))
    p=edges[0][0]
    trunk={p}
    while D[p]:
        p=min(adj[p],key=D.get)
        trunk.add(p)
    depth={}
    for p in sorted(D,key=D.get):
        depth[p]=0 if p in trunk else depth[min(adj[p],key=D.get)]+1
    # Smooth the embedded graph jointly so forks cannot tear apart.
    pos={p:np.array(p,dtype=float) for p in adj}
    for _ in range(5):
        pos={p:.53*v+.47*np.mean([pos[q] for q in adj[p]],0)
             if p[1] and len(adj[p])>1 else v for p,v in pos.items()}
    def project(v):
        x,y,z=v
        return np.array([640+25*(.84*(x-data['n']/2)+.54*(z-data['n']/2)),649-22*y])
    for i,(a,b) in enumerate(edges):
        path=np.array([project(pos[a]),project(pos[b])])
        for _ in range(4):
            delta=np.diff(path,axis=0)
            mid=path[:-1]+delta*.5+delta[:,::-1]*[-1,1]*rng.normal(0,.17,(len(delta),1))
            path=np.vstack((np.stack((path[:-1],mid),axis=1).reshape(-1,2),path[-1]))
        dep=max(depth.get(a,999),depth.get(b,999))
        if D.get(a,0)>D.get(b,0):path=path[::-1]
        yield np.int32(path*2+.5),min(D.get(a,np.inf),D.get(b,np.inf))/100,dep,i,rng.uniform(.65,1.25)

def render(data,out):
    lines=sorted(channels(data),key=lambda line: -line[2])
    rng=np.random.default_rng(312)
    y,x=np.mgrid[:H,:W].astype('f')
    noise=sum(cv.resize(rng.standard_normal((k,2*k)).astype('f'),(W,H),interpolation=cv.INTER_CUBIC)*k**-.65 for k in (4,8,16,32,64,128,256))
    cloud=np.clip((235-y+noise*120)/160,0,1)
    trans=np.exp(-cloud*3)*np.clip((y-113)/118,0,1)**2
    sky=(.003+.004*y/H)*(.9+.25*noise)
    ridge=649+np.abs(x-640)*(-.036)+cv.resize(rng.standard_normal((1,24)).astype('f'),(W,1),interpolation=cv.INTER_CUBIC)*5+rng.normal(0,1.4,W)
    ridge[0,600:730]=649
    visible=y<ridge
    background=sky*np.where(visible,1.,.085).astype('f')
    def blur(img,s):
        k=max(1,int(s/4))
        small=cv.resize(img,(W//k,H//k),interpolation=cv.INTER_AREA) if k>1 else img
        return cv.resize(cv.GaussianBlur(small,(0,0),s/k),(W,H))
    def frame(progress,t,repeat=False):
        field=np.zeros((H*2,W*2),np.float32)
        for path,start,dep,i,gain in lines:
            if i>=progress or (repeat and dep):continue
            age=t-start
            v=.34*gain*np.exp(-max(0,progress-i-1)/95)*np.exp(-max(t,0)/22)
            if age>0:
                power=(1-np.exp(-age/1.4))*np.exp(-age/41)
                v+=power*(17 if not dep else 2.8*np.exp(-dep/4)*gain)
            if v>.0004:cv.polylines(field,[path],False,float(v),2 if not dep else 1)
        core=cv.resize(field,(W,H),interpolation=cv.INTER_AREA)
        diffuse=blur(core,88)*(.45+cloud*4.2)*np.maximum(.2,1+noise*.8)
        beam=core*trans + blur(core*(1-trans),12)*.28
        energy=background+visible*(beam+blur(beam,3)*.92+blur(beam,21)*1.7+diffuse)
        rgb=energy[:,:,None]*np.array([.57,.69,1.],dtype='f')
        return np.uint8(255*np.sqrt(1-np.exp(-rgb)))
    ff=subprocess.Popen(['ffmpeg','-loglevel','error','-y','-f','rawvideo','-pix_fmt','rgb24','-s','1280x720','-r','30','-i','-','-c:v','libx264','-crf','15','-pix_fmt','yuv420p','-movflags','+faststart',str(out)],stdin=subprocess.PIPE)
    blank=frame(0,0)
    def emit(im,n=1):
        ff.stdin.write(im.tobytes()*n)
    N=len(lines)
    emit(blank,30)
    emit(frame(N,39));emit(blank);emit(frame(N,53,True));emit(blank,47)
    for f in range(120):emit(frame(int((N-1)*((f+1)/120)),0))
    for t in np.r_[np.linspace(.2,34,40),np.geomspace(35,370,50)]:emit(frame(N,t))
    emit(blank,10)
    ff.stdin.close()
    if ff.wait():raise RuntimeError("ffmpeg")
    print('main edges',sum(d==0 for _,_,d,_,_ in lines))

if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('--input',type=Path,default=Path('preview/lightning-return.json'))
    parser.add_argument('--output',type=Path,default=Path('preview/flash.mp4'))
    args=parser.parse_args()
    args.output.parent.mkdir(exist_ok=True,parents=True)
    render(json.loads(args.input.read_text()) if args.input.exists() else simulate(),args.output)

