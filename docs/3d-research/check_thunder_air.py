import numpy as np
from thunder_air import absorption,burgers,propagate
from lightning_thunder import pressure_sources
np.testing.assert_allclose(absorption([100,1000,4000])*1e3,[.220,4.98,23.09],rtol=.005)
p=np.zeros(2048)
p[900:1000]=np.linspace(2000,-2000,100)
b=burgers(p,192000,5,343,1.2)
assert abs(b.sum()-p.sum())<1e-7 and np.linalg.norm(b)<np.linalg.norm(p)
for pa,rate in pressure_sources():
    for d in [100,2100]:
        y,off=propagate(pa,rate,48000,d,transition=100)
        assert np.isfinite(y).all() and 0<np.argmax(y)<len(y)-1
        print(d,off,np.argmax(y),np.min(y),np.max(y))
        dry,_=propagate(pa,rate,48000,d,air=False,transition=100)
        assert np.linalg.norm(y)<np.linalg.norm(dry)
