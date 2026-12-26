"""Isolated negative CG flash. Geometric detail and exposure are illustrative."""
import json, subprocess, argparse
from pathlib import Path
from collections import defaultdict
import cv2 as cv
from lightning_thermal import fractions, solve, NM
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
    distances=stroke_distances(data)
    weights=fractions(data)
    unique,lookup=np.unique(weights,return_inverse=True)
    lookup=lookup.ravel()
    states=solve(30000*unique,.01*np.maximum(unique,.002)**.45,detailed=True)
    second=solve(np.array([15000.]),.009,detailed=True)
    leader=solve(np.array([500.]),.001,duration=100,rise=.45,tail=5,detailed=True)
    from lightning_radial import radial
    anchors=np.array([.8,.9,1.])
    profiles=np.stack([radial(peak=30000*f,radius=.01*f**.45,
                             dr=.01*f**.45/20,stop=500) for f in anchors])
    base=profiles[-1]
    def install(table,col,profile):
        table[2][:,col]=profile[0]
        table[3][:,col]=conductivity(profile[0])
        table[5][:,col]=profile[1]
        table[6][:,col]=profile[11:14].T
        table[7][:,col]=profile[14:].T
        table[4][:,col]=table[6][:,col]@np.array([.2126,.7152,.0722])
    from lightning_thermal import conductivity
    for col in np.flatnonzero(unique>=.8):
        k=min(1,np.searchsorted(anchors,unique[col],side='right')-1)
        f=np.clip((unique[col]-anchors[k])*10,0,1)
        install(states,col,(1-f)*profiles[k]+f*profiles[k+1])
    install(second,0,radial(peak=15000,radius=.009,stop=500))
    np.savez_compressed(out.with_suffix('.npz'),edge_class=lookup,ground_profile=base,time_us=states[0],
                        current_A=states[1],temperature_K=states[2],
                        sigma_S_m=states[3],relative_light=states[4],radius_m=states[5],
                        rgb=states[6],line_nm=NM,line_strength=states[7])
    print('peak I,T,sigma,light',*[x.max() for x in states[1:]])
    def sample(table,age,col):
        j=int(age*10)
        if j+1>=len(table[0]):return np.zeros(3)
        f=age*10-j
        return (1-f)*table[6][j,col]+f*table[6][j+1,col]
    integrated=[table[6].sum(axis=0)*.1/40 for table in (states,second)]
    def frame(progress,t,repeat=False,integrate=False):
        field=np.zeros((H*2,W*2,3),np.float32)
        for path,start,dep,i,gain in lines:
            if i>=progress or (repeat and dep):continue
            age=t-start
            local=(progress-i-1)*.7+t
            v=np.zeros(3) if integrate else 14*gain*sample(leader,local,0)
            if np.isfinite(start):
                if integrate:
                    v=3*integrated[int(repeat)][0 if repeat else lookup[i]]
                elif age>0:
                    v+=3*sample(states,age,lookup[i])
            if v.max()<.0004:continue
            cv.polylines(field,[path],False,tuple(v),2 if not dep else 1)
            if not integrate and progress<len(lines) and local<6:
                e=data['edges'][i]
                end=path[0] if distances.get(tuple(e['a']),0)>distances.get(tuple(e['b']),0) else path[-1]
                cv.circle(field,tuple(end),3,tuple(4*v),-1)
        core=cv.resize(field,(W,H),interpolation=cv.INTER_AREA)
        diffuse=blur(core,88)*((.45+cloud*4.2)*np.maximum(.2,1+noise*.8))[...,None]
        beam=core*trans[...,None]+blur(core*(1-trans[...,None]),12)*.28
        rgb=background[...,None]*np.array([.57,.69,1.],dtype='f')
        rgb+=visible[...,None]*(beam+blur(beam,3)*.92+blur(beam,21)*1.7+diffuse)
        img=np.uint8(255*np.sqrt(1-np.exp(-rgb)))
        if t>0 and not integrate:
            j=round(t*10)
            r=states[5][j,-1]*1000
            def label(y,msg):
                cv.putText(img,msg,(50,y),cv.FONT_HERSHEY_SIMPLEX,.51,(181,201,225),1,cv.LINE_AA)
            label(70,'GROUND   /   %.1f us'%t)
            cv.circle(img,(110,153),round(2*r),tuple(255*np.sqrt(1-np.exp(-3*states[6][j,-1]))),-1,cv.LINE_AA)
            cv.circle(img,(110,153),round(2*r),(156,180,200),1,cv.LINE_AA)
            shock=base[2,j]*1000
            if 0<shock<39:
                cv.circle(img,(110,153),round(2*shock),(244,161,89),1,cv.LINE_AA)
            label(490,'FRONT   %.1f mm'%shock)
            label(520,'AXIS    %.0f K'%base[10,j])
            label(566,'ION     %.0f J/m'%base[6,j])
            label(596,'RECOMB  %.0f J/m'%base[7,j])
            label(236,'D %.1f mm  /  MAX %.0f K'%(2*r,states[2][j,-1]))
            label(298,'LINES   /   nm    (relative)')
            for k,name in enumerate(['N II','N II','O I','N I','O I']):
                yy=336+k*30
                label(yy,'%-5s %5.1f'%(name,NM[k]))
                length=round(130*states[7][j,-1,k]/states[7][:,-1].max())
                img[yy-8:yy-2,175:175+length]=(145,192,240)
        return img
    ff=subprocess.Popen(['ffmpeg','-loglevel','error','-y','-f','rawvideo','-pix_fmt','rgb24','-s','1280x720','-r','30','-i','-','-c:v','libx264','-crf','15','-pix_fmt','yuv420p','-movflags','+faststart',str(out)],stdin=subprocess.PIPE)
    blank=frame(0,0)
    def emit(im,n=1):
        ff.stdin.write(im.tobytes()*n)
    N=len(lines)
    emit(blank,30)
    emit(frame(N,0,integrate=True));emit(blank);emit(frame(N,0,True,True));emit(blank,47)
    for f in range(120):emit(frame(int((N-1)*((f+1)/120)),0))
    for t in np.r_[np.linspace(.2,34,40),np.geomspace(35,370,50)]:
        last=frame(N,t)
        emit(last)
    for alpha in np.linspace(.9,0,10):emit(cv.addWeighted(last,alpha,blank,1-alpha,0))
    ff.stdin.close()
    if ff.wait():raise RuntimeError("ffmpeg")
    print('main edges',sum(d==0 for _,_,d,_,_ in lines))

if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('--input',type=Path,default=Path('preview/lightning-return.json'))
    parser.add_argument('--output',type=Path,default=Path('preview/shock.mp4'))
    args=parser.parse_args()
    args.output.parent.mkdir(exist_ok=True,parents=True)
    render(json.loads(args.input.read_text()) if args.input.exists() else simulate(),args.output)


