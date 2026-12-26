from check_history import simulation,profile,np,cp,timed,pool_front,births
import argparse


def make(unified,**domain):
    s=simulation('full',**domain)
    s.set_sounding(*profile(112))
    s.init_history(s.sounding)
    s.edge=.95
    if unified:s.integrate_water()
    if s.through:s.set_inflow(domain['inflow_rh'])
    return s


def native(out,fv=False,switch=False,earliest=1,duration=180,**domain):
    from scipy.ndimage import label
    from cupyx.scipy.ndimage import map_coordinates
    from check_cape import track
    s=make(True,**domain)
    s.conservative=fv and not switch
    rows=[]
    prev=None
    trigger=None
    for i in range(1,451+duration):
        s.step()
        if i%4==0:s.discharge()
        if trigger is None:
            if i%12:continue
            w=s.v[:,10,:,1].get()
            loc=[]
            if prev is not None:births(prev,w,pool_front(s)[1],loc)
            prev=w
            if not loc or i<earliest:
                if i>=450:raise RuntimeError('no new cold-front updraft')
                continue
            trigger=i
            if switch:assert i==312
            ids,_=label(w>.18)
            regions=[np.argwhere(ids==j) for j in range(1,ids.max()+1)]
            zx=min(regions,key=lambda r:np.linalg.norm(r.mean(0)-loc[0]))
            points=cp.asarray([[z,10,x] for z,x in zx],cp.float32)
            active=np.ones(len(points),bool)
            print('trigger',i,loc[0],len(points))
            s.forcing=s.supply=0.
            if s.through:s.set_inflow()
            if switch:s.conservative=True
        else:points=track(s,points)
        a=[map_coordinates(f,points.T,order=1,mode='nearest') for f in
           (s.parcels[...,2],s.q[...,2]+s.ice[...,0],s.parcels[...,3])]
        samples=cp.column_stack((points,*a)).get()
        active&=((samples[:,:3]>=0)&(samples[:,:3]<=np.array(s.shape)-1)).all(1)
        for k in np.flatnonzero(active):rows.append([i,k,*samples[k]])
        if not active.any():break
        if i==trigger+duration:break
    np.savetxt(out,rows,delimiter=',',header='step,id,z,y,x,B,condensate,dm')
    print('native',len(points),np.max(rows,0))


def benchmark(out,fv=False,**domain):
    sims=[make(fv),make(True,**domain)]
    if domain:sims[0].conservative=fv
    sims[1].conservative=fv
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


