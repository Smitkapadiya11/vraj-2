import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { leafMaterial, plant, hedgeGeometry } from './Flora';
import { IS_MOBILE } from './World';
import { tex, relief } from './tex';

/**
 * The 100 ft road exactly as it stands today (Street View, Dec 2025): two carriageways, a planted median with
 * black-and-white kerbs, saplings in green tree guards, twin-arm street lights, a service strip with parked cars on
 * the project side and a trimmed hedge on the far side. Traffic keeps left and never stops.
 * x = east, z = south, metres.
 */
const AXIS: [number, number][] = [[65.5, -238], [61.5, -170], [58.6, -110], [58, -70], [58, 70], [56.5, 118], [53, 160]];
const curve = new THREE.CatmullRomCurve3(AXIS.map(([x, z]) => new THREE.Vector3(x, 0, z)), false, 'centripetal');
const LEN = curve.getLength();
const P = new THREE.Vector3(), T = new THREE.Vector3();
/** point at s metres from the north end, `off` metres to the east of the axis */
function at(s: number, off: number, out = new THREE.Vector3()) {
  const u = THREE.MathUtils.clamp(s / LEN, 0, 1); curve.getPointAt(u, P); curve.getTangentAt(u, T);
  return out.set(P.x + T.z * off, 0, P.z - T.x * off);       // T points south → east is +x
}
const heading = (s: number) => { curve.getTangentAt(THREE.MathUtils.clamp(s / LEN, 0, 1), T); return Math.atan2(T.x, T.z); };

/** a ribbon along the road: profile = [offset, height] pairs, uv = (across m, along m) */
function ribbon(profile: [number, number][], s0 = 0, s1 = LEN, step = 4) {
  const pos: number[] = [], uv: number[] = [], idx: number[] = [], n = Math.ceil((s1 - s0) / step), v = new THREE.Vector3();
  for (let i = 0; i <= n; i++) {
    const s = s0 + ((s1 - s0) * i) / n; let acc = 0;
    profile.forEach(([o, y], k) => {
      if (k) acc += Math.hypot(o - profile[k - 1][0], y - profile[k - 1][1]);
      at(s, o, v); pos.push(v.x, y, v.z); uv.push(acc, s);
    });
  }
  const m = profile.length;
  for (let i = 0; i < n; i++) for (let k = 0; k < m - 1; k++) { const a = i * m + k, b = a + 1, c = a + m, d = c + 1; idx.push(a, c, b, b, c, d); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx);
  const flat = g.toNonIndexed(); flat.computeVertexNormals();
  return flat;
}

function paint(g: THREE.BufferGeometry, hex: string) {
  const ng = g.index ? g.toNonIndexed() : g, c = new THREE.Color(hex), n = ng.attributes.position.count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) a.set([c.r, c.g, c.b], i * 3);
  ng.setAttribute('color', new THREE.BufferAttribute(a, 3)); ng.deleteAttribute('uv'); return ng;
}
const box = (w: number, h: number, d: number, x: number, y: number, z: number, hex: string) => paint(new THREE.BoxGeometry(w, h, d).translate(x, y, z), hex);

/** CNG auto-rickshaw, Surat green and yellow; front = +x */
function autoRickshaw() {
  const wheel = (x: number, z: number) => paint(new THREE.CylinderGeometry(0.22, 0.22, 0.12, 12).rotateX(Math.PI / 2).translate(x, 0.22, z), '#15161a');
  return mergeGeometries([
    box(2.1, 0.62, 1.24, -0.2, 0.62, 0, '#1f6b3a'), box(0.5, 0.75, 0.9, 1.0, 0.68, 0, '#1f6b3a'), box(1.75, 0.5, 1.22, -0.3, 1.5, 0, '#20242a'),
    paint(new THREE.CylinderGeometry(0.66, 0.66, 1.95, 12, 1, false, 0, Math.PI).scale(0.36, 1, 1).rotateZ(Math.PI / 2).translate(-0.2, 1.72, 0), '#d9a521'),
    box(0.05, 0.75, 1.1, 0.83, 1.35, 0, '#2c343c'), wheel(1.15, 0), wheel(-0.85, 0.56), wheel(-0.85, -0.56),
  ])!;
}
/** scooter with a rider; front = +x */
function scooter() {
  return mergeGeometries([
    paint(new THREE.CylinderGeometry(0.24, 0.24, 0.1, 12).rotateX(Math.PI / 2).translate(0.62, 0.24, 0), '#15161a'), paint(new THREE.CylinderGeometry(0.24, 0.24, 0.12, 12).rotateX(Math.PI / 2).translate(-0.58, 0.24, 0), '#15161a'),
    box(0.95, 0.34, 0.34, -0.25, 0.55, 0, '#ffffff'), box(0.12, 0.8, 0.36, 0.52, 0.62, 0, '#ffffff'), box(0.7, 0.1, 0.3, -0.25, 0.78, 0, '#22252b'), box(0.06, 0.06, 0.62, 0.46, 1.04, 0, '#22252b'),
    paint(new THREE.CapsuleGeometry(0.2, 0.42, 3, 8).translate(-0.18, 1.18, 0), '#7e8793'), paint(new THREE.SphereGeometry(0.15, 10, 8).translate(-0.14, 1.66, 0), '#23262c'), box(0.44, 0.15, 0.3, 0.06, 0.88, 0, '#3a4250'),
  ])!;
}

