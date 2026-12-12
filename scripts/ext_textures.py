"""Exterior PBR textures for the campus (public/tex) from CC0 Poly Haven scans, recoloured to the real site palette
(see make_textures.py for where each colour was sampled). Replaces the old flat vector maps.

    python3 scripts/ext_textures.py <VrajPlatinum_render dir> <out dir>
Writes <name>.jpg (sRGB albedo), <name>_n.jpg (OpenGL normal), <name>_r.jpg (roughness) at 1024 px.
"""
import sys, os
from PIL import Image, ImageStat

W, OUT = sys.argv[1], sys.argv[2]
os.makedirs(OUT, exist_ok=True)
PH = os.path.join(W, 'assets', 'ph', 'textures')
TX = os.path.join(W, 'assets', 'tex')


def hexrgb(h):
    return tuple(int(h[i:i + 2], 16) for i in (1, 3, 5))


def tint(img, target, contrast):
    g = img.convert('RGB')
    mean = ImageStat.Stat(g).mean
    tr = hexrgb(target)
    lut = []
    for c in range(3):
        m = max(mean[c], 1)
        lut += [max(0, min(255, int(round(tr[c] * (1 + contrast * (v / m - 1)))))) for v in range(256)]
    return g.point(lut)


def make(name, src, color, contrast=0.5, rscale=1.0, rbias=0.0, size=1024, local=None):
    if local:
        diff = os.path.join(TX, local)
        nor = rgh = None
    else:
        diff, nor, rgh = (os.path.join(PH, src, f'{src}_{k}_2k.jpg') for k in ('diff', 'nor_gl', 'rough'))
    tint(Image.open(diff), color, contrast).resize((size, size), Image.LANCZOS).save(os.path.join(OUT, name + '.jpg'), quality=86)
    if nor and os.path.exists(nor):
        Image.open(nor).convert('RGB').resize((size, size), Image.LANCZOS).save(os.path.join(OUT, name + '_n.jpg'), quality=88)
    if rgh and os.path.exists(rgh):
        Image.open(rgh).convert('L').point(lambda v: max(0, min(255, int(v * rscale + rbias * 255)))) \
            .resize((size // 2, size // 2), Image.LANCZOS).save(os.path.join(OUT, name + '_r.jpg'), quality=88)
    print(name)


make('white', 'grey_plaster_02', '#ECEAE5', 0.28, 0.5, 0.45)          # plaster / balcony bands
make('lightgrey', 'grey_plaster_02', '#D3D3CF', 0.3, 0.5, 0.45)       # stilts / soffits
make('charcoal', 'plaster_grey_04', '#5C5D61', 0.55, 0.6, 0.35)       # sand-finish charcoal piers
make('wood', 'wood_planks', '#7A563D', 0.85, 0.7, 0.15)               # walnut HPL fascia strips
make('stone', 'rectangular_facade_tiles', '#D4D0C8', 0.55, 0.6, 0.05) # large-format porcelain signage wall
make('bronze', 'metal_plate', '#A8875F', 0.5, 0.6, 0.1)               # champagne bronze panel
make('paver', 'rectangular_paving', '#BDB7AC', 0.65)                  # walkway pavers
make('lawn', 'leafy_grass', '#6E9150', 0.7)                           # lawn
make('asphalt', 'asphalt_02', '#55585C', 0.6)                         # roads
