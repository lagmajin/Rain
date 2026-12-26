"""Transport-only tests with closed boundaries and no sources."""
from check_unified import make,cp,np

s=make(True)
s.conservative=True
s.work=cp.empty_like(s.p)
rng=cp.random.RandomState(19)
# A compact pulse straddles multiple axes and bin radii.
s.q[...,1]=0
s.q[40:50,45:55,76:86,1]=1
s.bins[40:50,45:55,76:86]=cp.array([.02,.04,.08,.16],dtype=cp.float32)
s.parcels[...,0]=300+5*s.q[...,1]


def totals():
    return np.array([float(a.sum(dtype=cp.float64)) for a in
                     [s.q[...,1],*(s.bins[...,k] for k in range(4)),s.parcels[...,0]-300]])


def heat():
    return 1004*float(((s.parcels[...,0]-300).astype(cp.float64)*s.env[None,:,None,2]).sum())


before=totals()
s.advect_scalars()
np.testing.assert_equal(before,totals())
s.v[...,1]=1.4
h=heat()
s.advect_scalars()
np.testing.assert_allclose(float(s.work.sum(dtype=cp.float64)),heat()-h,rtol=.001)
assert s.substeps>=2
for _ in range(5):
    s.v[:]=rng.uniform(-.8,.8,size=s.v.shape,dtype=cp.float32)
    s.advect_scalars()
    assert s.bins.min()>=0 and s.q[...,1].min()>=0
    np.testing.assert_allclose(totals()[:5],before[:5],rtol=2e-6)
    # Adding 300 K back quantizes small anomalies. Test the absolute
    # area-integrated drift separately (mean 1e-4 K per original pulse cell).
    assert abs(totals()[5]-before[5])<.1
print('transport residual',totals()-before)
