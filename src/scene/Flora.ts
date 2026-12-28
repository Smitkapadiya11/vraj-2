import * as THREE from 'three';
import { Pics } from './tex';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { ver } from '../ver';

/**
 * Trees made of leaf-cluster cards (scripts/leaf_atlas.py, CC0 leaf scans): a crown is a few soft lobes covered
 * with small sprays of real leaves, lit as one round volume. Looks like foliage from the drone and from the gate.
 */
type Tile = 0 | 1 | 2 | 3;                       // broad, broad, narrow, small
interface Lobe { x: number; y: number; z: number; r: number; ry?: number; n: number }

let seed = 7;
const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };

/** shared clock for the breeze (advances only while frames are drawn) */
export const breeze = { value: 0 };

function cards(lobes: Lobe[], size: number, tiles: Tile[], floor = 0, top = 1) {
  const pos: number[] = [], nor: number[] = [], uv: number[] = [], col: number[] = [], idx: number[] = [];
  const c = new THREE.Vector3(); let W = 0;
  for (const l of lobes) { c.addScaledVector(new THREE.Vector3(l.x, l.y, l.z), l.r); W += l.r; }
  c.multiplyScalar(1 / W);
  const n = new THREE.Vector3(), a = new THREE.Vector3(), b = new THREE.Vector3(), p = new THREE.Vector3(), v = new THREE.Vector3(), out = new THREE.Vector3();
  let k = 0;
  const yMin = Math.min(...lobes.map((l) => l.y - (l.ry ?? l.r))), yMax = Math.max(...lobes.map((l) => l.y + (l.ry ?? l.r)));
  for (const l of lobes) {
    for (let i = 0; i < l.n; i++) {
      // golden-spiral points over the lobe, a little in and out of its surface
      const t = (i + 0.5) / l.n, ph = Math.acos(1 - 2 * t), th = Math.PI * (1 + Math.sqrt(5)) * i + rnd() * 0.5;
      n.set(Math.sin(ph) * Math.cos(th), Math.cos(ph), Math.sin(ph) * Math.sin(th));
      const rr = l.r * (0.74 + 0.28 * rnd());
      p.set(l.x + n.x * rr, l.y + n.y * rr * ((l.ry ?? l.r) / l.r), l.z + n.z * rr);
      if (p.y < floor) p.y = floor + rnd() * 0.3;
      // the spray leans outwards and up
      v.copy(n).multiplyScalar(0.75).add(new THREE.Vector3(rnd() - 0.5, rnd() - 0.25, rnd() - 0.5).multiplyScalar(1.1)).normalize();
      a.set(0, 1, 0).cross(v); if (a.lengthSq() < 0.01) a.set(1, 0, 0); a.normalize();
      b.copy(v).cross(a).normalize();
      const rot = rnd() * Math.PI * 2, ca = Math.cos(rot), sa = Math.sin(rot), s = size * (0.8 + rnd() * 0.45) * 0.5;
      const u = a.clone().multiplyScalar(ca).addScaledVector(b, sa).multiplyScalar(s), w = b.clone().multiplyScalar(ca).addScaledVector(a, -sa).multiplyScalar(s);
      const tile = tiles[Math.floor(rnd() * tiles.length)], tu = (tile % 2) * 0.5, tv = tile < 2 ? 0.5 : 0;
      // light falls off towards the heart and the underside of the crown
      const h = (p.y - yMin) / (yMax - yMin), ao = (0.5 + 0.5 * Math.min(1, h * 1.25)) * (0.86 + rnd() * 0.22) * top;
      for (const [su, sv] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        const q = p.clone().addScaledVector(u, su).addScaledVector(w, sv);
        out.copy(q).sub(c).normalize().multiplyScalar(0.8).add(n.clone().multiplyScalar(0.45)); out.y += 0.22; out.normalize();
        pos.push(q.x, q.y, q.z); nor.push(out.x, out.y, out.z);
        uv.push(tu + (su * 0.48 + 0.5) * 0.5, tv + (sv * 0.48 + 0.5) * 0.5);
        col.push(ao, ao, ao);
      }
      idx.push(k, k + 1, k + 2, k, k + 2, k + 3); k += 4;
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  return g;
}

/** trunk and boughs share the leaf sheet: a single dark-bark texel region is not needed, the shader paints alpha < 0 uv as bark */
function wood(parts: [number, number, number, number, number, number, number, number][]) {
  const gs = parts.map(([x0, y0, z0, x1, y1, z1, r0, r1]) => {
    const a = new THREE.Vector3(x0, y0, z0), b = new THREE.Vector3(x1, y1, z1), L = a.distanceTo(b);
    const g = new THREE.CylinderGeometry(r1, r0, L, 6, 1, true).translate(0, L / 2, 0);
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize())).translate(a.x, a.y, a.z);
    const n = g.attributes.position.count, uv = new Float32Array(n * 2).fill(-1), c = new Float32Array(n * 3).fill(1);
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); g.setAttribute('color', new THREE.BufferAttribute(c, 3));
    return g;
  });
  return mergeGeometries(gs)!;
}

