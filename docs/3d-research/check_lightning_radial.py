from lightning_radial import radial
from lightning_thermal import solve
import numpy as np

quiet=radial(peak=0,stop=5)
assert quiet[2].max()==0 and np.max(abs(quiet[8]))<1e-7
a=radial(stop=500)
fine=radial(dr=.00025)
assert abs(a[0].max()/fine[0].max()-1)<.01
assert np.max(abs(a[8]))<1e-6 and a[6,-1]>a[7,-1]>0
assert (a[2,600]-a[2,200])/40e-6>350
assert a[0].max()<radial(latent=False)[0].max()
assert a[0].max()<radial(motion=False)[0].max()
print('500.5 peak-weighted K',a[19,a[14].argmax()], 'max weighted K',a[19].max())
for c in (560,718*101325/(287*6000)):
    print('old capacity, peak',c,solve([30000],.01,capacity_density=c)[2].max())
