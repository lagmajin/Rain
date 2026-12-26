from lightning_attachment import simulate, stroke_distances

data=simulate(seed=31)
assert simulate(n=18,steps=300,seed=31)==simulate(n=18,steps=300,seed=31)
assert data['connected'] and len(data['upward_sources'])>1
assert data['residual_max']<2e-4
distance=stroke_distances(data,50.)
assert sum(node[1]==0 for node in distance)==1
for edge in data['edges']:
    a,b=tuple(edge['a']),tuple(edge['b'])
    assert sum(abs(x-y) for x,y in zip(a,b))==1
    if a in distance and b in distance:
        assert abs(distance[a]-distance[b])<=50.000001
connection=next(e for e in data['edges'] if e['kind']=='connection')
assert tuple(connection['a']) in distance and tuple(connection['b']) in distance
assert stroke_distances({'edges':[]})=={}
print('replay, competing roots, connectivity and return path OK')
