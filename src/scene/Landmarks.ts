import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { hedgeMesh } from './Street';
import { IS_MOBILE } from './World';
import data from '../data/landmarks.json';

/** Party-plot gates, hedges, the box-cricket cage and Fourteen Point's portal, as measured in scripts/real_neighbours.py. x = east, z = south, rot about +Y. */
interface Prim { t: 'box' | 'cyl' | 'dome' | 'tent' | 'net' | 'hedge'; x: number; z: number; y0: number; y1: number; w: number; d: number; rot: number; c: string }

function colorize(g: THREE.BufferGeometry, hex: string) {
  const ng = g.index ? g.toNonIndexed() : g;
  const c = new THREE.Color(hex);
  const k = (c.r + c.g + c.b) / 3; c.lerp(new THREE.Color(k, k, k), 0.3);
  const n = ng.attributes.position.count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; }
  ng.setAttribute('color', new THREE.BufferAttribute(a, 3));
  ng.deleteAttribute('uv');
  return ng;
}

function shape(p: Prim) {
  const h = p.y1 - p.y0;
  let g: THREE.BufferGeometry;
  if (p.t === 'cyl') g = new THREE.CylinderGeometry(p.w / 2, p.w / 2, h, 14).translate(0, h / 2, 0);
  else if (p.t === 'dome') g = new THREE.SphereGeometry(p.w / 2, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, (h / (p.w / 2)), 1);
  else if (p.t === 'tent') g = new THREE.CylinderGeometry(p.d / 2, p.d / 2, p.w, 18, 1, false, 0, Math.PI).rotateZ(Math.PI / 2);
  else g = new THREE.BoxGeometry(p.w, h, p.d).translate(0, h / 2, 0);
  g.rotateY(p.rot);
  g.translate(p.x, p.y0, p.z);
  return colorize(g, p.c);
}

export function buildLandmarks() {
  const group = new THREE.Group();
  group.name = 'landmarks';
  const prims = data.prims as Prim[];
  const solid = prims.filter((p) => p.t !== 'net' && p.t !== 'hedge').map(shape);
  const nets = prims.filter((p) => p.t === 'net').map(shape);
  const m = new THREE.Mesh(mergeGeometries(solid), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, color: 0xc9c6c0 }));
  m.castShadow = m.receiveShadow = true;
  group.add(m);
  if (nets.length) {
    const nm = new THREE.Mesh(mergeGeometries(nets), new THREE.MeshStandardMaterial({ vertexColors: true, transparent: true, opacity: 0.38, roughness: 0.9, side: THREE.DoubleSide, depthWrite: false }));
    group.add(nm);
  }
  for (const p of prims) if (p.t === 'hedge') { const h = hedgeMesh(p.w, p.y1, p.d, IS_MOBILE || Math.hypot(p.x, p.z) > 120); h.position.set(p.x, 0, p.z); h.rotation.y = p.rot; group.add(h); }
  return group;
}
