import * as THREE from 'three';
import { mergeGeometries, mergeVertices, toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/** A compact crossover, the car most homes in Surat park: lofted body, glasshouse, alloys, lamps. Front = +x, wheels on y = 0. */
const lerp = THREE.MathUtils.lerp, ss = THREE.MathUtils.smoothstep;

function grid(rows: THREE.Vector3[][], closeEnds = false) {
  const pos: number[] = [], idx: number[] = [], n = rows[0].length;
  rows.forEach((r) => r.forEach((p) => pos.push(p.x, p.y, p.z)));
  for (let i = 0; i < rows.length - 1; i++) for (let k = 0; k < n - 1; k++) { const a = i * n + k; idx.push(a, a + 1, a + n, a + 1, a + n + 1, a + n); }
  if (closeEnds) for (const [r, f] of [[0, false], [rows.length - 1, true]] as [number, boolean][]) for (let k = 1; k < n - 1; k++) { const a = r * n; idx.push(...(f ? [a, a + k + 1, a + k] : [a, a + k, a + k + 1])); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx);
  return g;
}
const crease = (g: THREE.BufferGeometry, a = 0.62) => { const c = toCreasedNormals(mergeVertices(g, 1e-4), a); c.deleteAttribute('uv'); return c; };
const bx = (w: number, h: number, d: number, x: number, y: number, z: number, ry = 0, rz = 0) => { const g = new THREE.BoxGeometry(w, h, d).rotateZ(rz).rotateY(ry).translate(x, y, z).toNonIndexed(); g.deleteAttribute('uv'); return g; };

export function makeCar() {
  const A = -2.08, B = 2.08;
  // ---- body: cross-sections from tail to nose
  const rows: THREE.Vector3[][] = [];
  const X = [A, A + 0.05, A + 0.16, -1.7, -1.35, -0.9, -0.3, 0.3, 0.8, 1.1, 1.4, 1.68, 1.88, 2.0, 2.06, B];
  for (const x of X) {
    const tail = ss(x, A, A + 0.22), nose = 1 - ss(x, 1.62, B), w = 0.885 * lerp(0.86, 1, tail) * lerp(0.8, 1, Math.sqrt(nose));
    const deck = x > 0.75 ? lerp(1.0, 0.86, ss(x, 0.75, 1.95)) - 0.14 * (1 - Math.pow(nose, 0.5)) : 1.0 - 0.06 * (1 - tail);
    const low = 0.27 + 0.1 * (1 - nose) + 0.07 * (1 - tail), sh = deck - 0.12;
    const half = [[0, low], [w * 0.86, low], [w * 0.97, low + 0.1], [w, lerp(low, sh, 0.42)], [w * 0.985, lerp(low, sh, 0.62)], [w * 1.0, sh], [w * 0.93, deck - 0.02], [w * 0.8, deck + 0.015], [0, deck + 0.035]];
    const r: THREE.Vector3[] = []; for (let k = half.length - 1; k >= 0; k--) r.push(new THREE.Vector3(x, half[k][1], -half[k][0])); for (let k = 1; k < half.length; k++) r.push(new THREE.Vector3(x, half[k][1], half[k][0]));
    rows.push(r);
  }
  const paint: THREE.BufferGeometry[] = [crease(grid(rows, true))];
  // ---- glasshouse and roof
  const base: [number, number][] = [[-1.92, 0.76], [1.0, 0.76]], top: [number, number][] = [[-1.5, 0.6], [0.22, 0.6]], yb = 0.97, yt = 1.49;
  const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
  const glass = (() => {
    const b = [V(base[0][0], yb, -base[0][1]), V(base[1][0], yb, -base[1][1] * 0.92), V(base[1][0], yb, base[1][1] * 0.92), V(base[0][0], yb, base[0][1])], t = [V(top[0][0], yt, -top[0][1]), V(top[1][0], yt, -top[1][1]), V(top[1][0], yt, top[1][1]), V(top[0][0], yt, top[0][1])];
    const p: number[] = []; for (let i = 0; i < 4; i++) { const a = b[i], c = b[(i + 1) % 4], d = t[(i + 1) % 4], e = t[i]; for (const q of [a, d, c, a, e, d]) p.push(q.x, q.y, q.z); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.computeVertexNormals(); return g;
  })();
  const roof: THREE.Vector3[][] = [];
  for (const [x, y, w] of [[-1.72, yt - 0.02, 0.54], [-1.6, yt + 0.025, 0.6], [-0.9, yt + 0.065, 0.63], [-0.2, yt + 0.05, 0.62], [0.2, yt + 0.012, 0.6], [0.3, yt - 0.035, 0.585]] as number[][]) roof.push([V(x, y - 0.045, -w - 0.03), V(x, y, -w + 0.04), V(x, y + 0.02, 0), V(x, y, w - 0.04), V(x, y - 0.045, w + 0.03)]);
  paint.push(crease(grid(roof)));
  for (const s of [-1, 1]) {
    const pil = (x0: number, z0: number, x1: number, z1: number, w: number) => { const a = V(x0, yb - 0.01, s * z0), b = V(x1, yt, s * z1), L = a.distanceTo(b); const g = new THREE.BoxGeometry(w, L, 0.05).translate(0, L / 2, 0).applyQuaternion(new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), b.clone().sub(a).normalize())).translate(a.x, a.y, a.z).toNonIndexed(); g.deleteAttribute('uv'); paint.push(g); };
    pil(0.97, 0.71, 0.2, 0.6, 0.07); pil(-0.42, 0.765, -0.5, 0.612, 0.09); pil(-1.86, 0.765, -1.5, 0.605, 0.2);
    paint.push(bx(0.16, 0.12, 0.2, 0.78, 1.04, s * 0.9));                        // mirrors
  }
  // ---- trim: wheel arches, sills, grille, tyres
  const dark: THREE.BufferGeometry[] = [bx(0.06, 0.2, 1.0, 2.05, 0.5, 0), bx(0.05, 0.16, 0.5, 2.075, 0.64, 0), bx(0.05, 0.18, 1.36, -2.08, 0.42, 0)], rim: THREE.BufferGeometry[] = [];
  for (const s of [-1, 1]) {
    dark.push(bx(2.1, 0.1, 0.04, 0, 0.33, s * 0.875));
    for (const x of [-1.28, 1.3]) {
      const arch = new THREE.CylinderGeometry(0.405, 0.405, 0.03, 26).rotateX(Math.PI / 2).translate(x, 0.35, s * 0.884).toNonIndexed(); arch.deleteAttribute('uv');
      const ty = new THREE.CylinderGeometry(0.335, 0.335, 0.2, 26).rotateX(Math.PI / 2).translate(x, 0.335, s * 0.815).toNonIndexed(); ty.deleteAttribute('uv');
      dark.push(arch, ty);
      const r = new THREE.CylinderGeometry(0.215, 0.215, 0.02, 22).rotateX(Math.PI / 2).translate(x, 0.335, s * 0.912).toNonIndexed(); r.deleteAttribute('uv'); rim.push(r);
      for (let k = 0; k < 5; k++) { const a = (k / 5) * Math.PI * 2; dark.push(new THREE.BoxGeometry(0.05, 0.11, 0.012).translate(0, 0.14, 0).rotateZ(a + 0.63).translate(x, 0.335, s * 0.925).toNonIndexed().deleteAttribute('uv')); }
    }
  }
  const G = new THREE.Group();
  const mat = (name: string, o: THREE.MeshStandardMaterialParameters) => { const m = new THREE.MeshStandardMaterial(o); m.name = name; return m; };
  const put = (g: THREE.BufferGeometry, m: THREE.Material) => G.add(new THREE.Mesh(g, m));
  put(mergeGeometries(paint)!, mat('carpaint', { color: 0xffffff, roughness: 0.28, metalness: 0.25, envMapIntensity: 1.5, side: THREE.DoubleSide }));
  put(glass, mat('carglass', { color: 0x10151a, roughness: 0.05, metalness: 0.6, side: THREE.DoubleSide }));
  put(mergeGeometries(dark)!, mat('tyre', { color: 0x17181b, roughness: 0.85 }));
  put(mergeGeometries(rim)!, mat('rim', { color: 0xb9bdc2, roughness: 0.3, metalness: 0.8 }));
  put(mergeGeometries([-1, 1].flatMap((s) => [bx(0.16, 0.1, 0.36, 1.97, 0.72, s * 0.56, s * 0.35)]))!, mat('headlight', { color: 0xf4f4ee, roughness: 0.2, emissive: 0xfff2d6, emissiveIntensity: 0.05 }));
  put(mergeGeometries([-1, 1].flatMap((s) => [bx(0.1, 0.13, 0.34, -2.045, 0.8, s * 0.6, s * 0.12)]))!, mat('taillight', { color: 0x9a1414, roughness: 0.3, emissive: 0xff2a1c, emissiveIntensity: 0.05 }));
  return G;
}
