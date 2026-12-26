import numpy as np
from lightning_thermal import solve, fractions

data = dict(edges=[
    dict(a=[0,2,0], b=[0,1,0], kind='down'),
    dict(a=[0,1,0], b=[1,1,0], kind='down'),
    dict(a=[0,0,0], b=[0,1,0], kind='connection'),
    dict(a=[2,0,0], b=[2,1,0], kind='up')])
np.testing.assert_allclose(fractions(data), [.9,.1,1,0])
results=[]
for dt in (.1,.05):
    t,i,T,s,l=solve(np.array([0.,30000.]),.01,dt=dt)
    assert np.all(l[:,0]==0) and np.all(s>0)
    assert t[l[:,1].argmax()]>t[i[:,1].argmax()]
    results.append(l.max())
    print(dt,t[i[:,1].argmax()],t[l[:,1].argmax()],T.max(),s.max(),l.max())
assert abs(results[0]/results[1]-1)<.01
