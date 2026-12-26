"""Mixed phase, nondimensional space charge, field-driven intracloud channels."""
from storm_cloud import Cloud,SHAPE,F,cp,np
from scipy.fft import dstn,idstn

class Storm(Cloud):
    def __init__(self,seed=41,efficiency=1.,droplets=False,cs=0.,sublimation=False,convection=False,amr=False,two_way=False,composite=False,cold_pool=False,cape=False,lapse=6.6,surface_rh=.78,history=False,edge=0.,unified=False,conservative=False,padding=0,inflow_rh=None,ground_charge=False,anelastic=False,rain_mode="full",lightning_mode="full"):
        if cs<0 or not np.isfinite(cs) or (cs and not droplets):
            raise ValueError("cs requires a finite nonnegative coefficient and droplet bins")
        self.cs,self.sublimation=cs,sublimation
        if inflow_rh is not None and (not conservative or not 0<=inflow_rh<=1):
            raise ValueError("inflow requires conservative transport and RH in [0,1]")
        super().__init__(seed,True,padding,inflow_rh is not None)
        if not 0<=edge<=1:raise ValueError("edge must be in [0,1]")
        self.anelastic=anelastic
        self.lost=np.uint64(0)
        self.weights=cp.ones(self.shape[1],F)
        self.base_code=self.module.code
        if anelastic and (not conservative or (two_way and not composite)):
            raise ValueError("anelastic requires conservative transport and composite pressure for two-way AMR")
        self.conservative=conservative
        if conservative:unified=True
        self.edge=edge
        if unified:history=droplets=cold_pool=True
        if cape or history:
            from sounding import profile
            self.set_sounding(*profile(self.shape[1],lapse,surface_rh))
            if history:self.init_history(self.sounding)
        if droplets:self.bins,self.next_bins=cp.zeros_like(self.q),cp.zeros_like(self.q)
        self.ground_charge=ground_charge
        self.wet=self.wet_tmp=self.ground=np.uint64(0)
        if ground_charge:
            if not cold_pool:raise ValueError("ground charge needs precipitation")
            self.wet,self.wet_tmp=[cp.zeros(self.shape+(2,),F) for _ in range(2)]
            self.ground=cp.zeros((self.shape[0],self.shape[2],2),F)
        self.cold_pool=cold_pool
        self.rain=np.uint64(0)
        self.cooling=self.supply=1.
        if cold_pool:
            self.rain,self.rain_tmp,self.cold,self.cold_tmp,self.source=[cp.zeros(self.shape,F) for _ in range(5)]
            self.runoff=cp.zeros((self.shape[0],self.shape[2]),F)
        self.composite=composite
        self.amr=amr or two_way or composite
        self.coarse=None
        self.audit=False
        self.flux_sync=True
        self.two_way=two_way
        self.poisson=None
        self.fine_iterations=24
        self.buffers=[None,None]
        self.ice=cp.zeros_like(self.q)
        if convection:
            self.reserve=cp.ones((self.shape[0],self.shape[2]),F)
        self.tmpice=cp.zeros_like(self.ice)
        self.q[...,1]=.43*cp.exp(-.024*cp.arange(112)[None,:,None])
        self.efficiency=efficiency
        self.rng=np.random.default_rng(seed)
        if unified:self.integrate_water()
        if self.through:self.set_inflow(inflow_rh)
        self.set_weather_modes(rain_mode,lightning_mode)

    def set_weather_modes(self,rain="full",lightning="full"):
        from weather_surrogate import select
        if rain=="neural" and not self.unified:
            raise ValueError("neural rain requires unified thermodynamics")
        self.rain_net,self.charge_net=select("rain",rain),select("lightning",lightning)


    def set_inflow(self,rh=None):
        """None restores the ambient sounding while keeping the through-flow."""
        from sounding import mixing
        if not self.through:raise ValueError("closed domain")
        T,ambient,p=self.sounding[:,1:4].T
        if rh is not None and not 0<=rh<=1:raise ValueError("invalid RH")
        humidity=ambient if rh is None else ambient+(rh-ambient)*np.exp(-self.sounding[:,0]/1500.)
        self.inlet=cp.asarray(mixing(T,p,humidity)/self.scale,dtype=F)

    def integrate_water(self,preserve=False):
        self.unified=True
        self.scale=F(self.env[0,1].item())
        if self.scale<=0:raise ValueError("surface mixing ratio must be positive")
        if preserve:self.parcels[...,1]=self.q[...,1]*self.scale
        else:self.q[...,1]=self.parcels[...,1]/self.scale

    @property
    def thermal(self):
        return self.parcels if self.unified else np.uint64(0)

    def set_sounding(self,data,info):
        if data.shape!=(self.shape[1],6) or not np.isfinite(data).all():raise ValueError("invalid grid profile")
        self.sounding,self.parcel=data,info
        if self.anelastic:
            from sounding import mixing
            T,rh,p=data[:,1:4].T
            density=p/(287.05*T*(1+mixing(T,p,rh)/.622))
            if not np.all(density>0):raise ValueError("invalid dry density")
            values=(density/density[0]).astype(F)
            self.weights=cp.asarray(values)
            table=",".join(f"{v:.9e}f" for v in values)
            code=("#define ANELASTIC 1\n__constant__ float dry_rho[]={"+table+"};\n"
                  "__device__ float rho0(int y){return dry_rho[y<0?0:y>111?111:y];}\n")
            self.module=cp.RawModule(code=code+self.base_code)
        if not isinstance(self.origin,cp.ndarray):self.origin,self.next_origin=cp.zeros(self.shape,F),cp.zeros(self.shape,F)
        self.profile=cp.asarray(np.column_stack((data[:,1]-273.15,data[:,5])),dtype=F)

    def init_history(self,data):
        from sounding import mixing
        T,rh,p=data[:,1:4].T
        exner=(p/100000.)**(287.05/1004.)
        self.env=cp.asarray(np.column_stack((T/exner,mixing(T,p,rh),exner,p)),dtype=F)
        self.parcels=cp.zeros_like(self.q)
        self.parcels[...,:2]=self.env[None,:,None,:2]
        self.updated=cp.empty_like(self.q)

    def enable_momentum(self,viscosity=1.,load=1.,damping=.984):
        if not self.cold_pool or not self.cs:raise ValueError("momentum requires precipitation and strain mixing")
        self.include_rain=True
        self.viscosity,self.load_factor,self.damping=viscosity,load,damping

    def step(self,latent=1.2,wind=.34):
        self.wind=F(wind)
        if self.through and not 0<=wind<=.65:raise ValueError("through-flow wind must be in [0,.65]")
        if isinstance(self.reserve,cp.ndarray):
            self.call('recharge',self.reserve,self.v,n=self.reserve.size)
        self.stress=np.uint64(0)
        if self.cs:
            self.call('strain_k',self.v,self.rhs,F(self.cs))
            if self.viscosity:
                self.stress=self.tmp
                self.call('vertical_stress',self.v,self.rhs,self.stress,F(self.viscosity))
            if self.anelastic:
                self.call('mix_theta',self.rhs,self.parcels,self.updated,self.env)
                self.parcels,self.updated=self.updated,self.parcels
            self.call('entrain',self.rhs,self.q,self.bins,self.ice,self.Q,self.next_bins,self.tmpice)
            self.q,self.Q=self.Q,self.q
            self.bins,self.next_bins=self.next_bins,self.bins
            self.ice,self.tmpice=self.tmpice,self.ice
        if isinstance(self.reserve,cp.ndarray):self.loading=self.ice
        self.rain_load=self.rain if getattr(self,"include_rain",False) else np.uint64(0)
        super().step(latent,wind)
        if self.sublimation:
            self.call('sublimate',self.q,self.ice,F(latent),self.profile,self.thermal,self.env)
        self.call('mixed',self.v,self.q,self.ice,self.tmpice,F(self.efficiency),self.bins,self.rain,self.profile,self.thermal,self.env,self.wet,self.lost,self.charge_net)
        self.ice,self.tmpice=self.tmpice,self.ice
        for axis in range(3):
            self.call('transport',self.v,self.ice,self.tmpice,np.int32(axis))
            self.ice,self.tmpice=self.tmpice,self.ice

        if self.cold_pool:self.precipitation(latent)
        if self.amr:self.refine(latent)
        if self.unified:self.call("mirror_vapor",self.q,self.parcels,self.scale)

    def precipitation(self,latent):
        for axis in range(3):
            for _ in range(2):
                self.call('rain_flux',self.v,self.rain,self.rain_tmp,np.int32(axis),self.runoff,self.wet,self.wet_tmp,self.ground)
                self.wet,self.wet_tmp=self.wet_tmp,self.wet
                self.rain,self.rain_tmp=self.rain_tmp,self.rain
        self.call('rain_exchange',self.q,self.v,self.rain,self.cold,self.cold_tmp,
                  F(latent),F(self.cooling),F(self.supply),self.source,self.origin,self.parcels,self.env,np.int32(self.unified),self.rain_net)
        self.cold,self.cold_tmp=self.cold_tmp,self.cold

    def refine(self,latent):
        # Two alternating workspaces keep old child states alive during advection.
        index=self.time%2
        if self.buffers[index] is None:
            self.buffers[index]=[cp.empty_like(self.q),cp.empty(self.shape,cp.int32)]
        buf=self.buffers[index]
        base,mask=buf[:2]
        self.call('tag_edge',self.q,self.ice,base,mask)
        ids=cp.flatnonzero(mask).astype(cp.int32)
        mask.fill(-1)
        n=max(1,ids.size)
        if len(buf)==2 or buf[2].shape[0]<n:
            capacity=((n+65535)//65536)*65536
            buf[2:]=[cp.empty((capacity,8,4),F),cp.empty((capacity,8,4),F),
                     cp.empty(8*capacity,F)]
        fine,motion,ratios=buf[2][:n],buf[3][:n],buf[4][:8*n]
        first=self.mesh is None
        slots,old,prev=(mask,fine,base) if first else self.mesh
        if ids.size:
            self.call('refine',ids,np.int32(ids.size),mask,fine,slots,old,base,prev,
                      self.v,np.int32(first),F(latent),motion if first else self.motion,motion,self.thermal,self.env,n=8*ids.size)
            if self.composite:self.solve_mesh(ids,mask,motion,base,fine)
            elif self.two_way:self.couple(ids,mask,motion)
            self.call('detail',ids,np.int32(ids.size),fine,base,ratios,n=8*ids.size)
        self.motion=motion
        self.detail=mask,ratios
        self.mesh=mask,fine,base
        self.active=ids.size

    def solve_mesh(self,ids,mask,motion,base,fine):
        n=8*ids.size
        if self.poisson is None or self.poisson.shape[1]<n:
            self.poisson=cp.empty((3,((n+524287)//524288)*524288),F)
        if self.coarse is None:self.coarse=cp.empty((3,)+self.shape,F)
        rhs,p,tmp=self.poisson[:,:n]
        div,c,scratch=self.coarse
        args=(ids,np.int32(ids.size),mask)
        if self.anelastic:
            self.call("mass_faces",self.v,np.int32(0))
            self.call("mass_children",ids,motion,np.int32(n),np.int32(0),n=n)
        self.call('divergence',self.v,div)
        self.call('fine_rhs',*args,motion,rhs,n=n)
        c.fill(0)
        p.fill(0)
        for _ in range(self.fine_iterations):
            self.call('composite_parent',mask,c,p,div,scratch)
            self.call('composite_child',*args,c,p,rhs,div,tmp,np.int32(0),n=n)
            c,scratch=scratch,c
            p,tmp=tmp,p
        if self.audit:
            self.call('composite_child',*args,c,p,rhs,div,tmp,np.int32(1),n=n)
            self.residual=tmp
            self.initial=rhs.reshape(-1,8)+div.ravel()[ids,None]
        self.call('composite_delta',mask,c,p,motion,self.V)
        if self.flux_sync:
            if self.audit:before=self.q[...,:3].copy()
            self.call('reflux',mask,base,fine,motion,c,p,self.v,self.V,self.q,self.bins)
            if self.audit:self.exchange=self.q[...,:3]-before
            self.call('sync_scalars',mask,base,fine,self.q)
        self.call('composite_project',*args,c,p,motion,n=n)
        self.call('synchronize_faces',*args[:2],self.V,motion,self.v,n=n)
        self.call('update_open',mask,self.v,self.V)
        if self.anelastic:
            self.call("mass_faces",self.v,np.int32(1))
            self.call("mass_children",ids,motion,np.int32(n),np.int32(1),n=n)

    def couple(self,ids,mask,motion):
        n=8*ids.size
        if self.poisson is None or self.poisson.shape[1]<n:
            self.poisson=cp.empty((3,((n+524287)//524288)*524288),F)
        rhs,p,tmp=self.poisson[:,:n]
        args=(ids,np.int32(ids.size),mask)
        self.call('fine_rhs',*args,motion,rhs,n=n)
        p.fill(0)
        for _ in range(self.fine_iterations):
            self.call('fine_pressure',*args,rhs,p,tmp,n=n)
            p,tmp=tmp,p
        # V is idle until the next evolve pass.
        self.V.fill(0)
        self.call('fine_project',*args,p,motion,self.V,n=n)
        self.call('synchronize_faces',*args[:2],self.V,motion,self.v,n=n)

    def density(self):
        m=self.q[...,2]+.76*self.ice[...,0]+.025*self.ice[...,1]
        return cp.maximum(m-.009,0)*1.85*(1+.24*cp.tanh(self.q[...,3]))

    def optics(self):
        if not isinstance(self.bins,cp.ndarray):return self.density()
        rho=cp.empty_like(self.p)
        self.call('optical',self.q,self.bins,self.ice,rho,self.thermal,self.env)
        return rho

    def field(self):
        charge=self.ice[...,2]+self.ice[...,3]
        if self.ground_charge:charge+=self.wet[...,0]+self.wet[...,1]
        a=charge.reshape(self.shape[0]//4,4,28,4,self.shape[2]//4,4).mean(axis=(1,3,5)).get()
        lam=sum((2-2*np.cos(np.pi*np.arange(1,n+1)/(n+1))).reshape([-1 if j==i else 1 for j in range(3)]) for i,n in enumerate(a.shape))
        phi=idstn(dstn(a,type=1)*16/lam,type=1)
        E=np.linalg.norm(np.gradient(phi,4),axis=0)
        return phi,E

    def discharge(self,threshold=.034):
        phi,E=self.field()
        cloudy=self.density().reshape(self.shape[0]//4,4,28,4,self.shape[2]//4,4).mean(axis=(1,3,5)).get()>.018
        E[~cloudy]=0
        if E.max()<threshold:return None
        origin=np.array(np.unravel_index(E.argmax(),E.shape))
        offsets=np.array(list(np.ndindex(3,3,3)))-1
        offsets=offsets[np.any(offsets,axis=1)]
        edges=[]
        for sign in [-1,1]:
            tips=[origin]
            while tips and len(edges)<90:
                p=tips.pop()
                v=p+offsets
                v=v[np.all((v>=0)&(v<phi.shape),1)]
                slope=sign*(phi[tuple(v.T)]-phi[tuple(p)])/np.linalg.norm(v-p,axis=1)
                ok=(slope>.025*threshold)&cloudy[tuple(v.T)]
                if not ok.any(): continue
                weights=slope[ok]**3
                k=1+int(ok.sum()>1 and self.rng.random()<.25)
                for j in self.rng.choice(len(weights),k,replace=False,p=weights/weights.sum()):
                    end=v[ok][j]
                    if any(np.array_equal(end,b) for a,b in edges):continue
                    edges.append((p,end))
                    tips.append(end)
        if not edges:return None
        segments=np.array(edges)*4+1.5
        # Balanced local depletion: remove equal amounts of opposite charge.
        from scipy.ndimage import distance_transform_edt
        mask=np.ones(phi.shape,bool)
        mask[tuple(np.array(edges).reshape(-1,3).T)]=False
        dist=cp.asarray(distance_transform_edt(mask)*4,dtype=F)
        dist=dist.repeat(4,0).repeat(4,1).repeat(4,2)
        weight=cp.exp(-.5*(dist/17)**2)
        totals=(self.ice[...,2:]*weight[...,None]).sum((0,1,2),dtype=cp.float64)
        if self.ground_charge:totals+=(self.wet*weight[...,None]).sum((0,1,2),dtype=cp.float64)
        amount=.9*min(abs(float(totals[0])),abs(float(totals[1])))
        if amount<=1e-6:return None
        depletion=1-weight[...,None]*(amount/cp.abs(totals))
        self.ice[...,2:] *= depletion
        if self.ground_charge:self.wet*=depletion
        from scipy.ndimage import gaussian_filter
        near=gaussian_filter(dist.get(),1.6)
        self.flash[:]=cp.asarray(4*np.exp(-near/7)+.32*np.exp(-near/21))
        print('flash',self.time,len(edges),E.max(),amount,origin,flush=True)
        return segments,amount


def render(out,frames=360,seed=41,threshold=.034,neural=False,pressure="j20",classic=False,droplets=False,cs=0.,sublimation=False,convection=False,amr=False,two_way=False,composite=False,cold_pool=False,cape=False,lapse=6.6,surface_rh=.78,history=False,edge=0.,unified=False,conservative=False,padding=0,inflow_rh=None,cut_at=None,follow=False,ground_charge=False,anelastic=False,momentum=False,rain_mode="full",lightning_mode="full"):
    import subprocess
    from scipy.io import wavfile
    from lightning_thunder import pressure_sources,thunder
    s=Storm(seed,droplets=droplets,cs=cs,sublimation=sublimation,convection=convection,amr=amr,two_way=two_way,composite=composite,cold_pool=cold_pool,cape=cape,lapse=lapse,surface_rh=surface_rh,history=history,edge=edge,unified=unified,conservative=conservative,padding=padding,inflow_rh=inflow_rh,ground_charge=ground_charge,anelastic=anelastic,rain_mode=rain_mode,lightning_mode=lightning_mode)
    s.momentum=momentum
    if momentum and not follow:s.enable_momentum()
    if unified or conservative:history=droplets=True
    s.sculpt=not classic
    if pressure!="j20":
        from pressure_network import configure
        configure(s,pressure)
    if neural:
        from cloud_network import attach
        attach(s)
    out.parent.mkdir(exist_ok=True,parents=True)
    if cape or history:
        print(s.parcel)
        np.savetxt(out.with_suffix('.profile.csv'),s.sounding,delimiter=',',header='height_m,T_K,rh,p_Pa,parcel_K,B_ms2')
    video=out.with_suffix('.silent.mp4')
    ff=subprocess.Popen(['ffmpeg','-loglevel','error','-y','-f','rawvideo','-pix_fmt','rgb24',
        '-s','1280x720','-r','30','-i','-','-c:v','libx264','-crf','16','-pix_fmt','yuv420p',str(video)],stdin=subprocess.PIPE)
    if follow:
        from cloud_window import FrontExperiment
        if cut_at is not None:raise ValueError("follow uses automatic cutoff")
        experiment=FrontExperiment(s,True)
    events=[]
    log=[]
    size_log=[]
    age=100
    for i in range(frames):
        if i==cut_at:
            s.forcing=s.supply=0.
            if s.through:s.set_inflow()
        s.step()
        if i%4==3:
            event=s.discharge(threshold)
            if event is not None:
                age=0
                if follow:
                    dz,dx=experiment.window.offset
                    event=(event[0]+[dz,0,dx],event[1])
                events.append((i,*event))
            if droplets:
                sizes=s.bins.sum((0,1,2),dtype=cp.float64).get()
                area=sizes@(1/np.array([3.,7.,13.,22.]))
                size_log.append([s.time,*sizes,sizes.sum()/max(area,1e-20)])
            log.append([s.time,s.field()[1].max(),float(s.q[...,2].sum()),*s.ice.sum((0,1,2),dtype=cp.float64).get()])
        power=[1.,.16,.035][age] if age<3 else 0.
        if follow:
            experiment.update(s)
            s.view=experiment.camera-experiment.window.offset
        ff.stdin.write(s.render(1280,720,-.22+i*.0008,power).tobytes())
        age+=1
    # Keep moving the camera during the acoustic tail, holding the last state.
    for j in range(210):
        power=[1.,.16,.035][age] if age<3 else 0.
        ff.stdin.write(s.render(1280,720,-.22+(frames+j)*.0008,power).tobytes())
        age+=1
    ff.stdin.close()
    if follow:experiment.save(out)
    if ff.wait():raise RuntimeError('video')
    np.savetxt(out.with_suffix('.csv'),log,delimiter=',',header='step,E_after,liquid,ice,graupel,positive,negative')
    if droplets:
        np.savetxt(out.with_suffix('.sizes.csv'),size_log,delimiter=',',header='step,r3,r7,r13,r22,effective_radius_um')
    segments=[];times=[];energy=[]
    for i,edges,amount in events:
        segments.extend((edges[...,::-1]-[80+padding,0,48+padding])*18)
        times.extend([i/30]*len(edges))
        energy.extend([1700*amount/len(edges)]*len(edges))
    audio=np.zeros(((frames+210)*1600,2))
    if segments:
        y=thunder(segments,times,energy,listener=(0,2,-900),scatter=1.5,decay=3.,
                  pressures=pressure_sources(True)[:1],atmosphere=dict(transition=100.,rh=70.,temp=20.))
        n=min(len(y),len(audio))
        audio[:n]=y[:n]*.8/max(abs(y).max(),1e-10)
        audio[-24000:]*=np.linspace(1,0,24000)[:,None]
    wavfile.write(out.with_suffix('.wav'),48000,np.int16(32767*audio))
    subprocess.run(['ffmpeg','-loglevel','error','-y','-i',str(video),'-i',str(out.with_suffix('.wav')),
        '-c:v','copy','-c:a','aac','-b:a','192k','-movflags','+faststart',str(out)],check=True)

if __name__=='__main__':
    import argparse
    from pathlib import Path
    ap=argparse.ArgumentParser()
    ap.add_argument('--out',type=Path,default=Path('preview/storm.mp4'))
    ap.add_argument('--frames',type=int,default=360)
    ap.add_argument('--threshold',type=float,default=.034)
    ap.add_argument('--seed',type=int,default=41)
    ap.add_argument('--neural',action='store_true')
    ap.add_argument('--pressure',choices=['j20','j10','n4','n2','c4'],default='j20')
    ap.add_argument('--classic',action='store_true')
    ap.add_argument("--droplets",action="store_true")
    ap.add_argument("--cs",type=float,default=0.,help="Smagorinsky scalar mixing coefficient, requires --droplets")
    ap.add_argument("--sublimation",action="store_true")
    ap.add_argument("--convection",action="store_true")
    ap.add_argument("--amr",action="store_true")
    ap.add_argument("--two-way",action="store_true",help="enable AMR with projected velocity feedback")
    ap.add_argument("--composite",action="store_true",help="coupled AMR pressure and scalar flux corrections")
    ap.add_argument("--cold-pool",action="store_true")
    ap.add_argument("--cape",action="store_true")
    ap.add_argument("--lapse",type=float,default=6.6)
    ap.add_argument("--surface-rh",type=float,default=.78)
    ap.add_argument("--history",action="store_true",help="advect thermodynamic histories (implies --cape)")
    ap.add_argument("--edge",type=float,default=0.,help="thin filament suppression, 0 to 1")
    ap.add_argument("--unified",action="store_true",help="shared saturation adjustment for history, cloud bins and rain")
    ap.add_argument("--conservative",action="store_true",help="finite-volume thermodynamic transport (implies --unified)")
    ap.add_argument("--padding",type=int,default=0)
    ap.add_argument("--inflow-rh",type=float,help="open x faces with prescribed surface RH")
    ap.add_argument("--cut-at",type=int,help="stop surface forcing and restore ambient inlet after N updates")
    ap.add_argument("--follow",action="store_true")
    ap.add_argument("--ground-charge",action="store_true")
    ap.add_argument("--anelastic",action="store_true")
    ap.add_argument("--momentum",action="store_true")
    ap.add_argument("--rain-mode",choices=("full","neural"),default="full",help="saturation pressure for rain evaporation")
    ap.add_argument("--lightning-mode",choices=("full","neural"),default="full",help="temperature response of collision charging")
    render(**vars(ap.parse_args()))
