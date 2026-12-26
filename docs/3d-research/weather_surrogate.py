"""Small fixed-feature ReLU networks for two local storm closures.

Fit the readout to analytic teacher samples. Compile the ReLU hinge
expansion to affine segments for constant work per voxel at inference.
"""
from functools import lru_cache
import numpy as np


def teacher(name,t):
    if name=="rain":return 611.2*np.exp(17.67*t/(t+243.5))
    if name=="lightning":return np.exp(-((t+16)/10)**2)
    raise ValueError(name)


@lru_cache(maxsize=2)
def fit(name):
    # Input is Celsius. Knots every 1 C, hidden units ReLU(t - knot).
    x=np.linspace(-80,48,4097)
    knots=np.arange(-80,48)
    h=np.maximum(x[:,None]-knots,0)
    target=teacher(name,x)
    # Relative weighting for vapor pressure, absolute for the charge factor.
    w=1/target if name=="rain" else np.ones_like(x)
    coeff=np.linalg.lstsq(np.column_stack((np.ones(len(x)),h))*w[:,None],target*w,rcond=None)[0]
    bias=coeff[0]+np.maximum(knots[:,None]-knots,0)@coeff[1:]
    return np.column_stack((bias,np.cumsum(coeff[1:]))).astype(np.float32)


def select(name,mode):
    import cupy as cp
    if mode=="full":return np.uint64(0)
    if mode=="neural":return cp.asarray(fit(name))
    raise ValueError("mode must be full or neural")


if __name__=="__main__":
    for name in ("rain","lightning"):
        t=np.random.default_rng(8).uniform(-80,48,50000).astype(np.float32)
        j=np.floor(t+80).astype(int).clip(0,127)
        b,m=fit(name)[j].T
        y=b+m*(t-(j-80).astype(np.float32))
        target=teacher(name,t.astype(float))
        if name=="lightning":y=y.clip(0,1)
        error=np.abs(y-target)/(target if name=="rain" else 1)
        print(name,"mean/max",error.mean(),error.max())
        assert error.max()<.003
