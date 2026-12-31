"""Vraj Platinum signature flat: builds a furnished 2 BHK (type A, B or C) from the brochure plan and bakes its light.
   blender -b -P flat.py -- <A|B|C> <preview|bake> [lightmap px] [samples]"""
import bpy, bmesh, sys, os, json, math, random, time, traceback
import numpy as np
from mathutils import Vector, Matrix, noise
a = sys.argv[sys.argv.index('--') + 1:]
T, MODE = a[0], a[1]
RES = int(a[2]) if len(a) > 2 else 2048
SPP = int(a[3]) if len(a) > 3 else 768
HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, 'out_' + T); os.makedirs(OUT, exist_ok=True)
MATS = json.load(open(os.path.join(HERE, 'materials.json')))
P = json.load(open(os.path.join(HERE, 'plans.json')))[T]
random.seed(11); pi = math.pi
H = 2.9
bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene; vl = bpy.context.view_layer
t00 = time.time()
def log(s):
    print('##', round(time.time() - t00), s, flush=True); open(os.path.join(OUT, 'log.txt'), 'a').write(f'{round(time.time()-t00)} {s}\n')
open(os.path.join(OUT, 'log.txt'), 'w').close()

# ------------------------------------------------------------------ plan
m_ = P['mpp']; xs = [v for r in P['rooms'] for v in (r['r'][0], r['r'][2])]; ys = [v for r in P['rooms'] for v in (r['r'][1], r['r'][3])]
CX, CY = (min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2
X = lambda p: (p - CX) * m_
Y = lambda p: -(p - CY) * m_
rooms = []
for r in P['rooms']:
    if r['kind'] == 'fb': continue
    x0, x1 = sorted((X(r['r'][0]), X(r['r'][2]))); y0, y1 = sorted((Y(r['r'][1]), Y(r['r'][3])))
    rooms.append(dict(id=r['id'], name=r['name'], kind=r['kind'], dim=r.get('dim'), m=[x0 + .03, x1 - .03, y0 + .03, y1 - .03]))
R = {r['id']: r['m'] for r in rooms}
L = R['living']
OPEN = {'A': dict(c=(2.55, .78), w=1.7), 'B': dict(c=(-2.03, 1.70), w=1.9), 'C': dict(c=(-2.49, 1.02), w=1.75)}[T]
doors = []
for d in P['doors']:
    x, y = X(d['c'][0]), Y(d['c'][1]); k = dict(c=(x, y), o=d['o'], w=d['w'], main=d.get('main'), open=d.get('open'))
    if T == 'B' and abs(x + 2.03) < .05 and abs(y + .9) < .1: continue
    if d['w'] > 2: k['c'] = OPEN['c']; k['w'] = OPEN['w']
    if T == 'B' and d['o'] == 'h' and 2 < x < 2.6: k.update(c=(R['bed2'][0] - .055, .53), o='v', w=.8)      # as in the brochure: the master bedroom opens from the dining side
    doors.append(k)
wins = []
DROP = {'A': [(-3.55, 3.54), (6.02, .24)], 'B': [(5.13, -.9), (-5.13, -.02)], 'C': [(-5.54, .11), (3.25, 3.7)]}[T]      # windows exactly where the brochure draws them: the wall shared with the next home is solid
for w in P['windows']:
    x, y = X(w['c'][0]), Y(w['c'][1])
    if any(abs(x - q[0]) < .1 and abs(y - q[1]) < .1 for q in DROP): continue
    k = dict(c=(x, y), o=w['o'], w=w['w'], sill=.75, head=2.35, kind='win')
    if w.get('vent'): k.update(sill=1.75, head=2.25, kind='vent')
    elif w.get('grill'): k.update(sill=1.0, head=2.2, kind='grill')
    elif w.get('low'): k.update(c=((L[0] + L[1]) / 2, y), w=(L[1] - L[0]) - .5, sill=.0, head=2.45, kind='slide')
    elif y < -2 and w['o'] == 'h':      # bedroom windows on the view side: wide and low
        rm = next(q for q in rooms if q['kind'] == 'bed' and q['m'][0] <= x <= q['m'][1] and q['m'][2] - .2 < y); q = rm['m']
        k.update(w=min(2.5, q[1] - q[0] - .8), c=((q[0] + q[1]) / 2 + (0 if T != 'B' or rm['id'] != 'bed1' else -.1), y), sill=.35, head=2.45)
    if T == 'C' and x > 4.5 and y > 2: k.update(sill=1.28, head=2.4, w=1.7, c=(x, 2.25))      # over the bed head
    wins.append(k)
low = next(w for w in wins if w['kind'] == 'slide')
WY = low['c'][1]
SIT = [L[0] - .05, L[1] + .05, WY - 1.38, WY - .1]           # the balcony in front of the living room
rooms.append(dict(id='roadbalcony', name='Balcony', kind='sit', dim=None, m=SIT)); R['roadbalcony'] = SIT

# ------------------------------------------------------------------ materials
def material(n):
    m = bpy.data.materials.get(n)
    if m: return m
    s = MATS[n]; m = bpy.data.materials.new(n); m.use_nodes = True; nt = m.node_tree; b = nt.nodes.get('Principled BSDF')
    if b is None:
        nt.nodes.clear(); b = nt.nodes.new('ShaderNodeBsdfPrincipled'); o = nt.nodes.new('ShaderNodeOutputMaterial'); nt.links.new(b.outputs[0], o.inputs[0])
    b.inputs['Base Color'].default_value = (*s['avg'], 1); b.inputs['Roughness'].default_value = min(1, s['roughness']); b.inputs['Metallic'].default_value = s.get('metal', 0)
    if s.get('map') and MODE == 'preview':
        i = nt.nodes.new('ShaderNodeTexImage'); i.image = bpy.data.images.load(os.path.join(HERE, 'tex', s['map']), check_existing=True)
        mp = nt.nodes.new('ShaderNodeMapping'); mp.inputs['Scale'].default_value = (1 / s['tile'],) * 3; uv = nt.nodes.new('ShaderNodeUVMap'); uv.uv_map = 'UVMap'
        nt.links.new(uv.outputs[0], mp.inputs[0]); nt.links.new(mp.outputs[0], i.inputs[0]); nt.links.new(i.outputs[0], b.inputs['Base Color'])
    if s.get('emissive'):
        c = [((int(s['emissive'][q:q + 2], 16)) / 255) ** 2.2 for q in (1, 3, 5)]
        b.inputs['Emission Color'].default_value = (*c, 1); b.inputs['Emission Strength'].default_value = 0; m['e'] = s['e']
    return m
def own_material(n, img=None, alpha=None):
    m = bpy.data.materials.get(n) or bpy.data.materials.new(n); return m

ALL = []          # dict(o, grp, dens)
COL = []
GRP = 'main'
def add(o, dens=1.0, grp=None):
    ALL.append(dict(o=o, g=grp or GRP, d=dens)); return o
def finish(name, bm, mat, grain=None, smooth=True, dens=1.0, grp=None, off=None):
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    if all(len(e.link_faces) == 2 for e in bm.edges) and bm.calc_volume(signed=True) < 0:   # inside out: would bake black
        bmesh.ops.reverse_faces(bm, faces=bm.faces); bm.normal_update()
    uv = bm.loops.layers.uv.new('UVMap'); ox, oy = off or (random.random() * 3, random.random() * 3)
    if mat in ('marble', 'oakfloor', 'deck', 'plaster', 'stoned', 'stonew', 'travertine'): ox = oy = 0
    for f in bm.faces:
        n = f.normal; ax = max(range(3), key=lambda i: abs(n[i])); f.smooth = smooth
        for l in f.loops:
            c = l.vert.co; u, v = (c.x, c.y) if ax == 2 else (c.y, c.z) if ax == 0 else (c.x, c.z)
            if (grain == 'z' and ax != 2) or (grain == 'y' and ax == 2): u, v = v, u
            l[uv].uv = (u + ox, v + oy)
    me = bpy.data.meshes.new(name); bm.to_mesh(me); bm.free(); me.materials.append(material(mat) if mat in MATS else own_material(mat))
    o = bpy.data.objects.new(name, me); sc.collection.objects.link(o); return add(o, dens, grp)
def bx(x0, x1, y0, y1, z0, z1, mat, bev=.004, grain=None, dens=1.0, grp=None, name='bx', skip=()):
    bm = bmesh.new(); bmesh.ops.create_cube(bm, size=1)
    for v in bm.verts: v.co = Vector((x0 + (v.co.x + .5) * (x1 - x0), y0 + (v.co.y + .5) * (y1 - y0), z0 + (v.co.z + .5) * (z1 - z0)))
    if skip:
        dirs = dict(b=(0, 0, -1), t=(0, 0, 1), n=(0, 1, 0), s=(0, -1, 0), e=(1, 0, 0), w=(-1, 0, 0)); bm.normal_update()
        bmesh.ops.delete(bm, geom=[f for f in bm.faces if any(f.normal.dot(Vector(dirs[k])) > .9 for k in skip)], context='FACES')
    if bev and not skip: bmesh.ops.bevel(bm, geom=bm.edges[:], offset=min(bev, (x1 - x0) * .3, (y1 - y0) * .3, (z1 - z0) * .3), segments=1 if bev < .006 else 3, profile=.5, affect='EDGES')
    return finish(name, bm, mat, grain, True, dens, grp)
def rb(x0, x1, y0, y1, z0, z1, r, mat, puff=0, k=4, name='rb', dens=1.0, wob=0, grain=None):
    """soft box: rounded on every edge, top gently puffed like upholstery"""
    s = Vector((x1 - x0, y1 - y0, z1 - z0)); c = Vector(((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2)); h = s / 2; r = min(r, h.x * .98, h.y * .98, h.z * .98); axes = []
    for i in range(3):
        inn = h[i] - r; e = [inn + r * math.tan(pi / 4 * (q / k)) for q in range(k + 1)]; n = max(1, min(8, int(inn * 2 / .16))) if puff or wob else 1
        mid = [-inn + 2 * inn * q / n for q in range(1, n)]; axes.append([-v for v in reversed(e)] + mid + e)
    bm = bmesh.new()
    for ax in range(3):
        u, v = [i for i in range(3) if i != ax]
        for sg in (-1, 1):
            g = [[None] * len(axes[v]) for _ in axes[u]]
            for i, pu in enumerate(axes[u]):
                for j, pv in enumerate(axes[v]):
                    q = Vector((0, 0, 0)); q[u] = pu; q[v] = pv; q[ax] = sg * h[ax]
                    cc = Vector([max(-(h[t] - r), min(h[t] - r, q[t])) for t in range(3)]); d = q - cc; g[i][j] = bm.verts.new(cc + d.normalized() * r)
            for i in range(len(axes[u]) - 1):
                for j in range(len(axes[v]) - 1): bm.faces.new((g[i][j], g[i + 1][j], g[i + 1][j + 1], g[i][j + 1]))
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=.0004)
    for v in bm.verts:
        u, w = v.co.x / h.x, v.co.y / h.y
        if puff: v.co.z += puff * (1 - u ** 4) * (1 - w ** 4) * (.5 + .5 * v.co.z / h.z)
        if wob: v.co += Vector(noise.noise_vector((v.co + c) * 5)) * wob
        v.co += c
    return finish(name, bm, mat, grain, True, dens)
def lathe(cx, cy, prof, mat, seg=28, sx=1, sy=1, name='lathe', dens=1.0, flute=0, nf=0):
    bm = bmesh.new(); ring = []
    for (r, z) in prof:
        ring.append([bm.verts.new((cx + (r + (flute * math.cos(nf * 2 * pi * i / seg) if nf else 0)) * math.cos(2 * pi * i / seg) * sx, cy + (r + (flute * math.cos(nf * 2 * pi * i / seg) if nf else 0)) * math.sin(2 * pi * i / seg) * sy, z)) for i in range(seg)] if r > 1e-5 else [bm.verts.new((cx, cy, z))])
    for p, q in zip(ring, ring[1:]):
        for i in range(seg):
            j = (i + 1) % seg; f = [p[i % len(p)], p[j % len(p)], q[j % len(q)], q[i % len(q)]]; f2 = []
            for v in f:
                if v not in f2: f2.append(v)
            if len(f2) > 2: bm.faces.new(f2)
    return finish(name, bm, mat, None, True, dens)
def tube(pts, r, mat, seg=8, name='tube', dens=.7):
    bm = bmesh.new(); pts = [Vector(p) for p in pts]; rings = []
    for i, p in enumerate(pts):
        t = ((pts[min(i + 1, len(pts) - 1)] - pts[max(i - 1, 0)])).normalized(); u = t.cross(Vector((0, 0, 1)) if abs(t.z) < .9 else Vector((1, 0, 0))).normalized(); v = t.cross(u)
        rings.append([bm.verts.new(p + (u * math.cos(2 * pi * q / seg) + v * math.sin(2 * pi * q / seg)) * r) for q in range(seg)])
    for a_, b_ in zip(rings, rings[1:]):
        for q in range(seg): bm.faces.new((a_[q], a_[(q + 1) % seg], b_[(q + 1) % seg], b_[q]))
    bm.faces.new(rings[0]); bm.faces.new(rings[-1]); return finish(name, bm, mat, None, True, dens)
def arcshell(cx, cy, r, th, z0, z1, a0, a1, mat, n=20, rr=None, slope=0, name='arc'):
    """curved upholstered back: a rounded section swept round an arc (radians, 0 = +x)"""
    rr = rr or th * .48; prof = []
    for (px, pz, s0) in ((th / 2 - rr, z1 - rr, 0), (-th / 2 + rr, z1 - rr, pi / 2), (-th / 2 + rr, z0 + rr, pi), (th / 2 - rr, z0 + rr, 1.5 * pi)):
        for q in range(4): prof.append((px + rr * math.cos(s0 + q * pi / 6), pz + rr * math.sin(s0 + q * pi / 6)))
    bm = bmesh.new(); rings = []
    for i in range(n + 1):
        t = i / n; an = a0 + (a1 - a0) * t; e = min(t, 1 - t) * n; k = min(1, .35 + .65 * math.sin(min(1, e / 2) * pi / 2)); zc = (z0 + z1) / 2; dz = -slope * abs(2 * t - 1) ** 2
        rings.append([bm.verts.new((cx + (r + px * k) * math.cos(an), cy + (r + px * k) * math.sin(an), z0 + (pz - z0) * (1 + dz / (z1 - z0)) * (k * .15 + .85))) for px, pz in prof])
    for a_, b_ in zip(rings, rings[1:]):
        for q in range(len(prof)): bm.faces.new((a_[q], a_[(q + 1) % len(prof)], b_[(q + 1) % len(prof)], b_[q]))
    bm.faces.new(rings[0]); bm.faces.new(rings[-1]); return finish(name, bm, mat)
def pillow(M4, w, h, t, mat, n=12, name='pillow'):
    bm = bmesh.new(); sd = random.random() * 50; g = {}
    for s in (1, -1):
        for i in range(n + 1):
            for j in range(n + 1):
                u, v = 2 * i / n - 1, 2 * j / n - 1; ed = max(0, (1 - u * u) * (1 - v * v)); z = s * t / 2 * ed ** .42
                x = w / 2 * u * (1 - .09 * (1 - v * v) * u * u); y = h / 2 * v * (1 - .09 * (1 - u * u) * v * v); z += .010 * noise.noise(Vector((u * 3 + sd, v * 3, s))) * (ed > 0)
                g[s, i, j] = bm.verts.new(M4 @ Vector((x, y, z)))
        for i in range(n):
            for j in range(n): bm.faces.new((g[s, i, j], g[s, i + 1, j], g[s, i + 1, j + 1], g[s, i, j + 1]))
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=.0008); bmesh.ops.dissolve_degenerate(bm, edges=bm.edges, dist=.0002); return finish(name, bm, mat)
def drape_over(cx, cy, w, y0, y1, z, r, drop, mat, foot=False, hang=None, ripple=.02, nx=44, ny=30, lift=0, name='duvet', cr=.010):
    """cloth lying over a bed (length along y, foot at y1), falling down both sides and optionally over the foot"""
    hang = drop if hang is None else hang; half = w / 2 + lift; bm = bmesh.new(); g = []; sd = random.random() * 40
    def f(u, hf):
        if u < hf - r: return u, 0
        th = (u - hf + r) / r
        return (hf - r + r * math.sin(th), r * (1 - math.cos(th))) if th < pi / 2 else (hf, r + (u - hf + r - pi / 2 * r))
    lenx = half - r + pi / 2 * r + drop - r; leny = (y1 - y0) + ((hang - r + pi / 2 * r - r) if foot else 0)
    for i in range(nx + 1):
        row = []; s = (2 * i / nx - 1) * lenx
        for j in range(ny + 1):
            t = leny * j / ny; px, dx = f(abs(s), half); 
            if foot: py, dy = f(t, y1 - y0)
            else: py, dy = t, 0
            d = max(dx, dy); rp = ripple * min(1, d / .25)
            wx = px + rp * math.sin(t * 17 + sd) + (rp * .6 * math.sin(t * 9.1 + sd * 2)); wy = py + (rp * math.sin(s * 15 + sd) if dy > .02 else 0)
            wr = cr * (noise.noise(Vector((s * 4 + sd, t * 3.2, 0))) + .5 * noise.noise(Vector((s * 9, t * 8 + sd, 3))))
            row.append(bm.verts.new((cx + math.copysign(wx, s) , cy + y0 + wy, z + lift - min(d, max(drop, hang) + .02) + wr)))
        g.append(row)
    for i in range(nx):
        for j in range(ny): bm.faces.new((g[i][j], g[i + 1][j], g[i + 1][j + 1], g[i][j + 1]))
    return finish(name, bm, mat)
