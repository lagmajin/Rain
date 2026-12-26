import json,time
from pathlib import Path
import numpy as np
from lightning_attachment import simulate

def compare(seed=31):
    out=Path(__file__).resolve().parents[2]/'preview'
    out.mkdir(exist_ok=True)
    traces={}
    for mode in ['full','neural']:
        fields=[]; counts=[]
        t=time.perf_counter()
        def record(_,v,k):
            fields.append(v.astype("f"))
            counts.append(k)
        data=simulate(seed=seed,potential_mode=mode,observe=record)
        print(mode, time.perf_counter()-t,len(data['edges']),data['sweeps'],data['residual_max'],data['connected'],flush=True)
        if mode=='full': fixed=counts
        traces[mode]=(fields,data['edges'])
        (out/f'bolt-{mode}.json').write_text(json.dumps(data))
    (a,e),(b,f)=traces.values()
    prefix=next((i for i,(u,v) in enumerate(zip(e,f)) if u!=v),min(len(e),len(f)))
    steps=next((i+1 for i,k in enumerate(fixed) if k>=prefix),len(a))
    if fixed[steps-1]>prefix: steps-=1
    for mode in ['full','neural']:
        t=time.perf_counter()
        errors=[]
        result=simulate(seed=seed,potential_mode=mode,replay=(e,fixed),
                        observe=lambda i,v,k:errors.append(np.mean((a[i]-v)**2)))
        print('fixed',mode,time.perf_counter()-t,result['sweeps'],np.sqrt(np.mean(errors)),flush=True)
    print('edge prefix, common-state potential RMS, first upward roots',prefix,np.sqrt(np.mean((np.array(a[:steps])-b[:steps])**2)),[next((x['a'] for x in g if x['kind']=='up'),None) for g in (e,f)])
    from scipy.spatial import cKDTree
    def tree(g):return cKDTree([x['b'] for x in g])
    print('symmetric nearest distance cells',.5*sum(tree(g).query(tree(h).data)[0].mean() for g,h in [(e,f),(f,e)]))

if __name__=='__main__':compare()