interface Mover { im: THREE.InstancedMesh[]; i: number; s: number; v: number; off: number; dir: 1 | -1; y: number }

export class Street {
  group = new THREE.Group();
  private movers: Mover[] = [];
  private beams?: THREE.InstancedMesh; private tails?: THREE.InstancedMesh;
  private night = 0;
  lampHeads: THREE.MeshStandardMaterial;

  /** car / lamp: the modelled props from props.glb */
  constructor(car: THREE.Object3D, lamp: THREE.Object3D, tune: (m: THREE.MeshStandardMaterial) => void) {
    const std = (o: THREE.MeshStandardMaterialParameters) => new THREE.MeshStandardMaterial({ roughness: 0.95, metalness: 0, ...o });
    const add = (g: THREE.BufferGeometry, m: THREE.Material, cast = false) => { const k = new THREE.Mesh(g, m); k.castShadow = cast; k.receiveShadow = true; this.group.add(k); return k; };

    // ---- surfaces
    const asphalt = std({ map: tex('asphalt', 5), normalMap: relief('asphalt_n', 5), roughnessMap: relief('asphalt_r', 5), roughness: 1, color: 0xd9d4cc }); asphalt.color.setRGB(1.75, 1.67, 1.52);      // sun-bleached, not freshly laid
    add(ribbon([[-12.4, 0.02], [-1.15, 0.05]]), asphalt); add(ribbon([[1.15, 0.05], [12.4, 0.02]]), asphalt);
    const pave = std({ map: tex('paver', 1.8), normalMap: relief('paver_n', 1.8), roughness: 1, color: 0xe9ded0 });
    add(ribbon([[-15, 0.14], [-12.6, 0.14], [-12.4, 0.12], [-12.4, 0]]), pave);
    add(ribbon([[12.4, 0], [12.4, 0.12], [12.6, 0.14], [13.4, 0.14], [13.4, 0.02]]), pave);
    // grass verge up to the hedge on the far side
    add(ribbon([[13.4, 0.06], [19.5, 0.03]], LEN * 0.02, LEN), std({ map: tex('lawn', 3), normalMap: relief('lawn_n', 3), color: 0x9a9270 }));
    // ---- median: striped kerb, earth, ground cover
    const cv = document.createElement('canvas'); cv.width = 8; cv.height = 64; const c2 = cv.getContext('2d')!;
    c2.fillStyle = '#ecebe6'; c2.fillRect(0, 0, 8, 64); c2.fillStyle = '#23252a'; c2.fillRect(0, 0, 8, 32);
    const stripe = new THREE.CanvasTexture(cv); stripe.wrapS = stripe.wrapT = THREE.RepeatWrapping; stripe.repeat.set(1, 0.5); stripe.colorSpace = THREE.SRGBColorSpace; stripe.anisotropy = 8;
    const kerb = std({ map: stripe, roughness: 0.8 });
    add(ribbon([[-1.15, 0], [-1.15, 0.3], [-0.95, 0.3]], 0, LEN, 3), kerb); add(ribbon([[0.95, 0.3], [1.15, 0.3], [1.15, 0]], 0, LEN, 3), kerb);
    add(ribbon([[-0.95, 0.26], [0, 0.34], [0.95, 0.26]]), std({ color: 0x6b5a41 }));
    // ---- lane paint
    const mark = std({ color: 0xf3f1ea, roughness: 0.7, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    const lines: THREE.BufferGeometry[] = [];
    for (const o of [-12.0, -1.5, 1.5, 12.0]) lines.push(ribbon([[o - 0.07, 0.06], [o + 0.07, 0.06]]));
    for (const o of [-8.2, -4.8, 4.8, 8.2]) for (let s = 4; s < LEN - 4; s += 9) lines.push(ribbon([[o - 0.06, 0.06], [o + 0.06, 0.06]], s, s + 3, 3));
    for (const z0 of [238, 238 - 14]) void z0;
    // zebra crossing at the gate
    for (let k = 0; k < 16; k++) { const o = -11.6 + k * 0.72; if (Math.abs(o) > 1.6) lines.push(ribbon([[o, 0.062], [o + 0.4, 0.062]], 249, 252.4, 3.4)); }
    for (let k = 0; k < 16; k++) { const o = 1.7 + k * 0.72; if (o < 12) lines.push(ribbon([[o, 0.062], [o + 0.4, 0.062]], 249, 252.4, 3.4)); }
    add(mergeGeometries(lines)!, mark);

    // ---- median planting: saplings in green guards, low ground cover
    const leaf = leafMaterial();
    const saplings: number[] = [], cover: number[] = [], guards: THREE.Matrix4[] = [], v = new THREE.Vector3(), m4 = new THREE.Matrix4();
    for (let s = 6, i = 0; s < LEN - 4; s += 7.2, i++) {
      at(s, 0, v); const k = 0.82 + ((i * 37) % 11) / 30; saplings.push(v.x, v.z, k); guards.push(new THREE.Matrix4().makeTranslation(v.x, 0.3, v.z));
      for (const d of [2.2, 4.1]) { at(s + d, ((i * 7) % 3) * 0.2 - 0.2, v); cover.push(v.x, v.z, 0.36 + ((i * 13 + d) % 5) / 26); }
    }
    this.group.add(plant('young', IS_MOBILE ? 1 : 2, saplings, leaf), plant('bush', 0, cover, leaf, false));
    const bars: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 8; i++) { const a = (i / 8) * Math.PI * 2; bars.push(new THREE.BoxGeometry(0.035, 1.35, 0.035).translate(Math.cos(a) * 0.36, 0.68, Math.sin(a) * 0.36)); }
    for (const y of [0.25, 0.8, 1.33]) bars.push(new THREE.TorusGeometry(0.36, 0.022, 4, 12).rotateX(Math.PI / 2).translate(0, y, 0));
    const gm = new THREE.InstancedMesh(mergeGeometries(bars)!, std({ color: 0x1f7a3f, roughness: 0.6 }), guards.length);
    guards.forEach((g, i) => gm.setMatrixAt(i, g)); gm.castShadow = !IS_MOBILE; gm.frustumCulled = false; this.group.add(gm);

    // ---- twin-arm lights
    const lampM: THREE.Matrix4[] = [];
    for (let s = 14; s < LEN; s += 24) { at(s, 0, v); const h = heading(s); for (const r of [h, h + Math.PI]) lampM.push(new THREE.Matrix4().makeRotationY(r).setPosition(v.x, 0.25, v.z).scale(new THREE.Vector3(1.5, 1.28, 1.5))); }
    this.lampHeads = std({});
    const inst = (src: THREE.Object3D, n: number, f: (im: THREE.InstancedMesh, base: THREE.Matrix4, name: string) => void) => {
      src.updateMatrixWorld(true);
      src.traverse((o) => {
        const me = o as THREE.Mesh; if (!me.isMesh) return;
        const mat = me.material as THREE.MeshStandardMaterial; tune(mat);
        const im = new THREE.InstancedMesh(me.geometry, mat, n); im.castShadow = true; im.receiveShadow = true; im.frustumCulled = false;
        f(im, me.matrixWorld.clone(), mat.name); this.group.add(im);
      });
    };
    inst(lamp, lampM.length, (im, base) => lampM.forEach((q, i) => im.setMatrixAt(i, q.clone().multiply(base))));

    // ---- parked along the service strip
    const parked: { m: THREE.Matrix4; c: string }[] = [];
    const cols = ['#f4f4f1', '#f4f4f1', '#d5d8dc', '#8e949b', '#1f2329', '#7c1f24', '#24466e', '#f4f4f1', '#b9b2a4'];
    for (let s = 18, i = 0; s < LEN - 30; s += 6.1, i++) {
      at(s, 0, v); const z = v.z;
      if (Math.abs(z) < 15 || (z > -95 && z < -78) || (i * 7919) % 10 < 4) continue;                         // keep the gate and the lane mouth clear
      at(s, -11.1, v); parked.push({ m: new THREE.Matrix4().makeRotationY(heading(s) + Math.PI / 2 * (i % 5 ? 1 : -1)).setPosition(v.x, 0.03, v.z), c: cols[(i * 5) % cols.length] });
    }
    inst(car, parked.length, (im, base, name) => { parked.forEach((p, i) => { im.setMatrixAt(i, p.m.clone().multiply(base)); if (name === 'carpaint') im.setColorAt(i, new THREE.Color(p.c)); }); });

    // ---- traffic, keeping left: northbound on the project side, southbound on the far side
    const nc = IS_MOBILE ? 8 : 14, na = IS_MOBILE ? 3 : 5, nb = IS_MOBILE ? 5 : 9;
    const carM: { im: THREE.InstancedMesh; base: THREE.Matrix4 }[] = [];
    inst(car, nc, (im, base, name) => { im.castShadow = false; im.userData.base = base; if (name === 'carpaint') for (let i = 0; i < nc; i++) im.setColorAt(i, new THREE.Color(cols[(i * 4 + 1) % cols.length])); carM.push({ im, base }); });
    const vc = std({ vertexColors: true, roughness: 0.45, metalness: 0.1 });
    const mk = (g: THREE.BufferGeometry, n: number) => { const im = new THREE.InstancedMesh(g, vc, n); im.frustumCulled = false; im.receiveShadow = true; im.userData.base = new THREE.Matrix4(); this.group.add(im); return im; };
    const autos = mk(autoRickshaw(), na), bikes = mk(scooter(), nb);
    const bc = ['#e9e9e6', '#b3282d', '#1d4f8c', '#2a2d33', '#d7a22a']; for (let i = 0; i < nb; i++) bikes.setColorAt(i, new THREE.Color(bc[i % 5]));
    const put = (im: THREE.InstancedMesh[], n: number, sp: number, lanes: number[]) => { for (let i = 0; i < n; i++) { const dir = i % 2 ? 1 : -1 as 1 | -1; const o = lanes[(i >> 1) % lanes.length]; this.movers.push({ im, i, s: ((i * 0.618 + sp * 0.05) % 1) * LEN, v: sp * (0.86 + ((i * 29) % 10) / 34), off: dir > 0 ? o : -o, dir, y: 0.05 }); } };
    put(carM.map((k) => k.im), nc, 10.5, [3.1, 6.5]); put([autos], na, 7.5, [8.6]); put([bikes], nb, 9, [9.2, 5.0]);

    // ---- headlight pools and tail glow after dark
    const gl = document.createElement('canvas'); gl.width = gl.height = 64; const g2 = gl.getContext('2d')!, gr = g2.createRadialGradient(32, 32, 0, 32, 32, 32);
    gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.4, 'rgba(255,255,255,.35)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); g2.fillStyle = gr; g2.fillRect(0, 0, 64, 64);
    const glow = new THREE.CanvasTexture(gl);
    const pool = (hex: number, w: number, d: number, x: number) => {
      const im = new THREE.InstancedMesh(new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2).translate(x, 0.07, 0), new THREE.MeshBasicMaterial({ map: glow, color: hex, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }), this.movers.length);
      im.frustumCulled = false; im.visible = false; im.renderOrder = 3; this.group.add(im); return im;
    };
    this.beams = pool(0xffe2b0, 17, 4.2, 9); this.tails = pool(0xff2a1c, 4.5, 2.6, -3.2);
    this.group.traverse((o) => { const im = o as THREE.InstancedMesh; if (im.isInstancedMesh && im.instanceColor) im.instanceColor.needsUpdate = true; });
    void m4;
    this.step(0);
  }