def curtain(x0, y0, x1, y1, z0, z1, mat, lam=.11, amp=.035, grp=None, name='curtain'):
    a_, b_ = Vector((x0, y0)), Vector((x1, y1)); W = (b_ - a_).length; t = (b_ - a_) / W; nn = Vector((-t.y, t.x)); n = max(8, int(W / lam * 8)); bm = bmesh.new(); g = []; sd = random.random() * 20
    for i in range(n + 1):
        s = W * i / n; row = []
        for j in range(7):
            q = j / 6; am = amp * (.55 + .45 * q) * (1 + .35 * noise.noise(Vector((s * 3, sd, 0)))); ph = 2 * pi * s / lam + 1.2 * noise.noise(Vector((s * 2 + sd, q * .8, 1)))
            p = a_ + t * (s + .012 * math.sin(2 * ph)) + nn * am * math.sin(ph); row.append(bm.verts.new((p.x, p.y, z1 + (z0 - z1) * q)))
        g.append(row)
    for i in range(n):
        for j in range(6): bm.faces.new((g[i][j], g[i + 1][j], g[i + 1][j + 1], g[i][j + 1]))
    return finish(name, bm, mat, None, True, .8, grp)
class Unit:
    """parts modelled round the origin with the front towards +y, then placed; also leaves a collision box"""
    def __init__(s, x, y, rot, solid=True, pad=0): s.n = len(ALL); s.x, s.y, s.rot, s.solid, s.pad = x, y, rot, solid, pad
    def __enter__(s): return s
    def __exit__(s, *e):
        M4 = Matrix.Translation((s.x, s.y, 0)) @ Matrix.Rotation(-math.radians(s.rot), 4, 'Z'); lo = [9, 9]; hi = [-9, -9]
        for d in ALL[s.n:]:
            d['o'].data.transform(M4); zs = [v.co.z for v in d['o'].data.vertices]
            if min(zs) > 1.5: continue
            for v in d['o'].data.vertices: lo = [min(lo[0], v.co.x), min(lo[1], v.co.y)]; hi = [max(hi[0], v.co.x), max(hi[1], v.co.y)]
        if s.solid: COL.append([round(lo[0] - s.pad, 3), round(hi[0] + s.pad, 3), round(lo[1] - s.pad, 3), round(hi[1] + s.pad, 3)])
def TR(x, y, z, rx=0, ry=0, rz=0): return Matrix.Translation((x, y, z)) @ Matrix.Rotation(math.radians(rz), 4, 'Z') @ Matrix.Rotation(math.radians(rx), 4, 'X') @ Matrix.Rotation(math.radians(ry), 4, 'Y')
LAMPS = []

# ------------------------------------------------------------------ shell: walls as one clean skin
C = .025; ax = [v for r in rooms for v in r['m'][:2]]; ay = [v for r in rooms for v in r['m'][2:]]
gx, gy = min(ax) - .4, min(ay) - .4; NX, NY = int((max(ax) + .4 - gx) / C) + 1, int((max(ay) + .4 - gy) / C) + 1
cx = gx + (np.arange(NX) + .5) * C; cy = gy + (np.arange(NY) + .5) * C; lab = -np.ones((NX, NY), int)
for i, r in enumerate(rooms):
    x0, x1, y0, y1 = r['m']; lab[np.ix_((cx >= x0) & (cx < x1), (cy >= y0) & (cy < y1))] = i
IN = [i for i, r in enumerate(rooms) if r['kind'] not in ('balcony', 'sit')]
def dil(m, k):
    o = m.copy()
    for s in range(1, k + 1): o[s:, :] |= m[:-s, :]; o[:-s, :] |= m[s:, :]
    p = o.copy()
    for s in range(1, k + 1): p[:, s:] |= o[:, :-s]; p[:, :-s] |= o[:, s:]
    return p
ins = lab >= 0; full = dil(np.isin(lab, IN), 8) & ~ins
band = np.zeros((NX, NY)); lo_ = np.where(full, 0., 9.); hi_ = np.where(full, H, 0.); hole0 = np.zeros((NX, NY)); hole1 = np.zeros((NX, NY)); isdoor = np.zeros((NX, NY), bool)
def carve(c, o, w, z0, z1, door=False):
    x, y = c; xr, yr = ((x - w / 2, x + w / 2), (y - .32, y + .32)) if o == 'h' else ((x - .32, x + .32), (y - w / 2, y + w / 2))
    m = np.zeros((NX, NY), bool); m[np.ix_((cx >= xr[0]) & (cx < xr[1]), (cy >= yr[0]) & (cy < yr[1]))] = True; m &= full & (hole1 == 0)
    hole0[m] = z0; hole1[m] = z1; isdoor[m] = door; idx = np.argwhere(m)
    if len(idx) == 0: return None
    return [gx + idx[:, 0].min() * C, gx + (idx[:, 0].max() + 1) * C, gy + idx[:, 1].min() * C, gy + (idx[:, 1].max() + 1) * C]
for d in doors: d['m'] = carve(d['c'], d['o'], d['w'], 0, 2.4 if d['w'] > 1.5 else 2.15, True)
for w in wins: w['m'] = carve(w['c'], w['o'], w['w'], w['sill'], w['head'])
zs = sorted({0., H} | {float(v) for v in np.unique(hole0[hole1 > 0])} | {float(v) for v in np.unique(hole1[hole1 > 0])})
solid = lambda zm: full & ~((hole1 > 0) & (hole0 < zm) & (hole1 > zm))
WET = {i for i, r in enumerate(rooms) if r['kind'] in ('toilet', 'wash')}; OUTS = {i for i, r in enumerate(rooms) if r['kind'] in ('balcony', 'sit')}
walls = {}
def quad(key, pts): walls.setdefault(key, []).append(pts)
nearest = lab.copy()
for _ in range(12):      # which room does an opening's jamb belong to
    m = nearest < 0
    for s, axn in ((1, 0), (-1, 0), (1, 1), (-1, 1)):
        n = np.roll(nearest, s, axn); nearest = np.where(m & (nearest < 0) & (n >= 0), n, nearest)
def face_mat(i, j):
    if not (0 <= i < NX and 0 <= j < NY): return 'ext'
    q = lab[i, j]
    if q < 0: q = nearest[i, j] if (hole1[i, j] > 0) else -1
    return 'ext' if q < 0 or q in OUTS else 'stonew' if q in WET else 'plaster'
prev = None
for za, zb in zip(zs, zs[1:]):
    S = solid((za + zb) / 2); Sp = np.pad(S, 1)
    for axis in (0, 1):
        for sg in (1, -1):
            nb = np.roll(Sp, -sg, axis)[1:-1, 1:-1]; edge = S & ~nb
            A_, B_ = (NX, NY) if axis == 0 else (NY, NX)
            for u in range(A_):
                col = edge[u, :] if axis == 0 else edge[:, u]
                if not col.any(): continue
                v = 0
                while v < B_:
                    if not col[v]: v += 1; continue
                    i, j = (u + sg, v) if axis == 0 else (v, u + sg); mt = face_mat(i, j); v2 = v
                    while v2 + 1 < B_ and col[v2 + 1] and face_mat(*((u + sg, v2 + 1) if axis == 0 else (v2 + 1, u + sg))) == mt: v2 += 1
                    p = (gx if axis == 0 else gy) + (u + (sg > 0)) * C; q0, q1 = (gy if axis == 0 else gx) + v * C, (gy if axis == 0 else gx) + (v2 + 1) * C
                    quad(mt, [(p, q0, za), (p, q1, za), (p, q1, zb), (p, q0, zb)] if axis == 0 else [(q0, p, za), (q1, p, za), (q1, p, zb), (q0, p, zb)]); v = v2 + 1
def greedy(mask):
    m = mask.copy(); out = []
    for i in range(NX):
        j = 0
        while j < NY:
            if not m[i, j]: j += 1; continue
            j2 = j
            while j2 + 1 < NY and m[i, j2 + 1]: j2 += 1
            i2 = i
            while i2 + 1 < NX and m[i2 + 1, j:j2 + 1].all(): i2 += 1
            m[i:i2 + 1, j:j2 + 1] = False; out.append((gx + i * C, gx + (i2 + 1) * C, gy + j * C, gy + (j2 + 1) * C)); j = j2 + 1
    return out
for z0, z1, zz in ((None, None, H),): 
    for r in greedy(solid(H - .01)): quad('cap', [(r[0], r[2], H), (r[1], r[2], H), (r[1], r[3], H), (r[0], r[3], H)])
