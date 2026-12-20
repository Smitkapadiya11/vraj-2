import * as THREE from 'three';
import { Pics } from './tex';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { ver } from '../ver';

/** Royal palms: arching, V-folded fronds cut from scanned leaflets (scripts/leaf_atlas.py), over the modelled trunk. */
export function makePalmGeometry() {
  const geos: THREE.BufferGeometry[] = [];
  let seed = 5; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const N = 20;
  for (let i = 0; i < N; i++) {
    const ring = i / N, L = 3.0 + rnd() * 0.5, g = new THREE.PlaneGeometry(1.5, L, 2, 7).translate(0, L / 2, 0);
    const p = g.attributes.position as THREE.BufferAttribute, lift = 1.15 - ring * 1.35 + rnd() * 0.12, bend = 0.62 + ring * 0.35;      // young fronds stand up in the middle, old ones hang
    for (let k = 0; k < p.count; k++) {
      const x = p.getX(k), s = p.getY(k) / L, a = lift - bend * s * 1.25;
      // walk along the arc: angle falls from `lift` as the frond gets heavier
      let r = 0, y = 0; for (let q = 0; q < 8; q++) { const t = (q + 0.5) / 8 * s; const an = lift - bend * t * 1.6; r += Math.cos(an) * L * s / 8; y += Math.sin(an) * L * s / 8; }
      const fold = Math.abs(x) * 0.55 * (0.5 + s * 0.5);
      p.setXYZ(k, x * 0.92, y - fold * Math.cos(a), r - fold * Math.sin(a) * -0.2);
    }
    g.rotateY(i * 2.39996 + rnd() * 0.25); g.translate(0.36, 7.35, 0);
    g.computeVertexNormals();
    const n = g.attributes.normal as THREE.BufferAttribute; for (let k = 0; k < n.count; k++) { const v = new THREE.Vector3(p.getX(k) * 0.35, 1.1, p.getZ(k) * 0.35).normalize(); n.setXYZ(k, v.x, v.y, v.z); }
    geos.push(g);
  }
  return mergeGeometries(geos)!;
}
export function palmMaterial() {
  const t = new Pics().load(ver(`./tex/frond.webp`)); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  const m = new THREE.MeshStandardMaterial({ map: t, alphaTest: 0.35, alphaToCoverage: true, side: THREE.DoubleSide, roughness: 0.7, envMapIntensity: 0.8 });
  m.onBeforeCompile = (sh) => { sh.fragmentShader = sh.fragmentShader.replace('#include <normal_fragment_begin>', 'vec3 normal = normalize(vNormal); vec3 nonPerturbedNormal = normal;'); };
  m.customProgramCacheKey = () => 'vp-frond';
  return m;
}
