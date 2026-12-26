"""Compare independent weather switches on identical states and synchronized steps."""
from check_unified import make,cp,np,timed
from storm_cloud import F
from pathlib import Path
import sys


def compare(path):
    s=make(True,conservative=True,ground_charge=True,anelastic=True,inflow_rh=.88,padding=16)
    # A mixed-phase column spanning the entire sounding. Compare one operator
    # at a time, restoring all mutated arrays before the timed section.
    def reset():
        s.q.fill(0)
        s.q[...,1]=.16
        s.q[...,2]=.2
        s.bins.fill(.05)
        s.ice.fill(0)
        s.ice[...,0]=.17
        s.ice[...,1]=.08
        s.rain.fill(.03)
        s.wet.fill(0)
        s.parcels[...,:2]=s.env[None,:,None,:2]
    def rain():
        s.call('rain_exchange',s.q,s.v,s.rain,s.cold,s.cold_tmp,F(1.2),F(1),F(0),
               s.source,np.uint64(0),s.parcels,s.env,np.int32(1),s.rain_net)
    def charge():
        s.call('mixed',s.v,s.q,s.ice,s.tmpice,F(1),s.bins,s.rain,s.profile,
               s.thermal,s.env,s.wet,s.lost,s.charge_net)
    for fn in (rain,charge):
        samples=[]
        for i in range(42):
            row=[0.,0.]
            for k in (i%2,1-i%2):
                mode='neural' if k else 'full'
                s.set_weather_modes(mode if fn==rain else 'full',mode if fn==charge else 'full')
                reset()
                row[k]=timed(fn)
                if i==0:
                    value=.03-s.rain if fn==rain else s.tmpice[...,2]+s.wet[...,0]
                    if not k:ref=value.copy()
                    else:
                        err=float(cp.linalg.norm(value-ref)/cp.linalg.norm(ref))
                        print(fn.__name__,'relative L2',err)
                        assert err<.01
            samples.append(row)
        print(fn.__name__,'kernel ms',np.median(samples[2:],axis=0))
    del s
    import gc
    gc.collect()
    cp.get_default_memory_pool().free_all_blocks()
    # Alternate configurations over successive updates of a single storm.
    s=make(True,conservative=True,ground_charge=True,anelastic=True,inflow_rh=.88,padding=16)
    rows=[]
    for i in range(240):
        cycle=(0,1,2,3,3,2,1,0)[i%8]
        if cycle&1:s.enable_momentum()
        else:s.include_rain=False;s.viscosity=0.
        mode='neural' if cycle&2 else 'full'
        s.set_weather_modes(mode,mode)
        rows.append((i,cycle,timed(s.step)))
    data=np.asarray(rows)
    np.savetxt(path,data,delimiter=',',header='index,configuration,step_ms')
    print('step medians',[float(np.median(data[(data[:,0]>=80)&(data[:,1]==k),2])) for k in range(4)])


if __name__=='__main__':compare(Path(sys.argv[1]))
