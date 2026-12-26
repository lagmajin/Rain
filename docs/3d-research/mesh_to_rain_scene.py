"""Convert a textured mesh to rain triangle soup with optional vertex colors.

Texture is sampled once per vertex; this is a compact diagnostic approximation,
not a replacement for per-fragment texture filtering. Requires numpy, Pillow,
and trimesh. Input assets and their licenses remain the caller's responsibility.
"""
import argparse
import base64
import io
import json
from pathlib import Path

import numpy as np
import trimesh

from colmap_camera import align_colmap


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('mesh', type=Path)
    parser.add_argument('output', type=Path)
    parser.add_argument('--faces', type=Path, help='optional NumPy array of selected face indices')
    parser.add_argument('--scale', type=float, default=1, help='metres per source unit')
    parser.add_argument('--translate', type=float, nargs=3, default=[0, 0, 0], metavar=('X', 'Y', 'Z'))
    parser.add_argument('--texture', action='store_true', help='embed a 2048 px texture and per-vertex UVs')
    parser.add_argument('--colmap-images', type=Path, help='COLMAP images.bin')
    parser.add_argument('--colmap-cameras', type=Path, help='COLMAP cameras.bin')
    parser.add_argument('--image-name', help='registered camera image name')
    parser.add_argument('--ground-y', type=float, help='assumed source-space ground level')
    parser.add_argument('--camera-height', type=float, default=1.65, help='assumed camera height in metres')
    args = parser.parse_args()
    if not np.isfinite(args.scale) or args.scale <= 0 or not np.isfinite(args.translate).all():
        parser.error('scale must be positive and all transforms must be finite')
    mesh = trimesh.load(args.mesh, force='mesh', process=False)
    faces = np.asarray(mesh.faces)
    if args.faces:
        indices = np.load(args.faces, allow_pickle=False)
        if indices.ndim != 1 or not np.issubdtype(indices.dtype, np.integer) or not len(indices):
            parser.error('face indices must be a nonempty integer array')
        if indices.min() < 0 or indices.max() >= len(faces):
            parser.error('face index outside mesh')
        faces = faces[indices]
    vertices = np.asarray(mesh.vertices)[faces.reshape(-1)]
    if not np.isfinite(vertices).all():
        parser.error('mesh vertices must be finite')
    calibration = [args.colmap_images, args.colmap_cameras, args.image_name, args.ground_y]
    if any(v is not None for v in calibration):
        if any(v is None for v in calibration):
            parser.error('COLMAP alignment requires images, cameras, image name and ground Y')
        if args.scale != 1 or any(args.translate):
            parser.error('scale and translation cannot be combined with COLMAP alignment')
        try:
            vertices, camera = align_colmap(vertices, args.colmap_images, args.colmap_cameras,
                                             args.image_name, args.ground_y, args.camera_height)
        except (ValueError, OSError) as exc:
            parser.error(str(exc))
        result = {'positions': np.round(vertices, 6).reshape(-1).tolist(), 'camera': camera}
    else:
        result = {'positions': np.round(vertices * args.scale, 6).reshape(-1).tolist(),
                  'translation': args.translate}
    uv = getattr(mesh.visual, 'uv', None)
    material = getattr(mesh.visual, 'material', None)
    image = getattr(material, 'image', None)
    if uv is not None and image is not None:
        uv = np.asarray(uv)[faces.reshape(-1)]
        if not np.isfinite(uv).all():
            parser.error('texture coordinates must be finite')
        pixels = np.asarray(image.convert('RGB'))
        x = np.clip(np.rint(uv[:, 0] * (pixels.shape[1] - 1)).astype(int), 0, pixels.shape[1] - 1)
        y = np.clip(np.rint((1 - uv[:, 1]) * (pixels.shape[0] - 1)).astype(int), 0, pixels.shape[0] - 1)
        result['colors'] = np.round(pixels[y, x].reshape(-1) / 255, 4).tolist()
        if args.texture:
            preview = image.convert('RGB')
            preview.thumbnail((2048, 2048))
            encoded = io.BytesIO()
            preview.save(encoded, format='JPEG', quality=92)
            result['texture'] = 'data:image/jpeg;base64,' + base64.b64encode(encoded.getvalue()).decode('ascii')
            result['uvs'] = np.round(uv.reshape(-1), 6).tolist()
    elif mesh.visual.kind == 'vertex':
        colors = np.asarray(mesh.visual.vertex_colors)[faces.reshape(-1), :3]
        result['colors'] = np.round(colors.reshape(-1) / 255, 4).tolist()
    if args.texture and 'texture' not in result:
        parser.error('input mesh has no usable UV texture')
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(result, separators=(',', ':')), encoding='utf-8')
    print(f'{len(faces)} triangles; vertex colors: {"colors" in result}')


if __name__ == '__main__':
    main()
