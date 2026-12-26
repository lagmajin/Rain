"""Bake an aperture PSF using a local copy of LightRaysLensFlareSim/daylight.py.

The reference checkout is only read. The JS data is written to the requested
output path in this project. Install numpy and opencv-python to regenerate it.
"""
import argparse
import base64
import importlib.util
from pathlib import Path

import numpy as np


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('donor', type=Path, help='path to donor daylight.py')
    parser.add_argument('output', type=Path)
    args = parser.parse_args()
    if args.output.resolve() == args.donor.resolve() or args.donor.resolve().parent in args.output.resolve().parents:
        parser.error('output must not be inside the reference checkout')
    spec = importlib.util.spec_from_file_location('lens_research_donor', args.donor)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    psf = module.diffraction(7, 9., 7., 2., wavelengths=range(400, 721, 10),
                             curvature=.16, tolerance=.85)
    if psf.shape != (257, 257, 3) or not np.isfinite(psf).all() or (psf < 0).any():
        raise ValueError('invalid aperture response')
    # RGB16F retains faint wings far better than an ordinary 8-bit image.
    data = np.asarray(psf, dtype='<f2').tobytes()
    encoded = base64.b64encode(data).decode('ascii')
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text('// 7-blade F9 diffraction response; see scene-input.md for provenance.\n'
                           'window.rainLensPSF={size:257,data:"' + encoded + '"};\n', encoding='utf-8')
    print('channels sum:', psf.sum(axis=(0, 1)), 'bytes:', len(data))


if __name__ == '__main__':
    main()
