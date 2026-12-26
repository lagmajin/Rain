"""Paired one-way/two-way AMR test. Timing excludes diagnostics and discharge."""
from check_amr import setup,timed,check,cp,np,SHAPE
import argparse


def rms(a):
    return float(cp.sqrt(cp.mean(a*a,dtype=cp.float64)))


def diagnostics(s):
    check(s)
    slots,_,_=s.mesh
    ids=cp.flatnonzero(slots>=0).astype(cp.int32)
    n=8*s.active
    if not n:return [0.]*5
    rhs,_,after=s.poisson[:,:n]
    s.call('fine_rhs',ids,np.int32(s.active),slots,s.motion,after,n=n)
    # Reconstruct divergence of the projected increment including its coarse part.
    coarse=cp.empty(SHAPE,cp.float32)
    s.call('divergence',s.V,coarse)
    after.reshape(-1,8)[:]+=coarse.ravel()[ids,None]
    before,post=rms(rhs),rms(after)
    assert post<=before+1e-6,(before,post)
    for bit,col in [(1,2),(2,0),(4,3)]:
        avg=s.motion[:,[k for k in range(8) if k&bit],col].mean(1)
        assert float(abs(avg).max())<1e-6
    s.call('divergence',s.v,coarse)
    # Discrete vertical component of the feedback curl (forward differences).
    vx,vz=s.V[...,0],s.V[...,2]
    curl=(vx[1:,:,:-1]-vx[:-1,:,:-1])-(vz[:-1,:,1:]-vz[:-1,:,:-1])
    return before,post,rms(s.V[...,:3]),rms(coarse),rms(curl)


def run(out,iterations):
    a,b=setup(True),setup(True)
    b.two_way=True
    b.fine_iterations=iterations
    rows=[]
    for step in range(1,361):
        samples={}
        for mode in (step%2,1-step%2):
            s=(a,b)[mode]
            physics=timed(s.step)
            if step%4==0:s.discharge()
            render=timed(lambda:s.render(1280,720,-.22+(step-1)*.0008)) if step%5==0 else np.nan
            samples[mode]=[physics,render]
        diag=[np.nan]*7
        if step%20==0:
            diag=list(diagnostics(b))
            div=cp.empty_like(a.p)
            a.call('divergence',a.v,div)
            x,y=a.density()>.03,b.density()>.03
            diag.extend([rms(div),float((x&y).sum()/cp.maximum(1,(x|y).sum()))])
            print(step,np.round(diag,7))
        rows.append([step,*samples[0],*samples[1],a.active,b.active,*diag])
    np.savetxt(out,rows,delimiter=',',header='step,one_ms,render_ms,two_ms,two_render_ms,one_cells,two_cells,increment_div_before,increment_div_after,feedback_rms,two_div,curl_y,one_div,cloud_iou')
    print('median',np.nanmedian(np.array(rows)[100:],0))


if __name__=='__main__':
    ap=argparse.ArgumentParser()
    ap.add_argument('--out',default='coupled-timings.csv')
    ap.add_argument('--iterations',type=int,default=24)
    args=ap.parse_args()
    run(args.out,args.iterations)
