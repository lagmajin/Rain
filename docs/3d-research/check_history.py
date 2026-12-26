"""Reproduce the original gust front with passive histories before branching."""
from check_cape import cp,np,profile,simulation,track,timed,pool_front,births
from pathlib import Path
import argparse


def branch(out,unified=False):
    s=simulation('full')
    data,info=profile(112)
    s.init_history(data)
    points=cp.asarray([[z,10,x] for z in range(59,64) for x in range(118,123)],cp.float32)
    rows=[]
    audit=[]
    from cupyx.scipy.ndimage import map_coordinates
    from scipy.ndimage import label
    for step in range(1,625):
        s.step()
        if step%4==0:s.discharge()
        if step==432:prev=s.v[:,10,:,1].get()
        if step<444:continue
        if step==444:
            loc=[]
            births(prev,s.v[:,10,:,1].get(),pool_front(s)[1],loc)
            assert any(abs(z-61)<1 and abs(x-120)<1 for z,x in loc),loc
            ids,_=label(s.v[:,10,:,1].get()>.18)
            inside=ids[59:64,118:123].ravel()==ids[61,120]
            print("initial footprint",inside.reshape(5,5),ids[61,120])
            s.forcing=s.supply=0.
            if unified:
                prior=float(s.q[...,1].sum(dtype=cp.float64))
                s.integrate_water(preserve=True)
                print("vapor handoff",prior,float(s.q[...,1].sum(dtype=cp.float64)))
            s.set_sounding(data,info)
            s.origin[:]=cp.clip((15-cp.arange(112)[None,:,None])/5,0,1)
        else:points=track(s,points)
        B=map_coordinates(s.parcels[...,2],points.T,order=1,mode='nearest')
        cloud=map_coordinates(s.q[...,2]+s.ice[...,0],points.T,order=1,mode='nearest')
        dm=map_coordinates(s.parcels[...,3],points.T,order=1,mode='nearest')
        for j,item in enumerate(cp.column_stack((points,B,cloud,dm)).get()):
            audit.append([step,j,int(inside[j]),*item])
        rows.append([step,*points[:,1].get()])
    np.savetxt(out.with_suffix('.tracks.csv'),audit,delimiter=',',header='step,id,inside,z,y,x,B,condensate,dm')
    np.savetxt(out,rows,delimiter=',',header='step,'+','.join('y%d'%i for i in range(25)))
    y=np.array(rows)[:,1:]
    print('branch',y.mean(1).max(),y.max(),y[-1].mean(),(y.max(0)>20).sum())


def bench(out):
    a,b=simulation('full'),simulation('full')
    for s in (a,b):s.set_sounding(*profile(112))
    b.init_history(b.sounding)
    b.edge=.95
    rows=[]
    for step in range(1,451):
        times=[np.nan]*4
        for k in (step%2,1-step%2):
            s=(a,b)[k]
            times[2*k]=timed(s.step)
            if step%4==0:s.discharge()
            if step%5==0:times[2*k+1]=timed(lambda:s.render(1280,720,-.22+(step-1)*.0008))
        metrics=[np.nan]*4
        if step%30==0:
            assert cp.isfinite(b.parcels).all() and b.parcels[...,1].min()>=0
            rho=b.optics()
            fields=[]
            for edge in (0,.95):
                target=cp.empty_like(b.p)
                b.call('interface_density',rho,b.noise,target,np.float32(step),b.mesh[0],b.motion,np.float32(edge))
                fields.append(target[:,12:64,:])
            thin=(fields[0]>.002)&(fields[0]<.08)
            dense=fields[0]>.4
            metrics=[float(f[m].sum()) for m in (thin,dense) for f in fields]
        rows.append([step,*times,*metrics])
    np.savetxt(out,rows,delimiter=',',header='step,ref_ms,ref_render,new_ms,new_render,thin_off,thin_on,dense_off,dense_on')
    a=np.array(rows)[100:]
    print('timing',np.nanmedian(a[:,1:5],0),'optical',np.nansum(a[:,5:],0))


if __name__=='__main__':
    ap=argparse.ArgumentParser()
    ap.add_argument('--out',type=Path,required=True)
    ap.add_argument('--branch',action='store_true')
    ap.add_argument('--unified',action='store_true')
    args=ap.parse_args()
    if args.branch:branch(args.out,args.unified)
    else:bench(args.out)
