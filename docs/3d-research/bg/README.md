# Background HDRIs

These files are used by `rain3d-proto.html` with `?bg=<name>`.

| File | Name | Source | License |
|---|---|---|---|
| `vignaioli_night.hdr` (2K, 6.8 MB) | Vignaioli Night by Greg Zaal | https://polyhaven.com/a/vignaioli_night | CC0 (public domain, no credit needed) |

Source file: `https://dl.polyhaven.org/file/ph-assets/HDRIs/hdr/2k/vignaioli_night_2k.hdr`

## Usage

- `rain3d-proto.html?bg=vignaioli_night` + `rain3d-proto.html?bg=vignaioli_night&mode=storm`
- The page reads `bg/<name>.hdr` with a synchronous `XMLHttpRequest`. A local `file://` page
  needs the Chromium flag `--allow-file-access-from-files` (the render script sets it), or
  serve `docs/3d-research` with a local HTTP server.
- Tuning: `BG_ROT` turns the panorama around the vertical axis; `BG_GAIN` scales its brightness
  (the HDRI is much brighter than the procedural sky, so the default is 0.045).
