from lightning_thunder import thunder
import numpy as np
def onset(distance,offset=0.):
    y=thunder([[[offset,0,0],[offset,1,0]]],[0],[2500],listener=(0,0,distance),ground=0)
    return np.argmax(abs(y)>1e-7,axis=0)/48000
a=onset(343)
assert np.max(abs(a-1))<2/48000
assert np.allclose(onset(686)-a,1,atol=2/48000)
assert onset(100,100)[0]>onset(100,100)[1]
assert not thunder([[[0,0,0],[0,1,0]]],[0],[0]).any()
print('timing, stereo, silence OK')

from lightning_thunder import pressure_sources,pressure_kernel
sources=pressure_sources()
for pa,rate in sources:
    assert pa.max()>0>pa.min()
    assert len(pressure_kernel(pa,rate,48000,2000))>len(pressure_kernel(pa,rate,48000,180))
kw=dict(segments=[[[0,0,0],[0,1,0]]],times=[0],energy=[2500],listener=(0,0,343))
y=thunder(**kw,pressures=sources)
assert np.max(abs(y))>0 and np.max(abs(y[:47999]))==0
assert not thunder(**kw,pressures=[(np.zeros(1000),1e7)]).any()
print('pressure polarity, width, arrival and zero-input OK')

from lightning_thunder import amplitude_groups
for p,_ in pressure_sources(balance=True):
    assert abs(p.sum()) < 1e-12*abs(p).sum()
scaled,ids,residual=amplitude_groups(sources,np.array([0,1]),np.array([50.,2500.]),4)
for i,e in enumerate([50.,2500.]):
    np.testing.assert_allclose(scaled[ids[i]][0]*np.sqrt(residual[i]),sources[i][0]*np.sqrt(e))
