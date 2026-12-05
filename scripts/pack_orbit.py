"""Pack the photoreal drone orbit for PhotoOrbit (tap any flat on the photo).

python3 scripts/pack_orbit.py <src_dir from capture_orbit.py> <gpt_dir with day/f_XXXX.png> [kind=day] [step=2]
 (step 2: the 48 captured angles -> 24 drone photos every 15 deg, renumbered 0..23; the viewer dissolves between them)
 - each GPT photo is aligned onto its 3D frame (same optical-flow fit as the walk-in), so the flat-ID map that was
   rendered from the 3D model lines up with the photo and taps land on the right flat
 - a photo that still disagrees too much falls back to the 3D frame itself (never a gap in the spin)
-> public/pr/day/f_XXXX.webp (2048), public/pr/m/day/ (1280), public/pr/ids/, public/pr/manifest.json
"""
import sys, os, json, glob, shutil
import numpy as np, cv2
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from pack_gpt_walk import align, edges, agree

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
src, gd = sys.argv[1], sys.argv[2]
kind = sys.argv[3] if len(sys.argv) > 3 else 'day'
STEP = int(sys.argv[4]) if len(sys.argv) > 4 else 2
OUT = os.path.join(ROOT, 'public', 'pr')
for d in (os.path.join(OUT, kind), os.path.join(OUT, 'm', kind), os.path.join(OUT, 'ids')):
    os.makedirs(d, exist_ok=True)
ids = json.load(open(os.path.join(src, 'ids.json')))
frames = [p for p in sorted(glob.glob(os.path.join(src, kind, 'f_*.png'))) if int(os.path.basename(p)[2:6]) % STEP == 0]
rep = []
def crop169(im):
    h, w = im.shape[:2]; ch = w * 9 // 16; t = (h - ch) // 2
    return im[t:t + ch]
for p in frames:
    name = os.path.splitext(os.path.basename(p))[0]
    oname = f'f_{int(name[2:]) // STEP:04d}'
    render = crop169(cv2.imread(p))                    # the GPT photos are 16:9 crops of the 3D frame
    gp = os.path.join(gd, kind, name + '.png')
    img, used, sc = None, False, None
    if os.path.exists(gp):
        ph = cv2.imread(gp)
        H, W = ph.shape[:2]; k = W / render.shape[1]
        rup = cv2.resize(render, (W, H), interpolation=cv2.INTER_CUBIC)
        w, drift = align(ph, rup, 28.0 * k)
        # lock only the project (where flats are tapped); the neighbourhood stays exactly as photographed,
        # so GPT's slightly different neighbour buildings are never bent to fit the 3D blocks
        idm = crop169(cv2.imread(os.path.join(src, 'ids', f'id_{int(name[2:]):04d}.png'), cv2.IMREAD_COLOR))
        m = (idm[..., 1].astype(np.int32) * 256 + idm[..., 2] > 0).astype(np.uint8) * 255
        m = cv2.resize(m, (W, H), interpolation=cv2.INTER_NEAREST)
        m = cv2.dilate(m, np.ones((int(60 * k), int(60 * k)), np.uint8))
        m = cv2.GaussianBlur(m.astype(np.float32) / 255.0, (0, 0), 25 * k)[..., None]
        w = (w.astype(np.float32) * m + ph.astype(np.float32) * (1 - m)).astype(np.uint8)
        sc = agree(edges(w), edges(rup), tol=int(4 * k))
        if sc >= float(os.environ.get('REJECT', 0.30)):
            img, used = w, True
    if img is None:
        img = cv2.resize(render, (2560, 1440), interpolation=cv2.INTER_CUBIC)
    rep.append({'frame': name, 'gpt': used, 'edges': sc and round(sc, 3)})
    print(name, 'photoreal' if used else '3D frame', sc and round(sc, 2))
    cv2.imwrite(os.path.join(OUT, kind, oname + '.webp'), cv2.resize(img, (2560, 1440), interpolation=cv2.INTER_AREA), [cv2.IMWRITE_WEBP_QUALITY, 84])
    cv2.imwrite(os.path.join(OUT, 'm', kind, oname + '.webp'), cv2.resize(img, (1280, 720), interpolation=cv2.INTER_AREA), [cv2.IMWRITE_WEBP_QUALITY, 78])
# ids + the best frame for every flat / tower (most central, most visible)
best, score, tsc = {}, {}, {}
for f in range(len(frames)):
    ip = os.path.join(src, 'ids', f'id_{f * STEP:04d}.png')
    raw = crop169(cv2.imread(ip, cv2.IMREAD_COLOR))       # B,G,R (the ID pass is RGBA: drop alpha)
    cv2.imwrite(os.path.join(OUT, 'ids', f'id_{f:04d}.png'), raw)
    a = raw[..., ::-1].astype(np.int32)
    idx = a[..., 0] + 256 * a[..., 1]
    idx[idx > len(ids)] = 0
    h, w = idx.shape
    yy, xx = np.mgrid[0:h, 0:w]
    cw = (1.0 - np.hypot((xx - w / 2) / (w / 2), (yy - h / 2) / (h / 2)) * 0.5).ravel()
    sums = np.bincount(idx.ravel(), weights=cw, minlength=len(ids) + 1)
    ts = {}
    for i in np.nonzero(sums[1:])[0] + 1:
        if sums[i] > score.get(i, 0):
            score[i] = sums[i]; best[ids[i - 1]] = f
        tw = ids[i - 1].split('-')[0]; ts[tw] = ts.get(tw, 0) + sums[i]
    for tw, s in ts.items():
        if s > tsc.get(tw, (0, 0))[0]:
            tsc[tw] = (s, f)
best.update({tw: f for tw, (s, f) in tsc.items()})
H0, W0 = 1440, 2560
man = {'frames': len(frames), 'kinds': [kind], 'ids': ids, 'w': W0, 'h': H0, 'idw': w, 'idh': h,
       'base': './pr', 'mobileBase': './pr/m', 'best': best, 'photoreal': rep}
json.dump(man, open(os.path.join(OUT, 'manifest.json'), 'w'))
print(f"{sum(r['gpt'] for r in rep)}/{len(rep)} frames photoreal")