for z in zs[1:-1]:
    up, dn = solid(z + .001), solid(z - .001)
    for r in greedy(dn & ~up): quad('quartz' if z < 1.9 else 'plaster', [(r[0], r[2], z), (r[1], r[2], z), (r[1], r[3], z), (r[0], r[3], z)])
    for r in greedy(up & ~dn): quad('plaster', [(r[0], r[2], z), (r[0], r[3], z), (r[1], r[3], z), (r[1], r[2], z)])
CENT = {}
for mt, qs in walls.items():
    bm = bmesh.new(); fs = []
    for q in qs: fs.append(bm.faces.new([bm.verts.new(p) for p in q]))
    uv = bm.loops.layers.uv.new('UVMap'); bm.normal_update()
    # normals must look into the open side
    for f in bm.faces:
        c = f.calc_center_median(); n = f.normal
        if abs(n.z) > .5:
            want = 1 if (mt == 'cap' or mt == 'quartz' or not solid(c.z + .01)[min(NX - 1, int((c.x - gx) / C)), min(NY - 1, int((c.y - gy) / C))]) else -1
            if n.z * want < 0: f.normal_flip()
        else:
            p = c + n * C * .6; i, j = int((p.x - gx) / C), int((p.y - gy) / C)
            if 0 <= i < NX and 0 <= j < NY and solid(c.z)[i, j]: f.normal_flip()
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=.0005); bmesh.ops.dissolve_limit(bm, angle_limit=.01, verts=bm.verts, edges=bm.edges)
    for f in bm.faces:
        n = f.normal; k = max(range(3), key=lambda i: abs(n[i]))
        for l in f.loops: c = l.vert.co; l[uv].uv = (c.x, c.y) if k == 2 else (c.y, c.z) if k == 0 else (c.x, c.z)
    me = bpy.data.meshes.new('wall_' + mt); bm.to_mesh(me); bm.free(); me.materials.append(material(mt)); o = bpy.data.objects.new('wall_' + mt, me); sc.collection.objects.link(o); add(o, .9)
WALLS = [list(map(lambda v: round(v, 3), r)) for r in greedy(solid(1.0) | solid(.2))]

# floors, thresholds, ceiling, skirting
FL = dict(living='marble', kitchen='marble', bed='oakfloor', toilet='stoned', wash='stoned', balcony='deck', sit='deck')
FL['pass'] = 'marble'
for r in rooms:
    x0, x1, y0, y1 = r['m']; dn = -.02 if r['kind'] in ('toilet', 'wash') else 0
    bx(x0 - .05, x1 + .05, y0 - .05, y1 + .05, -.12, dn, FL[r['kind']], bev=0, name='floor', dens=1.0, skip=('b', 'n', 's', 'e', 'w'))
for r in greedy(isdoor): bx(r[0] - .06, r[1] + .06, r[2] - .06, r[3] + .06, -.1, .003, 'marble', bev=0, name='thr', skip=('b',))
if low['m']: q = low['m']; bx(q[0], q[1], q[2] - .02, q[3], -.1, .004, 'marble', bev=0, name='thr')
bx(gx + .2, gx + NX * C - .2, WY - .2, gy + NY * C - .2, -.34, -.125, 'ext', bev=0, name='slab', dens=.3)
bx(SIT[0] - .12, SIT[1] + .12, SIT[2] - .08, WY, -.34, -.125, 'ext', bev=0, name='slab', dens=.4)
GRP = 'ceil'
for r in rooms:
    if r['kind'] in ('balcony', 'sit'): continue
    x0, x1, y0, y1 = r['m']; bm = bmesh.new(); f = bm.faces.new([bm.verts.new(p) for p in ((x0 - .2, y0 - .2, H), (x0 - .2, y1 + .2, H), (x1 + .2, y1 + .2, H), (x1 + .2, y0 - .2, H))]); finish('ceil', bm, 'ceil', dens=.7)
    if r['kind'] in ('living', 'bed'):      # dropped border with a warm light washing up into the recess
        w = .42; zc = H - .20; t = .07
        for q in ((x0, x1, y0, y0 + w), (x0, x1, y1 - w, y1), (x0, x0 + w, y0 + w, y1 - w), (x1 - w, x1, y0 + w, y1 - w)): bx(*q, zc, zc + t, 'ceil', bev=0, name='soffit', dens=.8)
        for q in ((x0 + w - .10, x1 - w + .10, y0 + w - .10, y0 + w - .07), (x0 + w - .10, x1 - w + .10, y1 - w + .07, y1 - w + .10), (x0 + w - .10, x0 + w - .07, y0 + w, y1 - w), (x1 - w + .07, x1 - w + .10, y0 + w, y1 - w)): bx(*q, zc + t, zc + t + .02, 'led', bev=0, name='cove', dens=.1)
        pts = [(x0 + .21, y0 + .21 + (y1 - y0 - .42) * i / 3) for i in range(4)] + [(x1 - .21, y0 + .21 + (y1 - y0 - .42) * i / 3) for i in range(4)]; zl = zc
    else:
        nx, ny = max(1, round((x1 - x0) / 1.3)), max(1, round((y1 - y0) / 1.3)); pts = [(x0 + (i + .5) * (x1 - x0) / nx, y0 + (j + .5) * (y1 - y0) / ny) for i in range(nx) for j in range(ny)]; zl = H
    for px, py in pts:
        lathe(px, py, [(.052, zl - .004), (.052, zl - .010), (.040, zl - .010), (.036, zl - .001)], 'brass', 16, name='dlr', dens=.2); lathe(px, py, [(0, zl - .003), (.037, zl - .003)], 'bulb', 14, name='dl', dens=.1); LAMPS.append(('spot', (px, py, zl - .02), 5.5 if r['kind'] in ('living', 'kitchen') else 4.0))
bx(SIT[0] - .12, SIT[1] + .12, SIT[2] - .08, WY + .05, H + .0, H + .16, 'ext', bev=0, name='balslab', dens=.5)
for px in np.linspace(SIT[0] + .5, SIT[1] - .5, 3): lathe(px, (SIT[2] + SIT[3]) / 2, [(0, H - .003), (.05, H - .003)], 'bulb', 14, name='dl', dens=.1); LAMPS.append(('spot', (px, (SIT[2] + SIT[3]) / 2, H - .03), 4))
GRP = 'main'
S0 = solid(.05)
for axis in (0, 1):
    for sg in (1, -1):
        Sp = np.pad(S0, 1); nb = np.roll(Sp, -sg, axis)[1:-1, 1:-1]; edge = S0 & ~nb; A_, B_ = (NX, NY) if axis == 0 else (NY, NX)
        for u in range(A_):
            col = edge[u, :] if axis == 0 else edge[:, u]; v = 0
            while v < B_:
                if not col[v]: v += 1; continue
                f = lambda q: face_mat(*((u + sg, q) if axis == 0 else (q, u + sg))) == 'plaster' and (lab[(u + sg, q) if axis == 0 else (q, u + sg)] >= 0)
                if not f(v): v += 1; continue
                v2 = v
                while v2 + 1 < B_ and col[v2 + 1] and f(v2 + 1): v2 += 1
                p = (gx if axis == 0 else gy) + (u + (sg > 0)) * C; q0, q1 = (gy if axis == 0 else gx) + v * C, (gy if axis == 0 else gx) + (v2 + 1) * C; a0, a1 = sorted((p, p + sg * .014))
                if q1 - q0 > .05: bx(*((a0, a1, q0, q1) if axis == 0 else (q0, q1, a0, a1)), 0, .085, 'walnut', bev=.003, name='skirt', dens=.5)
                v = v2 + 1

# door linings and leaves
for d in doors:
    if not d['m']: continue
    x0, x1, y0, y1 = d['m']; h = 2.4 if d['w'] > 1.5 else 2.15; t = .035; e = .018; ar = .06; W = 'walnut'
    if d['o'] == 'v':
        for yy, s in ((y0, 1), (y1, -1)):
            q = sorted((yy, yy + s * t)); bx(x0 - e, x1 + e, *q, 0, h, W, grain='z', name='lin', dens=.7)
            for xx in (x0 - e, x1): bx(xx, xx + e, *sorted((yy - s * ar, yy + s * t)), 0, h + ar, W, grain='z', name='arch', dens=.6)
        bx(x0 - e, x1 + e, y0, y1, h - t, h, W, grain='y', name='lin', dens=.7)
        for xx in (x0 - e, x1): bx(xx, xx + e, y0 - ar, y1 + ar, h, h + ar, W, name='arch', dens=.6)
    else:
        for xx, s in ((x0, 1), (x1, -1)):
            q = sorted((xx, xx + s * t)); bx(*q, y0 - e, y1 + e, 0, h, W, grain='z', name='lin', dens=.7)
            for yy in (y0 - e, y1): bx(*sorted((xx - s * ar, xx + s * t)), yy, yy + e, 0, h + ar, W, grain='z', name='arch', dens=.6)
        bx(x0, x1, y0 - e, y1 + e, h - t, h, W, name='lin', dens=.7)
        for yy in (y0 - e, y1): bx(x0 - ar, x1 + ar, yy, yy + e, h, h + ar, W, name='arch', dens=.6)
def leaf(px, py, w, ang, main=False):
    """door leaf hinged at (px,py), pointing along ang (deg)"""
    n = len(ALL); bx(0, w, -.02, .02, .008, 2.10, 'walnutd' if main else 'walnut', .004, 'z', name='leaf')
    bx(w * .10, w * .10 + .006, -.0225, .0225, .1, 2.0, 'brass', 0, name='inlay', dens=.3)
    for s in (-1, 1): tube([(w - .07, s * .02, 1.0), (w - .07, s * .065, 1.0), (w - .20, s * .065, 1.0)], .009, 'brass')
    M4 = TR(px, py, 0, rz=ang)
    for d in ALL[n:]: d['o'].data.transform(M4)
for d in doors:
    if not d['m'] or d['w'] > 1.05 and not d['main'] or d['open']: continue
    x0, x1, y0, y1 = d['m']; w = (x1 - x0 if d['o'] == 'h' else y1 - y0) - .075; mx, my = (x0 + x1) / 2, (y0 + y1) / 2
    if d['main']: leaf(x0 + .037, y0 + .05, w, 0, True); COL.append([x0, x1, y0, y1]); continue
    bk = [q for q in rooms if q['kind'] == 'balcony' and q['m'][0] - .3 < mx < q['m'][1] + .3 and q['m'][2] - .3 < my < q['m'][3] + .3]
    if bk: continue
    # open 88 degrees into the room that has more space
    def side(p): i, j = int((p[0] - gx) / C), int((p[1] - gy) / C); q = lab[i, j]; return -1 if q < 0 else (rooms[q]['m'][1] - rooms[q]['m'][0]) * (rooms[q]['m'][3] - rooms[q]['m'][2]) * (9 if rooms[q]['kind'] in ('toilet', 'wash') else 3 if rooms[q]['kind'] == 'bed' else 1) * (0 if rooms[q]['kind'] in ('living', 'kitchen', 'pass') else 1)
    if d['o'] == 'h':
        up = side((mx, y1 + .3)) > side((mx, y0 - .3)); l_, r_ = side((x0 - .35, (y1 + .3) if up else (y0 - .3))), side((x1 + .35, (y1 + .3) if up else (y0 - .3))); hx = x0 + .037 if l_ < r_ or l_ < 0 else x1 - .037; leaf(hx, (y1 if up else y0), w, 89 if up else -89)
    else:
        rt = side((x1 + .3, my)) > side((x0 - .3, my)); hy = y0 + .037 if side(((x1 + .3) if rt else (x0 - .3), y0 - .35)) < 0 or side(((x1 + .3) if rt else (x0 - .3), y1 + .35)) >= 0 else y1 - .037; leaf((x1 if rt else x0), hy, w, 1 if rt else 179)

