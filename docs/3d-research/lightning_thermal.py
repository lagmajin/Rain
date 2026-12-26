"""Reduced electrothermal channel model. SI except time in microseconds."""
import numpy as np
from lightning_attachment import stroke_distances


def fractions(data):
    # Reserve 80% for the cloud source. Distribute the rest among
    # terminal charge reservoirs. Conservation is in retarded time.
    d = stroke_distances(data)
    parent = {}
    for i, e in enumerate(data['edges']):
        a, b = tuple(e['a']), tuple(e['b'])
        if a not in d:
            continue
        if d[a] > d[b]:
            a, b = b, a
        if b in parent:
            raise ValueError('return path must be a tree')
        parent[b] = (a, i)
    leaves = set(parent) - {a for a, i in parent.values()}
    source = tuple(data['edges'][0]['a'])
    weights = np.zeros(len(data['edges']))
    for node in leaves | {source}:
        share = .8*(node == source) + .2*(node in leaves)/len(leaves)
        while node in parent:
            node, i = parent[node]
            weights[i] += share
    return weights


def conductivity(T):
    return 24000/(1 + np.exp((11500-T)/3200))


def solve(peak, radius, duration=500, dt=.1, rise=1.5, tail=48, detailed=False, expand=True, capacity_density=560.):
    """Columns correspond to channels. Last array is relative visible output."""
    t = np.arange(round(duration/dt)+1)*dt
    waveform = -np.expm1(-t/rise)*np.exp(-t/tail)
    current = np.outer(waveform/waveform.max(), peak)
    initial = np.pi*radius**2
    area = np.full_like(current, initial)
    capacity = capacity_density*initial  # fixed heat capacity per metre
    T = np.full_like(current, 6000.)
    for j in range(1,len(t)):
        prev, a = T[j-1], area[j-1]
        watts = current[j-1]**2/(a*conductivity(prev))
        # Fixed gas mass, effective pressure relaxation towards ambient.
        equilibrium = initial*(prev/6000)
        da = (equilibrium-a)*(-np.expm1(-dt/14)) if expand else 0.
        area[j] = a+da
        work = 101325*(equilibrium/a)*da
        T[j] = prev+(dt*1e-6*watts-work)/capacity-dt*(prev-6000)/42
    r = np.sqrt(area/np.pi)
    rgb, lines = spectrum(T, r)
    result = t, current, T, conductivity(T), rgb @ np.array([.2126,.7152,.0722])
    return result+(r,rgb,lines) if detailed else result


NM = np.array([500.5,568.,615.818,746.8,777.4])
# Approximate linear RGB camera sensitivities at each line, with IR rejection.
FILTER = np.array([[0,.73,.32],[.65,.95,0],[1,.16,0],[.002,0,0],[.0001,0,0]])


def spectrum(T,r,ion_fraction=None):
    # Representative continuum samples in R,G,B and effective line populations.
    k = T[...,None]
    x = 1.43878e7/np.array([620,550,460])
    continuum = (x/x[1])**5*(1/np.expm1(x/k)-1/np.expm1(x/6000))
    ion = 1/(1+np.exp((14500-k)/1800))
    if ion_fraction is not None:
        ion = ion_fraction[...,None]
    population = np.where(NM<600,ion,1-ion)
    excitation = np.exp(np.minimum(0,(1/19000-1/k)*11604.5*
                                   np.array([23.,21.,12.75,12.,10.74])))
    scale = (r/.01)[...,None]
    lines = scale*population*excitation*[.13,.085,.13,.45,.85]*np.clip((k-6000)/500,0,1)
    return np.maximum(0,scale*continuum/.65+lines@FILTER), lines
