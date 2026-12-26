from electrified_cloud import Storm,cp,np
from pressure_network import configure
s=Storm(droplets=True)
# Test the actual device function on independent parcels.
test=cp.RawKernel(s.module.code+"""
extern "C" __global__ void parcel(float4* mass,float* vapor){
 int i=threadIdx.x;
 float delta;
 mass[i]=grow(mass[i],vapor[i]-1.f,1.f,&delta);
 vapor[i]-=delta;
}
""","parcel")
m=cp.eye(4,dtype=cp.float32)*.01
v=cp.full(4,.92,cp.float32)
test((1,),(4,),(m,v))
remaining=m.sum(1).get()
print('dry parcel liquid',remaining)
assert np.all(np.diff(remaining)>0)
np.testing.assert_allclose(v.get()+remaining,.93,atol=1e-7)
v.fill(1.05)
before=m.sum(1)+v
test((1,),(4,),(m,v))
assert (v<1.05).all()
np.testing.assert_allclose((v+m.sum(1)).get(),before.get(),atol=2e-7)
configure(s,'n4')
for i in range(360):
    s.step()
    if i%4==3:s.discharge()
    if i%40==39:
        assert float(s.bins.min())>=0
        assert float(cp.max(abs(s.bins.sum(-1)-s.q[...,2])))<1e-6
        assert cp.isfinite(s.v).all()
