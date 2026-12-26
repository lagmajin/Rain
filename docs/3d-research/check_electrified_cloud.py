from electrified_cloud import Storm,cp,np
for efficiency in (0.,1.):
    s=Storm(efficiency=efficiency)
    events=[]
    for i in range(360):
        s.step()
        if i%4!=3:continue
        e=s.discharge()
        if e:events.append(i+1)
    print(efficiency,events)
    assert bool(events)==bool(efficiency)
    assert cp.isfinite(s.ice).all() and s.ice[...,:2].min()>=0
    p,n=s.ice[...,2:].sum((0,1,2),dtype=cp.float64).get()
    print(p,n)
    assert abs(p+n)<1.e-5*max(1,p)