  private q = new THREE.Matrix4(); private w = new THREE.Matrix4(); private p = new THREE.Vector3();
  step(dt: number) {
    this.movers.forEach((m, k) => {
      m.s += m.v * m.dir * dt;
      if (m.s > LEN) m.s -= LEN; else if (m.s < 0) m.s += LEN;
      at(m.s, m.off, this.p);
      const e = Math.min(1, m.s / 10, (LEN - m.s) / 10);                                                  // shrink in and out at the ends of the road
      this.q.makeRotationY(heading(m.s) - Math.PI / 2 + (m.dir > 0 ? 0 : Math.PI)).setPosition(this.p.x, m.y, this.p.z).scale(new THREE.Vector3(e, e, e));
      for (const im of m.im) { im.setMatrixAt(m.i, this.w.copy(this.q).multiply(im.userData.base)); im.instanceMatrix.needsUpdate = true; }
      if (this.night > 0.05) { this.beams!.setMatrixAt(k, this.q); this.tails!.setMatrixAt(k, this.q); }
    });
    if (this.night > 0.05) { this.beams!.instanceMatrix.needsUpdate = true; this.tails!.instanceMatrix.needsUpdate = true; }
  }
  setNight(n: number) {
    this.night = n;
    for (const [im, o] of [[this.beams!, 0.32], [this.tails!, 0.3]] as const) { im.visible = n > 0.05; (im.material as THREE.MeshBasicMaterial).opacity = o * n; }
    this.step(0);
  }
}

export function hedgeMesh(len: number, h: number, w: number, far: boolean) { const m = new THREE.Mesh(hedgeGeometry(len, h, w, far), leafMaterial()); m.castShadow = true; m.receiveShadow = true; return m; }
