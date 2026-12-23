"""Render short motion clips and measure frame-to-frame flicker for the 3D rain prototype.

Run: python docs/3d-research/render_rain3d_motion.py [rain|storm|bg|storm-bg ...]

For each preset this script renders 48 frames at 30 fps (t = 1.000 .. 2.567 s):
  - renders/rain3d-motion-<tag>.webm           short VP9 clip (640x360)
  - renders/rain3d-motion-<tag>-flicker.png    two-panel temporal energy / blip map
It also prints per-region flicker and one-frame pop statistics. A "blip" is a
pixel that departs from the mean of its two neighbours for one frame and then
returns (|I(t) - (I(t-1)+I(t+1))/2| > 0.05 and |I(t+1) - I(t-1)| < 0.02 in
0..1 luminance). The map is computed at full 1280x720 resolution.
"""
import io
import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw
from playwright.sync_api import sync_playwright

HERE = Path(__file__).resolve().parent
HTML = HERE / 'rain3d-proto.html'
OUT = HERE / 'renders'
CHROMIUM = Path(os.environ['LOCALAPPDATA']) / 'ms-playwright' / 'chromium-1259' / 'chrome-win64' / 'chrome.exe'
FFMPEG_CANDIDATES = sorted((Path(os.environ['LOCALAPPDATA']) / 'ms-playwright').glob('ffmpeg-*/ffmpeg-win64.exe'))

FPS = 30
NFRAMES = 48                 # 1.6 s
T0 = 1.0                     # same start time as the still frames
CLIP_W, CLIP_H = 640, 360
BLOCK = 4                    # spatial averaging for area-level blip / flicker checks
BLIP_AMP = 0.05              # one-frame excursion in 0..1 luminance
BLIP_RETURN = 0.02           # neighbour difference allowed for a one-frame event
SKY_ROWS = (0, 240)          # top 1/3
ROAD_ROWS = (520, 720)       # bottom 28 %
PIVOT_X = 640

CONDITIONS = [
    ('rain', '', 'normal rain'),
    ('storm', 'mode=storm', 'storm'),
    ('bg', 'bg=vignaioli_night', 'normal rain + HDRI background'),
    ('storm-bg', 'mode=storm&bg=vignaioli_night', 'storm + HDRI background'),
]


def luma(a):
    return (0.2126 * a[..., 0] + 0.7152 * a[..., 1] + 0.0722 * a[..., 2]).astype(np.float32) / 255.0


