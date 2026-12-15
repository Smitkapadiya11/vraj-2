"""Leaf-cluster sprites for the trees, from CC0 leaf scans (ambientCG LeafSet024 / 022 / 019, colour + opacity).
   python3 scripts/leaf_atlas.py <dir with LeafSetXXX folders>   ->  public/tex/leaves.webp (2x2: broad, broad, narrow, small)"""
import sys, glob, os, random, math
import numpy as np, cv2
SRC = sys.argv[1]; ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
random.seed(4); N = 512

def leaves(a):
    c = cv2.imread(glob.glob(f'{SRC}/{a}/*_Color.jpg')[0]); o = cv2.imread(glob.glob(f'{SRC}/{a}/*_Opacity.jpg')[0], 0)
    n, lab, st, _ = cv2.connectedComponentsWithStats((o > 128).astype(np.uint8)); out = []
    for i in range(1, n):
        x, y, w, h, ar = st[i]
        if ar < 6000: continue
        m = np.where(lab[y:y+h, x:x+w] == i, o[y:y+h, x:x+w], 0).astype(np.uint8)
        s = max(w, h); px = np.zeros((s, s, 4), np.uint8); X, Y = (s-w)//2, (s-h)//2
        px[Y:Y+h, X:X+w, :3] = c[y:y+h, x:x+w]; px[Y:Y+h, X:X+w, 3] = m
        if w > h: px = cv2.rotate(px, cv2.ROTATE_90_CLOCKWISE)
        out.append(px)
    return out

def stamp(dst, lf, x, y, size, ang, bright, hue):
    s = lf.shape[0]; M = cv2.getRotationMatrix2D((s/2, s/2), ang, size/s); M[0, 2] += x - s/2; M[1, 2] += y - s/2
    f = lf.astype(np.float32); f[..., :3] *= f[..., 3:] / 255
    w = cv2.warpAffine(f, M, (N, N), flags=cv2.INTER_AREA)
    a = w[..., 3:] / 255; col = w[..., :3] * np.array(hue, np.float32) * bright
    # soft contact shade under every leaf, so the cluster has depth
    sh = cv2.GaussianBlur(np.roll(a[..., 0], (5, 3), (0, 1)), (0, 0), 5)[..., None] * 0.42
    dst[..., :3] *= 1 - sh * (dst[..., 3:] > 0)
    dst[..., :3] = dst[..., :3] * (1 - a) + col; dst[..., 3:] = np.maximum(dst[..., 3:], a * 255)

def cluster(sets, n, size, hue, spread=0.36, sq=1.0):
    L = [l for s in sets for l in leaves(s)]; L = [l for l in L if l[l[..., 3] > 200][:, 1].mean() > l[l[..., 3] > 200][:, 2].mean() * 1.12]
    d = np.zeros((N, N, 4), np.float32)
    for i in range(n):
        t = i / n; r = N * spread * math.sqrt(random.random()) * (1.18 - 0.35 * t); th = random.random() * math.tau
        x, y = N/2 + r * math.cos(th), N/2 + r * math.sin(th) * sq
        ang = -math.degrees(math.atan2(y - N/2, x - N/2)) - 90 + random.gauss(0, 38)
        stamp(d, random.choice(L), x, y, N * size * random.uniform(0.75, 1.15), ang, (0.42 + 0.62 * t) * random.uniform(0.86, 1.1), hue)
    return d
