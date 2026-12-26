"""Cold-pool sensitivity at matched grid locations, in dimensionless grid units."""
import argparse
from scipy.ndimage import maximum_filter,label
from check_amr import timed,np,cp
from electrified_cloud import Storm
from pressure_network import configure


def simulation(mode,**kwargs):
    s=Storm(droplets=True,cs=.23,sublimation=True,convection=True,
            composite=True,cold_pool=mode!='base',**kwargs)
    configure(s,'n4')
    s.sculpt=True
    s.cooling=float(mode!='no_cooling')
    s.supply=float(mode!='no_supply')
    return s


def pool_front(s):
    cold=s.cold[:,:6].mean(1).get()
    temp=s.q[:,:6,:,0].mean(1).get()
    pool=(cold>.02)&(temp<-.01)
    return pool,maximum_filter(pool,15)&~pool


def births(prev,w,front,locations=None):
    # Require a separate region, away from strong ascent 12 updates ago.
    ids,n=label(w>.18)
    count=0
    for i in range(1,n+1):
        region=ids==i
        if region.sum()<6 or not (front&region).any():continue
        if not (region&maximum_filter(prev>.18,5)).any():
            count+=1
            if locations is not None:locations.append(np.argwhere(region).mean(0))
    return count


def budget():
    s=simulation('full')
    s.rain[:,0:6,:]=.01
    s.v[...,0]=.24
    s.supply=0
    def total():
        return sum(float(x.sum(dtype=cp.float64)) for x in (s.rain,s.q[...,1],s.runoff))
    initial=total()
    temp=s.q[...,0].copy()
    vapor=s.q[...,1].copy()
    s.precipitation(1.2)
    assert abs(total()-initial)<1e-6*initial
    assert abs(s.q[...,0]-temp+1.2*(s.q[...,1]-vapor)).max()<1e-6
    assert s.runoff.sum()>0 and s.cold.max()>0
    print('exchange error',total()-initial)


def run(out):
    budget()
    modes=['full','no_cooling','no_supply','base']
    sims=[simulation(m) for m in modes]
    rows=[]
    previous=None
    for step in range(1,451):
        times=[0]*8
        for j in range(4):
            k=(step+j)%4
            s=sims[k]
            times[2*k]=timed(s.step)
            if step%4==0:s.discharge()
            times[2*k+1]=timed(lambda:s.render(1280,720,-.22+(step-1)*.0008)) if step%5==0 else np.nan
        diag=[np.nan]*23
        if step%12==0 or step==450:
            a=sims[0]
            pool,front=pool_front(a)
            diag=[pool.sum(),front.sum(),float(a.runoff.sum())]
            winds=[s.v[:,10,:,1].get() for s in sims]
            for k,s in enumerate(sims):
                assert cp.isfinite(s.v).all()
                if s.cold_pool:assert s.rain.min()>=0
                v=s.v[:,:6].mean(1).get()
                div=np.gradient(v[...,0],axis=1)+np.gradient(v[...,2],axis=0)
                w=winds[k]
                diag.extend([int(((w>.18)&front).sum()),births(previous[k],w,front) if previous and step%12==0 else 0,
                             div[pool].mean() if pool.any() else np.nan,
                             float(s.q[...,2].sum()),int((s.density()>.03).sum())])
            previous=winds
        rows.append([step,*times,*diag])
    names=[m+'_'+k for m in modes for k in ['ms','render']]
    fields=[m+'_'+k for m in modes for k in ['up','new','outflow','liquid','cells']]
    np.savetxt(out,rows,delimiter=',',header=','.join(['step',*names,'pool','front','drain',*fields]))
    a=np.array(rows)
    print('ms',np.nanmedian(a[100:,1:9],0))
    b=a[a[:,9]>0]
    print('front samples',len(b),'means',b.mean(0)[9:],'births',b[:,13::5].sum(0),'last',a[-1,9:])


if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('--out',default='pool-timings.csv')
    run(parser.parse_args().out)