# ------------------------------------------------------------------ windows, curtains
for w in wins:
    if not w['m']: continue
    x0, x1, y0, y1 = w['m']; s, h = w['sill'], w['head']; hz = w['o'] == 'h'; fr = 'bronze'; my, mx = (y0 + y1) / 2, (x0 + x1) / 2; ln = (x1 - x0) if hz else (y1 - y0); st = x0 if hz else y0
    F = lambda a0, a1, z0, z1, d=.035: bx(*((a0, a1, my - d, my + d) if hz else (mx - d, mx + d, a0, a1)), z0, z1, fr, .003, name='frame', dens=.5)
    F(st, st + .045, s, h); F(st + ln - .045, st + ln, s, h); F(st, st + ln, h - .045, h); F(st, st + ln, s, s + .045)
    np_ = 3 if ln > 2.6 else 2 if ln > 1 else 1
    if w['kind'] == 'slide':      # two leaves slid open to the side, so you can walk out
        op = ln * .42; F(st + op, st + op + .05, 0, h); F(st + op + (ln - op) / 2, st + op + (ln - op) / 2 + .05, 0, h)
        bx(st + op, st + ln, my - .006, my + .006, .04, h - .04, 'glass', 0, grp='glass', name='glass'); COL.append([st + op, st + ln, my - .05, my + .05])
    else:
        for i in range(1, np_): F(st + ln * i / np_ - .02, st + ln * i / np_ + .02, s, h)
        bx(*((x0, x1, my - .005, my + .005) if hz else (mx - .005, mx + .005, y0, y1)), s + .03, h - .03, 'glass', 0, grp='glass', name='glass')
    if w['kind'] == 'grill':
        for q in np.arange(st + .1, st + ln - .05, .1): F(q - .006, q + .006, s, h, .012)
    # curtains hang on the room side
    if w['kind'] in ('win', 'slide'):
        inner = None
        for r in rooms:
            q = r['m']
            if r['kind'] in ('living', 'bed') and ((hz and q[0] - .1 <= mx <= q[1] + .1 and min(abs(q[2] - y1), abs(q[3] - y0)) < .2) or (not hz and q[2] - .1 <= my <= q[3] + .1 and min(abs(q[0] - x1), abs(q[1] - x0)) < .2)): inner = r
        if not inner: continue
        q = inner['m']; zt = H - .20; big = w['kind'] == 'slide' or s < .5
        if hz:
            sg = 1 if abs(q[2] - y1) < .2 else -1; yy = (y1 if sg > 0 else y0) + sg * .10; e0, e1 = max(q[0] + .04, x0 - .3), min(q[1] - .04, x1 + .3)
            curtain(e0, yy + sg * .07, e0 + (.42 if big else .28), yy + sg * .07, .02, zt, 'drape', name='drape'); curtain(e1 - (.42 if big else .28), yy + sg * .07, e1, yy + sg * .07, .02, zt, 'drape', name='drape')
            sh = (e1 - e0) * (.26 if w['kind'] == 'slide' else .24); curtain(e0 + .3, yy - sg * .02, e0 + .3 + sh, yy - sg * .02, .02, zt, 'sheer', .09, .026, grp='sheer', name='sheer'); curtain(e1 - .3 - sh, yy - sg * .02, e1 - .3, yy - sg * .02, .02, zt, 'sheer', .09, .026, grp='sheer', name='sheer')
            bx(e0 - .02, e1 + .02, min(yy - sg * .05, yy + sg * .10), max(yy - sg * .05, yy + sg * .10), zt, zt + .02, 'bronze', name='track', dens=.2)
        else:
            sg = 1 if abs(q[0] - x1) < .2 else -1; xx = (x1 if sg > 0 else x0) + sg * .09; e0, e1 = max(q[2] + .04, y0 - .3), min(q[3] - .04, y1 + .3)
            curtain(xx, e0, xx, e0 + .3, .02, zt, 'drape', name='drape'); curtain(xx, e1 - .3, xx, e1, .02, zt, 'drape', name='drape')
            bx(xx - .05, xx + .05, e0, e1, zt, zt + .02, 'bronze', name='track', dens=.2)

# ------------------------------------------------------------------ furniture
def sofa(x, y, rot, w=2.3, d=.98, mat='terra', chaise=0, pil=True):
    with Unit(x, y, rot):
        rb(-w / 2 + .03, w / 2 - .03, -d / 2 + .03, d / 2 - .02, .05, .30, .09, mat); n = 3 if w > 2.4 else 2; iw = w - .46
        for i in range(n): u0 = -iw / 2 + iw * i / n; rb(u0 + .004, u0 + iw / n - .004, -d / 2 + .26, d / 2, .27, .47, .075, mat, .022)
        rb(-w / 2 + .1, w / 2 - .1, -d / 2, -d / 2 + .30, .10, .78, .135, mat, .012)
        for i in range(n): u0 = -iw / 2 + iw * i / n; rb(u0 + .006, u0 + iw / n - .006, -d / 2 + .20, -d / 2 + .40, .44, .80, .085, mat, .012, wob=.006)
        for s in (-1, 1): rb(min(s * w / 2, s * (w / 2 - .25)), max(s * w / 2, s * (w / 2 - .25)), -d / 2 + .02, d / 2 - .01, .06, .61, .12, mat, .01)
        bx(-w / 2 + .12, w / 2 - .12, -d / 2 + .12, d / 2 - .1, 0, .06, 'walnutd', name='plinth', dens=.3)
        if chaise: rb(chaise * (w / 2 - .02) - (.86 if chaise > 0 else 0), chaise * (w / 2 - .02) + (.86 if chaise < 0 else 0), d / 2 - .1, d / 2 + .62, .05, .30, .09, mat); rb(chaise * (w / 2 - .02) - (.85 if chaise > 0 else .01), chaise * (w / 2 - .02) + (.85 if chaise < 0 else .01), -d / 2 + .3, d / 2 + .61, .275, .475, .08, mat, .02)
        if pil:
            for px, m, an, sz in ((-w / 2 + .50, 'boucle', 8, .50), (-w / 2 + .80, 'charcoalf', -7, .42), (w / 2 - .50, 'boucle' if w > 2.2 else 'linen', -9, .50), (w / 2 - .82, 'linen', 6, .42))[:4 if w > 2.2 else 3]: pillow(TR(px, -d / 2 + .47, .47 + sz * .47, rx=74, rz=an), sz, sz, .17, m)
def lounge(x, y, rot, mat='cognac', col='boucle'):
    with Unit(x, y, rot):
        lathe(0, 0, [(0, .0), (.27, .0), (.27, .025), (.05, .035), (.045, .14), (0, .14)], 'bronze', 28, dens=.4)
        rb(-.34, .34, -.30, .40, .14, .42, .13, mat, .03); arcshell(0, .0, .355, .15, .15, .80, pi - .42 + pi * 0, 2 * pi + .42, mat, 26, slope=.24)
        pillow(TR(0, -.17, .60, rx=72), .42, .34, .13, col)
def coffee(x, y, rot=0, s=1.0):
    with Unit(x, y, rot):
        seg = 72; lathe(0, 0, [(0, .04), (.36, .04), (.36, .27), (0, .27)], 'walnutd', seg, 1.25 * s, .8 * s, flute=.012, nf=36, dens=.6)
        lathe(0, 0, [(0, .27), (.44, .27), (.475, .285), (.475, .335), (.455, .35), (0, .35)], 'travertine', 48, 1.25 * s, .82 * s)
        for i, (m, a_) in enumerate((('book2', 4), ('book1', -6))): n = len(ALL); bx(-.15, .15, -.105, .105, .352 + i * .028, .378 + i * .028, m, .003); [q['o'].data.transform(TR(.20 * s, .03, 0, rz=a_ + 20)) for q in ALL[n:]]
        vase(-.2 * s, .02, .352, .19, 'stoneware')
def vase(x, y, z, h, mat='stoneware', w=.42): r = h * w; lathe(x, y, [(0, z), (r * .55, z), (r * .95, z + h * .28), (r, z + h * .48), (r * .72, z + h * .74), (r * .36, z + h * .86), (r * .42, z + h), (r * .34, z + h * .99), (r * .28, z + h * .86), (0, z + h * .8)], mat, 28, name='vase')
def bowl(x, y, z, r, mat='stoneware'): lathe(x, y, [(0, z), (r * .45, z), (r * .9, z + r * .35), (r, z + r * .55), (r * .95, z + r * .55), (r * .8, z + r * .32), (0, z + r * .12)], mat, 28, name='bowl')
def rug(x, y, w, d, mat='rug', rot=0):
    with Unit(x, y, rot, False): rb(-w / 2, w / 2, -d / 2, d / 2, .001, .024, .010, mat, wob=.0)
def table_lamp(x, y, z, s=1.0, mat='stoneware'):
    lathe(x, y, [(0, z), (.05 * s, z), (.085 * s, z + .05 * s), (.09 * s, z + .11 * s), (.05 * s, z + .18 * s), (.012, z + .20 * s), (.012, z + .24 * s), (0, z + .24 * s)], mat, 24, name='lampb'); lathe(x, y, [(.155 * s, z + .235 * s), (.15 * s, z + .29 * s), (.11 * s, z + .355 * s), (.05 * s, z + .385 * s), (0, z + .39 * s)], 'shade', 28, name='shade', dens=.3); lathe(x, y, [(.153 * s, z + .236 * s), (0, z + .245 * s)], 'shade', 28, name='shade', dens=.2)
def floor_lamp(x, y, dx=.3, dy=0):
    with Unit(x, y, 0):
        lathe(0, 0, [(0, 0), (.14, 0), (.14, .025), (0, .03)], 'bronze', 24, dens=.3); pts = [(0, 0, .02)] + [(dx * (1 - math.cos(t)), dy * (1 - math.cos(t)), .9 + .85 * math.sin(t)) for t in np.linspace(0, 2.0, 12)]; tube(pts, .011, 'brass'); e = pts[-1]
    lathe(x + e[0], y + e[1], [(.19, e[2] - .10), (.17, e[2] - .02), (.10, e[2] + .05), (0, e[2] + .07)], 'shade', 28, name='shade', dens=.3)
PH = {}
def plant(x, y, s=1.0, pot=True, z=0, col=True):
    """Poly Haven potted plant (CC0), its own pot replaced by a stone planter"""
    if 'p' not in PH:
        old = set(bpy.data.objects); bpy.ops.import_scene.gltf(filepath=PLANT); new = [o for o in bpy.data.objects if o not in old]; ms = [o for o in new if o.type == 'MESH']; o = max(ms, key=lambda q: len(q.data.polygons)); me0 = o.data.copy(); me0.transform(o.matrix_world); PH['p'] = me0
        o2 = bpy.data.objects.new('dec', me0); sc.collection.objects.link(o2); md = o2.modifiers.new('d', 'DECIMATE'); md.ratio = min(1, 9000 / max(1, len(me0.polygons))); vl.update(); me1 = bpy.data.meshes.new_from_object(o2.evaluated_get(bpy.context.evaluated_depsgraph_get())); PH['p'] = me1; me0 = me1; bpy.data.objects.remove(o2); log(f'plant {len(me1.polygons)}')
        for q in new: bpy.data.objects.remove(q)
        for m in me0.materials: m.name = m.name.split('.')[0]
    me = PH['p'].copy()
    zs_ = [v.co.z for v in me.vertices]; hgt = max(zs_) - min(zs_); k = s * 1.2 / hgt; me.transform(TR(x, y, z, rz=random.random() * 360) @ Matrix.Scale(k, 4) @ Matrix.Translation((0, 0, -min(zs_))))
    while len(me.uv_layers) > 1: me.uv_layers.remove(me.uv_layers[-1])
    me.uv_layers[0].name = 'UVMap'
    if me.attributes.get('custom_normal'): me.attributes.remove(me.attributes['custom_normal'])
    o = bpy.data.objects.new('plant', me); sc.collection.objects.link(o); add(o, .5)
    if col: COL.append([x - .2 * s, x + .2 * s, y - .2 * s, y + .2 * s])
def fluted(x0, x1, y, z0, z1, front=1, mat='walnut', step=.045, dep=.022):
    """vertical slats standing on a dark backing, facing +y or -y"""
    bx(x0, x1, *sorted((y, y + front * .008)), z0, z1, 'walnutd', 0, name='slatb', dens=.5); n = int((x1 - x0) / step); st = (x1 - x0) / n
    for i in range(n): bx(x0 + i * st + st * .16, x0 + (i + 1) * st - st * .16, *sorted((y + front * .008, y + front * (.008 + dep))), z0, z1, mat, .004, 'z', name='slat', dens=.45)
def art(x, y, z, rot, w, h, k=0):
    with Unit(x, y, rot, False):
        bx(-w / 2, w / 2, 0, .03, z - h / 2, z + h / 2, 'walnutd', .004, name='af', dens=.4); bx(-w / 2 + .025, w / 2 - .025, .024, .034, z - h / 2 + .025, z + h / 2 - .025, 'art1', 0, name='ac')
        def disc(px, pz, a_, b_, m, l, rt=0):
            bm = bmesh.new(); vs = [bm.verts.new((px + math.cos(t) * a_ * math.cos(rt) - math.sin(t) * b_ * math.sin(rt), .0345 + l * .0012, z + pz + math.cos(t) * a_ * math.sin(rt) + math.sin(t) * b_ * math.cos(rt))) for t in np.linspace(0, 2 * pi, 40, endpoint=False)]; bm.faces.new(list(reversed(vs))); o = finish('ad', bm, m, dens=.6)
            if o.data.polygons[0].normal.y < 0: o.data.flip_normals()
        S = [[(-.12, .16, .22, .26, 'artr', 0, .3), (.08, -.14, .24, .32, 'artb', 1, -.3)], [(.0, .1, .28, .30, 'artk', 0, .2), (-.1, -.2, .2, .22, 'artb', 1, .5), (.16, -.05, .12, .2, 'artr', 2, 0)], [(-.05, .05, .25, .38, 'artg', 0, .25), (.12, -.2, .22, .18, 'artk', 1, -.2)]][k % 3]
        for px, pz, a_, b_, m, l, rt in S: disc(px * w * 1.1, pz * h * 1.1, a_ * min(w, h), b_ * min(w, h), m, l, rt)
