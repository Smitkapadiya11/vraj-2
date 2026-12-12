"""CC0 PBR texture set for the real-time walkthrough (Poly Haven textures, CC0).

    python3 pbr_textures.py <VrajPlatinum_render dir> <out dir>

For every walkthrough material writes tileable WebP maps (colour already tinted to the sample-flat palette,
OpenGL normal, roughness) plus materials.json that Walkthrough.ts turns into MeshStandardMaterials.
UVs of architectural surfaces are world-space metres (pbr_bake.py), so `tile` = metres per texture repeat.
"""
import sys, os, json, math, random
from PIL import Image, ImageDraw, ImageFilter, ImageOps, ImageStat

W, OUT = sys.argv[1], sys.argv[2]
os.makedirs(OUT, exist_ok=True)
PH = os.path.join(W, 'assets', 'ph', 'textures')
TX = os.path.join(W, 'assets', 'tex')
random.seed(7)


def ph(name, kind):
    return os.path.join(PH, name, f'{name}_{kind}_2k.jpg')


def hexrgb(h):
    return tuple(int(h[i:i + 2], 16) for i in (1, 3, 5))


def tint(img, target, contrast=1.0, gray=False):
    """recolour a texture so its mean is `target` (sRGB), keeping detail scaled by `contrast`.
    gray: keep only the luminance detail (strongly coloured scans, e.g. a teal towel, would clip one channel)"""
    g = img.convert('L').convert('RGB') if gray else img.convert('RGB')
    mean = ImageStat.Stat(g).mean
    tr = hexrgb(target)
    lut = []
    for c in range(3):
        m = max(mean[c], 1)
        lut += [max(0, min(255, int(round(tr[c] * (1 + contrast * (v / m - 1)))))) for v in range(256)]
    return g.point(lut)


def save(img, name, size):
    img = img.convert('RGB').resize((size, size), Image.LANCZOS)
    p = os.path.join(OUT, name + '.webp')
    img.save(p, quality=84, method=5)
    return name + '.webp'


def rough_img(path, scale=1.0, bias=0.0):
    r = Image.open(path).convert('L')
    return r.point(lambda v: max(0, min(255, int(v * scale + bias * 255))))


MATS = {}


