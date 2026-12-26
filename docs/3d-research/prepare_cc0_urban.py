"""Assemble Poly Haven's CC0 apartment modules into a staggered street facade."""
import argparse
import base64
import io
import json
from pathlib import Path
import numpy as np
import trimesh


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('source', type=Path)
    p.add_argument('output', type=Path)
    p.add_argument('--boundary', type=Path, required=True)
    args = p.parse_args()
    scene = trimesh.load(args.source, force='scene', process=False)
    groups = {}
    angle = np.deg2rad(28)
    c, s = np.cos(angle), np.sin(angle)
    def orient(v):
        x, y, z = v.T
        return np.column_stack((c*x+s*z, y, 13-s*x+c*z))
    def add(node, shift, transform=None):
        matrix, name = scene.graph[node]
        mesh = scene.geometry[name].copy()
        mesh.apply_transform(matrix)
        material = mesh.visual.material
        key = material.name
        if key not in groups:
            group = {'positions': []}
            texture = getattr(material, 'baseColorTexture', None)
            if texture is not None and getattr(mesh.visual, 'uv', None) is not None:
                group.update(uvs=[], textureWrap='repeat')
                for dest, attr in [('texture', 'baseColorTexture'), ('normalTexture', 'normalTexture'), ('armTexture', 'metallicRoughnessTexture')]:
                    img = getattr(material, attr, None)
                    if img is not None:
                        buf = io.BytesIO(); img.convert('RGB').save(buf, format='JPEG', quality=94)
                        group[dest] = 'data:image/jpeg;base64,'+base64.b64encode(buf.getvalue()).decode('ascii')
            else:
                group['colors'] = []
            groups[key] = group
        group = groups[key]
        ix = mesh.faces.reshape(-1)
        vertices = np.asarray(mesh.vertices)
        if transform is not None:
            vertices = transform(vertices)
        group['positions'].extend(np.round(orient(vertices+shift)[ix], 5).reshape(-1).tolist())
        if 'uvs' in group:
            group['uvs'].extend(np.round(np.asarray(mesh.visual.uv)[ix], 5).reshape(-1).tolist())
        else:
            factor = getattr(material, 'baseColorFactor', None)
            color = np.asarray(factor[:3] if factor is not None else [90, 110, 120], dtype=float)/255
            group['colors'].extend(np.tile(color, len(ix)).round(5).tolist())
    # Three 3m modules, each with a different facade depth.
    depths = [0, .7, .25]
    for col, (kind, sx) in enumerate([('large', 8), ('small', 12), ('double', 16)]):
        shift = [col*3-4.5-sx, -4, depths[col]]
        for node in [f'wall_window_centered_{kind}_01', f'window_centered_{kind}_2', f'window_centered_{kind}_01_3']:
            add(node, shift)
        upper = [shift[0], -5, shift[2]]
        for node in [f'wall_window_centered_{kind}_02', f'window_centered_{kind}_3', f'window_centered_{kind}_02_4']:
            add(node, upper)
        # Prominent upper cornice projects 43 cm from the wall.
        add('crown_standard_standard_01', [col*3-1.5, 2, depths[col]])
        # Close the roof using the kit's plaster panel, set back from its cornice.
        add('wall_standard_standard_01', [col*3-1.5, 6, depths[col]],
            lambda v: np.column_stack((v[:, 0], v[:, 2], v[:, 1])))
    for floor in range(2):
        add('wall_standard_standard_01', [4.5, floor*3, depths[-1]],
            lambda v: np.column_stack((v[:, 2], v[:, 1], -v[:, 0])))
    args.output.write_text(json.dumps(list(groups.values()), separators=(',', ':')), encoding='utf-8')
    boxes = []
    for col, depth in enumerate(depths):
        corners = orient(np.array([[x, 0, z] for x in (col*3-4.5, col*3-1.5) for z in (depth, depth+2.5)]))
        boxes.append({'min': [float(corners[:,0].min()), 0, float(corners[:,2].min())],
                      'max': [float(corners[:,0].max()), 6.75, float(corners[:,2].max())]})
    args.boundary.write_text(json.dumps(boxes), encoding='utf-8')
    print('materials', len(groups), 'triangles', sum(len(g['positions'])//9 for g in groups.values()))


if __name__ == '__main__':
    main()