def bed(x, y, rot, w=1.8, hb='boucle', throw='sage', back=None):
    Lb = 2.08
    with Unit(x, y, rot):
        rb(-w / 2 - .05, w / 2 + .05, -Lb / 2 + .02, Lb / 2 + .02, .08, .33, .06, hb); bx(-w / 2 + .08, w / 2 - .08, -Lb / 2 + .1, Lb / 2 - .12, 0, .09, 'walnutd', dens=.3)
        rb(-w / 2, w / 2, -Lb / 2 + .06, Lb / 2 - .02, .31, .56, .07, 'cotton', .015)
        n = 7; W = w + .34
        for i in range(n):
            u0 = -W / 2 + W * i / n; hh = 1.18 + .05 * math.cos((i - (n - 1) / 2) / n * 2.4); rb(u0 + .002, u0 + W / n - .002, -Lb / 2 - .10, -Lb / 2 + .08, .06, hh, .085, hb, wob=.0)
        drape_over(0, -Lb / 2, w, .62, Lb + .02, .60, .075, .36, 'linen', True, .36, .016)
        drape_over(0, -Lb / 2, w, .50, .74, .612, .075, .30, 'cotton', False, None, .010, 40, 8, lift=.012, cr=.006, name='fold')
        drape_over(0, -Lb / 2, w, 1.30, 1.82, .622, .08, .44, throw, False, None, .020, 50, 16, lift=.022, cr=.008, name='throw')
        for s in (-1, 1):
            pillow(TR(s * w * .245, -Lb / 2 + .20, .84, rx=66, rz=s * 2), .66, .48, .20, 'taupe'); pillow(TR(s * w * .235, -Lb / 2 + .36, .77, rx=52, rz=-s * 3), .62, .44, .19, 'cotton')
        pillow(TR(-.16, -Lb / 2 + .54, .74, rx=50, rz=8), .42, .42, .16, 'clay' if throw == 'sage' else 'sage'); pillow(TR(.24, -Lb / 2 + .56, .72, rx=48, rz=-7), .48, .32, .15, 'charcoalf')
def nightstand(x, y, rot, lamp=True):
    with Unit(x, y, rot):
        rb(-.24, .24, -.20, .20, .10, .46, .02, 'walnutd'); bx(-.225, .225, .198, .204, .28, .284, 'brass', 0, dens=.2); bx(-.2, .2, -.16, .16, 0, .1, 'black', dens=.2); rb(-.255, .255, -.215, .215, .46, .50, .014, 'travertine')
        if lamp: table_lamp(-.02, -.03, .50, .95)
        bx(.09, .2, .02, .16, .502, .52, 'book1', .003)
def wardrobe(x, y, rot, w, h=2.55, d=.58, alt=False):
    with Unit(x, y, rot):
        bx(-w / 2, w / 2, -d / 2, d / 2 - .022, 0, h, 'walnutd', 0, 'z', dens=.6); n = max(2, round(w / .5)); s = w / n
        for i in range(n):
            u0 = -w / 2 + i * s; bx(u0 + .002, u0 + s - .002, d / 2 - .022, d / 2, .06, h - .01, 'lacq' if alt and i % 3 == 1 else 'walnut', .003, 'z'); g = u0 + (s - .045 if i % 2 == 0 else .025); bx(g, g + .018, d / 2, d / 2 + .026, .85, 1.75, 'brass', .004, dens=.4)
def bench(x, y, rot, w=1.2):
    with Unit(x, y, rot):
        for s in (-1, 1): rb(s * w / 4 - w / 4 + .02, s * w / 4 + w / 4 - .02, -.24, .24, .12, .42, .13, 'boucle', .03); lathe(s * w / 4, 0, [(0, 0), (.17, 0), (.17, .13), (0, .13)], 'walnutd', 24, dens=.3)
def dining(x, y, rot, n=4):
    with Unit(x, y, rot):
        lathe(0, 0, [(0, .70), (.40, .70), (.46, .715), (.47, .735), (.455, .75), (0, .75)], 'walnut', 48, 1.38, .86)
        for s in (-1, 1): lathe(s * .27, 0, [(0, 0), (.13, 0), (.13, .02), (.07, .06), (.065, .64), (.12, .70), (0, .70)], 'walnutd', 40, flute=.005, nf=20, dens=.5)
        bowl(0, 0, .752, .15, 'stonewareb')
        for q in range(5): bm = bmesh.new(); bmesh.ops.create_uvsphere(bm, u_segments=14, v_segments=10, radius=.037); [setattr(v, 'co', v.co + Vector((math.cos(q * 1.3) * .06 * (q > 0), math.sin(q * 1.3) * .06 * (q > 0), .82 + .015 * (q == 0)))) for v in bm.verts]; finish('fruit', bm, 'artr' if q % 2 else 'artk', dens=.4)
    a_ = math.radians(-rot)
    for i, (u, v, r_) in enumerate(((-.30, -.56, 0), (.30, -.56, 0), (-.30, .56, 180), (.30, .56, 180))[:n]): chair(x + u * math.cos(a_) - v * math.sin(a_), y + u * math.sin(a_) + v * math.cos(a_), rot + r_)
def chair(x, y, rot, mat='boucle'):
    with Unit(x, y, rot, False):
        rb(-.23, .23, -.20, .24, .41, .50, .04, mat, .015); arcshell(0, .02, .245, .05, .50, .80, pi + .25, 2 * pi - .25, mat, 16, rr=.024)
        for sx, sy in ((-1, -1), (1, -1), (-1, 1), (1, 1)): tube([(sx * .21, .02 + sy * .20, 0), (sx * .19, .02 + sy * .17, .43)], .014, 'walnutd', 8)
        for s in (-1, 1): tube([(s * .17, -.16, .44), (s * .16, -.19, .56)], .012, 'walnutd', 8)
def pendant(x, y, z, r=.17, mat='shade'):
    global GRP; g = GRP; GRP = 'ceil'; tube([(x, y, H), (x, y, z + .1)], .004, 'black', 6, dens=.2); lathe(x, y, [(0, z + .12), (.03, z + .12), (.03, z + .07), (r * .6, z + .05), (r, z - .02), (r * .96, z - .03), (r * .55, z + .035), (0, z + .05)], 'brass', 32, name='pend', dens=.4)
    bm = bmesh.new(); bmesh.ops.create_uvsphere(bm, u_segments=18, v_segments=12, radius=.055); [setattr(v, 'co', v.co + Vector((x, y, z - .005))) for v in bm.verts]; finish('bulb', bm, 'bulb', dens=.2); GRP = g; LAMPS.append(('point', (x, y, z - .12), 14))
def kitchen(x, y, rot, w, hob=False, sink=False, upper=True, tall=False, hood=True):
    d = .60
    with Unit(x, y, rot):
        bx(-w / 2, w / 2, -d / 2, d / 2 - .06, 0, .10, 'black', 0, dens=.3); bx(-w / 2, w / 2, -d / 2, d / 2 - .024, .10, .86, 'walnutd', 0, dens=.5); n = max(2, round(w / .55)); s = w / n
        for i in range(n):
            u0 = -w / 2 + i * s
            for z0, z1 in (((.105, .40), (.405, .66), (.665, .835)) if i % 2 == 0 else ((.105, .835),)): bx(u0 + .002, u0 + s - .002, d / 2 - .024, d / 2 - .002, z0, z1 - .004, 'walnut', .003)
        rb(-w / 2 - .01, w / 2 + .01, -d / 2, d / 2 + .02, .86, .90, .006, 'quartz'); bx(-w / 2, w / 2, -d / 2, -d / 2 + .012, .90, 1.50, 'quartz', 0, dens=.8)
        if upper:
            hw = .62 if hob else 0; hx = 0
            bx(-w / 2, w / 2, -d / 2, -d / 2 + .33, 1.50, 2.45, 'lacqd', 0, dens=.5)
            for i in range(n): u0 = -w / 2 + i * s; bx(u0 + .002, u0 + s - .002, -d / 2 + .33, -d / 2 + .35, 1.485, 2.448, 'lacq', .003)
            bx(-w / 2 + .03, w / 2 - .03, -d / 2 + .06, -d / 2 + .08, 1.488, 1.499, 'led', 0, dens=.1)
        if hob:
            hx = w * .12; rb(hx - .37, hx + .37, -.22, .25, .90, .908, .003, 'blackglass')
            for u, v, r in ((-.2, -.08, .07), (.2, -.08, .07), (-.2, .12, .055), (.2, .12, .055)): lathe(hx + u, v + .0, [(r, .908), (r, .922), (r - .012, .922), (r - .012, .908)], 'black', 20, dens=.2)
            lathe(hx - .2, -.08, [(0, .925), (.10, .925), (.105, .94), (.105, 1.03), (.098, 1.03), (.098, .945), (0, .94)], 'steel', 28, dens=.4); tube([(hx - .1, -.08, 1.0), (hx + .06, -.06, 1.01)], .009, 'walnutd')
            if hood: rb(hx - .38, hx + .38, -d / 2, .06, 1.43, 1.49, .01, 'steel'); bx(hx - .3, hx + .3, -.2, -.17, 1.424, 1.431, 'led', 0, dens=.1)
        if sink:
            sx = -w * .16 if hob else 0; bx(sx - .29, sx + .29, -.19, .19, .9005, .9035, 'steel', 0, dens=.3); bx(sx - .265, sx + .265, -.165, .165, .902, .905, 'charc', 0, dens=.3); tube([(sx, -.23, .90), (sx, -.23, 1.16)] + [(sx, -.23 + .09 * (1 - math.cos(t)), 1.16 + .09 * math.sin(t)) for t in np.linspace(.3, pi, 8)], .012, 'brass')
        px = w / 2 - .22 if not hob else -w / 2 + .18
        vase(px, -.10, .90, .20, 'stonewareb'); lathe(px + .13, -.13, [(0, .90), (.045, .90), (.045, 1.02), (.02, 1.03), (0, 1.03)], 'walnut', 20, dens=.4)
def fridge(x, y, rot):
    with Unit(x, y, rot):
        rb(-.36, .36, -.33, .30, .02, 1.86, .012, 'charc'); 
        for u0, u1 in ((-.36, -.003), (.003, .36)): rb(u0, u1, .29, .335, .03, 1.855, .008, 'steel')
        for s in (-1, 1): tube([(s * .035, .337, .85), (s * .035, .375, .85), (s * .035, .375, 1.45), (s * .035, .337, 1.45)], .008, 'steel', 8)
        bx(-.38, .38, -.33, .30, 1.88, 2.45, 'walnut', .003, 'z')
def pantry(x, y, rot, w):
    with Unit(x, y, rot):
        d = .36; bx(-w / 2, w / 2, -d / 2, -d / 2 + .02, 0, 2.45, 'walnutd', 0, 'z', dens=.7); hh = 2.45
        for s in (-1, 1): bx(min(s * w / 2, s * (w / 2 - .022)), max(s * w / 2, s * (w / 2 - .022)), -d / 2, d / 2, 0, hh, 'walnut', .003, 'z')
        for z in (.75, 1.15, 1.55, 1.95, 2.43): bx(-w / 2, w / 2, -d / 2, d / 2 - .01, z, z + .022, 'walnut', .003)
        n = max(2, round(w / .5)); s = w / n
        for i in range(n): bx(-w / 2 + i * s + .002, -w / 2 + (i + 1) * s - .002, d / 2 - .02, d / 2, .06, .745, 'walnut', .003, 'z')
        for z in (1.148, 1.548, 1.948): bx(-w / 2 + .04, w / 2 - .04, -d / 2 + .03, -d / 2 + .045, z - .006, z - .001, 'led', 0, dens=.1)
        rnd = random.Random(5)
        for z in (.772, 1.172, 1.572, 1.972):
            u = -w / 2 + .12
            while u < w / 2 - .14:
                k = rnd.random()
                if k < .4: vase(u + .05, 0, z, .14 + rnd.random() * .12, rnd.choice(['stoneware', 'stonewareb', 'charc'])); u += .2
                elif k < .75:
                    for q in range(rnd.randint(3, 6)): h = .17 + rnd.random() * .06; bx(u, u + .026, -.12, .05, z, z + h, rnd.choice(['book1', 'book2', 'book3', 'artk']), .002, dens=.4); u += .028
                    u += .08
                else: bowl(u + .08, 0, z, .09, 'stonewareb'); u += .24
