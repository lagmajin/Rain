"""Cylindrical Lagrangian shells per metre. SI internally, output clock in us."""
import numpy as np
from lightning_thermal import conductivity, spectrum

def radial(peak=30000., radius=.01, dr=.0005, stop=120, latent=True, motion=True,
           cv=718., cooling=42., cfl=.32, probe_m=None):
    p0=101325.
    R=287.
    # One effective first ionization per atomic nucleus in dissociated air.
    L=(.79*14.534+.21*13.618)*96485/.0145 if latent else 0.
    r=np.arange(0,.24+dr/2,dr)
    area=np.pi*np.diff(r*r)
    T=np.where(r[1:]<=radius+1e-10,6000.,300.)
    mass=p0*area/(R*T)
    node=(mass[1:]+mass[:-1])/2
    u=np.zeros_like(r)
    x=np.zeros_like(T)
    def energy():
        return mass@(cv*T+L*x)+.5*node@(u[1:-1]**2)
    initial=energy()
    t=heat=loss=ion=recombined=0.
    records=[]
    for target in np.arange(round(stop*10)+1)*1e-7:
        while True:
            p=mass*R*T/area
            du=np.diff(u)
            # von Neumann-Richtmyer viscosity in compression only.
            q=2*mass/area*np.minimum(du,0)**2
            sig=conductivity(T)*np.clip((T-2000)/4000,0,1)
            field=peak*(-np.expm1(-t/1.5e-6))*np.exp(-t/48e-6)/.8693256177222549/max(sig@area,1e-20)
            if t>=target-1e-16:break
            dt=min(target-t,5e-8,cfl*np.min(np.diff(r)/(np.sqrt((1+R/cv)*R*T)+3*abs(du))))
            stress=p+q
            old=u.copy()
            if motion:
                u[1:-1]-=dt*2*np.pi*r[1:-1]*np.diff(stress)/node
            # Midpoint velocity and old face circumference give exactly the
            # opposite of nodal kinetic work, including artificial viscosity.
            work=stress*np.diff(np.pi*r*(u+old)*dt)
            joule=sig*area*field**2*dt
            cool=mass*cv*np.maximum(T-6000,0)*dt/(cooling*1e-6)
            heat+=joule.sum()
            loss+=cool.sum()
            T+=(joule-work-cool)/(mass*cv)
            r+=dt*(old+u)*.5
            area=np.pi*np.diff(r*r)
            # Relaxation surrogate; no additional radiative recombination sink.
            dx=(1/(1+np.exp((14500-T)/1800))-x)*(-np.expm1(-dt/1e-6))
            dx=np.where((T<4000)&(x==0),0.,dx)
            dx=np.minimum(dx,np.maximum(T-300,0)*cv/max(L,1))
            x+=dx
            T-=L*dx/cv
            ion+=L*(mass@np.maximum(dx,0))
            recombined-=L*(mass@np.minimum(dx,0))
            if T.min()<=0 or area.min()<=0 or not np.isfinite(T.max()):
                raise ArithmeticError(t)
            t+=dt
        sharp=np.flatnonzero((p[:-1]>1.05*p0)&(np.diff(p)<-.01*p0))
        front=r[sharp[-1]+1] if sharp.size else 0.
        hot=np.sqrt(area[T>6000].sum()/np.pi)
        active=T>6000
        # Area-weighted continuum/lines, normalized to the hot diameter.
        rgb,lines=spectrum(T[active],area[active]/(np.pi*max(hot,1e-10)),x[active])
        records.append((T.max(),hot,front,p.max(),heat,loss,ion,recombined,
                        energy()-initial-heat+loss,x[T.argmax()],T[0],*rgb.sum(0),*lines.sum(0),
                        (lines[:,0]@T[active])/max(lines[:,0].sum(),1e-30)))
        if probe_m is not None:
            if not 0 < probe_m < r[-1]:
                raise ValueError("probe outside radial domain")
            records[-1]+= (np.interp(probe_m,(r[1:]+r[:-1])/2,p)-p0,)
    return np.array(records).T

if __name__=='__main__':
    for opts in ({},{'motion':False},{'latent':False},{'radius':.007},{'dr':.00025}):
        a=radial(**opts)
        print(opts,a[0].max(),a[0].argmax()/10,a[2,400],a[4:9,-1],a[0,-1],flush=True)

