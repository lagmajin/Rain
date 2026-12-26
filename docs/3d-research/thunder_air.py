"""Uniform atmosphere. SI except Celsius and relative humidity in percent."""
import numpy as np
from scipy.signal import resample_poly
from fractions import Fraction

def absorption(f,temp=20.,rh=70.):
    """ISO 9613-1 pure-tone attenuation, dB/m at 101325 Pa."""
    if not -40<=temp<=50 or not 0<=rh<=100:
        raise ValueError('temperature or humidity outside model range')
    T=temp+273.15
    z=T/293.15
    h=rh*10**(-6.8346*(273.16/T)**1.261+4.6151)
    oxygen=24+4.04e4*h*(.02+h)/(.391+h)
    nitrogen=z**-.5*(9+280*h*np.exp(-4.17*(z**(-1/3)-1)))
    f2=np.asarray(f)**2
    return 8.686*f2*(1.84e-11*np.sqrt(z)+z**-2.5*(
        .01275*np.exp(-2239.1/T)/(oxygen+f2/oxygen)+
        .1068*np.exp(-3352/T)/(nitrogen+f2/nitrogen)))

def burgers(p,fs,path,c,rho):
    # u=-p. Godunov flux for du/ds + d(u^2/2)/dtau = 0.
    u=-np.asarray(p,float).copy()
    left=path*1.2*fs/(rho*c**3)
    while left>1e-12:
        step=min(left,.85/max(1e-15,np.max(abs(u))))
        flux=.5*np.maximum(np.maximum(u[:-1],0)**2,np.minimum(u[1:],0)**2)
        u[:-1]-=step*flux
        u[1:]+=step*flux
        left-=step
    return -u

def propagate(pa,rate,fs,distance,temp=20.,rh=70.,nonlinear=True,air=True, transition=50.):
    c=343.2*np.sqrt((temp+273.15)/293.15)
    high=4*fs
    q=Fraction(high/rate).limit_denominator(10000)
    pad=round(high*.006)
    p=np.pad(resample_poly(pa,q.numerator,q.denominator),pad)
    if nonlinear:
        # Spreading-normalized wave; cylindrical effective distance.
        if transition<.06: raise ValueError('transition inside probe')
        r=min(distance,transition)
        path=2*(np.sqrt(.06*r)-.06)+np.sqrt(.06*r)*np.log(distance/r)
        p=burgers(p,high,path,c,101325/(287.05*(temp+273.15)))
    if air:
        # Causal minimum-phase filter from log magnitude via cepstrum.
        n=2**int(np.ceil(np.log2(2*len(p))))
        freq=np.fft.rfftfreq(n,1/high)
        logmag=-np.log(10)/20*distance*absorption(np.minimum(freq,20000),temp,rh)
        cep=np.fft.irfft(logmag)
        cep[1:n//2]*=2
        cep[n//2+1:]=0
        p=np.fft.irfft(np.fft.rfft(p,n)*np.exp(np.fft.rfft(cep)))[:len(p)]
    return resample_poly(p,1,4),pad/4
