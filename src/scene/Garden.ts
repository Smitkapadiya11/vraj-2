import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { hedgeGeometry, leafMaterial, plant } from './Flora';
import { SITE } from '../data/project';
import { IS_MOBILE } from './World';

/** The central garden up close: striped lawn, flowering hedges, the fountain basin and the children's play area. */
const [gx0, gx1, gn0, gn1] = SITE.garden;                       // east range, north range
const z0 = -gn1, z1 = -gn0;                                      // three z = south

function paint(g: THREE.BufferGeometry, hex: string) {
  const ng = g.index ? g.toNonIndexed() : g, c = new THREE.Color(hex), n = ng.attributes.position.count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) a.set([c.r, c.g, c.b], i * 3);
  ng.setAttribute('color', new THREE.BufferAttribute(a, 3)); ng.deleteAttribute('uv'); return ng;
}
const box = (w: number, h: number, d: number, x: number, y: number, z: number, hex: string) => paint(new THREE.BoxGeometry(w, h, d).translate(x, y, z), hex);
function pole(a: [number, number, number], b: [number, number, number], r: number, hex: string) {
  const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b), L = A.distanceTo(B), g = new THREE.CylinderGeometry(r, r, L, 10).translate(0, L / 2, 0);
  return paint(g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), B.sub(A).normalize())).translate(...a), hex);
}

function playArea() {
  const x = gx0, g: THREE.BufferGeometry[] = [];
  // soft floor: terracotta field with blue and yellow islands
  g.push(box(8.4, 0.06, z1 - z0 - 0.5, x + 4.3, 0.36, 0, '#b4573f'));
  for (const [cx, cz, r, c] of [[2.6, -2.7, 1.9, '#2c7da0'], [6.2, 2.6, 1.7, '#e0aa2e'], [2.9, 3.0, 1.2, '#2c7da0'], [6.6, -1.6, 0.9, '#e0aa2e']] as [number, number, number, string][]) g.push(paint(new THREE.CylinderGeometry(r, r, 0.02, 36).translate(x + cx, 0.4, cz), c));
  // play tower: four posts, deck, pyramid roof, slide, ladder
  const tx = x + 2.4, tz = -2.7;
  for (const a of [-0.75, 0.75]) for (const b of [-0.75, 0.75]) g.push(pole([tx + a, 0.38, tz + b], [tx + a, 2.95, tz + b], 0.055, '#e8e6df'));
  g.push(box(1.6, 0.1, 1.6, tx, 1.5, tz, '#c98a3b'), box(1.5, 0.5, 0.05, tx, 1.82, tz - 0.75, '#2c7da0'), box(0.05, 0.5, 1.5, tx - 0.75, 1.82, tz, '#2c7da0'));
  g.push(paint(new THREE.ConeGeometry(1.32, 0.95, 4).rotateY(Math.PI / 4).translate(tx, 3.4, tz), '#1f6f8b'));
  const path = new THREE.CatmullRomCurve3([new THREE.Vector3(tx + 0.8, 1.52, tz), new THREE.Vector3(tx + 1.4, 1.36, tz), new THREE.Vector3(tx + 2.4, 0.74, tz), new THREE.Vector3(tx + 3.1, 0.5, tz), new THREE.Vector3(tx + 3.5, 0.48, tz)]);
  const sl = new THREE.Shape([new THREE.Vector2(0.18, -0.32), new THREE.Vector2(-0.03, -0.28), new THREE.Vector2(-0.03, 0.28), new THREE.Vector2(0.18, 0.32), new THREE.Vector2(0.18, 0.27), new THREE.Vector2(0.03, 0.22), new THREE.Vector2(0.03, -0.22), new THREE.Vector2(0.18, -0.27)]);
  const slide = new THREE.ExtrudeGeometry(sl, { steps: 18, bevelEnabled: false, extrudePath: path });
  g.push(paint(slide, '#e4b22f'));
  for (const b of [-0.3, 0.3]) g.push(pole([tx - 1.35, 0.38, tz + b], [tx - 0.78, 1.55, tz + b], 0.035, '#d8d5cc'));
  for (let i = 1; i < 5; i++) g.push(pole([tx - 1.35 + i * 0.115, 0.38 + i * 0.235, tz - 0.3], [tx - 1.35 + i * 0.115, 0.38 + i * 0.235, tz + 0.3], 0.025, '#d8d5cc'));
  // swings
  const sx = x + 6.4, sz = 2.7;
  for (const e of [-1.5, 1.5]) for (const s of [-0.7, 0.7]) g.push(pole([sx + s, 0.38, sz + e], [sx, 2.5, sz + e], 0.045, '#b03a3a'));
  g.push(pole([sx, 2.5, sz - 1.55], [sx, 2.5, sz + 1.55], 0.05, '#b03a3a'));
  for (const e of [-0.65, 0.65]) { for (const q of [-0.2, 0.2]) g.push(pole([sx + (e > 0 ? 0.25 : -0.12), 0.86, sz + e + q], [sx, 2.48, sz + e + q], 0.012, '#4a4d52')); g.push(box(0.24, 0.05, 0.5, sx + (e > 0 ? 0.25 : -0.12), 0.85, sz + e, '#20252c')); }
  // climbing dome
  const cx = x + 2.9, cz = 3.0, R = 1.15;
  for (let i = 0; i < 6; i++) { const a = (i / 6) * Math.PI * 2; let p: [number, number, number] | null = null; for (let k = 0; k <= 6; k++) { const t = (k / 6) * Math.PI / 2, q: [number, number, number] = [cx + Math.cos(a) * Math.cos(t) * R, 0.38 + Math.sin(t) * R, cz + Math.sin(a) * Math.cos(t) * R]; if (p) g.push(pole(p, q, 0.025, '#3f8f63')); p = q; } }
  for (const t of [0.35, 0.85]) g.push(paint(new THREE.TorusGeometry(Math.cos(t) * R, 0.022, 6, 28).rotateX(Math.PI / 2).translate(cx, 0.38 + Math.sin(t) * R, cz), '#3f8f63'));
  // seesaw
  const wx = x + 6.5, wz = -2.2; g.push(box(0.3, 0.45, 0.3, wx, 0.6, wz, '#20252c')); const b = new THREE.BoxGeometry(2.6, 0.07, 0.26).rotateZ(0.14).translate(wx, 0.86, wz); g.push(paint(b, '#e4b22f'));
  return mergeGeometries(g)!;
}

