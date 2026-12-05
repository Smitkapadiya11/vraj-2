"""Fit the GPT (gpt-image-2.6-flare) photos onto the 3D flat and pack them for the walk-in.

python3 scripts/pack_gpt_walk.py <render_dir> <gpt_dir> [out_dir=public/walk/hd]

For each <name>.png in gpt_dir (same framing as render_dir/<name>.png):
 1. colour-matched to nothing (GPT's photo look is kept), resized to the render's 1536x864
 2. ALIGNED: a dense optical flow from the photo's structure to the render's structure (gradient images, so colour
    and lighting differences don't matter), heavily smoothed and clamped, warps the photo so walls, doors, furniture
    edges land exactly where the 3D geometry is. The projector blends 6 photos at once, so this is what keeps the
    walk-in sharp instead of ghosted.
 3. QA: edge agreement with the render before/after. A photo that still disagrees too much is rejected and the
    previous (depth-locked) photo is kept for that angle.
 4. written as <name>.webp (1280x720, q86) and <name>_m.webp (960x540, q80) for phones.
Prints a report and writes <out_dir>/gpt_report.json.
"""
import sys, os, json, glob
import numpy as np, cv2

MAXFLOW = 28.0       # px at 1536 wide: GPT keeps the layout, it only drifts a little
REJECT = float(os.environ.get('REJECT', 0.42))   # edge-agreement below this after alignment -> keep the old photo


def struct(img):
    """lighting-independent structure image: normalised gradient magnitude"""
    g = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY).astype(np.float32)
    g = cv2.GaussianBlur(g, (0, 0), 1.2)
    gx, gy = cv2.Sobel(g, cv2.CV_32F, 1, 0), cv2.Sobel(g, cv2.CV_32F, 0, 1)
    m = np.sqrt(gx * gx + gy * gy)
    m = m / (cv2.GaussianBlur(m, (0, 0), 25) + 6.0)
    return np.clip(m * 90, 0, 255).astype(np.uint8)


def edges(img):
    g = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    v = np.median(g)
    return cv2.Canny(cv2.GaussianBlur(g, (5, 5), 0), int(max(10, .5 * v)), int(min(255, 1.2 * v)))


def agree(a, b, tol=4):
    """share of a's edges within tol px of b's edges (symmetric F-score)"""
    da = cv2.distanceTransform(255 - a, cv2.DIST_L2, 3); db = cv2.distanceTransform(255 - b, cv2.DIST_L2, 3)
    pa = (db[a > 0] <= tol).mean() if (a > 0).any() else 0; pb = (da[b > 0] <= tol).mean() if (b > 0).any() else 0
    return float(2 * pa * pb / (pa + pb + 1e-9))


def align(photo, render, maxflow=None):
    maxflow = maxflow or MAXFLOW
    sp, sr = struct(photo), struct(render)
    dis = cv2.DISOpticalFlow_create(cv2.DISOPTICAL_FLOW_PRESET_ULTRAFAST)
    dis.setFinestScale(1); dis.setPatchSize(16); dis.setPatchStride(6)
    dis.setGradientDescentIterations(40); dis.setVariationalRefinementIterations(8)
    dis.setVariationalRefinementAlpha(40)
    # flow: for each render pixel, where is it in the photo
    f = dis.calc(sr, sp, None)
    # trust only where both have structure; fill the rest smoothly
    w = (cv2.GaussianBlur(np.minimum(sp, sr).astype(np.float32), (0, 0), 3) / 255.0) + 1e-3
    for c in range(2):
        num = cv2.GaussianBlur(f[..., c] * w, (0, 0), 18); den = cv2.GaussianBlur(w, (0, 0), 18)
        f[..., c] = num / den
    mag = np.sqrt((f ** 2).sum(-1, keepdims=True))
    f = f * np.minimum(1, maxflow / (mag + 1e-6))
    h, wd = render.shape[:2]
    gx, gy = np.meshgrid(np.arange(wd, dtype=np.float32), np.arange(h, dtype=np.float32))
    return cv2.remap(photo, gx + f[..., 0], gy + f[..., 1], cv2.INTER_CUBIC, borderMode=cv2.BORDER_REFLECT), float(np.median(mag))


def main():
    rd, gd = sys.argv[1], sys.argv[2]
    out = sys.argv[3] if len(sys.argv) > 3 else os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'public', 'walk', 'hd')
    os.makedirs(out, exist_ok=True)
    real = sys.argv[4] if len(sys.argv) > 4 else os.path.join(os.path.dirname(out), 'real')
    report = []
    for p in sorted(glob.glob(os.path.join(gd, '*.png'))):
        name = os.path.splitext(os.path.basename(p))[0]
        rp = os.path.join(rd, name + '.png')
        if not os.path.exists(rp):
            continue
        render = cv2.imread(rp); photo = cv2.imread(p)
        if photo is None:
            continue
        # align at the photo's full resolution (2K), the render scaled up to it, so no detail is lost
        H, W = photo.shape[:2]
        sc = W / render.shape[1]
        render_up = cv2.resize(render, (W, H), interpolation=cv2.INTER_CUBIC)
        er = edges(render_up)
        before = agree(edges(photo), er, tol=int(4 * sc))
        warped, drift = align(photo, render_up, MAXFLOW * sc)
        after = agree(edges(warped), er, tol=int(4 * sc))
        ok = after >= REJECT
        rec = {'name': name, 'before': round(before, 3), 'after': round(after, 3), 'drift_px': round(drift / sc, 1), 'used': ok}
        report.append(rec)
        print(f"{name:22s} edges {before:.2f} -> {after:.2f}  drift {drift / sc:4.1f}px  {'OK' if ok else 'REJECTED (kept old photo)'}")
        if ok:
            A = cv2.INTER_AREA
            cv2.imwrite(os.path.join(out, name + '.webp'), cv2.resize(warped, (1600, 900), interpolation=A), [cv2.IMWRITE_WEBP_QUALITY, 88])
            cv2.imwrite(os.path.join(out, name + '_m.webp'), cv2.resize(warped, (960, 540), interpolation=A), [cv2.IMWRITE_WEBP_QUALITY, 80])
            if real and name.startswith('p_'):         # the same photo, full 2K, for the photo view / photo walk
                k = name[2:]
                cv2.imwrite(os.path.join(real, k + '.webp'), warped, [cv2.IMWRITE_WEBP_QUALITY, 90])
                cv2.imwrite(os.path.join(real, k + '_p.webp'), cv2.resize(warped, (1600, 900), interpolation=A), [cv2.IMWRITE_WEBP_QUALITY, 86])
                cv2.imwrite(os.path.join(real, k + '_m.webp'), cv2.resize(warped, (1280, 720), interpolation=A), [cv2.IMWRITE_WEBP_QUALITY, 82])
    json.dump({'model': 'gpt-image-2.6-flare', 'items': report}, open(os.path.join(out, 'gpt_report.json'), 'w'), indent=1)
    u = sum(r['used'] for r in report)
    print(f'{u}/{len(report)} photos fitted')


if __name__ == '__main__':
    main()
