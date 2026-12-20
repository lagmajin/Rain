"""Render two research frames of the 3D rain prototype (docs/3d-research)."""
import json, os, sys
from pathlib import Path
from playwright.sync_api import sync_playwright

HERE = Path(__file__).resolve().parent
HTML = HERE / 'rain3d-proto.html'
OUT = HERE / 'renders'
CHROMIUM = Path(os.environ['LOCALAPPDATA']) / 'ms-playwright' / 'chromium-1259' / 'chrome-win64' / 'chrome.exe'

def main():
    OUT.mkdir(exist_ok=True)
    # optional presets: `python render_rain3d_proto.py storm` opens ?mode=storm,
    # `... vignaioli_night` opens ?bg=vignaioli_night (both can be combined).
    args = sys.argv[1:]
    mode = 'storm' if 'storm' in args else ''
    bg = next((a for a in args if a != 'storm'), '')
    prefix = 'rain3d' + ('-storm' if mode else '') + ('-bg' if bg else '')
    query = '&'.join(q for q in [f'mode={mode}' if mode else '', f'bg={bg}' if bg else ''] if q)
    url = HTML.as_uri() + (f'?{query}' if query else '')
    # Two frames 1/30 s apart: drops move ~0.3 m, so streaks shift between frames.
    frames = [(1.0, f'{prefix}-frame1.png'), (1.0333, f'{prefix}-frame2.png')]
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=str(CHROMIUM),
                                     args=['--use-gl=angle', '--enable-unsafe-swiftshader',
                                           '--allow-file-access-from-files'])
        page = browser.new_page(viewport={'width': 1280, 'height': 720})
        errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))
        # shader compile can be slow on a busy machine, so use a generous timeout
        page.goto(url, wait_until='commit', timeout=120000)
        page.wait_for_function('window.renderAt !== undefined', timeout=120000)
        print('rain3d info:', json.dumps(page.evaluate('window.rain3dInfo')))
        for t, name in frames:
            stats = page.evaluate(f'window.renderAt({t})')
            page.locator('#gl').screenshot(path=str(OUT / name))
            print(name, json.dumps(stats))
        if errors:
            print('page errors:', errors)
            sys.exit(1)
        browser.close()

if __name__ == '__main__':
    main()
