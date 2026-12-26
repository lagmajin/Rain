"""Switch on a sounding at the old cold-front event, with sources shut off."""
from check_cape import simulation,profile,cp,np,track
import argparse


def branch(out):
    s=simulation('full')
    markers=cp.asarray([[z,10,x] for z in range(59,64) for x in range(118,123)],cp.float32)
    rows=[]
    for step in range(1,625):
        s.step()
        if step%4==0:s.discharge()
        if step<444:continue
        if step==444:
            s.forcing=s.supply=0.
            s.set_sounding(*profile(112))
            # No tracer history in the old run. Assume a mixed layer below 1.2 km.
            s.origin[:]=cp.clip((15-cp.arange(112)[None,:,None])/5,0,1)
        else:markers=track(s,markers)
        rows.append([step,*markers[:,1].get()])
    np.savetxt(out,rows,delimiter=',',header='step,'+','.join('y%d'%i for i in range(25)))
    y=np.array(rows)[:,1:]
    print(y.mean(1).max(),y.max(),y[-1].mean(),(y.max(0)>20).sum())


if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('--out',default='branch.csv')
    branch(parser.parse_args().out)
