from check_history import simulation,profile,np,cp,timed,pool_front,births
import argparse


def make(unified):
    s=simulation('full')
    s.set_sounding(*profile(112))
    s.init_history(s.sounding)
    s.edge=.95
    if unified:s.integrate_water()
    return s


def native(out):
    from scipy.ndimage import label
    from cupyx.scipy.ndimage import map_coordinates
    from check_cape import track
    s=make(True)
    rows=[]
    for i in range(1,493):
        s.step()
        if i%4==0:s.discharge()
        if i==300:prev=s.v[:,10,:,1].get()
        if i<312:continue
        if i==312:
            w=s.v[:,10,:,1].get()
            loc=[]
            births(prev,w,pool_front(s)[1],loc)
            assert loc
            ids,_=label(w>.18)
            z,x=np.rint(loc[0]).astype(int)
            assert ids[z,x]>0
            zx=np.argwhere(ids==ids[z,x])
            points=cp.asarray([[z,10,x] for z,x in zx],cp.float32)
            s.forcing=s.supply=0.
        else:points=track(s,points)
        a=[map_coordinates(f,points.T,order=1,mode='nearest') for f in
           (s.parcels[...,2],s.q[...,2]+s.ice[...,0],s.parcels[...,3])]
        for k,r in enumerate(cp.column_stack((points,*a)).get()):rows.append([i,k,*r])
    np.savetxt(out,rows,delimiter=',',header='step,id,z,y,x,B,condensate,dm')
    print('native',len(points),np.max(rows,0))


def benchmark(out):
    sims=[make(False),make(True)]
    rows=[]
    for i in range(1,451):
        times=[np.nan]*4
        for k in (i%2,1-i%2):
            s=sims[k]
            times[2*k]=timed(s.step)
            if i%4==0:s.discharge()
            if i%5==0:times[2*k+1]=timed(lambda:s.render(1280,720,-.22+(i-1)*.0008))
        rows.append([i,*times])
    np.savetxt(out,rows,delimiter=',',header='step,old_ms,old_render,unified_ms,unified_render')
    print('median',np.nanmedian(np.array(rows)[100:],0))


def budget(out):
    s=make(True)
    scale=float(s.scale)
    s.ledger=cp.empty((2,*s.q.shape),cp.float32)
    def total(a):return float(a.sum(dtype=cp.float64))
    def inventory():
        frozen=total(s.ice[...,:2])*scale
        vapor=total(s.q[...,1])*scale
        water=vapor+frozen+(total(s.rain)+total(s.q[...,2])+total(s.runoff))*scale
        heat=1004*(total(s.parcels[...,0].astype(cp.float64)*s.env[None,:,None,2])+2490*vapor-333*frozen)
        return water,heat
    start=last=np.asarray(inventory())
    dispatch=s.call
    def observe(name,*args,**kwargs):
        if name=='divergence' and s.after_adjustment is None:
            s.after_adjustment=np.asarray(inventory())
        dispatch(name,*args,**kwargs)
    s.call=observe
    rows=[]
    prev=None
    for i in range(1,451):
        s.after_adjustment=None
        s.step()
        if i%4==0:s.discharge()
        a,b=s.ledger
        errors=cp.abs(a[...,:2]).max((0,1,2)).get()
        assert errors[0]<1e-7 and errors[1]<.1,errors
        if i%12==0:
            w=s.v[:,10,:,1].get()
            locations=[]
            if prev is not None:births(prev,w,pool_front(s)[1],locations)
            if locations:print('front',i,locations)
            prev=w
        if i%15==0:
            assert float(abs(s.q[...,2]-s.bins.sum(-1)).max())<2e-6
            assert s.q[...,1:3].min()>=0 and s.bins.min()>=0
            assert cp.array_equal(s.q[...,1]*scale,s.parcels[...,1])
        feed=total(b[...,0])+total(s.source)*scale
        end=np.asarray(inventory())
        rain_feed=total(s.source)*scale
        heat=total(b[...,1])+1004*2490*feed
        external=np.array([feed-total(b[...,2]),heat-1004*2490*total(b[...,2])])
        late=end-s.after_adjustment-rain_feed*np.array([1,1004*2490])
        early=end-last-external-late
        last=end
        rows.append([i,*errors,total(cp.maximum(a[...,2],0)),total(cp.maximum(-a[...,2],0)),
                     feed,heat,total(b[...,2]),*early,*late,*end])
    np.savetxt(out,rows,delimiter=',',header='step,max_dwater,max_dheat,condense,evaporate,feed,feed_heat,fade,early_water,early_heat,late_water,late_heat,inventory_incl_runoff,enthalpy')
    a=np.array(rows)
    print('initial',start,'final',a[-1,-2:],'max',a[:,1:3].max(0),'sum',a[:,3:-2].sum(0))


if __name__=='__main__':
    ap=argparse.ArgumentParser()
    ap.add_argument('--out',required=True)
    ap.add_argument('--budget',action='store_true')
    ap.add_argument('--native',action='store_true')
    args=ap.parse_args()
    (native if args.native else budget if args.budget else benchmark)(args.out)
