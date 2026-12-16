import * as THREE from 'three';
import { leafMaterial, plant } from './Flora';
import { Q } from '../quality';
import data from '../data/trees.json';

/**
 * Trees of the neighbourhood (positions from scripts/build_map.py: OSM woods,
 * mangroves along the creek, satellite tree cover, avenue trees). One InstancedMesh per species.
 */

/** Leafy look without leaf geometry: clumped light and shade, dark undersides and a slightly bumpy silhouette in the shading. */
export function foliage(m: THREE.MeshStandardMaterial) {
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vLeaf;\nvarying float vUp;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vec4 lp = vec4(position, 1.0);
        #ifdef USE_INSTANCING
          lp = instanceMatrix * lp;
        #endif
        vLeaf = (modelMatrix * lp).xyz; vUp = normal.y;`);
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
        varying vec3 vLeaf; varying float vUp;
        float lh(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
        float ln(vec3 p) { vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(mix(lh(i), lh(i + vec3(1,0,0)), f.x), mix(lh(i + vec3(0,1,0)), lh(i + vec3(1,1,0)), f.x), f.y),
                     mix(mix(lh(i + vec3(0,0,1)), lh(i + vec3(1,0,1)), f.x), mix(lh(i + vec3(0,1,1)), lh(i + vec3(1,1,1)), f.x), f.y), f.z); }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        float far = smoothstep(60.0, 420.0, distance(vLeaf, cameraPosition));
        float clump = ln(vLeaf * 1.15), leaf = mix(ln(vLeaf * 4.6), 0.5, far);
        diffuseColor.rgb *= (0.5 + 0.62 * clump + 0.5 * (leaf - 0.5)) * (0.66 + 0.4 * smoothstep(-0.7, 0.8, vUp));
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11))), 0.22);`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        normal = normalize(normal + (vec3(ln(vLeaf * 2.3), ln(vLeaf * 2.3 + 19.0), ln(vLeaf * 2.3 + 47.0)) - 0.5) * 1.1 * (1.0 - 0.6 * far));`);
  };
  m.customProgramCacheKey = () => 'vp-leaf';
  return m;
}

export function part(g: THREE.BufferGeometry, hex: string) {
  g.computeVertexNormals();
  // blobs get round normals (their own direction from the centre) so crowns shade like soft foliage, not like cut gems
  const round = !(g instanceof THREE.CylinderGeometry);
  if (round) {
    g.computeBoundingSphere();
    const c0 = g.boundingSphere!.center, ps = g.attributes.position, nm = g.attributes.normal as THREE.BufferAttribute, v = new THREE.Vector3();
    for (let i = 0; i < ps.count; i++) { v.set(ps.getX(i) - c0.x, ps.getY(i) - c0.y, ps.getZ(i) - c0.z).normalize(); nm.setXYZ(i, v.x, v.y, v.z); }
  }
  const ng = g.index ? g.toNonIndexed() : g;
  const c = new THREE.Color(hex);
  const n = ng.attributes.position.count, cols = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { cols[i * 3] = c.r; cols[i * 3 + 1] = c.g; cols[i * 3 + 2] = c.b; }
  ng.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  ng.deleteAttribute('uv');
  return ng;
}

/** the neighbourhood's trees: full crowns near the plot, lighter ones further out */
export class Trees {
  group = new THREE.Group();
  count = 0;

  constructor() {
    const mobile = Q.flora < 2;
    const mat = leafMaterial();
    const KIND = { r: 'shade', b: 'bush', t: 'column' } as const;
    for (const s of ['r', 'b', 't'] as const) {
      const v = (data as Record<string, number[]>)[s], bin: number[][] = [[], [], []];
      for (let i = 0; i < v.length; i += 3) {
        const d = Math.hypot(v[i], v[i + 1]);
        if (mobile && d > 200 && (i / 3) % 8 > 3) continue;
        bin[d < 150 && !mobile ? 2 : d < 420 && !(mobile && d > 160) ? 1 : 0].push(v[i], v[i + 1], v[i + 2]);
      }
      bin.forEach((b, k) => { if (b.length) { this.group.add(plant(KIND[s], k as 0 | 1 | 2, b, mat, k > 0)); this.count += b.length / 3; } });
    }
  }
}
