"""pbr_bake.py output -> public/walk (real-time PBR walkthrough).

    python3 blender/walk/pbr_post.py <pbr_out_dir> <public/walk dir>
Needs: pip install oidn OpenEXR opencv-python pillow numpy

  lm_<i>.exr  irradiance (Cycles diffuse direct+indirect, albedo 1)  -> OIDN denoise (lightmap mode) ->
              8-bit sRGB of (L / SCALE), gutters filled with the nearest baked texel -> lm_<i>.webp (+ _m half size)
  lm.json     { scale: SCALE, atlases: n }   (three: lightMapIntensity = SCALE * pi)
  tex/*       copied; Blender PNGs -> WebP
"""
import sys, os, glob, json, shutil, ctypes
import numpy as np
import cv2
import OpenEXR
import oidn
from PIL import Image

SRC, DST = sys.argv[1], sys.argv[2]
os.makedirs(os.path.join(DST, 'tex'), exist_ok=True)
_lib = [v for v in vars(oidn).values() if isinstance(v, ctypes.CDLL)][0]
_lib.oidnSetFilter1b.argtypes = [ctypes.c_void_p, ctypes.c_char_p, ctypes.c_bool]


def read_exr(p):
    with OpenEXR.File(p) as f:
        ch = f.channels()
        if 'RGB' in ch:
            a = ch['RGB'].pixels
        elif 'RGBA' in ch:
            a = ch['RGBA'].pixels[..., :3]
        else:
            a = np.stack([ch[k].pixels for k in ('R', 'G', 'B')], -1)
    return np.ascontiguousarray(a.astype(np.float32))


def denoise(c):
    h, w, _ = c.shape
    out = np.zeros_like(c)
    d = oidn.NewDevice(); oidn.CommitDevice(d)
    f = oidn.NewFilter(d, 'RTLightmap')
    oidn.SetSharedFilterImage(f, 'color', c, oidn.FORMAT_FLOAT3, w, h)
    oidn.SetSharedFilterImage(f, 'output', out, oidn.FORMAT_FLOAT3, w, h)
    oidn.CommitFilter(f); oidn.ExecuteFilter(f)
    oidn.ReleaseFilter(f); oidn.ReleaseDevice(d)
    return out


exrs = sorted(glob.glob(os.path.join(SRC, 'lm_*.exr')), key=lambda p: int(os.path.basename(p)[3:-4]))
raw = [read_exr(p) for p in exrs]
# one global scale so all atlases match: 99.9th percentile of lit texels maps to 0.95
lit = np.concatenate([r[r.max(-1) > 1e-4].ravel() for r in raw])
SCALE = float(np.percentile(lit, 99.9) / 0.95) if lit.size else 1.0
print('scale', round(SCALE, 4))
for p, c in zip(exrs, raw):
    n = os.path.basename(p)[:-4]
    empty = c.max(-1) <= 1e-5
    dn = denoise(c)
    dn[empty] = 0
    v = np.clip(dn / SCALE, 0, 1)
    srgb = np.where(v <= 0.0031308, v * 12.92, 1.055 * np.power(v, 1 / 2.4) - 0.055)
    a8 = (srgb * 255 + 0.5).astype(np.uint8)
    if empty.any() and not empty.all():
        # fill gutters: nearest baked texel (no dark seams under mipmapping)
        _, lab = cv2.distanceTransformWithLabels(empty.astype(np.uint8), cv2.DIST_L2, 5, labelType=cv2.DIST_LABEL_PIXEL)
        ys, xs = np.nonzero(~empty)
        idx = np.zeros(lab.max() + 1, np.int64)
        lv = lab[~empty]
        idx[lv] = np.arange(lv.size)
        sel = idx[lab]
        a8 = a8[ys[sel], xs[sel]]
    im = Image.fromarray(a8)          # EXR rows are top-down like glTF UV space with flipY=false
    im.save(os.path.join(DST, n + '.webp'), quality=88, method=5)
    im.resize((im.width // 2, im.height // 2), Image.LANCZOS).save(os.path.join(DST, n + '_m.webp'), quality=85, method=5)
    print(n, im.size, round(float(dn.mean()), 4))
json.dump({'scale': round(SCALE, 5), 'atlases': len(exrs)}, open(os.path.join(DST, 'lm.json'), 'w'))

# textures
T = os.path.join(SRC, 'tex')
assets = json.load(open(os.path.join(T, 'assets.json')))
for f in os.listdir(T):
    s = os.path.join(T, f)
    if f.endswith('.png'):
        im = Image.open(s)
        im = im.convert('RGB')
        im.save(os.path.join(DST, 'tex', f[:-4] + '.webp'), quality=84, method=5)
    elif f.endswith(('.webp', '.json')):
        shutil.copy(s, os.path.join(DST, 'tex', f))
for k, e in assets.items():
    for key in ('map', 'normalMap', 'orm'):
        if e.get(key, '').endswith('.png'):
            e[key] = e[key][:-4] + '.webp'
json.dump(assets, open(os.path.join(DST, 'tex', 'assets.json'), 'w'), indent=1)
for f in ('colliders.json',):
    shutil.copy(os.path.join(SRC, f), os.path.join(DST, f))
print('done')
