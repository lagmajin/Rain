"""Fit only the readout of a fixed-hidden-layer shadow network."""
from pathlib import Path
from storm_cloud import cp,np,F
FILE=Path(__file__).with_name('shadow_weights.txt')

def attach(s):
    weights=cp.asarray(np.loadtxt(FILE),dtype=F)
    s.illuminate=lambda rho:s.call('sparse',rho,s.sun,weights,np.int32(0))

def train():
    from electrified_cloud import Storm
    s=Storm(93)
    sets=[]
    for i in range(300):
        s.step()
        if i%50!=49:continue
        r=s.density()
        s.illuminate(r)
        mask=r>.001
        target=s.sun[mask].get()
        s.call('sparse',r,s.sun,s.p,np.int32(1))
        sets.append(np.column_stack((s.sun[mask].get(),target)))
    x,y=np.vstack(sets).astype(float).T
    features=np.maximum(0,1-x[:,None]/2**(np.arange(12)*.75-3))
    w=np.linalg.lstsq(np.column_stack((np.ones_like(x),features)),y,rcond=None)[0]
    np.savetxt(FILE,w)

def benchmark():
    from electrified_cloud import Storm
    s=Storm(41)
    for i in range(300):s.step()
    r=s.density()
    exact=s.illuminate
    attach(s)
    fast=s.illuminate
    images=[]
    baseline=lambda r:s.call("sparse",r,s.sun,s.p,np.int32(2))
    for mode in (exact,fast,baseline):
        s.illuminate=mode
        images.append(s.render(1280,720,0))
        for _ in range(10):mode(r)
        def measure(fn,count):
            times=[]
            for _ in range(5):
                a,b=cp.cuda.Event(),cp.cuda.Event()
                a.record()
                for j in range(count):fn()
                b.record()
                b.synchronize()
                times.append(cp.cuda.get_elapsed_time(a,b)/count)
            return np.median(times)
        print('shade & render ms',measure(lambda:mode(r),100),measure(lambda:s.render(1280,720,0),10))
    for image in images[1:]:
        err=np.abs(images[0].astype(float)-image)
        print('mean, p99, max',err.mean(),np.percentile(err,99),err.max())

if __name__=='__main__':
    train()
    benchmark()