def tvwall(x, y, rot, w):
    """stone slab with light behind it, fluted walnut on both sides, floating console"""
    with Unit(x, y, rot, False):
        sw = min(1.75, w * .62); fluted(-w / 2, w / 2, 0, 0, H - .20, 1); bx(-sw / 2, sw / 2, .045, .075, .0, H - .20, 'travertine', .003)
        for s in (-1, 1): bx(*sorted((s * sw / 2, s * (sw / 2 - .012))), .032, .044, .02, H - .22, 'led', 0, name='tvled', dens=.1)
        tv = min(.64, sw / 2 - .07); rb(-tv, tv, .078, .11, 1.37 - tv * .58, 1.37 + tv * .58, .008, 'blackglass')
    with Unit(x, y, rot):
        cw = min(w - .1, 1.9); rb(-cw / 2, cw / 2, .03, .42, .24, .50, .012, 'walnutd'); bx(-cw / 2 + .01, cw / 2 - .01, .42, .424, .36, .366, 'brass', 0, dens=.2); rb(-cw / 2 - .005, cw / 2 + .005, .028, .43, .50, .525, .006, 'travertine')
        table_lamp(cw / 2 - .2, .22, .525, .8, 'charc'); vase(-cw / 2 + .2, .22, .525, .26, 'stonewareb'); vase(-cw / 2 + .38, .25, .525, .15, 'stoneware')
        for i, m in enumerate(('book1', 'book2')): bx(-.2, .06, .14, .32, .526 + i * .027, .551 + i * .027, m, .003, dens=.5)
def console(x, y, rot, w=1.3, k=0):
    with Unit(x, y, rot):
        rb(-w / 2, w / 2, 0, .34, .70, .75, .012, 'travertine'); rb(-w / 2 + .03, w / 2 - .03, .01, .32, .52, .70, .01, 'walnut'); 
        for s in (-1, 1): rb(s * (w / 2 - .16) - .05, s * (w / 2 - .16) + .05, .05, .28, 0, .52, .02, 'walnutd')
        table_lamp(-w / 2 + .22, .17, .75, 1.0); vase(w / 2 - .2, .17, .75, .24, 'stoneware'); bowl(.02, .18, .75, .11, 'stonewareb')
    a_ = math.radians(-rot); art(x + .0, y, 1.62, rot, min(w * .72, .95), 1.05, k)
def mandir(x, y, rot, w=1.0):
    """a home temple: walnut frame, stone plinth, glowing jali and brass diyas"""
    with Unit(x, y, rot):
        d = .40; bx(-w / 2, w / 2, 0, d, 0, .62, 'walnut', .004, 'z'); rb(-w / 2 - .02, w / 2 + .02, 0, d + .03, .62, .67, .008, 'quartz')
        for i in range(2): bx(-w / 2 + .01 + i * w / 2, -w / 2 - .01 + (i + 1) * w / 2, d, d + .016, .05, .60, 'walnut', .003, 'z'); 
        for s in (-1, 1): bx(s * .03 - .006, s * .03 + .006, d + .016, d + .035, .30, .46, 'brass', .003, dens=.3)
        bx(-w / 2, w / 2, 0, .012, .67, 2.25, 'shade', 0, name='jback', dens=.5)
        for s in (-1, 1): lathe(s * (w / 2 - .05), d - .06, [(0, .67), (.045, .67), (.045, .70), (.028, .74), (.024, 1.2), (.028, 1.76), (.045, 1.80), (.045, 1.84), (0, 1.84)], 'walnut', 24)
        bx(-w / 2 - .02, w / 2 + .02, 0, d, 1.84, 1.92, 'walnut', .006); bx(-w / 2 + .02, w / 2 - .02, 0, d - .04, 1.92, 1.99, 'walnut', .006)
        for i in range(6): r0 = (w / 2 - .06) * math.cos(i * pi / 12); r1 = (w / 2 - .06) * math.cos((i + 1) * pi / 12); z0 = 1.99 + .30 * math.sin(i * pi / 12); z1 = 1.99 + .30 * math.sin((i + 1) * pi / 12); lathe(0, .18, [(r0 * .62, z0), (r1 * .62 if i < 5 else 0, z1)], 'walnut', 32, 1, .5, dens=.5)
        lathe(0, .18, [(.03, 2.28), (.045, 2.31), (.02, 2.35), (.026, 2.38), (0, 2.45)], 'brass', 20, dens=.4)
        # jali lattice
        for i in range(-9, 10):
            for s in (-1, 1):
                p = []
                for t in np.linspace(0, 1, 2): z = .67 + 1.17 * t; u = i * .11 + s * (t - .5) * .62; p.append((u, z))
                (u0, z0), (u1, z1) = p
                f = lambda u: max(-w / 2 + .03, min(w / 2 - .03, u))
                if u0 == u1: continue
                if f(u0) != u0: z0 = z0 + (z1 - z0) * (f(u0) - u0) / (u1 - u0); u0 = f(u0)
                if f(u1) != u1: z1 = z0 + (z1 - z0) * (f(u1) - u0) / (u1 - u0) if u1 != u0 else z1; u1 = f(u1)
                if abs(u1 - u0) > .02: tube([(u0, .022, z0), (u1, .022, z1)], .007, 'walnut', 4, dens=.25)
        def diya(px, py, z, s=1): lathe(px, py, [(0, z), (.03 * s, z), (.012 * s, z + .02 * s), (.05 * s, z + .04 * s), (.054 * s, z + .052 * s), (.045 * s, z + .05 * s), (0, z + .035 * s)], 'brass', 22, dens=.4); lathe(px, py + .03 * s, [(0, z + .045 * s), (.007 * s, z + .056 * s), (.004 * s, z + .075 * s), (0, z + .09 * s)], 'flame', 10, dens=.1)
        lathe(0, .16, [(0, .67), (.10, .67), (.10, .69), (.06, .71), (.09, .78), (.10, .86), (.055, .93), (.07, .95), (.06, .955), (0, .94)], 'brass', 32); lathe(0, .16, [(.05, .95), (.055, 1.0), (.03, 1.05), (0, 1.07)], 'stoneware', 24)
        diya(-.24, .26, .672, 1.2); diya(.24, .26, .672, 1.2); bowl(-.34, .14, .672, .06, 'brass'); tube([(.34, .16, .69), (.34, .16, .85)], .002, 'walnutd', 5); lathe(.34, .16, [(0, .67), (.03, .67), (.03, .69), (0, .695)], 'brass', 14)
        tube([(0, .2, 1.84), (0, .2, 1.62)], .003, 'brass', 6); lathe(0, .2, [(.0, 1.63), (.015, 1.62), (.025, 1.57), (.045, 1.53), (.042, 1.53), (0, 1.56)], 'brass', 20)
    a_ = math.radians(-rot); LAMPS.append(('point', (x - math.sin(a_) * .3, y + math.cos(a_) * .3, 1.6), 5))
def vanity(x, y, rot, w=.62):
    with Unit(x, y, rot):
        d = .42; bx(-w / 2, w / 2, 0, d, .42, .76, 'walnutd', 0, dens=.5); fluted(-w / 2, w / 2, d, .42, .76, 1, 'walnut', .04, .012); rb(-w / 2 - .01, w / 2 + .01, 0, d + .03, .76, .80, .006, 'quartz')
        lathe(0, .23, [(0, .80), (.10, .80), (.17, .84), (.195, .92), (.185, .925), (.16, .86), (.08, .825), (0, .82)], 'ceramic', 36, 1.0, .86); tube([(0, .04, 1.05), (0, .15, 1.05), (0, .16, 1.03)], .010, 'brass')
        for q in np.linspace(-1, 1, 2): lathe(q * .055, .012, [(0, 1.06), (.018, 1.06), (.018, 1.04), (0, 1.04)], 'brass', 14, dens=.3)
        bm = bmesh.new(); r = min(.33, w * .5); vs = [bm.verts.new((r * math.cos(t), .034, 1.58 + r * 1.15 * math.sin(t))) for t in np.linspace(0, 2 * pi, 48, endpoint=False)]; bm.faces.new(vs); o = finish('mir', bm, 'mirror', dens=.3)
        if o.data.polygons[0].normal.y < 0: o.data.flip_normals()
        tube([(r * math.cos(t), .026, 1.58 + r * 1.15 * math.sin(t)) for t in np.linspace(0, 2 * pi + .02, 49)], .012, 'brass', 8); tube([(r * .93 * math.cos(t), .012, 1.58 + r * 1.07 * math.sin(t)) for t in np.linspace(0, 2 * pi + .02, 49)], .008, 'led', 6, dens=.1)
        lathe(w / 2 - .09, .10, [(0, .80), (.03, .80), (.03, .92), (.012, .93), (.012, .96), (0, .96)], 'charc', 18, dens=.4)
def wc(x, y, rot):
    with Unit(x, y, rot):
        rb(-.185, .185, .0, .10, .0, 1.12, .015, 'quartz'); rb(-.18, .18, .09, .60, .16, .39, .15, 'ceramic', k=6); rb(-.185, .185, .10, .605, .39, .425, .016, 'ceramic', k=3); bx(-.10, .10, .10, .106, .92, 1.04, 'brass', .003, dens=.3)
def shower(x0, x1, y0, y1, hx, hy):
    tube([(hx, hy, 1.0), (hx, hy, 2.15)], .010, 'brass'); lathe(hx, hy, [(0, 2.16), (.11, 2.15), (.11, 2.135), (0, 2.135)], 'brass', 28, dens=.3); bx(hx - .05, hx + .05, hy - .03, hy + .03, 1.05, 1.12, 'brass', .005, dens=.3)
def balcony_set(x, y, rot, n=1):
    with Unit(x, y, rot, False):
        for s in ((-1, 1) if n > 1 else (-1,)):
            cx_ = s * .55; rb(cx_ - .27, cx_ + .27, -.24, .27, .30, .42, .05, 'boucle', .015); arcshell(cx_, .02, .29, .035, .42, .74, pi + .1, 2 * pi - .1, 'walnut', 18, rr=.016)
            for sx, sy in ((-1, -1), (1, -1), (-1, 1), (1, 1)): tube([(cx_ + sx * .24, sy * .22, 0), (cx_ + sx * .22, sy * .19, .31)], .013, 'walnutd', 8)
        lathe(0, .05, [(0, 0), (.13, 0), (.13, .015), (.02, .03), (.018, .44), (0, .44)], 'bronze', 24, dens=.3); lathe(0, .05, [(0, .44), (.21, .44), (.22, .452), (.21, .465), (0, .465)], 'travertine', 32); lathe(.05, .08, [(0, .466), (.028, .466), (.036, .53), (.032, .53), (.026, .472), (0, .474)], 'stonewareb', 18, dens=.4); lathe(-.08, .02, [(0, .466), (.028, .466), (.036, .53), (.032, .53), (.026, .472), (0, .474)], 'stonewareb', 18, dens=.4)
def desk(x, y, rot, w=1.2):
    with Unit(x, y, rot):
        rb(-w / 2, w / 2, -.25, .25, .71, .75, .01, 'walnut'); 
        for s in (-1, 1): bx(s * (w / 2 - .05) - .02, s * (w / 2 - .05) + .02, -.22, .22, 0, .71, 'walnutd', .004, 'z')
        table_lamp(-w / 2 + .2, -.08, .75, .85, 'charc'); rb(-.12, .22, -.1, .13, .751, .764, .004, 'steel'); 
        for i, m in enumerate(('book3', 'book2', 'book1')): bx(w / 2 - .30, w / 2 - .08, -.18, -.02, .751 + i * .026, .776 + i * .026, m, .003, dens=.5)
def washer(x, y, rot):
    with Unit(x, y, rot): rb(-.30, .30, -.29, .29, .02, .85, .02, 'ceramic'); lathe(0, 0, [(0, 0)] * 2, 'steel') if False else None; tube([(.17 * math.cos(t), .292, .42 + .17 * math.sin(t)) for t in np.linspace(0, 2 * pi, 33)], .018, 'steel', 8, dens=.3); bx(-.15, .15, .285, .293, .27, .57, 'blackglass', .004, dens=.3); bx(-.28, .28, .288, .293, .74, .82, 'charc', .002, dens=.3)
def fan(x, y):
    global GRP; g = GRP; GRP = 'ceil'; tube([(x, y, H), (x, y, 2.58)], .012, 'bronze', 8, dens=.2); lathe(x, y, [(0, 2.60), (.05, 2.60), (.085, 2.565), (.085, 2.525), (.05, 2.505), (0, 2.50)], 'bronze', 24, dens=.3)
    for q in range(3):
        n = len(ALL); rb(.09, .66, -.055, .055, 2.535, 2.547, .005, 'walnut', name='blade'); [z['o'].data.transform(TR(x, y, 0, rz=q * 120 + 20)) for z in ALL[n:]]
    GRP = g
def panelwall(x0, y0, x1, y1, mat='walnut', z1=None, n=None, inlay=True):
    """flat veneer panels against a wall with brass lines between them; the room is on the left of p0 -> p1"""
    a_, b_ = Vector((x0, y0)), Vector((x1, y1)); W = (b_ - a_).length; n = n or max(1, round(W / .62)); z1 = z1 or H - .20; ang = math.degrees(math.atan2(y1 - y0, x1 - x0)); k = len(ALL)
    for i in range(n):
        bx(W * i / n + .003, W * (i + 1) / n - .003, 0, .02, 0, z1, mat, .002, 'z', name='pan', dens=.8)
        if inlay and i: bx(W * i / n - .003, W * i / n + .003, .0, .0215, 0, z1, 'brass', 0, name='inl', dens=.2)
    for q in ALL[k:]: q['o'].data.transform(TR(x0, y0, 0, rz=ang))
