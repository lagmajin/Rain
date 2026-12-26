"""Integer translation of a storm grid after the stationary heat source is off."""
import numpy as np
import cupy as cp


class CloudWindow:
    def __init__(self,s,interval=8):
        if not s.through or not s.unified or interval<1:
            raise ValueError("requires an open conservative domain and positive interval")
        self.interval=interval
        self.offset=np.zeros(2,dtype=int)  # world z,x of local zero
        self.size=np.array(s.shape)[::2]
        self.center=(self.size-1)/2
        self.exchange=np.zeros(4)
        self.deposited=np.zeros(2)

    def follow(self,s,points=None,audit=False):
        """Focus on a tracked plume, falling back to the condensate centroid."""
        self.exchange.fill(0)
        if s.time%self.interval:return np.zeros(2,int)
        if s.forcing or s.supply:raise ValueError("turn off fixed surface sources before moving")
        mass=(s.q[...,2]+s.ice[...,0]).sum(1).get()
        if points is not None and len(points):
            focus=np.median(points[:,::2],axis=0)
            z,x=np.ogrid[:mass.shape[0],:mass.shape[1]]
            mass*=np.exp(-((z-focus[0])**2+(x-focus[1])**2)/(2*20**2))
        elif mass.sum()>0:focus=self.center
        else:return np.zeros(2,int)
        if mass.sum()>0:
            cloud=np.array([mass.sum(1)@np.arange(len(mass)),mass.sum(0)@np.arange(mass.shape[1])])/mass.sum()
            focus=.65*focus+.35*cloud if points is not None and len(points) else cloud
        shift=4*np.clip(np.trunc((focus-self.center)/8),-1,1).astype(int)
        for axis,d in zip((0,2),shift):
            if d:self.translate(s,axis,int(d),audit)
        self.offset+=shift
        return shift

    def translate(self,s,axis,d,audit):
        # Sequential strips: the intermediate corner cancels in the net inventory.
        # Incoming and outgoing totals describe submoves, not disjoint world areas.
        removed=slice(0,d) if d>0 else slice(d,None)
        added=slice(-d,None) if d>0 else slice(0,-d)
        def strip(a,sl):
            return a[sl] if not axis else a[:,:,sl]
        total=s.weighted
        plane=0 if not axis else 1
        if audit:
            frozen=total(strip(s.ice,removed)[...,:2])*s.scale
            vapor=total(strip(s.q,removed)[...,1])*s.scale
            water=frozen+vapor+s.scale*(total(strip(s.q,removed)[...,2])+total(strip(s.rain,removed))+float(s.runoff.take(cp.arange(s.runoff.shape[plane])[removed],axis=plane).sum(dtype=cp.float64)))
            theta=strip(s.parcels,removed)[...,0].astype(cp.float64)
            heat=1004*(total(theta*s.env[None,:,None,2])+2490*vapor-333*frozen)
            count=theta.size//s.shape[1]
            humid=count*total(s.env[:,1])
            ambient=1004*(count*total(s.env[:,0].astype(cp.float64)*s.env[:,2])+2490*humid)
            self.exchange+=[humid,water,ambient,heat]
        if s.ground_charge:
            old=s.ground[removed] if not axis else s.ground[:,removed]
            self.deposited+=old.sum((0,1),dtype=cp.float64).get()
        def move(a,value=0):
            a[:]=cp.roll(a,-d,axis=axis)
            if value is not None:strip(a,added)[:]=value
        for a in (s.q,s.bins,s.v,s.p,s.ice,s.rain,s.cold,s.origin,s.parcels,s.flash):move(a)
        if s.ground_charge:move(s.wet)
        move(s.noise,None)
        if s.mesh:
            # Sparse child indices stay valid; only their parent lookup moves.
            move(s.mesh[0],-1)
            move(s.mesh[2])
        for a,val in ((s.runoff,0),(s.reserve,1),(s.ground,0)):
            if isinstance(a,cp.ndarray):
                a[:]=cp.roll(a,-d,axis=plane)
                if plane:a[:,added]=val
                else:a[added]=val
        strip(s.parcels,added)[...,:2]=s.env[None,:,None,:2]
        strip(s.q,added)[...,1]=s.env[None,:,None,1]/s.scale
        background=s.wind*(.2+.012*cp.arange(s.shape[1],dtype=cp.float32))
        strip(s.v,added)[...,0]=background[None,:,None]
        s.v[:,:,-1,0]=background
        s.v[0,:,:,2]=0
        s.v[-1,:,:,2]=0

class FrontExperiment:
    """Track the first new region at a cold pool edge, with optional translation."""
    def __init__(self,s,moving,earliest=1):
        self.window=CloudWindow(s)
        self.prev=self.points=self.trigger=None
        self.moving=moving
        self.earliest=earliest
        self.rows=[]
        self.camera=np.zeros(2)
        self.log=[]

    def update(self,s,audit=False):
        from check_pool import births,pool_front
        from check_cape import track
        from cupyx.scipy.ndimage import map_coordinates
        from scipy.ndimage import label
        i=s.time
        if self.trigger is None:
            if i%12:return
            w=s.v[:,10,:,1].get()
            loc=[]
            if self.prev is not None:births(self.prev,w,pool_front(s)[1],loc)
            self.prev=w
            if not loc or i<self.earliest:return
            ids,n=label(w>.18)
            zx=min((np.argwhere(ids==k) for k in range(1,n+1)),key=lambda a:np.linalg.norm(a.mean(0)-loc[0]))
            self.points=cp.asarray([[z,10,x] for z,x in zx],cp.float32)
            self.active=np.ones(len(zx),bool)
            self.trigger=i
            s.forcing=s.supply=0.
            s.set_inflow()
            if getattr(s,"momentum",False):s.enable_momentum()
            print("front",i,loc[0],len(zx),flush=True)
        else:self.points=track(s,self.points)
        pts=self.points.get()
        self.active&=((pts>=0)&(pts<=np.array(s.shape)-1)).all(1)
        if self.moving:
            shift=self.window.follow(s,pts[self.active],audit)
            self.points-=cp.asarray([shift[0],0,shift[1]],cp.float32)
        fields=[map_coordinates(f,self.points.T,order=1,mode="nearest") for f in
                (s.parcels[...,2],s.q[...,2]+s.ice[...,0],s.parcels[...,3])]
        samples=cp.column_stack((self.points,*fields)).get()
        self.active&=((samples[:,:3]>=0)&(samples[:,:3]<=np.array(s.shape)-1)).all(1)
        for k in np.flatnonzero(self.active):self.rows.append([i,k,*samples[k]])
        self.camera+=.05*(self.window.offset-self.camera)
        self.log.append([i,*self.window.offset,*self.camera,*self.window.exchange])

    def save(self,path):
        np.savetxt(path.with_suffix('.front.csv'),self.rows,delimiter=',',header='step,id,z,y,x,B,condensate,dm')
        np.savetxt(path.with_suffix('.window.csv'),self.log,delimiter=',',header='step,z,x,view_z,view_x,in_water,out_water,in_heat,out_heat')
