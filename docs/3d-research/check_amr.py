"""Paired timing and coarse/fine consistency for the thermal cloud preview."""
from electrified_cloud import Storm,cp,np,SHAPE
from pressure_network import configure
import argparse
from time import perf_counter


def setup(amr):
    s=Storm(droplets=True,cs=.23,sublimation=True,convection=True,amr=amr)
    configure(s,'n4')
    s.sculpt=True
    return s


def timed(fn):
    cp.cuda.Stream.null.synchronize()
    start=perf_counter()
    fn()
    cp.cuda.Stream.null.synchronize()
    return 1000*(perf_counter()-start)


def check(s):
    slots,fine,base=s.mesh
    ids=cp.flatnonzero(slots>=0)
    assert ids.size==s.active
    if not ids.size:return
    assert cp.isfinite(fine).all() and fine[:,:,:2].min()>=0
    assert cp.isfinite(s.motion).all() and cp.isfinite(s.detail[1]).all()
    mean=fine[slots.ravel()[ids]].mean(1)
    err=float(abs(mean-base.reshape(-1,4)[ids]).max())
    assert err<2e-6,err
    return err


def run(out):
    sims=[setup(False),setup(True)]
    rows=[]
    for step in range(1,361):
        row=[step]
        results={}
        for mode in (step%2,1-step%2):
            s=sims[mode]
            physics=timed(s.step)
            if step%4==0:s.discharge()
            render=timed(lambda:s.render(1280,720,-.22+(step-1)*.0008)) if step%5==0 else np.nan
            results[mode]=[physics,render]
        if step%60==0:
            print(step,check(sims[1]))
            for attr in ('v','q','ice','bins'):
                assert cp.array_equal(getattr(sims[0],attr),getattr(sims[1],attr))
        rows.append(row+results[0]+results[1]+[sims[1].active])
    np.savetxt(out,rows,delimiter=',',header='step,base_ms,render_ms,amr_ms,amr_render_ms,refined')
    a=np.array(rows)[100:]
    print('median',np.nanmedian(a,0),'mean',np.nanmean(a,0),'peak',a[:,-1].max(),np.prod(SHAPE))


if __name__=='__main__':
    ap=argparse.ArgumentParser()
    ap.add_argument('--out',default='amr.csv')
    run(ap.parse_args().out)
