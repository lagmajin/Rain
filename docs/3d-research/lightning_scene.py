"""Standalone lightning illumination study using the 3D discharge tree."""
import argparse,json,subprocess
from pathlib import Path
import numpy as np
from PIL import Image,ImageDraw,ImageFilter,ImageChops
from scipy.ndimage import gaussian_filter
from lightning_attachment import simulate,stroke_distances

def scene(data,out,cell_m=50.,speed=1e8):
    w,h=768,432
    yy,xx=np.mgrid[0:h,0:w]
    dx=(xx/w-.5)*1.65;dy=(.49-yy/h)*.95;dz=np.ones_like(dx)
    length=np.sqrt(dx*dx+dy*dy+dz*dz);dx/=length;dy/=length;dz/=length
    eye=np.array([0.,1.8,-25.])
    # Ground intersection and 3D spheres for the foreground canopy.
    ground=np.where(dy<-.0001,-eye[1]/np.minimum(dy,-.0001),1e6)
    dist=ground.copy();kind=np.where(ground<1e5,1,0)
    rng=np.random.default_rng(721)
    spheres=[]
    for x,z in [(-6,-2),(-9,5),(8,1),(11,8),(-14,14),(15,17)]:
        for y,r in [(2.2,1.5),(3.4,1.3),(4.5,1.0),(5.3,.65)]:
            spheres.append((x+rng.uniform(-.3,.3),y,z,r))
    normals=np.zeros((h,w,3));normals[:,:,1]=1.
    for x,y,z,r in spheres:
        ox,oy,oz=eye-np.array([x,y,z])
        b=ox*dx+oy*dy+oz*dz
        c=ox*ox+oy*oy+oz*oz-r*r
        disc=b*b-c
        t=-b-np.sqrt(np.maximum(0,disc))
        hit=(disc>=0)&(t>0)&(t<dist)
        nx=(eye[0]+dx*t-x)/r;ny=(eye[1]+dy*t-y)/r;nz=(eye[2]+dz*t-z)/r
        normals=np.where(hit[...,None],np.stack((nx,ny,nz),axis=-1),normals)
        dist=np.where(hit,t,dist);kind=np.where(hit,2,kind)
    px=eye[0]+dx*np.minimum(dist,150);py=eye[1]+dy*np.minimum(dist,150);pz=eye[2]+dz*np.minimum(dist,150)
    # Low-resolution smooth cloud optical depth, tied to projected direction.
    noise=gaussian_filter(rng.random((h,w)),12)
    noise=(noise-noise.min())/(noise.max()-noise.min())
    cloud=(.22+.78*noise)*np.clip((dy+.06)*5,0,1)
    base=np.zeros((h,w,3))
    base[kind==0]=[.010,.015,.026];base[kind==1]=[.013,.017,.018];base[kind==2]=[.008,.014,.011]
    edges=data['edges'];n=data['n'];D=stroke_distances(data,cell_m)
    maxd=max(D.values());front_time=maxd/speed
    # Scale the model scene independently of the assumed physical cell length.
    def world(p):
        return np.array([(p[0]-n/2)*1.6,p[1]*1.8,(p[2]-n/2)*1.6+35])
    groups=[]
    for e in edges:
        a,b=tuple(e['a']),tuple(e['b'])
        if a in D and b in D:
            groups.append(((world(a)+world(b))*.5,min(D[a],D[b])/speed))
    groups=groups[::max(1,len(groups)//24)]
    def project(p, jitter=False):
        if jitter and p[1]:
            x,y,z=map(int,p)
            random=np.random.default_rng(int(x*73856093 ^ y*19349663 ^ z*83492791 ^ data['seed']))
            p=np.array(p)+random.uniform(-.32,.32,3)
        v=world(p)-eye
        if v[2]<=0:return None
        return (int(w*(.5+v[0]/v[2]/1.65)),int(h*(.49-v[1]/v[2]/.95)))
    ff=subprocess.Popen(['ffmpeg','-loglevel','error','-y','-f','rawvideo','-pix_fmt','rgb24','-s',f'{w}x{h}','-r','30','-i','-','-c:v','libx264','-crf','18','-pix_fmt','yuv420p','-movflags','+faststart',str(out)],stdin=subprocess.PIPE)
    # Geometry and atmosphere remain fixed, so cache each source's unit response.
    responses=[]
    for pos,arrival in groups:
        d2=(px-pos[0])**2+(py-pos[1])**2+(pz-pos[2])**2+120.
        inv=1/np.sqrt(d2)
        lambert=np.maximum(0,(pos[0]-px)*normals[:,:,0]+(pos[1]-py)*normals[:,:,1]+(pos[2]-pz)*normals[:,:,2])*inv
        surface=150.*lambert/d2/len(groups)
        air=np.zeros((h,w),dtype=np.float32)
        ray_end=np.minimum(dist,80.)
        for u in (.1667,.5,.8333):
            along=ray_end*u
            ax=eye[0]+dx*along;ay=eye[1]+dy*along;az=eye[2]+dz*along
            d=np.sqrt((ax-pos[0])**2+(ay-pos[1])**2+(az-pos[2])**2+120.)
            air+=np.exp(-.012*(d+along))*ray_end/(3*d*d)*.012*900./len(groups)
        screen=project([pos[0]/1.6+n/2,pos[1]/1.8,(pos[2]-35)/1.6+n/2])
        sky=np.zeros((h,w),dtype=np.float32)
        if screen:
            sx,sy=screen
            sky=np.exp(-((xx-sx)**2+(yy-sy)**2)/(2*125**2))/len(groups)
        responses.append((arrival,surface,air,sky))
    for frame in range(300):
        count=min(len(edges),int(frame/180*len(edges)))
        elapsed=max(0,(frame-180)/30*front_time)
        light=np.zeros((h,w),dtype=np.float32)
        air=np.zeros((h,w),dtype=np.float32)
        sky_light=np.zeros((h,w),dtype=np.float32)
        if frame>=180:
            for arrival,surface,air_response,sky in responses:
                age=elapsed-arrival
                if age<0:continue
                power=(1-np.exp(-age/1.5e-6))*np.exp(-age/65e-6)
                light+=power*surface
                air+=power*air_response
                sky_light+=power*sky
        image=base.copy()
        image+=air[...,None]*np.array([.12,.15,.21])
        image+=np.where((kind==0)[...,None],(sky_light*cloud*.24)[...,None]*np.array([.65,.74,1.]),light[...,None]*np.array([.20,.25,.33]))
        image=np.uint8(np.clip(np.sqrt(np.maximum(image,0))*255,0,255))
        im=Image.fromarray(image);layer=Image.new('RGB',(w,h));draw=ImageDraw.Draw(layer)
        for e in edges[:count]:
            a,b=tuple(e['a']),tuple(e['b']);pa,pb=project(a,True),project(b,True)
            if not pa or not pb:continue
            intensity=.09
            if count==len(edges) and a in D and b in D:
                age=elapsed-min(D[a],D[b])/speed
                intensity=.09+(.91*(1-np.exp(-age/1.5e-6))*np.exp(-age/65e-6) if age>=0 else 0)
            draw.line((pa,pb),fill=tuple(int(c*intensity) for c in (200,220,255)),width=2)
        im=ImageChops.add(im,layer.filter(ImageFilter.GaussianBlur(4)))
        im=ImageChops.add(im,layer)
        ff.stdin.write(im.tobytes())
    ff.stdin.close()
    if ff.wait():raise RuntimeError('ffmpeg failed')

if __name__=='__main__':
    ap=argparse.ArgumentParser()
    ap.add_argument('--input',type=Path,default=Path('preview/lightning-return.json'))
    ap.add_argument('--output',type=Path,default=Path('preview/lightning-scene.mp4'))
    a=ap.parse_args()
    data=json.loads(a.input.read_text()) if a.input.exists() else simulate()
    a.output.parent.mkdir(parents=True,exist_ok=True);scene(data,a.output)
