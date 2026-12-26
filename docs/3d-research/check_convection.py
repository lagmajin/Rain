"""Compare cloudy updraft sections. IDs follow largest overlaps, not air parcels."""
import argparse
from pathlib import Path
from scipy.ndimage import label
from electrified_cloud import Storm, np, cp
from pressure_network import configure


def measure(mode,seed,y):
    s=Storm(seed=seed,droplets=True,cs=.23,sublimation=True,convection=mode)
    configure(s,'n4')
    prev={}
    tracks=[]
    counts=[]
    for step in range(1,361):
        s.step()
        if step%4:continue
        s.discharge()
        mask=(s.v[:,y,:,1]>.4)&(s.q[:,y,:,2]+s.ice[:,y,:,0]>.01)
        labels,n=label(mask.get())
        ids=np.where(np.bincount(labels.ravel())[1:]>=16)[0]+1
        current={}
        candidates=[]
        for j in ids:
            region=labels==j
            for k,old in prev.items():
                overlap=(old&region).sum()
                if overlap:candidates.append((overlap,k,j))
        matched=set()
        for _,k,j in sorted(candidates,reverse=True):
            if j not in matched and k not in current:
                current[k]=labels==j
                matched.add(j)
        for j in ids:
            if j not in matched:
                current[len(tracks)]=labels==j
                tracks.append([])
        for k,r in current.items():
            tracks[k].append((step,r.sum()))
        counts.append(len(current))
        prev=current
    assert cp.isfinite(s.v).all()
    if mode:assert 0<=s.reserve.min()<=s.reserve.max()<=1
    cycles=[]
    for k,t in enumerate(tracks):
        peak=max(a for _,a in t)
        if t[-1][0]<360 and len(t)>=5 and peak>=2*max(t[0][1],t[-1][1]):
            cycles.append((k,t[0],peak,t[-1]))
    print(mode,'max',max(counts),'multiple',sum(c>=2 for c in counts),'cycles',cycles)
    return [(mode,k,i,a) for k,t in enumerate(tracks) for i,a in t]


if __name__=='__main__':
    ap=argparse.ArgumentParser()
    ap.add_argument('--seed',type=int,default=41)
    ap.add_argument('--out',type=Path,default=Path('updrafts.csv'))
    ap.add_argument('--level',type=int,default=55,choices=range(112))
    args=ap.parse_args()
    rows=measure(False,args.seed,args.level)+measure(True,args.seed,args.level)
    np.savetxt(args.out,rows,delimiter=',',fmt='%d',header='convection,id,step,cells')
