"""Chebyshev graph filters and a small odd ReLU readout, supervised by Jacobi."""
from pathlib import Path
import contextlib,io
from storm_cloud import np,cp,F
from electrified_cloud import Storm

WEIGHTS=Path(__file__).with_name('pressure_weights.txt')
def coefficients(depth,correct):
    # Transfer from one-step residual to the omitted Jacobi iterations.
    x=np.cos(np.linspace(0,np.pi,1025))
    target=sum(x**i for i in range(20-correct))
    return np.polynomial.chebyshev.chebfit(x,target,depth,w=.1+abs(x)**correct).astype(F)

class Predictor:
    def __init__(self,s,depth=5,correct=4,neural=True):
        self.s=s
        self.c=coefficients(depth,correct)
        self.n=correct
        self.model=cp.asarray(np.loadtxt(WEIGHTS),F) if neural else np.uint64(0)
        self.x,self.a,self.b=[cp.empty_like(s.p) for _ in range(3)]
    def guess(self):
        s=self.s
        s.call('residual',s.p,s.rhs,self.x)
        a,b=self.a,self.b
        cp.multiply(self.x,self.c[-1],out=a)
        b.fill(0)
        for c in self.c[-2:0:-1]:
            s.call('features',a,b,self.x,c,F(2))
            a,b=b,a
        s.call('predict',a,b,self.x,s.p,self.c[0],self.model)
    def __call__(self):
        self.guess()
        s=self.s
        s.call('smooth',s.p,s.tmp,s.rhs)
        s.p,s.tmp=s.tmp,s.p
        s.correct(self.n-1)

def train():
    s=Storm(93)
    net=Predictor(s,neural=False)
    samples=[]
    def teacher():
        initial=s.p.copy()
        net.guess()
        h=s.p-initial
        s.p[:]=initial
        s.correct(16)
        samples.append(cp.stack([h,net.x,s.p-initial]).reshape(3,-1)[:,::73].get())
        s.correct(4)
    for i in range(300):
        s.pressure=teacher if i%10==9 else lambda:s.correct(20)
        s.step()
    h,x,y=np.hstack(samples).astype(float)
    slopes=np.array([-2.,-5.,-10.,-14.])
    bias=np.array([.0002,.0005,.001,.002])
    z=h[:,None]+x[:,None]*slopes
    A=np.column_stack((h,x,np.maximum(z-bias,0)-np.maximum(-z-bias,0)))
    w=np.linalg.lstsq(A,y,rcond=None)[0]
    print('train rmse',np.std(y-h),np.std(y-A@w))
    np.savetxt(WEIGHTS,np.r_[w[:2],slopes,bias,w[2:]])

def configure(s,mode):
    if mode.startswith('j'):
        s.pressure=lambda:s.correct(int(mode[1:]))
    else:
        s.pressure=Predictor(s,correct=int(mode[1:]),neural=mode.startswith('n'))

def run(seed,mode):
    s=Storm(seed)
    configure(s,mode)
    curves=[];events=[];div=[]
    for i in range(360):
        s.step()
        if i%4!=3:continue
        with contextlib.redirect_stdout(io.StringIO()):
            if s.discharge():events.append(i+1)
        s.call('divergence',s.v,s.rhs)
        div.append(float(cp.mean(s.rhs**2)))
        mass=(s.q[...,2]+s.ice[...,0]+s.ice[...,1]).sum((0,2)).get()
        curves.append((mass.sum(),np.where(mass>1)[0].max(initial=0)))
    assert np.isfinite(div).all() and np.isfinite(curves).all()
    return np.array(curves),events,np.sqrt(np.mean(div))

def bench():
    for mode in ('j20','j10','c4','n4','n2'):
        s=Storm(41)
        configure(s,mode)
        for i in range(120):s.step()
        saved=s.p.copy()
        def timing(fn,count):
            for i in range(10):fn()
            times=[]
            for i in range(5):
                a,b=cp.cuda.Event(),cp.cuda.Event()
                a.record()
                for j in range(count):fn()
                b.record();b.synchronize()
                times.append(cp.cuda.get_elapsed_time(a,b)/count)
            return round(float(np.median(times)),4)
        pressure_ms=timing(s.pressure,50)
        s.p[:]=saved
        print(mode,pressure_ms,timing(s.step,25),flush=True)

if __name__=='__main__':
    train()
    bench()
    for seed in (41,72):
        for mode in ('j20','j10','c4','n4','n2'):
            a,e,d=run(seed,mode)
            if mode=='j20':ref=a
            print(seed,mode,e,d,abs(a[:,0]-ref[:,0]).sum()/ref[:,0].sum(),abs(a[:,1]-ref[:,1]).mean(),flush=True)