export class Garden {
  group = new THREE.Group();
  private t = { value: 0 };
  private night = { value: 0 };

  constructor() {
    const leaf = leafMaterial(), L = gx1 - gx0;
    const add = (m: THREE.Mesh, cast = true) => { m.castShadow = cast; m.receiveShadow = true; this.group.add(m); return m; };
    // ---- flowering hedges along the lawn
    for (const z of [z0 + 0.42, z1 - 0.42]) { const h = add(new THREE.Mesh(hedgeGeometry(L - 9.4, 0.62, 0.72, IS_MOBILE), leaf)); h.position.set(gx0 + 9 + (L - 9.4) / 2, 0.3, z); }
    const fl = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(0.055, 0), new THREE.MeshStandardMaterial({ roughness: 0.7 }), IS_MOBILE ? 360 : 1000), m = new THREE.Matrix4();
    const C = ['#f6f2ea', '#f2c6d3', '#e58aa5', '#f4d560', '#f6f2ea'].map((c) => new THREE.Color(c));
    let s = 11; const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
    for (let i = 0; i < fl.count; i++) {
      const side = i % 2 ? z0 + 0.42 : z1 - 0.42, x = gx0 + 9 + rnd() * (L - 9.4), top = rnd() < 0.6, o = (rnd() - 0.5) * 0.78, k = 0.7 + rnd() * 0.8;
      fl.setMatrixAt(i, m.makeScale(k, k * 0.7, k).setPosition(x, top ? 0.98 + rnd() * 0.06 : 0.4 + rnd() * 0.5, side + (top ? o : Math.sign(o) * 0.44)));
      fl.setColorAt(i, C[Math.floor((Math.sin(x * 0.7) * 0.5 + 0.5 + rnd() * 0.35) * 3.6) % 5]);
    }
    fl.frustumCulled = false; this.group.add(fl);
    // ---- shrubs in the corners and around the basin
    const sh: number[] = []; for (const [x, z, k] of [[gx1 - 0.9, z0 + 0.9, 0.5], [gx1 - 0.9, z1 - 0.9, 0.5], [gx0 + 9.1, z0 + 0.7, 0.45], [gx0 + 9.1, z1 - 0.7, 0.45], [gx0 + 0.3, z0 + 0.5, 0.5], [gx0 + 0.3, z1 - 0.5, 0.5]]) sh.push(x, z, k);
    this.group.add(plant('bush', 2, sh, leaf));
    // ---- play area
    add(new THREE.Mesh(playArea(), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55 })));
    // ---- fountain basin at the entrance end: ribbed stone, deep blue water, six jets
    const wb = SITE as unknown as { waterBody: number[] }, [wx0, wx1, wn0, wn1] = wb.waterBody, bx = (wx0 + wx1) / 2 - 0.2, bw = 2.2, bl = wn1 - wn0 + 3, bz = -(wn0 + wn1) / 2;
    const ribs: THREE.BufferGeometry[] = [];
    for (const sx of [-1, 1]) { ribs.push(box(0.16, 0.62, bl, bx + sx * bw / 2, 0.31, bz, '#b9b2a6')); for (let z = -bl / 2; z < bl / 2; z += 0.24) ribs.push(box(0.05, 0.5, 0.12, bx + sx * (bw / 2 + 0.1), 0.27, bz + z + 0.12, '#8f887d')); }
    for (const sz of [-1, 1]) ribs.push(box(bw + 0.16, 0.62, 0.16, bx, 0.31, bz + sz * bl / 2, '#b9b2a6'));
    ribs.push(box(0.34, 0.07, bl + 0.3, bx - bw / 2, 0.65, bz, '#34373c'), box(0.34, 0.07, bl + 0.3, bx + bw / 2, 0.65, bz, '#34373c'), box(bw + 0.3, 0.07, 0.34, bx, 0.65, bz - bl / 2, '#34373c'), box(bw + 0.3, 0.07, 0.34, bx, 0.65, bz + bl / 2, '#34373c'));
    add(new THREE.Mesh(mergeGeometries(ribs)!, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75 })));
    const water = new THREE.MeshStandardMaterial({ color: 0x0f3f5e, roughness: 0.06, metalness: 0.1, envMapIntensity: 2.2, emissive: 0x2a86b8, emissiveIntensity: 0.04 });
    water.onBeforeCompile = (q) => {
      q.uniforms.uT = this.t; q.uniforms.uN = this.night;
      q.vertexShader = q.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vW;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvW = (modelMatrix * vec4(position, 1.0)).xz;');
      q.fragmentShader = q.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec2 vW; uniform float uT, uN;')
        .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
          vec2 rp = vec2(0.0);
          for (int i = 0; i < 6; i++) { vec2 d = vW - vec2(${bx.toFixed(2)}, ${(bz - bl / 2 + 0.9).toFixed(2)} + float(i) * ${((bl - 1.8) / 5).toFixed(3)}); float r = length(d); rp += normalize(d + 1e-4) * cos(r * 11.0 - uT * 7.0) * exp(-r * 1.6); }
          normal = normalize(normal + (viewMatrix * vec4(rp.x * 0.16, 0.0, rp.y * 0.16, 0.0)).xyz);`)
        .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += vec3(0.05, 0.28, 0.42) * uN * 1.3;');
    };
    water.customProgramCacheKey = () => 'vp-pool';
    const w = new THREE.Mesh(new THREE.PlaneGeometry(bw - 0.1, bl - 0.1).rotateX(-Math.PI / 2), water); w.position.set(bx, 0.56, bz); w.receiveShadow = true; this.group.add(w);
    // jets: droplets on ballistic arcs
    const N = IS_MOBILE ? 110 : 260, P = new Float32Array(6 * N * 3), S = new Float32Array(6 * N * 3);
    for (let j = 0; j < 6; j++) for (let i = 0; i < N; i++) { const k = (j * N + i) * 3; P.set([bx, 0.58, bz - bl / 2 + 0.9 + (j * (bl - 1.8)) / 5], k); S.set([rnd(), rnd() * Math.PI * 2, rnd()], k); }
    const jg = new THREE.BufferGeometry(); jg.setAttribute('position', new THREE.BufferAttribute(P, 3)); jg.setAttribute('aS', new THREE.BufferAttribute(S, 3));
    const jm = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, uniforms: { uT: this.t, uN: this.night, uH: { value: innerHeight } },
      vertexShader: 'attribute vec3 aS; uniform float uT, uH; varying float vA; void main() { float t = fract(uT * 0.95 + aS.x); float T = t * 0.95; vec3 p = position; p.y += 4.4 * T - 4.9 * T * T; float r = (0.02 + 0.34 * aS.z * aS.z) * T; p.xz += vec2(cos(aS.y), sin(aS.y)) * r; vec4 m = modelViewMatrix * vec4(p, 1.0); gl_Position = projectionMatrix * m; vA = smoothstep(0.0, 0.06, t) * smoothstep(1.0, 0.8, t); gl_PointSize = clamp((0.02 + 0.045 * t) * uH * projectionMatrix[1][1] * 0.5 / -m.z, 1.0, 26.0); if (p.y < position.y - 0.03) vA = 0.0; }',
      fragmentShader: 'uniform float uN; varying float vA; void main() { float d = length(gl_PointCoord - 0.5); float a = smoothstep(0.5, 0.1, d) * vA * 0.62; if (a < 0.01) discard; gl_FragColor = vec4(mix(vec3(0.93, 0.97, 1.0), vec3(0.6, 0.85, 1.0), uN), a);\n#include <colorspace_fragment>\n}' });
    const jets = new THREE.Points(jg, jm); jets.frustumCulled = false; jets.renderOrder = 4; this.group.add(jets);
  }
  tick(dt: number) { this.t.value += dt; }
  setNight(n: number) { this.night.value = n; }
}

/** mowing stripes on the lawn, worked into its material */
export function stripeLawn(m: THREE.MeshStandardMaterial) {
  m.onBeforeCompile = (q) => {
    q.vertexShader = q.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vLw;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvLw = (modelMatrix * vec4(position, 1.0)).xz;');
    q.fragmentShader = q.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec2 vLw;').replace('#include <map_fragment>', `#include <map_fragment>
      float st = smoothstep(-0.12, 0.12, sin((vLw.x + vLw.y * 0.55) * 2.1));
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11))), 0.22) * mix(0.92, 1.42, st) * vec3(1.06, 1.0, 0.82);`);
  };
  m.customProgramCacheKey = () => 'vp-lawn';
}
