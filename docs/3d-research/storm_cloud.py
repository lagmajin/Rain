"""Independent cloud experiment. Requires CuPy/CUDA, SciPy and ffmpeg."""
import argparse,subprocess
from pathlib import Path
import numpy as np
import cupy as cp
from scipy.ndimage import zoom

SHAPE=(96,112,160)
F=np.float32

def turbulence(seed):
    rng=np.random.default_rng(seed)
    a=np.zeros(SHAPE,F)
    for step in (16,8,4,2,1):
        grid=rng.standard_normal(tuple(int(np.ceil(n/step)) for n in SHAPE),dtype=F)
        a+=zoom(grid,np.array(SHAPE)/grid.shape,order=1)*step**.38
    return cp.asarray(a/a.std())

def atmosphere(h):
    """Spherical atmosphere optical depths along a vertical set of rays."""
    R=6360000.
    mu=np.linspace(.64,.012,h)[:,None]
    s=(np.arange(128)+.5)*2400.
    altitude=np.sqrt(R*R+s*s+2*R*mu*s)-R
    ray=2400*np.exp(-altitude/8000).sum(axis=1,keepdims=True)*np.array([5.8,13.5,33.1])*1e-6
    haze=2400*np.exp(-altitude/1200).sum(axis=1,keepdims=True)*2.33e-5
    # Dusk source colors. Neither term is an absolute spectral measurement.
    return cp.asarray(.68*(-np.expm1(-ray))*np.exp(-haze)+
                      (-np.expm1(-haze))*[.76,.45,.29]+[.012,.025,.065],dtype=F)