def budget(out,fv=False,follow=False,steps=450,momentum=False,**domain):
    s=make(True,**domain)
    s.conservative=fv
    s.momentum=momentum
    s.work=cp.empty_like(s.p)
    if not fv:
        # Same reference as the flux integral. Interpolate departure theta
        # anomalies on the two bracketing layers before changing pressure.
        legacy=cp.RawKernel(s.module.code+"""
extern "C" __global__ void legacy_work(float4* v,float4* parcels,float4* env,float* work){
 GRID
 float a=x-v[i].x,d=fminf(Y-1.001f,fmaxf(0,y-v[i].y)),e=z-v[i].z;
 int k=int(d);
 float A=tri(parcels,a,k,e).x-300.f;
 float B=tri(parcels,a,k+1,e).x-300.f;
 work[i]=1004.f*mix(A*(env[y].z-env[k].z),B*(env[y].z-env[k+1].z),d-k);
}
""","legacy_work")
    scale=float(s.scale)
    s.ledger=cp.empty((2,*s.q.shape),cp.float32)
    total=s.weighted
    s.lost=cp.empty_like(s.p)
    def inventory():
        frozen=total(s.ice[...,:2])*scale
        vapor=total(s.q[...,1])*scale
        water=vapor+frozen+(total(s.rain)+total(s.q[...,2])+float(s.runoff.sum(dtype=cp.float64)))*scale
        heat=1004*(total(s.parcels[...,0].astype(cp.float64)*s.env[None,:,None,2])+2490*vapor-333*frozen)
        return water,heat
    if follow:
        from cloud_window import FrontExperiment
        experiment=FrontExperiment(s,True)
    start=last=np.asarray(inventory())
    dispatch=s.call
    def observe(name,*args,**kwargs):
        if not fv and name=='evolve':
            legacy(((s.p.size+255)//256,),(256,),(s.v,s.parcels,s.env,s.work))
        if name=='divergence' and s.after_adjustment is None:
            s.after_adjustment=np.asarray(inventory())
        # Read the actual donor state before each split or unsplit update.
        if s.through and name=="fv_step":
            _,field,_,_,dt,env,_,inlet,liquid=args
            u=s.v[:,:,-1,0].astype(cp.float64)*dt
            if liquid:flux[1]+=total(u*field[:,:,-1].sum(-1))*scale
            else:
                vin=total(u*inlet)*scale
                vout=total(u*field[:,:,-1,1])*scale
                flux[0]+=vin
                flux[1]+=vout
                flux[2]+=1004*(total(u*env[:,0]*env[:,2])+2490*vin)
                flux[3]+=1004*(total(u*(field[:,:,-1,2]+300)*env[:,2])+2490*vout)
        if s.through and name in ("transport","rain_flux") and args[3]==0:
            u=s.v[:,:,-1,0]
            if name=="transport":flux[4]+=total(u*s.ice[:,:,-1,:2].sum(-1))*scale
            else:flux[5]+=.5*total(u*s.rain[:,:,-1])*scale
        dispatch(name,*args,**kwargs)
    s.call=observe
    if momentum:
        from check_momentum import VerticalBudget
        from pathlib import Path
        vertical=VerticalBudget(s)
    rows=[]
    prev=None
    for i in range(1,steps+1):
        flux=np.zeros(6)
        s.after_adjustment=None
        probe=momentum and experiment.trigger is not None
        if probe:vertical.begin(experiment.points)
        s.step()
        if probe:vertical.end(experiment.points,experiment.active)
        if i%4==0:s.discharge()
        a,b=s.ledger
        errors=cp.abs(a[...,:2]).max((0,1,2)).get()
        assert errors[0]<1e-7 and errors[1]<.1,errors
        if i%12==0 and not follow:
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
        external=np.array([feed-total(b[...,2]),heat-1004*2490*(total(b[...,2])-total(a[...,3]))])
        late=end-s.after_adjustment-rain_feed*np.array([1,1004*2490])
        early=end-last-external-late
        early-=np.array([flux[0]-flux[1],flux[2]-flux[3]])
        late+=np.array([flux[4]+flux[5],-1004*333*flux[4]])
        top=total(s.lost)*scale
        late+=np.array([top,-1004*333*top])
        window=np.zeros(4)
        if follow:
            experiment.update(s,audit=True)
            window=experiment.window.exchange.copy()
            if window.any():
                after=np.asarray(inventory())
                late+=after-end-(window[::2]-window[1::2])
                end=after
        last=end
        relax=total(b[...,3])
        work=total(s.work)
        rows.append([i,*errors,total(cp.maximum(a[...,2],0)),total(cp.maximum(-a[...,2],0)),
                     feed,heat,total(b[...,2]),total(a[...,3]),*early,*late,relax,work,early[1]-relax-work,*flux,*window,top,*end])
    np.savetxt(out,rows,delimiter=',',header='step,max_dwater,max_dheat,condense,evaporate,feed,feed_heat,fade,liquid_fade,early_water,early_heat,late_water,late_heat,relax,work,heat_residual,in_vapor,out_vapor_liquid,in_heat,out_heat,out_ice,out_rain,window_in_water,window_out_water,window_in_heat,window_out_heat,top_ice,inventory_incl_runoff,enthalpy')
    a=np.array(rows)
    if momentum and vertical.rows:
        vertical.save(Path(out).with_suffix('.forces.csv'))
        experiment.save(Path(out))
    print('weight',s.shape[0]*s.shape[2]*float(s.weights.sum(dtype=cp.float64)))
    print('initial',start,'final',a[-1,-2:],'max',a[:,1:3].max(0),'sum',a[:,3:-2].sum(0))


if __name__=='__main__':
    ap=argparse.ArgumentParser()
    ap.add_argument('--out',required=True)
    ap.add_argument('--budget',action='store_true')
    ap.add_argument('--native',action='store_true')
    ap.add_argument('--fv',action='store_true')
    ap.add_argument('--switch',action='store_true',help="switch transport only at the original gust front")
    ap.add_argument('--earliest',type=int,default=1)
    ap.add_argument("--padding",type=int,default=0)
    ap.add_argument("--inflow-rh",type=float)
    ap.add_argument("--duration",type=int,default=180)
    ap.add_argument("--follow",action="store_true")
    ap.add_argument("--steps",type=int,default=450)
    ap.add_argument("--anelastic",action="store_true")
    ap.add_argument("--momentum",action="store_true")
    args=ap.parse_args()
    if args.momentum and not args.follow:ap.error("momentum audit requires --follow")
    domain={}
    if args.padding or args.inflow_rh is not None:
        if not args.fv or args.switch:ap.error("use --fv without --switch for domain comparisons")
        domain=dict(padding=args.padding,inflow_rh=args.inflow_rh,conservative=True)
    if args.anelastic:
        if not args.budget or not args.fv:ap.error("anelastic audit requires --budget --fv")
        domain.update(anelastic=True,conservative=True)
    if args.follow:
        if not args.budget or args.inflow_rh is None:ap.error("follow requires --budget --fv --inflow-rh")
        budget(args.out,True,follow=True,momentum=args.momentum,steps=args.steps,ground_charge=True,**domain)
    elif args.native:native(args.out,args.fv,args.switch,args.earliest,args.duration,**domain)
    elif args.budget:budget(args.out,args.fv,steps=args.steps,**domain)
    else:benchmark(args.out,args.fv,**domain)
