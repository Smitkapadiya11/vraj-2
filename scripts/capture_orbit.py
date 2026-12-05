"""Render the drone-orbit source frames straight from the live 3D site (the accurate model), + flat-ID maps.

python3 scripts/capture_orbit.py [url=http://localhost:4173/] [out=/tmp/orbit_src] [frames=48]
-> out/day/f_XXXX.png (2048x1280 beauty, UI hidden), out/ids/id_XXXX.png (R=idx&255,G=idx>>8, 1-based into ids.json),
   out/ids.json, out/cams.json (camera pose per frame)
These frames go to gpt-image-2.6-flare (same framing), then scripts/pack_orbit.py aligns + packs them for PhotoOrbit.
"""
import asyncio, base64, json, os, sys, math
from playwright.async_api import async_playwright

URL = sys.argv[1] if len(sys.argv) > 1 else 'http://localhost:4173/'
OUT = sys.argv[2] if len(sys.argv) > 2 else '/tmp/orbit_src'
N = int(sys.argv[3]) if len(sys.argv) > 3 else 48
STEP = int(sys.argv[4]) if len(sys.argv) > 4 else 1      # 2 = only every 2nd angle (what gets photographed)
W, H = 2048, 1280
os.makedirs(f'{OUT}/day', exist_ok=True); os.makedirs(f'{OUT}/ids', exist_ok=True)

SETUP = """
(() => {
  const vp = window.vp, T = vp.THREE, w = vp.world;
  const st = document.createElement('style');
  st.textContent = 'body > *:not(canvas):not(#app):not(.webgl){visibility:hidden !important} .label3d,.tlabel,[class*=label]{visibility:hidden !important}';
  document.head.appendChild(st);
  w.controls.enableDamping = false; w.controls.autoRotate = false;
  // flat-ID volumes: one box per flat (all floors of all towers)
  const SITE = vp.SITE, GH = SITE.groundH, FH = SITE.floorH;
  const g = new T.Group(); const ids = [];
  vp.UNITS.forEach((u, i) => {
    const [x0, x1, y0, y1] = u.flat.rect; const idx = i + 1; ids.push(u.id);
    const m = new T.Mesh(new T.BoxGeometry(x1 - x0 + 0.5, FH * 0.985, y1 - y0 + 0.5), new T.MeshBasicMaterial({ color: new T.Color((idx & 255) / 255, (idx >> 8) / 255, 0) }));
    m.position.copy(vp.toV((x0 + x1) / 2, (y0 + y1) / 2, GH + (u.floor - 0.5) * FH + FH / 2));
    g.add(m);
  });
  window.__idg = g; window.__ids = ids;
  return ids.length;
})()
"""

POSE = """
([px, py, pz, tx, ty, tz]) => {
  const w = window.vp.world;
  w.paused = false;
  w.controls.target.set(tx, ty, tz); w.camera.position.set(px, py, pz); w.camera.lookAt(tx, ty, tz);
  w.controls.update();
  const c = w.camera; return { pos: c.position.toArray(), quat: c.quaternion.toArray(), fov: c.fov, aspect: c.aspect };
}
"""

BEAUTY = """
(() => {
  const w = window.vp.world, r = w.renderer;
  w.paused = true;                                    // we draw this frame ourselves, synchronously
  r.setPixelRatio(1); r.setSize(2048, 1280, false); w.camera.aspect = 1.6; w.camera.updateProjectionMatrix();
  w.composer.setSize && w.composer.setSize(2048, 1280);
  const tg = w.controls.target;
  w.sun.target.position.set(tg.x, 0, tg.z); w.sun.position.copy(w.sun.target.position).addScaledVector(w.sunDir, 300);
  for (let i = 0; i < 3; i++) w.composer.render(0.016);
  const url = r.domElement.toDataURL('image/png');
  w.paused = false;
  return url.split(',')[1];
})()
"""

