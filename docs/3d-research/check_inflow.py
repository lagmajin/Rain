from check_unified import make, np, cp, pool_front, births
from pathlib import Path


def controls(out,padding=16,steps=450):
    """Separate domain size, through-flow and inlet RH at fixed surface forcing."""
    rows=[]
    for mode in ('closed','ambient','humid','no_cooling'):
        s=make(True,padding=padding,conservative=True,
               inflow_rh=None if mode=='closed' else .88)
        if mode=='ambient':s.set_inflow()
        if mode=='no_cooling':s.cooling=0.
        prev=None
        for i in range(1,steps+1):
            s.step()
            if i%4==0:s.discharge()
            if i%12:continue
            w=s.v[:,10,:,1].get()
            count=0 if prev is None else births(prev,w,pool_front(s)[1])
            prev=w
            cloud=s.q[...,2]+s.ice[...,0]
            core=cloud[padding:padding+96,:,padding:padding+160]
            rows.append((mode,i,count,float(cloud.sum(dtype=cp.float64)),
                         float(core.sum(dtype=cp.float64)),float(s.q[...,1].sum(dtype=cp.float64))))
        print(mode, [r[1] for r in rows if r[0]==mode and r[2]],rows[-1])
        np.savetxt(out,rows,delimiter=',',fmt='%s',header='mode,step,births,cloud,core,vapor')
        del s


if __name__=='__main__':
    import argparse
    ap=argparse.ArgumentParser()
    ap.add_argument('--out',type=Path,required=True)
    ap.add_argument('--padding',type=int,default=16)
    args=ap.parse_args()
    controls(args.out,args.padding)
