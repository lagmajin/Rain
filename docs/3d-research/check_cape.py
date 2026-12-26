"""Compare parcel trajectories after cutting surface forcing at step 444."""
import argparse
from check_pool import simulation,pool_front,births,np,cp,timed
from sounding import profile
from cupyx.scipy.ndimage import map_coordinates


def track(s,points):
    coords=points.T
    def sample(a):
        return map_coordinates(a,coords,order=1,mode='nearest')
    u=cp.stack([sample(s.v[...,d]) for d in (2,1,0)],axis=1)
    return points+u


def run(path):
    data,info=profile(112)
    assert profile(112,3)[1]['cape']==0
    assert info['lcl']<info['lfc']<info['el'] and info['cin']<0
    assert np.all(np.diff(data[:,3])<0)
    sims=[simulation('full'),simulation('full')]
    sims[1].set_sounding(data,info)
    prev=[None,None]
    markers=[{},{}]
    rows=[]
    origin=cp.asarray([[z,10,x] for z in range(59,64) for x in range(118,123)],cp.float32)
    for step in range(1,625):
        row=[step]
        stats={}
        for k in (step%2,1-step%2):
            s=sims[k]
            if step==445:
                s.forcing=s.supply=0.
            ms=timed(s.step)
            if step%4==0:s.discharge()
            render=timed(lambda:s.render(1280,720,-.22+(step-1)*.0008)) if step<=444 and step%5==0 else np.nan
            if step%12==0 and step<=444:
                pool,front=pool_front(s)
                w=s.v[:,10,:,1].get()
                locations=[]
                if prev[k] is not None:births(prev[k],w,front,locations)
                prev[k]=w
                for z,x in locations:
                    print('front',k,step,z,x)
                    markers[k][(step,z,x)]=origin+cp.asarray([z-61,0,x-120],cp.float32)
            if step==444:markers[k]['reference']=origin.copy()
            if step>=444:
                for key,p in markers[k].items():
                    if step>444:markers[k][key]=track(s,p)
            elif markers[k]:
                for key,p in markers[k].items():
                    if step>key[0]:markers[k][key]=track(s,p)
            vals=[np.nan]*3
            if step>=444:
                p=markers[k]['reference']
                vals=[float(p[:,1].mean()),float(p[:,1].max()),float(s.q[...,2].sum())]
            stats[k]=[ms,render,*vals]
            if step%60==0:
                assert cp.isfinite(s.v).all()
                if k:assert s.origin.min()>=0 and s.origin.max()<=1.00001
        rows.append([step,*stats[0],*stats[1]])
    np.savetxt(path,rows,delimiter=',',header='step,old_ms,old_render,old_height,old_max,old_liquid,cape_ms,cape_render,cape_height,cape_max,cape_liquid')
    a=np.array(rows)
    print('timing',np.nanmedian(a[100:444][:,[1,2,6,7]],0))
    print('peak',a[443:][:,[3,4,8,9]].max(0))
    for k,group in enumerate(markers):
        for key,p in group.items():print(k,key,p.mean(0),p[:,1].max())


if __name__=='__main__':
    ap=argparse.ArgumentParser()
    ap.add_argument('--out',default='cape-test.csv')
    run(ap.parse_args().out)
