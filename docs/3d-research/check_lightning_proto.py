"""Numeric image checks for the lightning prototype renders (chapter 8).

Run: python docs/3d-research/check_lightning_proto.py
Measures sky brightness, clipping, cloud texture, core continuity, and
the wet-road reflection from the two PNG frames.
"""
import sys
from pathlib import Path
from collections import deque
import numpy as np
from PIL import Image

here = Path(__file__).resolve().parent
f1 = here / "renders" / "lightning-frame1-stroke1.png"
f2 = here / "renders" / "lightning-frame2-stroke2.png"
H_HORIZON = int(720 - 273.8)  # horizon pixel row from top (v2 prototype)


def load(p):
    a = np.asarray(Image.open(p).convert("RGB"), dtype=np.float32) / 255.0
    lum = 0.2126 * a[..., 0] + 0.7152 * a[..., 1] + 0.0722 * a[..., 2]
    return a, lum


def box_blur(x, r):
    k = 2 * r + 1
    c = np.cumsum(np.pad(x, ((r + 1, r), (0, 0))), axis=0)
    x = (c[k:] - c[:-k]) / k
    c = np.cumsum(np.pad(x, ((0, 0), (r + 1, r))), axis=1)
    return (c[:, k:] - c[:, :-k]) / k


def components(mask):
    seen = np.zeros_like(mask, dtype=bool)
    out = []
    ys, xs = np.nonzero(mask)
    for y0, x0 in zip(ys, xs):
        if seen[y0, x0]:
            continue
        q = deque([(y0, x0)])
        seen[y0, x0] = True
        pts = []
        while q:
            y, x = q.popleft()
            pts.append((y, x))
            for dy in (-1, 0, 1):
                for dx in (-1, 0, 1):
                    yy, xx = y + dy, x + dx
                    if 0 <= yy < mask.shape[0] and 0 <= xx < mask.shape[1] and mask[yy, xx] and not seen[yy, xx]:
                        seen[yy, xx] = True
                        q.append((yy, xx))
        out.append(pts)
    return out


def analyse(tag, path):
    a, lum = load(path)
    sky = lum[:H_HORIZON]
    ground = lum[H_HORIZON + 4:]
    print(f"== {tag}: {path.name}")
    print(f"  sky mean RGB {a[:H_HORIZON].reshape(-1,3).mean(0).round(3)}  lum mean {sky.mean():.3f} std {sky.std():.3f}")
    print(f"  ground mean RGB {a[H_HORIZON+4:].reshape(-1,3).mean(0).round(3)}  lum mean {ground.mean():.3f} std {ground.std():.3f}")
    clip = (sky >= 0.97).mean() * 100
    white = (sky >= 0.97)
    print(f"  sky clipped pixels (>=0.97): {clip:.2f}%  count {int(white.sum())}  core>=0.90: {int((sky>=0.90).sum())}")
    # cloud texture: high-pass std inside glow box vs far cloud box (rows from top)
    hp = sky - box_blur(sky, 12)
    gbox = hp[110:230, 520:700]
    ref = hp[80:200, 950:1150]
    print(f"  high-pass texture std: glow box {gbox.std():.4f}  far cloud {ref.std():.4f}  ratio {gbox.std()/ref.std():.2f}")
    # core mask: brighter than the local background, so it works at any light level
    top, bot = 150, H_HORIZON - 14
    region = lum[top:bot, 600:820]
    local_hp = region - box_blur(region, 3)
    core = local_hp >= 0.10
    # ignore the first/last 6 rows near the cloud root/tip where the glow dominates
    rows = np.nonzero(core.any(axis=1))[0]
    if len(rows):
        r0, r1 = rows.min(), rows.max()
        span = r1 - r0 + 1
        missing = span - len(rows)
        # longest bright run per row = visible line width including AA
        runs = []
        for r in rows:
            best = cur = 0
            for v in core[r]:
                cur = cur + 1 if v else 0
                best = max(best, cur)
            runs.append(best)
        print(f"  bright-line rows {top+r0}..{top+r1}  span {span}px  missing rows {missing} ({missing/span*100:.1f}%)")
        print(f"  line width px per row: median {np.median(runs):.1f}  p90 {np.percentile(runs,90):.1f}  max {max(runs)}")
    # family of connected core pieces (beading check)
    comps = sorted(components(core), key=len, reverse=True)
    print(f"  core connected pieces: {len(comps)}  largest {len(comps[0]) if comps else 0}px  others {[len(c) for c in comps[1:6]]}")
    # glow blob: count of pixels in sky above 0.85 lum
    blob = sky >= 0.85
    if blob.any():
        by, bx = np.nonzero(blob)
        print(f"  sky>=0.85 pixels: {int(blob.sum())}  bbox rows {by.min()}..{by.max()} cols {bx.min()}..{bx.max()}")
    # reflection below horizon: excess over ground reference at same rows
    ref_band = ground[4:240, 120:320].mean(axis=1)  # rows 450..686 from top
    strip = lum[H_HORIZON + 8:H_HORIZON + 244, 600:820]
    excess = strip - ref_band[:, None]
    ex_mean = np.clip(excess, 0, None)
    rows_ex = ex_mean.mean(axis=1)
    on = np.nonzero(rows_ex > 0.004)[0]
    if len(on):
        cent = [(np.clip(excess[r], 0, None) * np.arange(600, 820)).sum() / max(np.clip(excess[r], 0, None).sum(), 1e-6) for r in on]
        print(f"  reflection: rows(rel. horizon+8) {on.min()}..{on.max()}  mean excess {ex_mean.mean():.4f}  peak excess {rows_ex.max():.4f}  x-centroid {np.mean(cent):.0f} (spread {np.std(cent):.1f}px)")
    else:
        print("  reflection: none detected (threshold 0.004)")
    return a, lum


def main():
    a1, l1 = analyse("frame1 stroke1", f1)
    a2, l2 = analyse("frame2 stroke2", f2)
    print("== frame1 vs frame2")
    d_sky = np.abs(l1[:H_HORIZON] - l2[:H_HORIZON])
    d_gnd = np.abs(l1[H_HORIZON + 4:] - l2[H_HORIZON + 4:])
    print(f"  sky mean |diff| {d_sky.mean():.4f}  p99 {np.percentile(d_sky,99):.3f}  max {d_sky.max():.3f}  pixels >0.05: {(d_sky>0.05).mean()*100:.2f}%")
    print(f"  ground mean |diff| {d_gnd.mean():.4f}  pixels >0.05: {(d_gnd>0.05).mean()*100:.2f}%")
    ys, xs = np.nonzero(d_sky > 0.05)
    if len(ys):
        print(f"  changed sky pixels bbox rows {ys.min()}..{ys.max()} cols {xs.min()}..{xs.max()}  count {len(ys)}")
    # mean sky lift relative to dark storm target: report for both
    print(f"  sky lum: frame1 {l1[:H_HORIZON].mean():.3f}  frame2 {l2[:H_HORIZON].mean():.3f}  ratio {l2[:H_HORIZON].mean()/l1[:H_HORIZON].mean():.2f}")


if __name__ == "__main__":
    sys.exit(main())