def spatial_mean(a, block=BLOCK):
    n, h, w = a.shape
    return a.reshape(n, h // block, block, w // block, block).mean(axis=(2, 4))


def raw_metrics(R, t0, fps):
    """Pixel-level metrics for a luminance slice (frames, rows, cols)."""
    n = R.shape[0]
    mean_t = R.mean(axis=(1, 2))
    lum_std = float(mean_t.std() * 255.0)
    dl = np.diff(mean_t) * 255.0
    lum_rms = float(np.sqrt((dl ** 2).mean()))
    lum_max = float(np.abs(dl).max())
    worst_t = float(t0 + (int(np.abs(dl).argmax()) + 1) / fps)

    d1_sum = d1_max = p99_sum = gt6 = gt25 = 0.0
    for t in range(1, n):
        d = np.abs(R[t] - R[t - 1]) * 255.0
        m = float(d.mean())
        d1_sum += m
        d1_max = max(d1_max, m)
        p99_sum += float(np.percentile(d, 99))
        gt6 += float((d > 6.0).mean() * 100.0)
        gt25 += float((d > 25.0).mean() * 100.0)
    pairs = n - 1

    d2_sum = d2_p99 = 0.0
    blip = blip_bright = blip_dark = 0.0
    blip_max = 0.0
    blip_worst_t = float(t0 + 1.0 / fps)
    for t in range(1, n - 1):
        d2 = np.abs(R[t + 1] - 2.0 * R[t] + R[t - 1]) * 255.0
        d2_sum += float(d2.mean())
        d2_p99 += float(np.percentile(d2, 99))
        ex = R[t] - 0.5 * (R[t - 1] + R[t + 1])
        ret = np.abs(R[t + 1] - R[t - 1])
        mask = (np.abs(ex) > BLIP_AMP) & (ret < BLIP_RETURN)
        b = float(mask.mean() * 100.0)
        blip += b
        if b > blip_max:
            blip_max = b
            blip_worst_t = float(t0 + t / fps)
        blip_bright += float((mask & (ex > 0)).mean() * 100.0)
        blip_dark += float((mask & (ex < 0)).mean() * 100.0)
    triples = n - 2

    return {
        'mean_lum': float(mean_t.mean()),
        'lum_std_8b': round(lum_std, 3),
        'lum_step_rms_8b': round(lum_rms, 3),
        'lum_step_max_8b': round(lum_max, 3),
        'lum_worst_t': round(worst_t, 3),
        'diff_mean_8b': round(d1_sum / pairs, 3),
        'diff_max_mean_8b': round(d1_max, 3),
        'diff_p99_8b': round(p99_sum / pairs, 3),
        'gt6_pct': round(gt6 / pairs, 3),
        'gt25_pct': round(gt25 / pairs, 3),
        'd2_mean_8b': round(d2_sum / triples, 3),
        'd2_p99_8b': round(d2_p99 / triples, 3),
        'blip_pct': round(blip / triples, 4),
        'blip_max_pct': round(blip_max, 4),
        'blip_worst_t': round(blip_worst_t, 3),
        'blip_bright_pct': round(blip_bright / triples, 4),
        'blip_dark_pct': round(blip_dark / triples, 4),
    }


def block_metrics(B, t0, fps):
    """Area-level metrics on 4x4 block-averaged frames."""
    n = B.shape[0]
    mean_t = B.mean(axis=(1, 2))
    dl = np.diff(mean_t) * 255.0
    d1_sum = d1_max = 0.0
    for t in range(1, n):
        d = np.abs(B[t] - B[t - 1]) * 255.0
        m = float(d.mean())
        d1_sum += m
        d1_max = max(d1_max, m)
    d2_sum = 0.0
    d2_max = 0.0
    blip = blip_max = 0.0
    d2_worst_t = blip_worst_t = float(t0 + 1.0 / fps)
    for t in range(1, n - 1):
        d2 = np.abs(B[t + 1] - 2.0 * B[t] + B[t - 1]) * 255.0
        m2 = float(d2.mean())
        d2_sum += m2
        if m2 > d2_max:
            d2_max = m2
            d2_worst_t = float(t0 + t / fps)
        ex = B[t] - 0.5 * (B[t - 1] + B[t + 1])
        ret = np.abs(B[t + 1] - B[t - 1])
        mask = (np.abs(ex) > BLIP_AMP) & (ret < BLIP_RETURN)
        b = float(mask.mean() * 100.0)
        blip += b
        if b > blip_max:
            blip_max = b
            blip_worst_t = float(t0 + t / fps)
    pairs, triples = n - 1, n - 2
    return {
        'b_diff_mean_8b': round(d1_sum / pairs, 3),
        'b_diff_max_8b': round(d1_max, 3),
        'b_d2_mean_8b': round(d2_sum / triples, 3),
        'b_d2_max_8b': round(d2_max, 3),
        'b_d2_worst_t': round(d2_worst_t, 3),
        'b_blip_pct': round(blip / triples, 4),
        'b_blip_max_pct': round(blip_max, 4),
        'b_blip_worst_t': round(blip_worst_t, 3),
        'b_lum_step_max_8b': round(float(np.abs(dl).max()), 3),
    }


HEAT_X = np.array([0.0, 0.22, 0.46, 0.70, 0.88, 1.0])
HEAT_C = np.array([[3, 5, 14], [24, 14, 64], [92, 24, 104], [190, 52, 86], [247, 148, 42], [255, 248, 205]], dtype=np.float64)


def heat(v):
    v = np.clip(v, 0.0, 1.0)
    out = np.empty(v.shape + (3,), dtype=np.float64)
    for k in range(3):
        out[..., k] = np.interp(v, HEAT_X, HEAT_C[:, k])
    return out.astype(np.uint8)


def flicker_map(energy, blip_pct, path, title):
    """Two-panel map: mean |second difference| (left) and single-frame blip % (right)."""
    h, w = energy.shape
    vmax = float(np.percentile(energy, 99.5))
    bmax = float(np.percentile(blip_pct[blip_pct > 0], 99.5)) if (blip_pct > 0).any() else 1.0
    vmax = max(vmax, 1e-4)
    bmax = max(bmax, 1e-4)
    left = Image.fromarray(heat(energy / vmax)).resize((w // 2, h // 2), Image.Resampling.LANCZOS)
    right = Image.fromarray(heat(blip_pct / bmax)).resize((w // 2, h // 2), Image.Resampling.LANCZOS)
    pw, ph = w // 2, h // 2
    bar = 46
    canvas = Image.new('RGB', (w, ph + bar), (10, 12, 18))
    canvas.paste(left, (0, bar))
    canvas.paste(right, (pw, bar))
    dr = ImageDraw.Draw(canvas)
    dr.text((8, 6), title, fill=(235, 235, 235))
    dr.text((8, 24), f'mean |I(t+1)-2I(t)+I(t-1)|, 0..{vmax:.1f} of 255', fill=(175, 185, 205))
    dr.text((pw + 8, 24), f'single-frame blips (one frame, then return), 0..{bmax:.2f}%', fill=(175, 185, 205))
    dr.line((pw, bar, pw, ph + bar), fill=(70, 70, 80), width=1)
    canvas.save(path, optimize=True)


def encode_clip(jpeg_frames, out_path, tmp_dir):
    ffmpeg = shutil.which('ffmpeg')
    cand = Path(ffmpeg) if ffmpeg else (FFMPEG_CANDIDATES[-1] if FFMPEG_CANDIDATES else None)
    if cand is None or not cand.exists():
        raise RuntimeError('ffmpeg not found (tried PATH and Playwright ffmpeg)')
    # The Playwright ffmpeg build only reads MJPEG from image2pipe (file input, no pipe protocol).
    mjpeg = tmp_dir / f'{out_path.stem}.mjpeg'
    mjpeg.write_bytes(b''.join(jpeg_frames))
    p = subprocess.run([
        str(cand), '-y', '-hide_banner', '-loglevel', 'error',
        '-f', 'image2pipe', '-vcodec', 'mjpeg', '-framerate', str(FPS), '-i', str(mjpeg),
        '-c:v', 'libvpx-vp9', '-b:v', '0', '-crf', '22', '-pix_fmt', 'yuv420p', '-an',
        str(out_path),
    ], capture_output=True)
    mjpeg.unlink(missing_ok=True)
    if p.returncode != 0:
        raise RuntimeError(f'ffmpeg failed ({p.returncode}): {p.stderr.decode("utf-8", "replace")}')


def render_condition(page, tag, query, label, tmp):
    url = HTML.as_uri() + (f'?{query}' if query else '')
    page.goto(url, wait_until='commit', timeout=120000)
    page.wait_for_function('window.renderAt !== undefined', timeout=120000)
    info = page.evaluate('window.rain3dInfo')
    lum_frames = []
    jpeg_frames = []
    for i in range(NFRAMES):
        t = T0 + i / FPS
        page.evaluate(f'window.renderAt({t})')
        png = page.locator('#gl').screenshot()
        img = Image.open(io.BytesIO(png)).convert('RGB')
        lum_frames.append(luma(np.asarray(img, dtype=np.uint8)))
        if img.size != (CLIP_W, CLIP_H):
            img = img.resize((CLIP_W, CLIP_H), Image.Resampling.LANCZOS)
        buf = io.BytesIO()
        img.save(buf, 'JPEG', quality=92, subsampling=2)
        jpeg_frames.append(buf.getvalue())
    L = np.stack(lum_frames)
    del lum_frames
    B = spatial_mean(L)

    # full-frame maps for the flicker figure
    energy = np.zeros(L.shape[1:], dtype=np.float64)
    blip_cnt = np.zeros(L.shape[1:], dtype=np.float64)
    for t in range(1, NFRAMES - 1):
        energy += np.abs(L[t + 1] - 2.0 * L[t] + L[t - 1]) * 255.0
        ex = L[t] - 0.5 * (L[t - 1] + L[t + 1])
        ret = np.abs(L[t + 1] - L[t - 1])
        blip_cnt += (np.abs(ex) > BLIP_AMP) & (ret < BLIP_RETURN)
    energy /= (NFRAMES - 2)
    blip_pct = blip_cnt / (NFRAMES - 2) * 100.0

    tag_out = 'rain3d-motion' + ('' if tag == 'rain' else '-' + tag)
    clip_path = OUT / f'{tag_out}.webm'
    map_path = OUT / f'{tag_out}-flicker.png'
    encode_clip(jpeg_frames, clip_path, tmp)
    flicker_map(energy, blip_pct, map_path, f'{label}  ({NFRAMES} frames, 30 fps, t={T0:.2f}..{T0 + (NFRAMES - 1) / FPS:.2f} s)')

    regions = {
        'full': (0, 720, 0, 1280),
        'sky': (SKY_ROWS[0], SKY_ROWS[1], 0, 1280),
        'roadL': (ROAD_ROWS[0], ROAD_ROWS[1], 0, PIVOT_X),
        'roadR': (ROAD_ROWS[0], ROAD_ROWS[1], PIVOT_X, 1280),
    }
    out = {'tag': tag, 'label': label, 'info_version': info.get('version'),
           'clip': clip_path.name, 'clip_bytes': clip_path.stat().st_size,
           'map': map_path.name, 'clip_frames': NFRAMES, 'fps': FPS,
           'regions': {}}
    for name, (r0, r1, c0, c1) in regions.items():
        m = raw_metrics(L[:, r0:r1, c0:c1], T0, FPS)
        br0, br1, bc0, bc1 = r0 // BLOCK, (r1 + BLOCK - 1) // BLOCK, c0 // BLOCK, (c1 + BLOCK - 1) // BLOCK
        m.update(block_metrics(B[:, br0:br1, bc0:bc1], T0, FPS))
        m['map_energy_mean_8b'] = round(float(energy[r0:r1, c0:c1].mean()), 3)
        m['map_blip_pct'] = round(float(blip_pct[r0:r1, c0:c1].mean()), 4)
        out['regions'][name] = m
    out['map_scale'] = {'energy_p99_5': round(float(np.percentile(energy, 99.5)), 3),
                        'blip_p99_5': round(float(np.percentile(blip_pct[blip_pct > 0], 99.5)) if (blip_pct > 0).any() else 0.0, 4)}
    return out


def main():
    OUT.mkdir(exist_ok=True)
    wanted = [a for a in sys.argv[1:] if not a.startswith('-')]
    conds = [c for c in CONDITIONS if not wanted or c[0] in wanted]
    if not conds:
        raise SystemExit('unknown condition; use one of: ' + ', '.join(c[0] for c in CONDITIONS))
    tmp = Path(tempfile.mkdtemp(prefix='rain3d_motion_'))
    results = []
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=str(CHROMIUM),
                                     args=['--use-gl=angle', '--enable-unsafe-swiftshader',
                                           '--allow-file-access-from-files'])
        page = browser.new_page(viewport={'width': 1280, 'height': 720})
        errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))
        for tag, query, label in conds:
            print(f'== {tag}: {label}', flush=True)
            r = render_condition(page, tag, query, label, tmp)
            results.append(r)
            print(json.dumps(r), flush=True)
        if errors:
            print('page errors:', errors, file=sys.stderr)
            browser.close()
            raise SystemExit(1)
        browser.close()
    shutil.rmtree(tmp, ignore_errors=True)


if __name__ == '__main__':
    main()