PLANT = os.path.join(HERE, '..', 'assets', 'models', 'potted_plant_01', 'potted_plant_01_1k.gltf'); PLANT = PLANT if os.path.exists(PLANT) else None
if not PLANT:
    def plant(*k, **kw): pass
log(f'plant {PLANT}')

lx0, lx1, ly0, ly1 = L; K = R['kitchen']; B1 = R['bed1']; B2 = R['bed2']
if T in 'AC':
    M_ = 1 if T == 'A' else -1; dr = next(d for d in doors if d['main'])['c'][0]; mid = (lx0 + lx1) / 2      # A: entrance top right, kitchen left; C is its mirror image
    inn = lx0 if M_ > 0 else lx1; out = lx1 if M_ > 0 else lx0
    tw0, tw1 = (lx0 + .02, dr - .62) if M_ > 0 else (dr + .62, lx1 - .02); tvwall((tw0 + tw1) / 2, ly1, 180, tw1 - tw0)
    rug((lx0 + lx1) / 2, ly0 + 2.35, 2.7, 2.5); sofa(out - M_ * (1.20 if T == 'A' else 1.07), ly0 + 1.52, 0, 2.05 if T == 'A' else 1.84, .98, 'terra'); coffee(out - M_ * 1.42, ly0 + 2.60, 0, .78); lounge(out - M_ * .62, ly0 + 3.32, 290 if M_ > 0 else 70)
    floor_lamp(out - M_ * .30, ly0 + .86, -M_ * .30, .16); plant(out - M_ * .38, ly0 + .45, 1.25); mandir(inn, ly0 + 1.02, 90 if M_ > 0 else 270, .95)
    art(out, ly0 + 2.95 + (.0), 1.75, 270 if M_ > 0 else 90, .1, .1, 0) if False else None
    balcony_set(mid + .5, SIT[2] + .52, 0, 2); plant(SIT[0] + .35, SIT[2] + .4, 1.0); plant(SIT[1] - .35, SIT[2] + .4, 1.1)
if T == 'A':
    kitchen(K[0] + .30, K[2] + .79, 90, 1.52, hob=True); kitchen(K[1] - .30, K[2] + .79, 270, 1.52, sink=True); fridge(K[1] - .34, K[3] - .42, 270); pantry(K[0] + 1.02, K[3] - .18, 180, 1.75); dining(K[0] + 1.30, K[2] + 2.40, 0); pendant(K[0] + 1.00, K[2] + 2.40, 1.75, .15); pendant(K[0] + 1.60, K[2] + 2.40, 1.75, .15)
    panelwall(B2[1], B2[2], B2[1], B2[3] - .5); bed(B2[1] - 1.17, -1.80, 270, 1.62, 'boucle', 'sage'); nightstand(B2[1] - .23, -.56, 270); wardrobe(-2.72, B2[3] - .29, 180, 1.95); rug(-2.1, -1.6, 2.3, 2.3)
    lounge(B2[0] + .92, B2[2] + .55, 40, 'cognac', 'linen')
    panelwall(B1[1] - .55, B1[3], B1[0] + .0, B1[3], 'walnut'); bed(-3.45, B1[3] - 1.17, 180, 1.55, 'taupe', 'clay'); nightstand(-4.52, B1[3] - .23, 180); nightstand(-2.40 - .0, B1[3] - .23, 180, False); wardrobe(B1[1] - .29, B1[2] + 2.05, 270, 1.5, alt=True); desk(B1[0] + .29, 1.05 + .0, 90, 1.15); chair(B1[0] + .72, 1.05, 270, 'terra'); rug(-3.45, B1[3] - 1.35, 2.2, 1.9)
    q = R['ctoilet']; wc((q[0] + q[1]) / 2 - .15, q[3], 180); vanity(q[1], q[2] + .42, 270, .56); shower(0, 0, 0, 0, q[0] + .02 + .1, q[3] - .2)
    q = R['atoilet']; wc(q[0] + .42, q[2], 0); vanity(q[0], q[3] - .42, 90, .6); shower(0, 0, 0, 0, q[1] - .1, q[2] + .5)
    q = R['wash']; washer(q[1] - .34, q[2] + .33, 0); q = R['balcony']; balcony_set((q[0] + q[1]) / 2 + .3, q[2] + .45, 0, 1); plant(q[0] + .25, q[2] + .25, .8, col=False)
    q = R['pass']; art(q[0] + .55, q[3], 1.6, 180, .6, .8, 2) if False else None
    art(L[0], -.62, 1.62, 90, .72, 1.0, 1); art(L[1], ly0 + 2.36, 1.66, 270, .72, 1.0, 0); art(L[1], ly0 + 3.22, 1.66, 270, .72, 1.0, 2)
if T == 'C':
    kitchen(K[0] + .30, K[2] + 1.02, 90, 1.98, sink=True); kitchen(K[1] - .30, K[2] + 1.02, 270, 1.98, hob=True); fridge(K[1] - .34, K[3] - .42, 270); pantry(K[0] + .95, K[3] - .18, 180, 1.7); dining(K[0] + 1.12, K[2] + 2.92, 0); pendant(K[0] + .82, K[2] + 2.92, 1.75, .15); pendant(K[0] + 1.42, K[2] + 2.92, 1.75, .15)
    panelwall(B2[0], B2[3] - .75, B2[0], B2[2]); bed(B2[0] + 1.17, -1.62, 90, 1.75, 'boucle', 'sage'); nightstand(B2[0] + .23, B2[2] + .26, 90); nightstand(B2[0] + .23, -.46, 90); wardrobe(2.30, B2[3] - .29, 180, 1.95); rug(1.75, -1.62, 2.3, 2.3)
    bed(B1[1] - 1.17, 2.25, 270, 1.55, 'taupe', 'clay'); nightstand(B1[1] - .23, 1.18, 270); nightstand(B1[1] - .23, 3.33, 270, False); wardrobe(B1[0] + .29, 2.72, 90, 1.55, alt=True); rug(3.6, 2.25, 2.0, 2.0)
    q = R['ctoilet']; wc((q[0] + q[1]) / 2 + .1, q[3], 180); vanity(q[0], q[2] + .42, 90, .56); shower(0, 0, 0, 0, q[1] - .1, q[3] - .2)
    q = R['atoilet']; wc(q[1] - .42, q[2], 0); vanity(q[1], q[3] - .42, 270, .6); shower(0, 0, 0, 0, q[0] + .1, q[2] + .5)
    q = R['wash']; washer(q[0] + .34, q[2] + .33, 0); q = R['balcony']; balcony_set((q[0] + q[1]) / 2 + .2, q[2] + .45, 0, 1); plant(q[1] - .25, q[2] + .25, .8, col=False)
    art(L[1], -.60, 1.62, 270, .6, .9, 1); art(L[0], ly0 + 2.36, 1.66, 90, .72, 1.0, 0); art(L[0], ly0 + 3.22, 1.66, 90, .72, 1.0, 2)
if T == 'B':
    tvwall(lx1, ly0 + 1.55, 270, 2.6); rug(lx0 + 1.45, ly0 + 1.95, 2.1, 2.8); sofa(lx0 + .52, ly0 + 1.95, 90, 2.45, .98, 'terra'); coffee(lx0 + 1.62, ly0 + 1.85, 90, .8); lounge(lx0 + 1.58, ly0 + 3.42, 205); floor_lamp(lx0 + .28, ly0 + 3.46, .22, -.15); plant(lx0 + .4, ly0 + .42, 1.2); mandir(lx1 - .72 - .0, ly1, 180, .95)
    balcony_set((lx0 + lx1) / 2 + .4, SIT[2] + .52, 0, 2); plant(SIT[0] + .35, SIT[2] + .4, 1.0); plant(SIT[1] - .35, SIT[2] + .4, 1.1); art(lx0, ly0 + 1.48, 1.68, 90, .78, 1.05, 0); art(lx0, ly0 + 2.42, 1.68, 90, .78, 1.05, 2)
    kitchen(K[0] + 1.67, K[3] - .30, 180, 3.3, hob=True, sink=True, upper=False); fridge(K[0] + .36, K[3] - 1.0, 90); pantry(K[0] + 1.2, K[2] + .18, 0, 2.2); dining(K[0] + 1.75, K[2] + 1.72, 0); pendant(K[0] + 1.45, K[2] + 1.72, 1.75, .15); pendant(K[0] + 2.05, K[2] + 1.72, 1.75, .15)
    panelwall(B1[0], B1[3], B1[0], B1[2]); bed(B1[0] + 1.17, -1.75, 90, 1.6, 'taupe', 'clay'); nightstand(B1[0] + .23, B1[2] + .24, 90, False); nightstand(B1[0] + .23, -.62, 90); wardrobe(B1[1] - .29, B1[2] + 1.15, 270, 2.0, alt=True); rug(-.65, -1.7, 2.1, 2.1)
    panelwall(B2[1], B2[2], B2[1], B2[3] - .0); bed(B2[1] - 1.17, -1.25, 270, 1.8, 'boucle', 'sage'); nightstand(B2[1] - .23, -2.45, 270); nightstand(B2[1] - .23, -.05, 270); wardrobe(B2[0] + .29, B2[2] + 1.05, 90, 1.95); rug(3.45, -1.25, 2.3, 2.4); lounge(B2[0] + .75, .05, 130, 'cognac', 'linen') if False else None
    q = R['ctoilet']; wc(q[1], (q[2] + q[3]) / 2 - .15, 270); vanity(q[0] + .55, q[3], 180, .6); shower(0, 0, 0, 0, q[1] - .1, q[3] - .2)
    q = R['atoilet']; wc((q[0] + q[1]) / 2, q[3], 180); vanity(q[1], q[2] + .55, 270, .6); shower(0, 0, 0, 0, q[0] + .1, q[3] - .8)
    q = R['wash']; washer(q[1] - .34, q[3] - .33, 180); art(L[1] - .0, 0, 0, 0, .1, .1) if False else None
for q in rooms:
    if q['kind'] in ('living', 'bed'): fan((q['m'][0] + q['m'][1]) / 2, (q['m'][2] + q['m'][3]) / 2)
for q in rooms:
    if q['kind'] == 'toilet': LAMPS.append(('point', ((q['m'][0] + q['m'][1]) / 2, (q['m'][2] + q['m'][3]) / 2, 2.6), 14))
# balcony rail
sx0, sx1, sy0, sy1 = SIT
rb(sx0 - .06, sx1 + .06, sy0 - .05, sy0 + .01, 1.02, 1.07, .012, 'bronze'); bx(sx0, sx1, sy0 - .026, sy0 - .014, .06, 1.02, 'glass', 0, grp='glass', name='glass'); bx(sx0 - .06, sx1 + .06, sy0 - .05, sy0 + .01, 0, .06, 'bronze', dens=.3)
for x_ in (sx0 - .06, sx1): bx(x_, x_ + .06, sy0, sy1 + .08, 0, .06, 'bronze', dens=.3); bx(x_ + .024, x_ + .036, sy0, sy1 + .08, .06, 1.02, 'glass', 0, grp='glass', name='glass'); rb(x_, x_ + .06, sy0, sy1 + .1, 1.02, 1.07, .012, 'bronze')
for r in rooms:
    if r['kind'] == 'balcony':
        q = r['m']; oy = q[2]; bx(q[0], q[1], oy - .03, oy - .015, .06, 1.02, 'glass', 0, grp='glass', name='glass'); rb(q[0] - .03, q[1] + .03, oy - .05, oy + .01, 1.02, 1.07, .012, 'bronze'); xx = q[0] if q[0] < 0 else q[1]; bx(xx - .01, xx + .01, q[2], q[3], .06, 1.02, 'glass', 0, grp='glass', name='glass'); rb(xx - .03, xx + .03, q[2] - .03, q[3] + .03, 1.02, 1.07, .012, 'bronze')
        COL.append([q[0] - .1, q[1] + .1, oy - .1, oy + .02]); COL.append([xx - .06, xx + .06, q[2], q[3]])
COL.append([sx0 - .1, sx1 + .1, sy0 - .1, sy0 + .02])
log(f'built {len(ALL)} parts, {sum(len(d["o"].data.polygons) for d in ALL)} faces')
doorc = next(d for d in doors if d['main'])['c']      # (type B starts at -3.05, 1.75 on the site, clear of the floor lamp)
json.dump(dict(rooms=[dict(id=r['id'], name=r['name'], dim=r['dim'], kind=r['kind'], rect=[round(v, 3) for v in r['m']]) for r in rooms], spawn=[round(doorc[0], 2), round(doorc[1] - .85, 2), 1.6], spawnLook=[round((lx0 + lx1) / 2, 2), round(ly0 + 1.0, 2), 1.2], balcony=[round((lx0 + lx1) / 2 - .6, 2), round(SIT[3] - .45, 2), 1.6], balconyLook=[round((lx0 + lx1) / 2 - .6, 2), SIT[2] - 6, 1.2], colliders=WALLS + COL,
    lamps=[[round(v, 2) for v in l[1]] for l in LAMPS if l[0] == 'point']), open(os.path.join(OUT, 'rooms.json'), 'w'))

