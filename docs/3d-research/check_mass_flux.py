"""Density-weighted transport, neural projection and paired cost regression."""
from check_unified import make,timed,cp,np


def verify():
    s=make(True,conservative=True,anelastic=True)
    assert (cp.diff(s.weights)<0).all() and s.weights[0]==1
    s.q.fill(0)
    s.q[30:40,50:60,60:70,1]=1
    s.bins[...,0]=s.q[...,1]
    before=s.weighted(s.q[...,1])
    unweighted=float(s.q[...,1].sum())
    s.v[...,1]=.55
    for _ in range(12):s.advect_scalars()
    for a in (s.q[...,1],s.bins[...,0]):
        np.testing.assert_allclose(s.weighted(a),before,rtol=2e-6)
        assert float(a.sum())>unweighted
    print("pulse",before,s.weighted(s.q[...,1]),unweighted,float(s.q[...,1].sum()))
    # Check a velocity varying as 1/rho at vertical faces.
    s.v[:,:-1,:,1]=2/(s.weights[:-1]+s.weights[1:])[None,:,None]
    s.call("mass_faces",s.v,np.int32(0))
    s.call("divergence",s.v,s.rhs)
    assert abs(s.rhs[:,1:-1,:]).max()<2e-6
    s.v.fill(0)
    s.v[32:64,30:60,40:80,1]=.25
    s.call("mass_faces",s.v,np.int32(0))
    s.call("divergence",s.v,s.rhs)
    initial=float(cp.linalg.norm(s.rhs))
    s.pressure()
    s.call("project",s.v,s.p)
    s.call("divergence",s.v,s.rhs)
    final=float(cp.linalg.norm(s.rhs))
    print("mass divergence",initial,final)
    assert final < initial*.5


def paired(out):
    sims=[make(True,conservative=True,ground_charge=True,inflow_rh=.88,padding=16,
               anelastic=mode) for mode in (False,True)]
    rows=[]
    for i in range(1,241):
        times=[0.,0.]
        for k in (i%2,1-i%2):times[k]=timed(sims[k].step)
        rows.append([i,*times])
    np.savetxt(out,rows,delimiter=',',header="step,uniform_ms,stratified_ms")
    print("medians",np.median(rows[80:],axis=0))


if __name__=="__main__":
    import sys
    verify()
    if len(sys.argv)>1:paired(sys.argv[1])
