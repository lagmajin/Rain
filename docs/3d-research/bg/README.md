# Background HDRIs

These files are used by `rain3d-proto.html` with `?bg=<name>`.

| File | Name | Source | License |
|---|---|---|---|
| `vignaioli_night.hdr` (4K, 26.9 MB) | Vignaioli Night by Greg Zaal | https://polyhaven.com/a/vignaioli_night | CC0 (public domain, no credit needed) |

Source file: `https://dl.polyhaven.org/file/ph-assets/HDRIs/hdr/4k/vignaioli_night_4k.hdr` (4096x2048). The earlier 2K file (6.8 MB) was used up to prototype v26.

## Usage

- `rain3d-proto.html?bg=vignaioli_night` + `rain3d-proto.html?bg=vignaioli_night&mode=storm`
- The page reads `bg/<name>.hdr` with a synchronous `XMLHttpRequest`. A local `file://` page
  needs the Chromium flag `--allow-file-access-from-files` (the render script sets it), or
  serve `docs/3d-research` with a local HTTP server.
- Tuning: `BG_ROT = 0.3004` turns the panorama so the lamp at u = 0.506 sits at the camera lamp's azimuth;
  `BG_GAIN = 0.06` scales the HDRI brightness (the HDRI is much brighter than the procedural sky).
- With the HDRI background the procedural lamp is raised so its bulb lines up with that real lamp,
  and the procedural halo is turned off, so the real lamp core is the bright source.
