"""Matched-window SGS sensitivity; all probes are in grid coordinates."""
import argparse
from pathlib import Path
from cupyx.scipy.ndimage import map_coordinates
from check_unified import make,cp,np,timed
from cloud_window import FrontExperiment


def run(out,path,factor,anelastic=True):
    s=make(True,conservative=True,ground_charge=True,inflow_rh=.88,padding=40,anelastic=anelastic)
    e=FrontExperiment(s,True)
    schedule=np.loadtxt(path,delimiter=',',ndmin=2)
    trigger=int(schedule[0,0])
    if factor!=1:
        def replay(s,points,audit):
            shift=schedule[s.time-trigger,1:3].astype(int)-e.window.offset
            for axis,d in zip((0,2),shift):
                if d:e.window.translate(s,axis,int(d),False)
            e.window.offset+=shift
            return shift
        e.window.follow=replay
    call=s.call
    metrics=[]
    times=[]
    def sample(f):
        return map_coordinates(f,e.points.T,order=1,mode="nearest")
    def observe(name,*args,**kw):
        call(name,*args,**kw)
        if name=="entrain":
            probes["water"]=sample(s.Q[...,1])-sample(s.q[...,1])
            probes["liquid"]=sample(s.Q[...,2])-sample(s.q[...,2])
            probes["theta"]=sample(s.parcels[...,0])-sample(s.updated[...,0])
        if name=="evolve":probes["free"]=sample(s.V[...,1])
        if name=="project":probes["corrected"]=sample(s.v[...,1]/face[None,:,None])
    face=.5*(s.weights+cp.concatenate((s.weights[1:],s.weights[-1:])))
    for i in range(1,int(schedule[-1,0])+1):
        diagnostic=e.trigger is not None and i%4==0 and anelastic
        if diagnostic:
            probes={}
            coords=e.points.copy()
            before=sample(s.v[...,1])
            s.call=observe
        elapsed=timed(s.step)
        s.call=call
        if diagnostic:
            zero=cp.zeros_like(before)
            post=sample(s.v[...,1])
            columns=[before,probes["free"],probes["corrected"],post,
                     probes.get("water",zero)*s.scale,probes.get("liquid",zero)*s.scale,
                     probes.get("theta",zero),sample(s.parcels[...,2]),sample(s.parcels[...,3]),
                     sample(s.q[...,2]+s.ice[...,0]+s.ice[...,1])]
            a=cp.column_stack(columns).get()
            for k in np.flatnonzero(e.active):metrics.append([i,k,*a[k]])
        if i%4==0:s.discharge()
        track=timed(lambda:e.update(s))
        if i==e.trigger:
            assert i==trigger
            s.cs*=np.sqrt(factor)
        times.append([i,elapsed,track,int(diagnostic)])
    e.save(out)
    np.savetxt(out,times,delimiter=',',header="step,sim_ms,track_ms,diagnostic")
    np.savetxt(out.with_suffix(".probe.csv"),metrics,delimiter=',',
               header="step,id,w0,w_forced,w_pressure,w_end,mix_vapor,mix_liquid,mix_theta,B,dm,load")
    print("cloud",s.weighted(s.q[...,2]+s.ice[...,0]),"tracked",e.active.sum())


if __name__=="__main__":
    ap=argparse.ArgumentParser()
    ap.add_argument("out",type=Path)
    ap.add_argument("path",type=Path)
    ap.add_argument("--factor",type=float,default=1.)
    args=ap.parse_args()
    if args.factor<0:ap.error("factor must be nonnegative")
    run(args.out,args.path,args.factor)
