"""Assemble selected Poly Haven CC0 facade modules for the rain scene.

Uses the downloaded glTF scene and its source materials. Geometry is batched by
base-color texture for the existing diagnostic viewer; it is not a PBR importer.
"""
import argparse
import base64
import io
import json
from pathlib import Path

import numpy as np
import trimesh


def main():
    ap=argparse.ArgumentParser(description=__doc__)
    ap.add_argument('gltf',type=Path)
    ap.add_argument('output',type=Path)
    ap.add_argument('--boundary',type=Path,required=True)
    ap.add_argument('--road-dir',type=Path,help='downloaded Poly Haven asphalt_01 1K JPEG maps')
    ap.add_argument('--road-output',type=Path,help='destination for the road material JSON')
    args=ap.parse_args()
    scene=trimesh.load(args.gltf,process=False)
    if not isinstance(scene,trimesh.Scene):
        raise ValueError('Expected the original modular glTF scene')
    groups={}
    angle=np.deg2rad(40.0);cs=np.cos(angle);sn=np.sin(angle)
    def orient(p):
        q=p.copy();x=p[:,0];z=p[:,2]-9
        q[:,0]=cs*x+sn*z;q[:,2]=11.5-sn*x+cs*z
        return q
    def add(node,transform):
        matrix,geometry=scene.graph[node]
        mesh=scene.geometry[geometry].copy();mesh.apply_transform(matrix)
        uv=np.asarray(mesh.visual.uv)
        material=mesh.visual.material
        texture=getattr(material,'baseColorTexture',None)
        if texture is None or uv.shape!=(len(mesh.vertices),2):
            raise ValueError(f'Missing texture or UV on {node}')
        name=material.name
        if name not in groups:
            image=io.BytesIO();texture.convert('RGB').save(image,format='JPEG',quality=94)
            groups[name]={'positions':[],'uvs':[],
                'texture':'data:image/jpeg;base64,'+base64.b64encode(image.getvalue()).decode('ascii'),
                'textureWrap':'repeat'}
            for key,source in [('normalTexture','normalTexture'),('armTexture','metallicRoughnessTexture')]:
                tex=getattr(material,source,None)
                if tex is not None:
                    encoded=io.BytesIO();tex.convert('RGB').save(encoded,format='JPEG',quality=94)
                    groups[name][key]='data:image/jpeg;base64,'+base64.b64encode(encoded.getvalue()).decode('ascii')
        vertices=orient(transform(np.asarray(mesh.vertices)))[mesh.faces.reshape(-1)]
        groups[name]['positions'].extend(np.round(vertices,5).reshape(-1).tolist())
        groups[name]['uvs'].extend(np.round(uv[mesh.faces.reshape(-1)],5).reshape(-1).tolist())
    modules=[('large',0),('medium',4),('small',8)]
    for floor in range(2):
        for col in range(3):
            kind,source_x=modules[(col+floor)%3]
            if floor==0 and col==1:
                source_x=16;source_y=0
                nodes=['wall_door_centered_large_01','door_centered_large_2','door_centered_large_01_3']
            else:
                source_y=4
                nodes=[f'wall_window_centered_{kind}_01',f'window_centered_{kind}_2',
                       f'window_centered_{kind}_01_3']
            def front(p,source_x=source_x,source_y=source_y,col=col,floor=floor):
                q=p.copy();q[:,0]+=col*3-4.5-source_x;q[:,1]+=floor*3-source_y;q[:,2]+=9
                return q
            for node in nodes:add(node,front)
        def side(p,floor=floor):
            q=p.copy();q[:,0]=4.5+p[:,2];q[:,1]=p[:,1]+floor*3;q[:,2]=9+(p[:,0]+20)
            return q
        add('wall_standard_standard_01',side)
    for col in range(3):
        def roof(p,col=col):
            q=p.copy();q[:,0]=p[:,0]+20+col*3-4.5;q[:,1]=6;q[:,2]=9+p[:,1]
            return q
        add('wall_standard_standard_01',roof)
        def trim(p,col=col):
            q=p.copy();q[:,0]+=20+col*3-4.5;q[:,2]+=9
            return q
        add('cornice01_standard_standard_01',trim)
    args.output.parent.mkdir(parents=True,exist_ok=True)
    args.output.write_text(json.dumps(list(groups.values()),separators=(',',':')),encoding='utf-8')
    boxes=[]
    for col in range(3):
        xs=[-4.5+3*col,-1.5+3*col]
        corners=orient(np.array([[x,0,z] for x in xs for z in (8.75,12.)]))
        boxes.append({'min':[float(corners[:,0].min()),0,float(corners[:,2].min())],
                      'max':[float(corners[:,0].max()),6.2,float(corners[:,2].max())]})
    args.boundary.write_text(json.dumps(boxes),encoding='utf-8')
    if bool(args.road_dir)!=bool(args.road_output):
        ap.error('--road-dir and --road-output must be supplied together')
    if args.road_dir:
        road={}
        for key,kind in [('color','diff'),('normal','nor_gl'),('height','disp')]:
            image=(args.road_dir/f'asphalt_01_{kind}_1k.jpg').read_bytes()
            road[key]='data:image/jpeg;base64,'+base64.b64encode(image).decode('ascii')
        args.road_output.write_text(json.dumps(road,separators=(',',':')),encoding='utf-8')
    print('Materials:',[(name,len(g['positions'])//9) for name,g in groups.items()])
    print('Visible facade: 9 x 6 m, rotated 40 degrees; three approximate collision boxes')

if __name__=='__main__':
    main()
