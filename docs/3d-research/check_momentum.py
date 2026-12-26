"""Specific vertical momentum budget along advected markers, in grid units."""
import argparse
from pathlib import Path
from check_unified import make,cp,np,timed
from check_cape import track
from cloud_window import FrontExperiment


class VerticalBudget:
    def __init__(self,s):
        self.s=s
        self.rows=[]
        self.face=.5*(s.weights+cp.concatenate((s.weights[1:],s.weights[-1:])))
        self.bits=cp.asarray(list(np.ndindex(2,2,2)),cp.int32)
        self.terms=cp.empty_like(s.q)

    def begin(self,points):
        s=self.s
        s.terms=self.terms
        self.call=s.call
        s.call=self.observe
        base=cp.floor(points).astype(cp.int32)
        frac=points[:,None]-base[:,None]
        self.weight=cp.where(self.bits,frac,1-frac).prod(2)
        coords=cp.minimum(base[:,None]+self.bits,cp.asarray(s.shape)-1)
        self.z,self.y,self.x=self.at=tuple(coords.transpose(2,0,1))
        self.before=s.v[self.at][...,1]

    def observe(self,name,*args,**kw):
        s=self.s
        self.call(name,*args,**kw)
        if name=='evolve':
            self.parts=self.terms[self.at]
            self.diffusion=s.stress[self.at] if s.viscosity else cp.zeros_like(self.before)
            self.rain=-.026*s.load_factor*s.rain[self.at]
            self.free=s.V[self.at][...,1]
        if name=='project':
            upper=cp.minimum(self.y+1,s.shape[1]-1)
            self.grad=(s.p[self.at]-s.p[self.z,upper,self.x])/self.face[self.y]
            self.grad=cp.where((self.y>0)&(self.y<s.shape[1]-1),self.grad,-self.free)
            self.projected=s.v[self.at][...,1]/self.face[self.y]

    def end(self,points,active):
        from cupyx.scipy.ndimage import map_coordinates
        s=self.s
        s.call=self.call
        s.terms=np.uint64(0)
        final=s.v[self.at][...,1]
        adv,b,cloud,solid=self.parts.transpose(2,0,1)
        damp=(s.damping-1)*adv
        fade=cp.clip(cp.minimum(self.z,s.shape[0]-1-self.z)*.12,0,1)
        fade*=cp.clip((s.shape[1]-1-self.y)*.12,0,1)*cp.clip(self.y*.25,0,1)
        edge=(fade-1)*(adv+damp+b+cloud+solid+self.rain+self.diffusion)
        fields=[self.before,adv-self.before,b,cloud,solid,self.rain,damp,self.diffusion,
                edge,self.grad,final-self.projected,final]
        a=(cp.stack(fields,axis=2)*self.weight[...,None]).sum(1).get().astype(float)
        new=track(s,points)
        end=map_coordinates(s.v[...,1],new.T,order=1,mode="nearest").get()
        valid=((new.get()>=0)&(new.get()<=np.array(s.shape)-1)).all(1)
        for k in np.flatnonzero(active&valid):
            row=a[k]
            travel=end[k]-row[-1]
            residual=end[k]-row[:-1].sum()-travel
            self.rows.append([s.time,k,*row[:-1],travel,end[k],residual])

    def save(self,out):
        data=np.asarray(self.rows)
        if not len(data):raise ValueError("no front to audit")
        np.savetxt(out,data,delimiter=',',header="step,id,w0,advection,buoyancy,cloud,frozen,rain,damping,sgs,boundary,pressure,amr,travel,w1,residual")
        print("max residual",abs(data[:,-1]).max())
        assert abs(data[:,-1]).max()<3e-6


def run(out,steps,case,schedule):
    s=make(True,conservative=True,ground_charge=True,anelastic=True,inflow_rh=.88,padding=40)
    e=FrontExperiment(s,True)
    if schedule:
        table=np.loadtxt(schedule,delimiter=',',ndmin=2)
        def replay(s,points,audit):
            row=table[s.time-int(table[0,0])]
            assert row[0]==s.time
            shift=row[1:3].astype(int)-e.window.offset
            for axis,d in zip((0,2),shift):
                if d:e.window.translate(s,axis,int(d),False)
            e.window.offset+=shift
            return shift
        e.window.follow=replay
    budget=VerticalBudget(s)
    rows=[]
    for i in range(1,steps+1):
        measure=e.trigger is not None
        if measure:budget.begin(e.points)
        ms=timed(s.step)
        if measure:budget.end(e.points,e.active)
        if i%4==0:s.discharge()
        e.update(s)
        if e.trigger==i:
            s.enable_momentum(float(case!='no-sgs'),float(case!='no-load'),1. if case=='no-damping' else .984)
        if i%12==0 or i==steps:
            rows.append([i,s.weighted(s.q[...,2]+s.ice[...,0]),ms])
    e.save(out)
    budget.save(out)
    np.savetxt(out.with_suffix('.mass.csv'),rows,delimiter=',',header='step,cloud_ice,sampled_ms')


if __name__=='__main__':
    ap=argparse.ArgumentParser()
    ap.add_argument('out',type=Path)
    ap.add_argument('--steps',type=int,default=732)
    ap.add_argument('--case',choices=('standard','no-load','no-sgs','no-damping'),default='standard')
    ap.add_argument('--schedule',type=Path)
    run(**vars(ap.parse_args()))
