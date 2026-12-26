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


def solve(peak, radius, duration=500, dt=.1, rise=1.5, tail=48):
    """Columns correspond to channels. Last array is relative visible output."""
    t = np.arange(round(duration/dt)+1)*dt
    waveform = -np.expm1(-t/rise)*np.exp(-t/tail)
    current = np.outer(waveform/waveform.max(), peak)
    area = np.pi*radius**2
    capacity = 560*area
    T = np.full_like(current, 6000.)
    for j in range(1,len(t)):
        prev = T[j-1]
        watts = current[j-1]**2/(area*conductivity(prev))
        T[j] = prev+dt*(1e-6*watts/capacity-(prev-6000)/42)
    sigma = conductivity(T)
    # Greybody proxy for incremental radiation at 550 nm above leader baseline.
    def band(k):
        return 1/np.expm1(26160/k)
    light = radius/.01*(band(T)-band(6000))/(band(28000)-band(6000))
    return t, current, T, sigma, light
