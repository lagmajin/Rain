"""Hydrostatic sounding and surface parcel, SI except RH (fraction)."""
import numpy as np

G,R,CP,LV,EPS=9.81,287.05,1004.,2.5e6,.622


def mixing(t,p,rh=1.):
    e=rh*611.2*np.exp(17.67*(t-273.15)/(t-29.65))
    if np.any(e>=p):raise ValueError('vapor pressure exceeds pressure')
    return EPS*e/(p-e)


def virtual(t,r):
    return t*(1+r/EPS)/(1+r)


def sounding(z,t,rh,p0=100000.):
    """z in m AGL, T in K. First saturated positive layer to first EL."""
    z,t,rh=map(lambda a:np.asarray(a,float),(z,t,rh))
    if (z.ndim!=1 or len(z)<2 or t.shape!=z.shape or rh.shape!=z.shape or
        not np.isfinite([z,t,rh]).all() or z[0]!=0 or np.any(np.diff(z)<=0)
        or np.any((rh<=0)|(rh>1)) or np.any(t<150) or not np.isfinite(p0)):
        raise ValueError('invalid sounding')
    p=np.empty_like(z)
    tp=np.empty_like(z)
    p[0],tp[0]=p0,t[0]
    r0=mixing(t[0],p0,rh[0])
    for i,dz in enumerate(np.diff(z)):
        tv=virtual(t[i],mixing(t[i],p[i],rh[i]))
        dl=-G*dz/(R*tv)
        p[i+1]=p[i]*np.exp(dl)
        rs=mixing(tp[i],p[i])
        slope=R*tp[i]/CP
        if rs<=r0:
            slope=(R*tp[i]+LV*rs)/(CP+LV**2*rs*EPS/(R*tp[i]**2))
        tp[i+1]=tp[i]+dl*slope
    rs=mixing(tp,p)
    te=virtual(t,mixing(t,p,rh))
    b=G*(virtual(tp,np.minimum(rs,r0))/te-1)
    cloud=np.flatnonzero(rs<=r0)
    pos=np.flatnonzero((rs<=r0)&(b>0))
    lcl=z[cloud[0]] if cloud.size else np.nan
    lfc=el=np.nan
    cape=cin=0.
    if pos.size:
        i=pos[0]
        end=np.flatnonzero(b[i:]<=0)
        j=i+end[0] if end.size else len(z)-1
        lfc=z[i]
        if end.size:el=z[j]
        work=.5*(b[1:]+b[:-1])*np.diff(z)
        cape=np.maximum(work[i:j],0).sum()
        cin=np.minimum(work[:i],0).sum()
    return np.column_stack((z,t,rh,p,tp,b)),dict(lcl=lcl,lfc=lfc,el=el,cape=cape,cin=cin)


def profile(levels,lapse=6.6,surface_rh=.78):
    z=np.arange(0,(levels-1)*120+1,10.)
    t=301.-lapse*np.minimum(z,11800)/1000
    rh=surface_rh*np.exp(-z/12000)
    data,info=sounding(z,t,rh)
    return data[::12],info
