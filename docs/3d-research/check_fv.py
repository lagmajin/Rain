"""Transport-only tests with closed boundaries and prescribed through-flow."""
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

# The inlet and outlet see the same air mass, even with subcycling.
s=make(True,padding=4,conservative=True,inflow_rh=.88)
s.v[...,0]=.5
s.q[...,1]=0
s.bins[:,:,-1,:]=.125
s.parcels[...,0]=300
s.advect_scalars()
np.testing.assert_allclose(s.q[0,:,0,1].get(),.5*s.inlet.get())
np.testing.assert_allclose(s.parcels[0,:,0,0].get(),150+.5*s.env[:,0].get(),atol=4e-5)
assert not s.q[:,:,1:,1].any() and not s.bins[:,:,0].any()
assert (s.bins[:,:,-1]==.0625).all()
s.q[...,1]=s.inlet[None,:,None]
s.parcels[...,0]=s.env[None,:,None,0]
s.v[...,0]=1.
s.advect_scalars()
assert s.substeps==2
assert float(abs(s.q[...,1]-s.inlet[None,:,None]).max())<1e-6
s.call("divergence",s.v,s.rhs)
assert not s.rhs.any()
print("open transport OK")
