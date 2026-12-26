"""Run on a CUDA GPU, no video output."""
from storm_cloud import Cloud,cp,np,atmosphere

assert cp.isfinite(atmosphere(720)).all()
for heat in [0,1.2]:
    c=Cloud(41)
    for i in range(350):
        c.step(heat,.34)
        if i in (99,199,349):
            before=float(cp.linalg.norm(c.rhs))
            c.call('divergence',c.v,c.rhs)
            after=float(cp.linalg.norm(c.rhs))
            profile=c.q[...,2].sum(axis=(0,2)).get()
            layers=np.flatnonzero(profile>1)
            print(heat,i+1,layers[[0,-1]],profile.sum(),after/before)
            assert after<before and layers[0]>0 and layers[-1]<110
            assert cp.isfinite(c.q).all() and c.q[...,1:3].min()>=0
    if heat:
        a=c.render(640,360,0)
        b=c.render(640,360,np.pi/2)
        assert np.mean(abs(a.astype(float)-b))>1