class Cloud:
    def __init__(self,seed,storm=False,padding=0,through=False):
        if padding<0 or padding%4:raise ValueError("padding must be a nonnegative multiple of four")
        self.shape=(96+2*padding,112,160+2*padding)
        self.inlet=np.uint64(0)
        self.through=through

        self.bins=self.next_bins=np.uint64(0)
        self.storm=storm
        self.mesh=self.detail=None
        self.origin=self.next_origin=self.profile=np.uint64(0)
        self.parcels=self.updated=self.env=np.uint64(0)
        self.anelastic=False
        self.stress=self.rain_load=self.terms=np.uint64(0)
        self.damping=.984
        self.load_factor=1.
        self.viscosity=0.
        self.conservative=False
        self.work=np.uint64(0)
        self.unified=False
        self.ledger=np.uint64(0)
        self.feedback=1.
        self.edge=0.
        self.forcing=1.
        self.reserve=self.loading=np.uint64(0)
        self.sculpt=False
        self.flash=cp.zeros(self.shape,F)
        self.module=cp.RawModule(code=f"#define PAD {padding}\n#define THROUGH {int(through)}\n"+Path(__file__).with_name('storm_cloud.cu').read_text())
        self.v,self.q,self.V,self.Q=[cp.zeros(self.shape+(4,),F) for _ in range(4)]
        self.p,self.tmp,self.rhs,self.sun=[cp.zeros(self.shape,F) for _ in range(4)]
        self.noise=turbulence(seed)
        if padding:self.noise=cp.pad(self.noise,((padding,padding),(0,0),(padding,padding)),mode="reflect")
        self.time=0
        self.sky=None
        self.view=(0.,0.)

    def weighted(self,a):
        """Dry-mass sum in surface-cell units. Axis 1 is height on volumes and x faces."""
        if not self.anelastic:return float(a.sum(dtype=cp.float64))
        if a.ndim==1:return float(a.astype(cp.float64)@self.weights.astype(cp.float64))
        profile=a.sum(axis=tuple(i for i in range(a.ndim) if i!=1),dtype=cp.float64)
        return float((profile*self.weights).sum())

    def call(self,name,*args,n=None):
        if n is None:n=self.p.size
        self.module.get_function(name)((int((n+255)//256),),(256,),args)

    def step(self,latent,wind):
        if self.conservative:self.advect_scalars()
        self.call('evolve',self.v,self.q,self.V,self.Q,self.noise,F(self.time),F(latent),F(wind),F(self.storm),self.bins,self.next_bins,self.reserve,self.loading,self.profile,F(self.forcing),self.origin,self.next_origin,self.parcels,self.updated,self.env,F(self.feedback),np.int32(self.unified),self.ledger,np.int32(self.conservative),self.stress,self.rain_load,self.terms,F(self.damping),F(self.load_factor))
        self.parcels,self.updated=self.updated,self.parcels
        self.origin,self.next_origin=self.next_origin,self.origin
        self.bins,self.next_bins=self.next_bins,self.bins
        self.v,self.V=self.V,self.v
        self.q,self.Q=self.Q,self.q
        if self.anelastic:self.call('mass_faces',self.v,np.int32(0))
        self.call('divergence',self.v,self.rhs)
        self.pressure()
        self.call('project',self.v,self.p)
        if self.anelastic:self.call('mass_faces',self.v,np.int32(1))
        self.time+=1

    def advect_scalars(self):
        self.call('fv_pack',self.v,self.q,self.parcels,self.rhs)
        self.substeps=max(1,int(np.ceil(float(self.rhs.max())/.9)))
        dt=F(1/self.substeps)
        if isinstance(self.work,cp.ndarray):self.work.fill(0)
        for _ in range(self.substeps):
            self.call('fv_step',self.v,self.q,self.Q,self.rhs,dt,self.env,self.work,self.inlet,np.int32(0))
            self.call('fv_step',self.v,self.bins,self.next_bins,self.rhs,dt,self.env,np.uint64(0),self.inlet,np.int32(1))
            self.q,self.Q=self.Q,self.q
            self.bins,self.next_bins=self.next_bins,self.bins
        self.call('fv_unpack',self.q,self.bins,self.parcels)

    def pressure(self):
        self.correct(20)

    def correct(self,count):
        for _ in range(count):
            self.call('jacobi',self.p,self.tmp,self.rhs)
            self.p,self.tmp=self.tmp,self.p

    def illuminate(self,rho):
        self.call('shade',self.q,rho,self.sun)

    def render(self,w,h,angle,power=0):
        rho=self.optics() if self.storm else cp.maximum(self.q[...,2]-.003,0)*(.88+.19*cp.tanh(self.q[...,3]))
        if self.sculpt:
            if isinstance(self.bins,cp.ndarray):
                fields=(self.mesh[0],self.motion) if self.mesh else (np.uint64(0),)*2
                self.call('interface_density',rho,self.noise,self.sun,F(self.time),*fields,F(self.edge))
            else:self.call('billows',rho,self.noise,self.sun,F(self.time))
            rho,self.sun=self.sun,rho
        self.illuminate(rho)
        out=cp.empty((h,w,3),cp.uint8)
        if self.sky is None or len(self.sky)!=h:self.sky=atmosphere(h)
        mesh=self.detail if self.detail is not None else (np.uint64(0),)*2
        self.call('march',rho,self.sun,self.noise,self.sky,out,np.int32(w),np.int32(h),F(angle),F(self.time),self.flash,F(power),F(2 if self.sculpt else self.storm),*mesh,F(self.view[0]),F(self.view[1]),n=w*h)
        return out.get()

def run(out,frames,seed,latent,wind,stride,orbit):
    sim=Cloud(seed)
    w,h=1280,720
    out.parent.mkdir(parents=True,exist_ok=True)
    cmd=['ffmpeg','-loglevel','error','-y','-f','rawvideo','-pix_fmt','rgb24','-s',f'{w}x{h}','-r','30','-i','-','-c:v','libx264','-crf','16','-pix_fmt','yuv420p','-movflags','+faststart',str(out)]
    with subprocess.Popen(cmd,stdin=subprocess.PIPE) as ff:
        if orbit:
            for i in range(350):sim.step(latent,wind)
        else:
            for i in range(50):sim.step(latent,wind)
        for i in range(frames):
            if not orbit:
                for _ in range(stride):sim.step(latent,wind)
            if i%40==0 or i==frames-1:
                profile=sim.q[...,2].sum(axis=(0,2)).get()
                print(i,sim.time,profile.sum(),np.where(profile>1)[0][[0,-1]] if profile.max()>1 else '-',float(abs(sim.v).max()),flush=True)
            ff.stdin.write(sim.render(w,h,-.45+(2*np.pi if orbit else .95)*i/frames).tobytes())
        ff.stdin.close()
    if ff.returncode:raise RuntimeError('ffmpeg failed')
    if orbit:return
    np.savez_compressed(out.with_suffix('.npz'),velocity=sim.v[...,:3].get(),temperature_anomaly=sim.q[...,0].get(),vapor=sim.q[...,1].get(),liquid=sim.q[...,2].get())

if __name__=='__main__':
    p=argparse.ArgumentParser()
    p.add_argument('--out',type=Path,default=Path('preview/cloud.mp4'))
    p.add_argument('--frames',type=int,default=300)
    p.add_argument('--seed',type=int,default=41)
    p.add_argument('--latent',type=float,default=1.2)
    p.add_argument('--wind',type=float,default=.34)
    p.add_argument('--stride',type=int,default=1)
    p.add_argument('--orbit',action='store_true',help='Freeze at step 350 and orbit once')
    run(**vars(p.parse_args()))
