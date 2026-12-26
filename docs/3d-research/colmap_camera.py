"""Read a COLMAP binary pinhole camera and align it with the rain camera.

Assumptions: source Y is up, a caller-supplied Y is flat ground, and the
camera height is known. Roll and lens distortion are not reproduced.
"""
import math
import struct
from pathlib import Path

import numpy as np


def _quaternion_matrix(q):
    w, x, y, z = q
    length = math.sqrt(w*w + x*x + y*y + z*z)
    if not math.isfinite(length) or length < 1e-12:
        raise ValueError('invalid COLMAP quaternion')
    w, x, y, z = (v / length for v in (w, x, y, z))
    return np.array([[1-2*y*y-2*z*z, 2*x*y-2*w*z, 2*x*z+2*w*y],
                     [2*x*y+2*w*z, 1-2*x*x-2*z*z, 2*y*z-2*w*x],
                     [2*x*z-2*w*y, 2*y*z+2*w*x, 1-2*x*x-2*y*y]])


def _read_image(path, target):
    with Path(path).open('rb') as f:
        count, = struct.unpack('<Q', f.read(8))
        for _ in range(count):
            image_id, *pose, camera_id = struct.unpack('<i7di', f.read(64))
            name = bytearray()
            while True:
                ch = f.read(1)
                if not ch:
                    raise ValueError('truncated COLMAP image name')
                if ch == b'\0':
                    break
                name.extend(ch)
            points, = struct.unpack('<Q', f.read(8))
            f.seek(points * 24, 1)
            if name.decode('utf-8') == target:
                return camera_id, _quaternion_matrix(pose[:4]), np.array(pose[4:])
    raise ValueError(f'image not found in COLMAP data: {target}')


def _read_camera(path, target):
    # Number of parameters for the COLMAP models. Only undistorted pinhole
    # cameras are accepted for projection, but other records can be skipped.
    counts = {0: 3, 1: 4, 2: 4, 3: 5, 4: 8, 5: 8, 6: 12, 7: 5, 8: 4, 9: 5, 10: 12}
    with Path(path).open('rb') as f:
        count, = struct.unpack('<Q', f.read(8))
        for _ in range(count):
            camera_id, model, width, height = struct.unpack('<iiQQ', f.read(24))
            if model not in counts:
                raise ValueError(f'unsupported COLMAP model id {model}')
            params = struct.unpack('<' + 'd' * counts[model], f.read(8 * counts[model]))
            if camera_id == target:
                if model not in (0, 1):
                    raise ValueError('use an undistorted SIMPLE_PINHOLE or PINHOLE camera')
                return width, height, params
    raise ValueError(f'COLMAP camera {target} not found')


def align_colmap(vertices, images_path, cameras_path, image_name, ground_y, camera_height=1.65, aspect=16/9):
    if not np.isfinite([ground_y, camera_height, aspect]).all() or camera_height <= 0 or aspect <= 0:
        raise ValueError('invalid ground, height or aspect')
    camera_id, rotation, translation = _read_image(images_path, image_name)
    width, height, intrinsics = _read_camera(cameras_path, camera_id)
    center = -rotation.T @ translation
    forward = rotation[2]
    horizontal = math.hypot(forward[0], forward[2])
    above_ground = center[1] - ground_y
    if horizontal < 1e-6 or above_ground <= 0:
        raise ValueError('camera must be above ground and not point vertically')
    scale = camera_height / above_ground
    z = np.array([forward[0] / horizontal, 0., forward[2] / horizontal])
    x = np.array([z[2], 0., -z[0]])
    vertices = np.asarray(vertices, dtype=np.float64)
    relative = vertices - center
    aligned = np.column_stack((relative @ x, vertices[:, 1] - ground_y, relative @ z)) * scale
    fx = intrinsics[0]
    if not math.isfinite(fx) or fx <= 0:
        raise ValueError('invalid focal length')
    # Preserve horizontal FOV and crop the source vertically to the output aspect.
    fov = math.degrees(2 * math.atan(width / (2 * fx * aspect)))
    aim_y = camera_height + 12 * forward[1] / horizontal
    if not 25 <= fov <= 110 or not -10 <= aim_y <= 10 or not .5 <= camera_height <= 4:
        raise ValueError('calibrated camera is outside renderer limits')
    metadata = {'fov': fov, 'aimX': 0, 'aimY': aim_y, 'cameraHeight': camera_height,
                'sourceImage': image_name, 'scaleAssumingHeight': scale, 'sourceGroundY': ground_y,
                'sourceWidth': width, 'sourceHeight': height,
                'note': 'Ground height and metric scale are assumed; camera roll and distortion are omitted.'}
    return aligned, metadata
