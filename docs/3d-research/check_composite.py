"""Compare local projection, composite projection, and composite + scalar sync."""
import argparse
from check_amr import setup,check,timed,np,cp
from check_coupling import rms


def diagnostics(s):
    check(s)
    assert float(s.q[...,1:3].min())>=-1e-7
    assert float(abs(s.bins.sum(-1)-s.q[...,2]).max())<2e-6
    # Sum changes after float32 rounding, using float64 for the audit.
    total=s.exchange.sum((0,1,2),dtype=cp.float64).get()
    moved=abs(s.exchange).sum((0,1,2),dtype=cp.float64).get()
    error=abs(total)/np.maximum(moved,1e-12)
    assert np.all(abs(total)<1e-5+1e-4*moved),(total,moved)
    before,after=rms(s.initial),rms(s.residual)
    assert after<before
    return [before,after,*error,*moved]


def run(out):
    sims=[setup(True) for _ in range(3)]
    sims[0].two_way=True
    sims[1].composite=sims[2].composite=True
    sims[1].flux_sync=False
    rows=[]
    for step in range(1,361):
        sample=step%20==0
        data={}
        for j in range(3):
            mode=(step+j)%3
            s=sims[mode]
            s.audit=sample and mode==2
            ms=timed(s.step)
            if step%4==0:s.discharge()
            render=timed(lambda:s.render(1280,720,-.22+(step-1)*.0008)) if step%5==0 else np.nan
            metrics=[np.nan]*3
            if sample:
                v=s.v
                # Zero normal flow outside the outermost cells.
                div=v[...,:3].sum(-1)
                for axis in range(3):
                    div.swapaxes(axis,0)[1:]-=v[...,2-axis].swapaxes(axis,0)[:-1]
                metrics=[rms(div),float(s.q[...,2].sum()),int((s.density()>.03).sum())]
            data[mode]=[np.nan if sample else ms,render,*metrics]
        diag=diagnostics(sims[2]) if sample else [np.nan]*8
        rows.append([step,*data[0],*data[1],*data[2],*diag])
    names=[m+'_'+k for m in ('local','pressure','full') for k in ('ms','render','div','liquid','cells')]
    np.savetxt(out,rows,delimiter=',',header='step,'+','.join(names)+',fine_before,fine_after,T_err,v_err,l_err,T_abs,v_abs,l_abs')
    a=np.array(rows)[100:]
    print('median',np.nanmedian(a,0),'last',a[-1],'max error',np.nanmax(a[:,18:21],0))


if __name__=='__main__':
    ap=argparse.ArgumentParser()
    ap.add_argument('--out',default='composite-timings.csv')
    run(ap.parse_args().out)