export type Kind = 'shade' | 'young' | 'bush' | 'column';
/** detail 2 = beside the plot, 1 = neighbourhood, 0 = far away */
export function treeGeometry(kind: Kind, detail: 0 | 1 | 2) {
  seed = 7 + detail * 31 + kind.length * 101;
  const d = [0.2, 0.42, 1.7][detail], S = [2.3, 1.7, 0.82][detail];
  const N = (n: number) => Math.max(4, Math.round(n * d));
  if (kind === 'bush') return cards([{ x: 0, y: 1.0, z: 0, r: 1.5, ry: 1.1, n: N(26) }, { x: 1.3, y: 0.8, z: 0.6, r: 1.1, ry: 0.9, n: N(16) }, { x: -1.0, y: 0.9, z: -0.8, r: 1.2, ry: 1.0, n: N(16) }], 1.35 * S, [0, 1, 3], 0.2, 0.86);
  if (kind === 'column') return mergeGeometries([wood([[0, 0, 0, 0, 2.4, 0, 0.15, 0.1]]), cards([{ x: 0, y: 2.6, z: 0, r: 0.95, ry: 1.3, n: N(22) }, { x: 0, y: 4.6, z: 0, r: 0.85, ry: 1.5, n: N(24) }, { x: 0, y: 6.6, z: 0, r: 0.6, ry: 1.5, n: N(18) }], 1.15 * S, [2], 0.9)])!;
  if (kind === 'young') return mergeGeometries([wood([[0, 0, 0, 0.05, 2.2, 0, 0.06, 0.04]]), cards([{ x: 0, y: 2.7, z: 0, r: 0.8, ry: 0.85, n: N(22) }, { x: 0.25, y: 3.4, z: 0.1, r: 0.55, n: N(12) }], 0.8 * S, [0, 3])])!;
  const g: THREE.BufferGeometry[] = [cards([
    { x: 0, y: 4.5, z: 0, r: 1.9, ry: 1.5, n: N(34) }, { x: 1.55, y: 4.0, z: 0.5, r: 1.35, ry: 1.1, n: N(22) }, { x: -1.35, y: 4.1, z: -0.8, r: 1.4, ry: 1.1, n: N(22) },
    { x: 0.2, y: 5.6, z: -0.3, r: 1.3, ry: 1.0, n: N(20) }, { x: -0.6, y: 3.9, z: 1.45, r: 1.25, ry: 1.0, n: N(20) }, { x: 0.8, y: 4.2, z: -1.5, r: 1.15, ry: 0.95, n: N(16) },
  ], 1.3 * S, [0, 1])];
  g.unshift(detail === 0 ? wood([[0, 0, 0, 0, 3.4, 0, 0.2, 0.12]]) : wood([[0, 0, 0, 0.1, 2.5, 0, 0.21, 0.14], [0.1, 2.4, 0, 1.2, 3.9, 0.4, 0.11, 0.05], [0.1, 2.4, 0, -1.1, 4.0, -0.6, 0.11, 0.05], [0.1, 2.4, 0, 0.1, 4.6, 0, 0.12, 0.05], [0.1, 2.3, 0, -0.4, 3.7, 1.1, 0.09, 0.04]]));
  return mergeGeometries(g)!;
}

/** a trimmed hedge: leaf sprays over a dark core */
export function hedgeGeometry(len: number, h: number, w: number, sparse = false) {
  seed = 99;
  const step = sparse ? 1.15 : 0.62, s = sparse ? 1.9 : 1.05;
  const gs: THREE.BufferGeometry[] = [];
  const core = new THREE.BoxGeometry(len, h * 0.94, w * 0.84).translate(0, h * 0.47, 0);
  core.setAttribute('color', new THREE.BufferAttribute(new Float32Array(core.attributes.position.count * 3).fill(0.3), 3));
  const cuv = core.attributes.uv as THREE.BufferAttribute; for (let i = 0; i < cuv.count; i++) cuv.setXY(i, 0.22, 0.75);
  gs.push(core);
  const pos: number[] = [], nor: number[] = [], uv: number[] = [], col: number[] = [], idx: number[] = []; let k = 0;
  const face = (o: THREE.Vector3, u: THREE.Vector3, v: THREE.Vector3, n: THREE.Vector3, lu: number, lv: number) => {
    for (let a = 0; a < lu; a += step) for (let b = 0; b < lv; b += step) {
      const p = o.clone().addScaledVector(u, a + rnd() * step).addScaledVector(v, Math.min(lv, b + rnd() * step)).addScaledVector(n, (rnd() - 0.35) * 0.16);
      const r = rnd() * 6.28, c = Math.cos(r) * s / 2, q = Math.sin(r) * s / 2, t = rnd() * 0.5 - 0.25, sh = 0.6 + 0.45 * Math.min(1, p.y / h) * (0.9 + rnd() * 0.2);
      for (const [su, sv] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        const x = su * c - sv * q, y = su * q + sv * c, e = p.clone().addScaledVector(u, x).addScaledVector(v, y).addScaledVector(n, x * t);
        pos.push(e.x, Math.max(0, e.y), e.z); nor.push(n.x * 0.8, n.y * 0.8 + 0.35, n.z * 0.8); uv.push(0.5 + (su * 0.48 + 0.5) * 0.5, (sv * 0.48 + 0.5) * 0.5); col.push(sh, sh, sh);
      }
      idx.push(k, k + 1, k + 2, k, k + 2, k + 3); k += 4;
    }
  };
  const X = new THREE.Vector3(1, 0, 0), Y = new THREE.Vector3(0, 1, 0), Z = new THREE.Vector3(0, 0, 1);
  face(new THREE.Vector3(-len / 2, 0, w / 2), X, Y, Z, len, h); face(new THREE.Vector3(-len / 2, 0, -w / 2), X, Y, Z.clone().negate(), len, h); face(new THREE.Vector3(-len / 2, h, -w / 2), X, Z, Y, len, w);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.setIndex(idx);
  gs.push(g);
  return mergeGeometries(gs)!;
}

