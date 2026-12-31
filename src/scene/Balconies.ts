import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { leafMaterial, treeGeometry } from './Flora';
import { SITE } from '../data/project';
import type { Unit } from '../data/units';
import { TIER } from '../quality';

/** Lived-in balconies: planters, trailing green and a pair of chairs, different on every floor, always the same for the same flat. */
const GH = SITE.groundH, FH = SITE.floorH;
const hash = (n: number) => { const s = Math.sin(n * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); };
function paint(g: THREE.BufferGeometry, hex: string) { const n = g.index ? g.toNonIndexed() : g, c = new THREE.Color(hex), k = n.attributes.position.count, a = new Float32Array(k * 3); for (let i = 0; i < k; i++) a.set([c.r, c.g, c.b], i * 3); n.setAttribute('color', new THREE.BufferAttribute(a, 3)); n.deleteAttribute('uv'); return n; }
const box = (w: number, h: number, d: number, x: number, y: number, z: number, c: string) => paint(new THREE.BoxGeometry(w, h, d).translate(x, y, z), c);
/** z points out of the building */
const chairs = () => mergeGeometries([-0.55, 0.55].flatMap((x) => [box(0.52, 0.09, 0.5, x, 0.4, 0, '#d9cdb9'), box(0.52, 0.42, 0.07, x, 0.62, -0.24, '#9a6a45'), box(0.04, 0.4, 0.04, x - 0.22, 0.2, 0.2, '#3a2a20'), box(0.04, 0.4, 0.04, x + 0.22, 0.2, 0.2, '#3a2a20')]).concat([paint(new THREE.CylinderGeometry(0.2, 0.2, 0.03, 18).translate(0, 0.5, 0), '#e2d3bb'), paint(new THREE.CylinderGeometry(0.03, 0.03, 0.5, 8).translate(0, 0.25, 0), '#3a2a20')]))!;
const pots = () => mergeGeometries([box(1.25, 0.42, 0.34, 0, 0.21, 0, '#cfc4b2'), box(1.18, 0.03, 0.28, 0, 0.42, 0, '#3a2a1e')])!;
const round = () => paint(new THREE.CylinderGeometry(0.24, 0.18, 0.46, 16).translate(0, 0.23, 0), '#b06a48');
/** leaves spilling over the edge of a planter */
function trail() {
  const g = treeGeometry('bush', TIER === 2 ? 1 : 0).clone(), p = g.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) { const x = p.getX(i) * 0.27, y = p.getY(i) * 0.26, z = p.getZ(i) * 0.17; const out = Math.max(0, z); p.setXYZ(i, x, 0.38 + y - out * 1.9, z + out * 0.25); }
  p.needsUpdate = true; return g;
}
const upright = () => treeGeometry('young', TIER === 2 ? 1 : 0).clone().scale(0.5, 0.42, 0.5).translate(0, -0.02, 0);

export function dressBalconies(B: Record<string, { e: number; n: number; dir: string }[]>, units: Unit[]) {
  const V: Record<string, [number, number]> = { E: [1, 0], W: [-1, 0], N: [0, 1], S: [0, -1] };
  const set: Record<'chair' | 'pot' | 'trail' | 'round' | 'up', { m: THREE.Matrix4; b: string; f: number }[]> = { chair: [], pot: [], trail: [], round: [], up: [] };
  const seen = new Set<string>(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), one = new THREE.Vector3(1, 1, 1);
  units.forEach((u, i) => (B[`${u.tower}-${u.flat.no}`] ?? []).forEach((a, j) => {
    const id = `${a.e.toFixed(1)},${a.n.toFixed(1)},${u.floor}`; if (seen.has(id)) return; seen.add(id);
    const [dx, dy] = V[a.dir], h = hash(i * 7 + j * 131), b = SITE.blocks.find((k) => k.towers.includes(u.tower))!.id, y = GH + (u.floor - 1) * FH + 0.16;
    q.setFromAxisAngle(up, Math.atan2(dx, -dy));
    const at = (along: number, out: number, s = 1) => { const x = a.e + dx * out - dy * along, n = a.n + dy * out + dx * along; return { m: new THREE.Matrix4().compose(new THREE.Vector3(x, y, -n), q, one.clone().multiplyScalar(s)), b, f: u.floor }; };
    const s = h < 0.5 ? 1 : -1;
    if (h > 0.18) { const p = at(s * 0.5, 0.12, 0.92 + 0.3 * hash(i + 3)); set.pot.push(p); set.trail.push(p); }
    if (hash(i * 3 + j) > 0.45) { const p = at(-s * 0.95, 0.02, 0.85 + 0.3 * h); set.round.push(p); set.up.push({ ...p, m: p.m.clone().multiply(new THREE.Matrix4().makeTranslation(0, 0.4, 0)) }); }
    else if (hash(i * 5 + j) > 0.35) set.chair.push(at(-s * 0.6, -0.42));
  }));
  const solid = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 }), leaf = leafMaterial(), out: THREE.InstancedMesh[] = [];
  const add = (g: THREE.BufferGeometry, m: THREE.Material, l: typeof set.pot) => { if (!l.length) return; const im = new THREE.InstancedMesh(g, m, l.length); l.forEach((x, i) => im.setMatrixAt(i, x.m)); im.userData.base = l.map((x) => x.m); im.userData.hid = l.map(({ b, f }) => ({ b, f })); im.castShadow = TIER === 2; im.receiveShadow = true; im.frustumCulled = false; out.push(im); };
  add(pots(), solid, set.pot); add(trail(), leaf, set.trail); add(round(), solid, set.round); add(upright(), leaf, set.up); if (TIER > 0) add(chairs(), solid, set.chair);
  return out;
}
