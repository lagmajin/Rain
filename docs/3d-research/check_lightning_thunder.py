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