IDPASS = """
(() => {
  const vp = window.vp, T = vp.THREE, w = vp.world, r = w.renderer;
  w.paused = true;
  const W = 1024, H = 640;
  const rt = new T.WebGLRenderTarget(W, H, { depthBuffer: true });
  const black = new T.MeshBasicMaterial({ color: 0 });
  const sc = w.scene, prevO = sc.overrideMaterial, prevBg = sc.background, prevFog = sc.fog;
  sc.overrideMaterial = black; sc.background = new T.Color(0); sc.fog = null;
  const tm = r.toneMapping, cs = r.outputColorSpace; r.toneMapping = T.NoToneMapping;
  const cam = w.camera.clone(); cam.aspect = W / H; cam.updateProjectionMatrix();
  r.setRenderTarget(rt); r.setClearColor(0, 1); r.clear();
  // occluders = everything except the towers themselves (the flat boxes stand in for them)
  const hid = []; for (const st of vp.campus.stacks) for (const o of [...st.meshes, st.roof, st.ghost, ...(st.caps || [])]) if (o && o.visible) { o.visible = false; hid.push(o); }
  r.render(sc, cam);
  hid.forEach((o) => (o.visible = true));
  sc.overrideMaterial = null;
  const ids = new T.Scene(); ids.add(window.__idg);
  r.autoClear = false; r.render(ids, cam); r.autoClear = true;
  const px = new Uint8Array(W * H * 4); r.readRenderTargetPixels(rt, 0, 0, W, H, px);
  r.setRenderTarget(null); sc.overrideMaterial = prevO; sc.background = prevBg; sc.fog = prevFog; r.toneMapping = tm; r.outputColorSpace = cs;
  rt.dispose(); w.paused = false;
  // flip + encode PNG via 2D canvas
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H; const ctx = cv.getContext('2d');
  const im = ctx.createImageData(W, H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const s = ((H - 1 - y) * W + x) * 4, d = (y * W + x) * 4; im.data[d] = px[s]; im.data[d + 1] = px[s + 1]; im.data[d + 2] = 0; im.data[d + 3] = 255; }
  ctx.putImageData(im, 0, 0);
  return cv.toDataURL('image/png').split(',')[1];
})()
"""

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'])
        pg = await b.new_page(viewport={'width': W, 'height': H}, device_scale_factor=1)
        errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
        await pg.goto(URL, wait_until='load', timeout=120000)
        for _ in range(60):
            if await pg.evaluate("!!(window.vp && window.vp.world && window.vp.campus)"): break
            await asyncio.sleep(2)
        await asyncio.sleep(30)                                     # models, map, trees
        await pg.evaluate("window.vp.setHour && window.vp.setHour(10.5)")
        await pg.evaluate("document.querySelectorAll('.modal,.guide,.intro,#intro,.splash').forEach(e=>e.remove())")
        await pg.evaluate("window.vp.world.stopFlight && window.vp.world.stopFlight(); window.vp.stopTour && window.vp.stopTour()")
        n = await pg.evaluate(SETUP)
        json.dump(await pg.evaluate("window.__ids"), open(f'{OUT}/ids.json', 'w'))
        # ring: same distance / height as the site's campus view, 48 steps round the project
        tx, ty, tz = 0, 18, 0
        # drone ring: towers fill the frame (about 40% of the width), 30 degrees look-down, starting from the road side
        rad, hgt = 178.0, 104.0; a0 = math.atan2(205, 165)
        cams = json.load(open(f'{OUT}/cams.json')) if os.path.exists(f'{OUT}/cams.json') else {}
        if isinstance(cams, list): cams = {str(i): c for i, c in enumerate(cams)}
        for f in range(0, N, STEP):
            if os.path.exists(f'{OUT}/day/f_{f:04d}.png') and os.path.exists(f'{OUT}/ids/id_{f:04d}.png'):
                continue
            a = a0 + 2 * math.pi * f / N
            cam = await pg.evaluate(POSE, [tx + rad * math.cos(a), hgt, tz + rad * math.sin(a), tx, ty, tz])
            # wait until the canvas has really drawn this pose (software GL is slow at 2K): two rAFs after a settle
            await asyncio.sleep(1.0)
            await pg.evaluate("new Promise(r=>{let n=0;const f=()=>{if(++n>3)r();else requestAnimationFrame(f)};requestAnimationFrame(f)})")
            await asyncio.sleep(0.5)
            open(f'{OUT}/day/f_{f:04d}.png', 'wb').write(base64.b64decode(await pg.evaluate(BEAUTY)))
            open(f'{OUT}/ids/id_{f:04d}.png', 'wb').write(base64.b64decode(await pg.evaluate(IDPASS)))
            cams[str(f)] = cam; json.dump(cams, open(f'{OUT}/cams.json', 'w')); print('frame', f, flush=True)
        print('flats', n, 'errors', errs[:3])
        await b.close()

asyncio.run(main())
