"""Paired configuration, sequential GPU runs to avoid resident memory pressure."""
from pathlib import Path
import argparse
from check_unified import make,timed,cp,np
from cloud_window import FrontExperiment,CloudWindow


def smoke():
    s=make(True,conservative=True,ground_charge=True,inflow_rh=.88,padding=4)
    s.step()
    s.forcing=s.supply=0.
    # Warm surface, still air. Both signs must reach ground in rain.
    s.v.fill(0)
    s.ice.fill(0)
    s.ice[32,0,33]=cp.asarray([.1,.2,.04,-.08])
    for _ in range(5):
        s.call('mixed',s.v,s.q,s.ice,s.tmpice,np.float32(0),s.bins,s.rain,s.profile,s.thermal,s.env,s.wet,s.lost,s.charge_net)
        s.ice,s.tmpice=s.tmpice,s.ice
        s.precipitation(1.2)
    deposited=s.ground[32,33].get()
    assert deposited[0]>.035 and deposited[1]<-.07
    np.testing.assert_allclose(deposited+s.wet[32,0,33].get()+s.ice[32,0,33,2:].get(),[.04,-.08],atol=1e-6)
    w=CloudWindow(s)
    q=s.q[20,33,24].copy()
    w.translate(s,0,-4,True)
    w.translate(s,2,4,True)
    assert cp.array_equal(q,s.q[24,33,20])
    assert cp.array_equal(s.ground[36,29],cp.asarray(deposited))
    print("deposited",deposited,"shift",w.exchange,flush=True)


def run(out,moving):
    s=make(True,conservative=True,ground_charge=True,inflow_rh=.88,padding=40)
    e=FrontExperiment(s,moving)
    rows=[]
    for i in range(1,733):
        sim=timed(s.step)
        flash=False
        if not i%4:flash=s.discharge() is not None
        old=e.window.offset.copy()
        follow=timed(lambda:e.update(s))
        shift=np.any(e.window.offset!=old)
        rows.append([i,sim,follow,int(shift),int(flash)])
    e.save(out)
    np.savetxt(out,rows,delimiter=",",header="step,sim_ms,track_ms,moved,flash")
    print("ground",s.ground.sum((0,1),dtype=cp.float64).get()+e.window.deposited)
    print("cloud",float((s.q[...,2]+s.ice[...,0]).sum(dtype=cp.float64)))


if __name__=="__main__":
    ap=argparse.ArgumentParser()
    ap.add_argument("--out",type=Path)
    ap.add_argument("--follow",action="store_true")
    args=ap.parse_args()
    if args.out:run(args.out,args.follow)
    else:smoke()
