"""Compare a diagnostic render with independent public rain videos.

The footage is not the same site or camera; results describe selected image
regions and do not measure scene reconstruction accuracy or physical speed.
"""
import argparse
import json
import urllib.request
from pathlib import Path

import compare_night as night
import compare_road_video as road


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('video', type=Path)
    parser.add_argument('--curtain-start', type=float, default=5)
    parser.add_argument('--output', type=Path, default=Path('preview/scene-comparison.json'))
    args = parser.parse_args()
    request = urllib.request.Request(night.URL, headers={
        'User-Agent': 'RainRenderingStudy/1.0 (https://github.com/lagmajin/rendering-notes)'})
    with urllib.request.urlopen(request, timeout=60) as response:
        reference = night.align(night.clip(response.read(), 0))
    render = night.clip(str(args.video), args.curtain_start)[:, 6:96, 60:256]
    roads = {}
    for name, source, w, h, roi in road.REFERENCES:
        frames = road.decode(road.BASE + source, w, h)
        roads[name] = {'source': road.BASE + source,
                       'windows': {str(start / 25): road.measure(frames, roi, start) for start in (70, 165)}}
    frames = road.decode(str(args.video), 400, 155)
    roads['render'] = {'windows': {str(start / 25): road.measure(frames, (58, 6, 229, 142), start)
                                   for start in (70, 165)}}
    result = {
        'warning': 'Different scenes, cameras and weather; image statistics are not validation of physical accuracy.',
        'render': str(args.video),
        'curtain': {'source': night.URL, 'reference_start': 0, 'render_start': args.curtain_start,
                    'reference': night.measure(reference), 'render': night.measure(render)},
        'road': roads,
    }
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(result, indent=2), encoding='utf-8')
    print(json.dumps(result, indent=2))


if __name__ == '__main__':
    main()
