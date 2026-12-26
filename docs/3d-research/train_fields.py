"""Train a depth-conditioned residual network on paired red/black error modes."""
import json
from pathlib import Path
import numpy as np
from scipy.optimize import least_squares


def train(depth, correction, last, signed=False):
    # Hidden tanh units on depth. Fit the readout through the unrolled solve.
    t = np.linspace(-1, 1, depth)
    h = np.column_stack([np.ones(depth), np.tanh(4*(t[:, None]-np.linspace(-1,1,6)))])
    mu = np.cos(np.geomspace(.045, np.pi/2, 128))
    if signed:
        mu = np.cos(np.linspace(.135, np.pi-.135, 256))
    def predict(w):
        return 1.49 + .49*np.tanh(h@w)
    def loss(w):
        a,b = np.ones_like(mu), np.ones_like(mu)
        for r in [*predict(w), *([last]*correction)]:
            a = a+r*(mu*b-a)
            b = b+r*(mu*a-b)
        return np.r_[a-mu*b, b-mu*a, .01*a, .01*b, .0003*w]
    fit = least_squares(loss, [.8,0,0,0,0,0,0], max_nfev=100)
    return predict(fit.x).round(8).tolist()


if __name__ == '__main__':
    weights = dict(wind=train(22,8,1.84,signed=True), potential=train(8,2,1.))
    Path(__file__).with_name('field-weights.js').write_text('const fieldWeights='+json.dumps(weights)+';\n')