A = np.zeros((2*N, 2*N, 4), np.float32)
A[:N, :N] = cluster(['LeafSet024', 'LeafSet022'], 420, 0.088, (0.85, 0.92, 0.9)); A[:N, N:] = cluster(['LeafSet024', 'LeafSet024', 'LeafSet022'], 380, 0.092, (0.8, 0.95, 0.92))
A[N:, :N] = cluster(['LeafSet005'], 300, 0.15, (0.72, 0.92, 0.95), 0.33); A[N:, N:] = cluster(['LeafSet024'], 560, 0.066, (0.85, 0.95, 0.9), 0.38)
# bleed colour outwards so mip-maps have no dark fringe
rgb, a = A[..., :3].copy(), A[..., 3]
m = (a > 8).astype(np.float32); acc, w = rgb * m[..., None], m.copy()
for k in (3, 9, 27, 81):
    b = cv2.GaussianBlur(acc, (0, 0), k); bw = cv2.GaussianBlur(w, (0, 0), k)
    fill = b / np.maximum(bw[..., None], 1e-4); rgb = np.where(m[..., None] > 0, rgb, np.where((bw[..., None] > 0.01) & (rgb.sum(2, keepdims=True) == 0), fill, rgb))
out = np.dstack([np.clip(rgb, 0, 255), a]).astype(np.uint8)
p = os.path.join(ROOT, 'public', 'tex', 'leaves.webp'); cv2.imwrite(p, out, [cv2.IMWRITE_WEBP_QUALITY, 88]); print(os.path.getsize(p)//1024, 'KB')
bg = np.full((2*N, 2*N, 3), (190, 190, 190), np.float32); al = a[..., None] / 255; cv2.imwrite('/tmp/ph/atlas.jpg', bg * (1 - al) + np.clip(rgb, 0, 255) * al)
# ---- palm frond: narrow scanned leaflets (LeafSet013) set along a curved rib
L = leaves('LeafSet013'); L = [l for l in L if l[l[..., 3] > 200][:, 1].mean() > 95]
W, H = 384, 1024; d = np.zeros((H, W, 4), np.float32)
def put(lf, x, y, ln, wd, ang, br):
    s = lf.shape[0]; a = math.radians(ang); sx, sy = wd / (s * 0.16), ln / s
    M = np.array([[math.cos(a) * sx, math.sin(a) * sy, 0], [-math.sin(a) * sx, math.cos(a) * sy, 0]], np.float32)
    base = M[:, :2] @ np.array([s / 2, s * 0.97]); M[0, 2] = x - base[0]; M[1, 2] = y - base[1]
    f = lf.astype(np.float32); f[..., :3] *= f[..., 3:] / 255
    w = cv2.warpAffine(f, M, (W, H), flags=cv2.INTER_AREA); al = w[..., 3:] / 255
    d[..., :3] = d[..., :3] * (1 - al) + w[..., :3] * np.array((0.62, 0.74, 0.5), np.float32) * br; d[..., 3:] = np.maximum(d[..., 3:], al * 255)
for i in range(62):
    t = i / 61; y = H - 40 - t * (H - 130); ln = (90 + 150 * math.sin(math.pi * min(1, 0.12 + t * 0.86))) * random.uniform(0.9, 1.08)
    for s_ in (-1, 1): put(random.choice(L), W / 2 + s_ * 2, y, ln, 13, -s_ * (62 - 34 * t + random.gauss(0, 4)), random.uniform(0.62, 1.05))
cv2.line(d, (W // 2, H), (W // 2, 70), (70, 120, 120, 255), 6, cv2.LINE_AA)
rgb, a = d[..., :3].copy(), d[..., 3]; m = (a > 8).astype(np.float32)
for k in (3, 12, 40):
    b = cv2.GaussianBlur(rgb * m[..., None], (0, 0), k); bw = cv2.GaussianBlur(m, (0, 0), k)[..., None]
    rgb = np.where((m[..., None] > 0) | (rgb.sum(2, keepdims=True) > 0), rgb, np.where(bw > 0.01, b / np.maximum(bw, 1e-4), rgb))
p = os.path.join(ROOT, 'public', 'tex', 'frond.webp'); cv2.imwrite(p, np.dstack([np.clip(rgb, 0, 255), a]).astype(np.uint8), [cv2.IMWRITE_WEBP_QUALITY, 88]); print(os.path.getsize(p)//1024, 'KB')
al = a[..., None] / 255; cv2.imwrite('/tmp/ph/frond.jpg', (190 * (1 - al) + np.clip(rgb, 0, 255) * al).astype(np.uint8))
