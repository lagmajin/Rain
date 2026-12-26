"""Convert Grab3D CC0 Row Houses to the existing rain scene mesh format."""
import argparse
import base64
import io
import json
from pathlib import Path

import numpy as np
import trimesh


def data_url(image):
    buffer = io.BytesIO()
    image.convert('RGB').save(buffer, format='JPEG', quality=94)
    return 'data:image/jpeg;base64,' + base64.b64encode(buffer.getvalue()).decode('ascii')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path)
    parser.add_argument('output', type=Path)
    parser.add_argument('--boundary', required=True, type=Path)
    args = parser.parse_args()
    scene = trimesh.load(args.source, force='scene', process=False)
    groups = {}
    # The modeled street frontage faces local +Z; turn it towards the camera.
    angle = np.deg2rad(160)
    cosine, sine = np.cos(angle), np.sin(angle)
    def place(points):
        points = np.asarray(points) * .72
        return np.column_stack((cosine * points[:, 0] + sine * points[:, 2],
                                points[:, 1], 15 - sine * points[:, 0] + cosine * points[:, 2]))

    for node in scene.graph.nodes_geometry:
        matrix, geometry = scene.graph[node]
        mesh = scene.geometry[geometry].copy()
        mesh.apply_transform(matrix)
        material = mesh.visual.material
        name = material.name or geometry
        if name not in groups:
            group = {'positions': []}
            texture = getattr(material, 'baseColorTexture', None)
            if texture is not None and getattr(mesh.visual, 'uv', None) is not None:
                group.update(texture=data_url(texture), uvs=[], textureWrap='repeat')
                for key, attr in [('normalTexture', 'normalTexture'), ('armTexture', 'metallicRoughnessTexture')]:
                    image = getattr(material, attr, None)
                    if image is not None:
                        group[key] = data_url(image)
            else:
                group['colors'] = []
            groups[name] = group
        group = groups[name]
        indices = mesh.faces.reshape(-1)
        group['positions'].extend(np.round(place(mesh.vertices)[indices], 5).reshape(-1).tolist())
        if 'uvs' in group:
            group['uvs'].extend(np.round(np.asarray(mesh.visual.uv)[indices], 5).reshape(-1).tolist())
        else:
            factor = getattr(material, 'baseColorFactor', None)
            color = np.asarray(factor[:3] if factor is not None else [180, 180, 180], dtype=float) / 255.
            group['colors'].extend(np.tile(color, len(indices)).round(5).tolist())
    args.output.write_text(json.dumps(list(groups.values()), separators=(',', ':')), encoding='utf-8')
    # Three conservative boxes approximate the main facade. Protrusions are visual only.
    boxes = []
    for lo, hi in [(-9.35, -3.1), (-3.1, 3.1), (3.1, 9.35)]:
        corners = place([[x, 0, z] for x in (lo, hi) for z in (-4.8, 4.8)])
        boxes.append({'min': [float(corners[:, 0].min()), 0, float(corners[:, 2].min())],
                      'max': [float(corners[:, 0].max()), 7.45, float(corners[:, 2].max())]})
    args.boundary.write_text(json.dumps(boxes), encoding='utf-8')
    print(f'{len(groups)} materials, {sum(len(g["positions"]) // 9 for g in groups.values())} triangles; three approximate boundary boxes')


if __name__ == '__main__':
    main()
