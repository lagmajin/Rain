"""Render two research frames of the 3D lightning prototype (docs/3d-research)."""
import json, os, sys
from pathlib import Path
from playwright.sync_api import sync_playwright

HERE = Path(__file__).resolve().parent
HTML = HERE / 'lightning-proto.html'
OUT = HERE / 'renders'
CHROMIUM = Path(os.environ['LOCALAPPDATA']) / 'ms-playwright' / 'chromium-1259' / 'chrome-win64' / 'chrome.exe'

def main():
    OUT.mkdir(exist_ok=True)
    # Frame 1: first return stroke peak (strongest, with branches)
    # Frame 2: second stroke peak (weaker, branches faded)
    frames = [(0.00002, 'lightning-frame1-stroke1.png'),
              (0.06202, 'lightning-frame2-stroke2.png')]
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=str(CHROMIUM),
                                     args=['--use-gl=angle', '--enable-unsafe-swiftshader'])
        page = browser.new_page(viewport={'width': 1280, 'height': 720})
        errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.goto(HTML.as_uri())
        page.wait_for_function('window.renderAt !== undefined', timeout=15000)
        info = page.evaluate('window.flashInfo')
        print('flash info:', json.dumps(info))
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