# ------------------------------------------------------------------ light
if MODE == "plan": log("plan only"); sys.exit(0)
def gpu():
    pr = bpy.context.preferences.addons['cycles'].preferences
    for t in ('OPTIX', 'CUDA'):
        try:
            pr.compute_device_type = t; pr.get_devices()
            if any(d.type == t for d in pr.devices):
                for d in pr.devices: d.use = d.type == t
                sc.cycles.device = 'GPU'; return t
        except Exception: pass
    return 'CPU'
sc.render.engine = 'CYCLES'; log(gpu())
w = bpy.data.worlds.new('w'); sc.world = w; w.use_nodes = True; nt = w.node_tree; bg = next((n for n in nt.nodes if n.type == 'BACKGROUND'), None)
if bg is None: bg = nt.nodes.new('ShaderNodeBackground'); ow = nt.nodes.new('ShaderNodeOutputWorld'); nt.links.new(bg.outputs[0], ow.inputs[0])
tc = nt.nodes.new('ShaderNodeTexCoord'); sp = nt.nodes.new('ShaderNodeSeparateXYZ'); rp = nt.nodes.new('ShaderNodeValToRGB'); mp = nt.nodes.new('ShaderNodeMapRange'); mp.inputs[1].default_value = -1; mp.inputs[2].default_value = 1
nt.links.new(tc.outputs['Generated'], sp.inputs[0]); nt.links.new(sp.outputs[2], mp.inputs[0]); nt.links.new(mp.outputs[0], rp.inputs[0]); nt.links.new(rp.outputs[0], bg.inputs[0])
cr = rp.color_ramp; cr.elements[0].position = .46; cr.elements[0].color = (.30, .29, .25, 1); cr.elements[1].position = .52; cr.elements[1].color = (.95, .97, 1.0, 1); e = cr.elements.new(.85); e.color = (.52, .70, 1.0, 1)
sun = bpy.data.objects.new('sun', bpy.data.lights.new('sun', 'SUN')); sc.collection.objects.link(sun); sun.data.angle = .02; sun.data.color = (1, .93, .82); sun.rotation_euler = Vector((.38, .74, -.55)).to_track_quat('-Z', 'Y').to_euler()
LT = []
for k, p, wt in LAMPS:
    d = bpy.data.lights.new('l', 'SPOT' if k == 'spot' else 'POINT'); d.energy = wt * (6.5 if k == 'spot' else 1.4); d.color = (1, .80, .58); d.shadow_soft_size = .05
    if k == 'spot': d.spot_size = 1.75; d.spot_blend = .9
    o = bpy.data.objects.new('l', d); o.location = p; sc.collection.objects.link(o); LT.append(o)
def light(mode):
    bg.inputs[1].default_value = {'sky': 1.0, 'sun': 0, 'lamp': 0.0, 'day': 1.0}[mode]; sun.data.energy = {'sky': 0, 'sun': 5.0, 'lamp': 0, 'day': 5.0}[mode]; on = mode == 'lamp'
    for o in LT: o.hide_render = not on
    for m in bpy.data.materials:
        if 'e' in m and m.node_tree:
            for n in m.node_tree.nodes:
                if n.type == 'BSDF_PRINCIPLED': n.inputs['Emission Strength'].default_value = m['e'] * (1.0 if on else (.35 if mode == 'day' else 0))
for d in ALL:
    if d['g'] in ('glass', 'sheer'): d['o'].hide_render = d['g'] == 'glass'
sm = bpy.data.materials.get('sheer')
if sm and MODE == 'preview':
    sm.use_nodes = True; n = sm.node_tree; n.nodes.clear(); o_ = n.nodes.new('ShaderNodeOutputMaterial'); mx_ = n.nodes.new('ShaderNodeMixShader'); t_ = n.nodes.new('ShaderNodeBsdfTransparent'); tl = n.nodes.new('ShaderNodeBsdfTranslucent'); tl.inputs[0].default_value = (.95, .93, .88, 1); mx_.inputs[0].default_value = .55; n.links.new(t_.outputs[0], mx_.inputs[1]); n.links.new(tl.outputs[0], mx_.inputs[2]); n.links.new(mx_.outputs[0], o_.inputs[0])
if MODE == 'preview':
    for d in ALL:
        try: vl.objects.active = d['o']; d['o'].select_set(True)
        except Exception: pass
    bpy.ops.object.shade_smooth_by_angle(angle=math.radians(38))
    sc.render.resolution_x, sc.render.resolution_y = 960, 540; sc.cycles.samples = 96; sc.cycles.use_denoising = True; sc.view_settings.view_transform = 'AgX'; sc.view_settings.look = 'AgX - Medium High Contrast'; sc.render.image_settings.file_format = 'JPEG'; sc.render.image_settings.quality = 88
    cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam')); sc.collection.objects.link(cam); sc.camera = cam; cam.data.lens = 19
    def shot(n, p, q, mode, ex, lens=19, noceil=False):
        light(mode); cam.location = p; cam.rotation_euler = (Vector(q) - Vector(p)).to_track_quat('-Z', 'Y').to_euler(); sc.view_settings.exposure = ex; cam.data.lens = lens
        for d in ALL:
            if d['g'] == 'ceil': d['o'].hide_render = noceil
        sc.render.filepath = os.path.join(OUT, n + '.jpg'); bpy.ops.render.render(write_still=True); log('shot ' + n)
    M_ = 1 if T == 'A' else -1
    if T in 'AC':
        ou = lx1 if M_ > 0 else lx0; i_ = lx0 if M_ > 0 else lx1
        shot('liv1', (ou - M_ * .4, ly1 - .45, 1.5), (i_ + M_ * .8, ly0 + .6, .9), 'day', 1.6); shot('liv2', (i_ + M_ * .4, ly0 + .5, 1.5), (ou - M_ * .9, ly1, 1.0), 'day', 1.6); shot('night', (ou - M_ * .4, ly1 - .45, 1.5), (i_ + M_ * .8, ly0 + .6, .9), 'lamp', .3)
    else: shot('liv1', (lx1 - .4, ly1 - .9, 1.5), (lx0 + .5, ly0 + .6, .9), 'day', 1.6); shot('liv2', (lx0 + .5, ly1 - .5, 1.5), (lx1, ly0 + 1, 1.0), 'day', 1.6); shot('night', (lx1 - .4, ly1 - .9, 1.5), (lx0 + .5, ly0 + .6, .9), 'lamp', .3)
    shot('kit', (K[1] + .3 if T == 'A' else K[0] - .3, OPEN['c'][1] + .3, 1.5), (K[0] + .3 if T == 'A' else K[1] - .3, K[2] + .6 if T != 'B' else K[3] - .6, .9), 'day', 2.0)
    q = B2; shot('mas', (q[0] + .5 if T != 'C' else q[1] - .5, q[3] - .8 if T != 'B' else q[3] - .4, 1.5), ((q[0] + q[1]) / 2 + (.6 if T != 'C' else -.6), q[2] + .8, .7), 'day', 1.6)
    q = B1; shot('bed', ((q[0] + .4) if T != 'B' else q[1] - .9, q[2] + .4 if T != 'B' else q[3] - .4, 1.5), ((q[0] + q[1]) / 2 + .3, q[3] - .6 if T != 'B' else q[2] + .8, .7), 'day', 2.0)
    q = R['atoilet']; shot('bath', (q[1] - .15, q[2] + .25, 1.5), (q[0] + .2, q[3], 1.1), 'lamp', .3)
    shot('doll', (2.5 * M_, -9.5, 12.5), (0, -.3, 0), 'day', .2, 38, True); log('done'); sys.exit(0)

# ------------------------------------------------------------------ lightmaps
try:
    def sel(os_, act=None):
        for o in sc.objects: o.select_set(False)
        for o in os_: o.select_set(True)
        vl.objects.active = act or os_[0]
    for d in ALL:      # bring every part's share of the sheet to its importance
        d['a'] = sum(p.area for p in d['o'].data.polygons)
    vl.update(); D = 105; cap = RES * RES * .56; joined = []
    for grp, pre in (('main', 'L'), ('ceil', 'C')):
        it = [d for d in ALL if d['g'] == grp]; dens = D if grp == 'main' else 60; it.sort(key=lambda d: (d['o'].location.x, min(v.co.x for v in d['o'].data.vertices))); sheets = [[]]; u = 0
        tot = sum(d['a'] * (dens * d['d']) ** 2 for d in it); n = max(1, math.ceil(tot / cap)); per = tot / n
        for d in it:
            need = d['a'] * (dens * d['d']) ** 2
            if u + need > per * 1.02 and sheets[-1] and len(sheets) < n: sheets.append([]); u = 0
            sheets[-1].append(d); u += need
        for i, sh in enumerate(sheets): joined.append((f'{pre}{i}', sh))
    log(f'sheets {[(n, len(s)) for n, s in joined]}'); final = []
    for name, sh in joined:
        # unwrap each part, scale by its density, then pack all together
        for d in sh:
            me = d['o'].data; at = me.attributes.new('dens', 'FLOAT', 'FACE'); at.data.foreach_set('value', np.full(len(me.polygons), d['d'], 'f'))
        sel([d['o'] for d in sh]); bpy.ops.object.shade_smooth_by_angle(angle=math.radians(38)); bpy.ops.object.join(); ob = vl.objects.active; ob.name = name; me = ob.data
        lm = me.uv_layers.new(name='LM'); me.uv_layers.active = lm; me.uv_layers['UVMap'].active_render = True
        bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT'); bpy.ops.uv.smart_project(angle_limit=math.radians(62), island_margin=.0, area_weight=.6, correct_aspect=True, scale_to_bounds=False); bpy.ops.uv.average_islands_scale(); bpy.ops.object.mode_set(mode='OBJECT')
        dn = np.empty(len(me.polygons), 'f'); me.attributes['dens'].data.foreach_get('value', dn); uv = np.empty(len(me.loops) * 2, 'f'); me.uv_layers['LM'].data.foreach_get('uv', uv); uv = uv.reshape(-1, 2); lt = np.empty(len(me.polygons), 'i'); me.polygons.foreach_get('loop_total', lt); uv *= np.repeat(dn, lt)[:, None]; me.uv_layers['LM'].data.foreach_set('uv', uv.ravel())
        bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT'); bpy.ops.uv.select_all(action='SELECT')
        bpy.ops.uv.pack_islands(rotate=True, margin_method='FRACTION', margin=2.6 / RES, shape_method='AABB'); bpy.ops.object.mode_set(mode='OBJECT'); me.attributes.remove(me.attributes['dens']); final.append(ob); log(f'{name} unwrapped, {len(me.polygons)} faces')
    for g in ('glass', 'sheer'):
        os_ = [d['o'] for d in ALL if d['g'] == g]
        if os_: sel(os_); bpy.ops.object.join(); vl.objects.active.name = g; final.append(vl.objects.active); vl.objects.active.hide_render = True
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(OUT, 'flat.blend'), copy=True)
    sc.cycles.use_denoising = False; sc.render.bake.margin = 6; sc.render.bake.margin_type = 'EXTEND'; sc.cycles.max_bounces = 10; sc.cycles.diffuse_bounces = 8; sc.cycles.sample_clamp_indirect = 6
    for ob in final:
        if ob.name in ('glass', 'sheer'): continue
        for mode, res, spp, pf in (('sky', RES, SPP, {'DIRECT', 'INDIRECT'}), ('sun', RES // 2, SPP, {'INDIRECT'}), ('lamp', RES, SPP, {'DIRECT', 'INDIRECT'})):
            t0 = time.time(); light(mode); sc.cycles.samples = spp; img = bpy.data.images.new(f'{ob.name}_{mode}', res, res, float_buffer=True, alpha=False); tmp = []
            for m in ob.data.materials:
                m.use_nodes = True; t = m.node_tree.nodes.new('ShaderNodeTexImage'); t.image = img; u = m.node_tree.nodes.new('ShaderNodeUVMap'); u.uv_map = 'LM'; m.node_tree.links.new(u.outputs[0], t.inputs[0]); m.node_tree.nodes.active = t; tmp += [(m, t), (m, u)]
            sel([ob]); ob.data.uv_layers.active = ob.data.uv_layers['LM']; bpy.ops.object.bake(type='DIFFUSE', pass_filter=pf, use_clear=True)
            px = np.empty(res * res * 4, 'f'); img.pixels.foreach_get(px); np.savez_compressed(os.path.join(OUT, f'{ob.name}_{mode}.npz'), a=px.reshape(res, res, 4)[..., :3].astype(np.float16))
            for m, t in tmp: m.node_tree.nodes.remove(t)
            bpy.data.images.remove(img); log(f'baked {ob.name} {mode} {round(time.time()-t0)}s')
        ob.data.uv_layers.active = ob.data.uv_layers['UVMap']
    for m in bpy.data.materials: m.use_nodes = False
    sel(final); bpy.ops.export_scene.gltf(filepath=os.path.join(OUT, 'flat.glb'), export_format='GLB', use_selection=True, export_texcoords=True, export_normals=True, export_materials='EXPORT', export_yup=True, export_image_format='NONE', export_apply=False)
    log('done')
except Exception:
    log(traceback.format_exc()[-1800:]); log('failed')