let atlas: THREE.Texture | undefined;
let onLeaf: (() => void) | undefined;
export function onLeafTexture(f: () => void) { onLeaf = f; }
export function leafMaterial() {
  atlas ??= (() => { const t = new Pics().load(ver(`./tex/leaves.webp`), () => onLeaf?.()); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t; })();
  const m = new THREE.MeshStandardMaterial({ map: atlas, vertexColors: true, alphaTest: 0.42, alphaToCoverage: true, side: THREE.DoubleSide, roughness: 0.82, metalness: 0, envMapIntensity: 0.7 });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uWind = breeze;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nuniform float uWind; varying float vFar; varying vec2 vBark;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vBark = uv;
        vec4 wq = vec4(0.0, 0.0, 0.0, 1.0);
        #ifdef USE_INSTANCING
          wq = instanceMatrix * wq;
        #endif
        float sway = max(0.0, transformed.y - 1.2) * 0.012;
        transformed.x += sway * sin(uWind * 1.3 + wq.x * 0.35 + transformed.y * 0.7);
        transformed.z += sway * cos(uWind * 1.05 + wq.z * 0.31 + transformed.x * 0.9);
        vFar = distance((modelMatrix * wq).xyz, cameraPosition);`);
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vFar; varying vec2 vBark;')
      .replace('#include <map_fragment>', `
        bool bark = vBark.x < -0.5;
        if (bark) { diffuseColor.rgb *= vec3(0.17, 0.125, 0.09); }
        else {
          vec4 leaf = texture2D(map, vMapUv);
          leaf.a *= 1.0 + 0.9 * clamp((vFar - 30.0) / 260.0, 0.0, 1.0);      // keep crowns full when the leaves shrink below a pixel
          diffuseColor *= leaf;
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11))), 0.3) * vec3(0.96, 0.9, 0.84);      // neem and gulmohar in winter dust, not garden-centre green
        }`)
      .replace('#include <normal_fragment_begin>', 'vec3 normal = normalize(vNormal); vec3 nonPerturbedNormal = normal;')       // round volume: never flip the back of a card
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        #if NUM_DIR_LIGHTS > 0
          if (!bark) {                                                              // sun shining through the leaves
            float thr = pow(max(dot(normalize(-vViewPosition), directionalLights[0].direction), 0.0), 3.0);
            totalEmissiveRadiance += diffuseColor.rgb * vec3(1.05, 1.1, 0.5) * directionalLights[0].color * (0.05 + 0.3 * thr);
          }
        #endif`);
  };
  m.customProgramCacheKey = () => 'vp-flora';
  return m;
}

/** many trees in one draw call; v = [x, z, scale, …] */
export function plant(kind: Kind, detail: 0 | 1 | 2, v: number[], mat: THREE.Material, shadows = true) {
  const n = v.length / 3, im = new THREE.InstancedMesh(treeGeometry(kind, detail), mat, n);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), sc = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0), col = new THREE.Color();
  for (let i = 0; i < n; i++) {
    const x = v[i * 3], z = v[i * 3 + 1], s = v[i * 3 + 2], r = Math.sin(x * 12.9898 + z * 78.233) * 43758.5453, h = r - Math.floor(r);
    q.setFromAxisAngle(up, h * Math.PI * 2);
    im.setMatrixAt(i, m.compose(p.set(x, 0, z), q, sc.set(s, s * (0.88 + h * 0.28), s)));
    const b = 0.72 + h * 0.5; col.setRGB(b * (1.0 + (h - 0.4) * 0.34), b, b * (1 - (h - 0.5) * 0.36)); im.setColorAt(i, col);
  }
  im.castShadow = shadows; im.receiveShadow = true; im.frustumCulled = false;
  return im;
}