def std(mname, src, tile, color=None, contrast=1.0, rough=None, rscale=1.0, rbias=0.0, metal=0.0, ns=1.0, size=1024, src_dir='ph', gray=True):
    """src: Poly Haven set name (diff / nor_gl / rough) or a file in assets/tex"""
    if src_dir == 'ph':
        diff, nor, rgh = ph(src, 'diff'), ph(src, 'nor_gl'), ph(src, 'rough')
    else:
        diff = os.path.join(TX, f'{src}_Diffuse_2k.jpg')
        nor = os.path.join(TX, f'{src}_nor_gl_2k.jpg')
        rgh = None
    d = Image.open(diff)
    if color:
        d = tint(d, color, contrast, gray)
    e = dict(map=save(d, f'{mname}_c', size), tile=tile, metal=metal)
    if nor and os.path.exists(nor):
        e['normalMap'] = save(Image.open(nor), f'{mname}_n', size)
        e['normalScale'] = ns
    if rough is None and rgh and os.path.exists(rgh):
        e['roughnessMap'] = save(rough_img(rgh, rscale, rbias), f'{mname}_r', size // 2)
        e['roughness'] = 1.0
    else:
        e['roughness'] = rough if rough is not None else 0.6
    MATS[mname] = e


# ------------------------------------------------------------------ floor: 600x600 glossy vitrified tiles (marble look), 2 mm grout
def vitrified(mname, src, color, tile_mm=600, n=2, px=2048, grout='#cfc8bc'):
    base = tint(Image.open(ph(src, 'diff')), color, 0.55)
    tp = px // n
    gw = max(2, round(px * 2 / (tile_mm * n)))
    col = Image.new('RGB', (px, px), grout)
    nor = Image.new('RGB', (px, px), (128, 128, 255))
    rgh = Image.new('L', (px, px), 150)
    for i in range(n):
        for j in range(n):
            x0, y0 = random.randint(0, base.width - tp), random.randint(0, base.height - tp)
            cr = base.crop((x0, y0, x0 + tp, y0 + tp)).rotate(random.choice([0, 90, 180, 270]))
            # tiny per-tile shade variation like real batches
            k = 1 + random.uniform(-0.025, 0.025)
            cr = cr.point(lambda v: max(0, min(255, int(v * k))))
            col.paste(cr.crop((gw, gw, tp - gw, tp - gw)), (i * tp + gw, j * tp + gw))
            ImageDraw.Draw(rgh).rectangle((i * tp + gw, j * tp + gw, (i + 1) * tp - gw - 1, (j + 1) * tp - gw - 1), fill=22)
            d = ImageDraw.Draw(nor)
            # bevelled tile edge -> groove in the normal map
            d.rectangle((i * tp, j * tp, i * tp + gw, (j + 1) * tp), fill=(90, 128, 240))
            d.rectangle(((i + 1) * tp - gw, j * tp, (i + 1) * tp, (j + 1) * tp), fill=(166, 128, 240))
            d.rectangle((i * tp, j * tp, (i + 1) * tp, j * tp + gw), fill=(128, 166, 240))
            d.rectangle((i * tp, (j + 1) * tp - gw, (i + 1) * tp, (j + 1) * tp), fill=(128, 90, 240))
    MATS[mname] = dict(map=save(col, f'{mname}_c', px), normalMap=save(nor, f'{mname}_n', px // 2), normalScale=0.6,
                       roughnessMap=save(rgh, f'{mname}_r', px // 2), roughness=1.0, metal=0.0, tile=tile_mm * n / 1000, reflect=True)


def zebra(mname, px=1024):
    im = Image.new('L', (px, px), 235)
    d = ImageDraw.Draw(im)
    for k in range(-4, 30):
        pts = []
        for y in range(0, px + 8, 8):
            x = k * px / 18 + 22 * math.sin(y / px * 2 * math.pi * 2 + k * 0.7) + 10 * math.sin(y / px * 2 * math.pi * 5 + k)
            pts.append((x, y))
        w = px / 52 * (1 + 0.5 * math.sin(k * 1.3))
        d.line(pts, fill=18, width=int(w))
    im = im.filter(ImageFilter.GaussianBlur(1.2))
    lin = Image.open(ph('fabric_leather_02', 'nor_gl'))
    MATS[mname] = dict(map=save(im, f'{mname}_c', px), normalMap=save(lin, f'{mname}_n', 512), normalScale=0.3, roughness=0.92, metal=0, tile=0.6)


def flat(mname, color, rough, metal=0.0, emissive=None, ei=0.0):
    e = dict(color=color, roughness=rough, metal=metal)
    if emissive:
        e['emissive'] = emissive
        e['emissiveIntensity'] = ei
    MATS[mname] = e


# ------------------------------------------------------------------ the palette of the real sample flat (brochure photos)
vitrified('tile', 'marble_01', '#e9e3d8')                          # living/bed floors: glossy ivory 600x600
std('tile_b', 'anti_skid_tiles', 0.6, '#8f887e', 0.8)              # toilet floor
std('wetfloor', 'interior_tiles', 0.6, '#5d5a55', 0.8)             # wash / chokdi
std('wall', 'plastered_wall_04', 2.4, '#ece6dc', 0.35, rscale=0.6, rbias=0.35, ns=0.35, size=1024)
std('w_gypsum', 'plastered_wall_04', 2.4, '#f1ede6', 0.3, rscale=0.6, rbias=0.35, ns=0.3)
std('wallcap', 'plastered_wall_04', 2.4, '#2c2e31', 0.4, rscale=0.6, rbias=0.3, ns=0.35)
std('laminate', 'laminate_floor_02', 1.6, '#cbbfae', 0.7, gray=False)
std('oak', 'kitchen_wood', 1.2, '#9a6a3e', 0.9, ns=0.5, gray=False)
std('w_doorleaf', 'kitchen_wood', 1.2, '#b8956b', 0.8, ns=0.4, gray=False)
std('walnut', 'black_walnut_veneer_01', 1.2, '#3b2417', 1.0, rough=0.42, src_dir='tex', gray=False)
std('w_maindoor', 'american_walnut_veneer', 1.2, '#4a2a17', 1.0, rough=0.35, src_dir='tex', gray=False)
std('deck', 'kitchen_wood', 1.0, '#6b3f22', 1.0, ns=0.6, gray=False)
std('granite', 'granite_tile', 1.0, '#151516', 1.2, rough=0.18)
std('linen', 'rough_linen', 0.5, '#e6e0d4', 0.6, rough=0.95, src_dir='tex')
std('duvet', 'rough_linen', 0.5, '#57504a', 0.6, rough=0.95, src_dir='tex')
std('beigefab', 'rough_linen', 0.5, '#b3a38e', 0.7, rough=0.95, src_dir='tex')
std('w_drape', 'rough_linen', 0.6, '#3a3937', 0.8, rough=0.95, src_dir='tex')
std('greyfab', 'quatrefoil_jacquard_fabric', 0.5, '#7c7a76', 0.8, rough=0.95, src_dir='tex')
std('sofa', 'velour_velvet', 0.4, '#c24a1c', 0.6, rough=0.85, ns=0.6, src_dir='tex')
std('rug_v2', 'terry_cloth', 0.5, '#bdb3a4', 0.8, rough=1.0, src_dir='tex')
std('w_shag', 'terry_cloth', 0.4, '#c9c0b2', 0.9, rough=1.0, ns=1.4, src_dir='tex')
zebra('zebra')
# plain finishes (no texture needed at walking distance)
flat('base', '#efe9df', 0.85)
flat('ac', '#f5f5f2', 0.35)
flat('black', '#161616', 0.4)
flat('frame', '#262626', 0.4)
flat('frame_b', '#262626', 0.4)
flat('w_blackmetal', '#1d1d1d', 0.35, 0.6)
flat('w_figure', '#151515', 0.35, 0.6)
flat('ceramic', '#f3f2ee', 0.12)
flat('charcoal_b', '#4a4c51', 0.85)
flat('dgrey', '#3d3f44', 0.5)
flat('lgrey', '#c2bfb7', 0.4)
flat('orange', '#c55d2b', 0.45)
flat('w_orange', '#c9561f', 0.55)
flat('rust', '#7a3b22', 0.4)
flat('screen', '#0a0b0d', 0.08)
flat('slab_b', '#d9d2c6', 0.9)
flat('steel', '#c3c7cb', 0.28, 1.0)
flat('w_handle', '#bfbfbf', 0.22, 1.0)
flat('w_clock', '#f4f4f1', 0.3)
flat('w_whitetop', '#f3f1ec', 0.22)
flat('w_sheer', '#f4f1ea', 0.9)
flat('leaf2', '#4c7a33', 0.7)
flat('shade', '#f2e2c6', 0.8, emissive='#ffe2b8', ei=1.6)
flat('downlight', '#ffffff', 0.5, emissive='#fff4e6', ei=6.0)
flat('led', '#ffd29a', 0.5, emissive='#ffc98a', ei=4.0)
flat('w_ledstrip', '#ffffff', 0.5, emissive='#fff1dc', ei=7.0)
flat('w_warmled', '#ffd3a0', 0.5, emissive='#ffc185', ei=6.0)

json.dump(MATS, open(os.path.join(OUT, 'materials.json'), 'w'), indent=1)
print(len(MATS), 'materials')
