from electrified_cloud import Storm,cp,np
from pressure_network import configure
for cs,sub in [(0,False),(.23,False),(0,True),(.23,True)]:
    s=Storm(droplets=True)
    s.cs,s.sublimation=cs,sub
    configure(s,'n4')
    for i in range(360):
        s.step()
        if i%4==3:s.discharge()
        if i in [179,269,359]:
            a=s.optics()
            solid=2.7*(.84*s.ice[...,0]+.018*s.ice[...,1])
            mask=(a>.008)&(a<.06)&(cp.arange(112)[None,:,None]>25)
            print(i+1,cs,sub,int(mask.sum()),float(solid[mask].sum()/a[mask].sum()),float(s.q[...,2].sum()))

# A dry neighbor receives vapor and liquid. Check symmetric face exchange.
s=Storm(droplets=True)
s.q.fill(0)
j=(48,55,80)
s.q[j]=cp.asarray([1.,.9,.1,0.])
s.bins[j]=.025
s.ice[j]=.01
s.v[...,1]=cp.arange(160)[None,None,:]*.4
s.call('strain_k',s.v,s.rhs,np.float32(.23))
np.testing.assert_allclose(float(s.rhs[j]),.23**2*.4/.7,rtol=1e-5)
s.call('entrain',s.rhs,s.q,s.bins,s.ice,s.Q,s.next_bins,s.tmpice)
for a,b in [(s.q,s.Q),(s.bins,s.next_bins),(s.ice,s.tmpice)]:
    np.testing.assert_allclose(a.sum((0,1,2)).get(),b.sum((0,1,2)).get(),atol=2e-7)
    assert b.min()>=0
assert 0<float(s.Q[48,55,81,1])<.9
s.q[j]=0
s.call('sublimate',s.q,s.ice,np.float32(1.2),s.profile,s.thermal,s.env)
assert float(s.q[j][0])<0 and float(s.q[j][1])>0
np.testing.assert_allclose(float(s.q[j][1]+s.ice[j][0]),.01,atol=1e-8)
