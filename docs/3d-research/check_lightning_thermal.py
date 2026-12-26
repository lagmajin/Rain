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

fixed=solve(np.array([30000.]),.01,expand=False,detailed=True)
a=solve(np.array([0.,30000.]),.01,detailed=True)
b=solve(np.array([30000.]),.01,dt=.05,detailed=True)
np.testing.assert_allclose(a[5][:,0],.01)
assert np.all(a[7][:,0]==0) and np.all(a[6]>=0)
assert a[2].max()<fixed[2].max()
assert a[5].max()>.01 and abs(a[5].max()/b[5].max()-1)<.01
print('diameter mm, peak time us',2000*a[5].max(),a[0][a[5][:,1].argmax()])
print('line peaks us',a[0][a[7][:,1].argmax(axis=0)])
