"""Compare free runs, then force the same boundary history for timing and errors."""
from pathlib import Path
from time import perf_counter
import json
import sys
import numpy as np
from scipy.spatial import cKDTree
from lightning_attachment import simulate

out=Path(__file__).resolve().parents[2]/'preview'/'tips'
out.mkdir(exist_ok=True,parents=True)

def run(seed,mode):
    counts=[]
    fields=[]
    def record(i,v,k):
        counts.append(k)
        fields.append(v.astype('f'))
    start=perf_counter()
    data=simulate(seed=seed,potential_mode=mode,observe=record if mode=='full' else None)
    data['seconds']=perf_counter()-start
    if mode=='full':
        data['counts']=counts
        np.save(out/f'{seed}.npy',fields)
    (out/f'{seed}-{mode}.json').write_text(json.dumps(data))
    print(seed,mode,len(data['edges']),data['connected'],data['seconds'],flush=True)

def report(seed):
    def load(mode):
        return json.loads((out/f'{seed}-{mode}.json').read_text())
    base=load('full')['edges']
    for mode in ['full','neural','tip']:
        d=load(mode)
        e=d['edges']
        prefix=next((i for i,(a,b) in enumerate(zip(base,e)) if a!=b),min(len(base),len(e)))
        a,b=[cKDTree([v['b'] for v in g]) for g in (base,e)]
        distance=(a.query(b.data)[0].mean()+b.query(a.data)[0].mean())/2
        print(seed,mode,len(e),prefix,round(distance,3),d['connected'],round(d['seconds'],2),d['sweeps'],d.get('learned_steps'))

def replay(seed):
    d=json.loads((out/f'{seed}-full.json').read_text())
    e,c=d['edges'],d['counts']
    ref=np.load(out/f'{seed}.npy')
    for mode in ['full','neural','tip']:
        errors=[]
        def measure(i,v,k):
            center=e[c[i]-1]['b'] if c[i] else e[0]['a']
            box=tuple(slice(max(0,j-2),j+3) for j in center)
            errors.append(np.mean((v[box]-ref[i][box])**2))
        t=perf_counter()
        a=simulate(seed=seed,potential_mode=mode,replay=(e,c),observe=measure)
        print('fixed',seed,mode,round(perf_counter()-t,3),np.sqrt(np.mean(errors)),a['sweeps'],a['local_updates'],a['residual_max'],flush=True)


def chart():
    """Oblique projection at the same scale for all nine free runs."""
    from PIL import Image,ImageDraw,ImageFont
    im=Image.new('RGB',(1800,1670),'#0b1523')
    draw=ImageDraw.Draw(im)
    font=ImageFont.truetype('arial.ttf',34)
    for col,(mode,title) in enumerate(zip(('full','neural','tip'),('Full','Neural','Neural + tip'))):
        cx=385+550*col
        draw.text((cx,56),title,anchor='mm',fill='white',font=font)
        for row,seed in enumerate((31,32,33)):
            d=json.loads((out/f'{seed}-{mode}.json').read_text())
            bottom=578+515*row
            if col==0:
                draw.text((75,bottom-213),str(seed),anchor='mm',fill='white',font=font)
            draw.line((cx-260,bottom,cx+260,bottom),fill='#455972',width=2)
            def project(q):
                x,y,z=q
                return cx+14*(.8*(x-18)+.6*(z-18)),bottom-14*y
            for e in d['edges']:
                color='#ffa955' if e['kind']=='up' else '#9dd9ff'
                draw.line([project(e[k]) for k in ('a','b')],fill=color,width=3)
    im.resize((900,835),Image.Resampling.LANCZOS).save(out/'paths.png')

if __name__=='__main__':
    modes=sys.argv[1:] or ['full','neural','tip']
    for seed in (31,32,33):
        for mode in modes:
            run(seed,mode)
        if len(sys.argv)==1:
            report(seed)
            replay(seed)
    if len(sys.argv)==1:
        chart()
