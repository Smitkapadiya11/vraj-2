import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { TIER } from '../quality';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { SITE, PROPS, type BlockDef, type FlatDef } from '../data/project';
import { UNITS, type Unit, DIR_VEC } from '../data/units';
import BALCONIES from '../data/balconies.json';
import { sunPosition, istDate } from './sun';
import { makePalmGeometry, palmMaterial } from './Foliage';
import { leafMaterial, plant, onLeafTexture, breeze } from './Flora';
import { Street } from './Street';
import { makeCar } from './Car';
import { Garden, stripeLawn } from './Garden';
import { loadFlat, newLight , type Flat, type FlatType } from './FlatModel';
import { dressBalconies } from './Balconies';
import { Pics } from './tex';

// CC0 PBR material maps (public/tex, Poly Haven scans recoloured to the site palette by scripts/ext_textures.py).
// m = metres per tile (UVs are world metres, see blender/bcommon.world_uv); n = normal strength; r = has roughness map.
// Albedo lives in the map, so material colour is reset to white.
type TexDef = { f: string; m: number; n?: number; r?: boolean; rough: number; metal?: number };
const TEX: Record<string, TexDef> = {
  plaster: { f: 'white', m: 3, n: 0.35, r: true, rough: 1 }, white: { f: 'white', m: 3, n: 0.35, r: true, rough: 1 }, wallw: { f: 'white', m: 3, n: 0.35, r: true, rough: 1 },
  charcoal: { f: 'charcoal', m: 2, n: 0.7, r: true, rough: 1 }, lightgrey: { f: 'lightgrey', m: 3, n: 0.35, r: true, rough: 1 },
  wood: { f: 'wood', m: 1.6, n: 0.6, r: true, rough: 1 }, rust: { f: 'wood', m: 1.6, n: 0.6, r: true, rough: 1 },
  stone: { f: 'stone', m: 2.4, n: 0.6, r: true, rough: 1 }, bronze: { f: 'bronze', m: 1.5, n: 0.5, r: true, rough: 1, metal: 0.8 },
  paver: { f: 'paver', m: 2.4, n: 0.8, r: true, rough: 1 }, footpath: { f: 'paver', m: 1.8, n: 0.8, r: true, rough: 1 },
  lawn: { f: 'lawn', m: 3, n: 0.6, r: true, rough: 1 }, asphalt: { f: 'asphalt', m: 5, n: 0.7, r: true, rough: 1 },
};
// plain (untextured) finishes, tuned to the real site photos
const FLAT: Record<string, { c: string; rough: number; metal?: number }> = {
  frame: { c: '#3A3C40', rough: 0.45, metal: 0.4 },       // charcoal aluminium window frames
  railwhite: { c: '#C9CCCE', rough: 0.32, metal: 0.65 },  // silver aluminium balcony bars
  gold: { c: '#B08D5E', rough: 0.3, metal: 0.85 },        // bronze signage letters
  steel: { c: '#4A4D52', rough: 0.4, metal: 0.6 },
  blacksteel: { c: '#2A2C30', rough: 0.45, metal: 0.5 },
  kerb: { c: '#C9C6BE', rough: 0.85 },
  ceiling: { c: '#EEECE7', rough: 0.95 },
};
import { IS_MOBILE, type World } from './World';
import { tex, relief, onTexture } from './tex';
import { ver } from '../ver';

export const loader = new GLTFLoader();
loader.setMeshoptDecoder(MeshoptDecoder);

const GH = SITE.groundH, FH = SITE.floorH, NF = SITE.floors;
// (East, North) metres -> three (x, z)
export const toV = (e: number, n: number, y = 0) => new THREE.Vector3(e, y, -n);
const PICK = new THREE.MeshBasicMaterial({ visible: false }), GOLD = new THREE.MeshBasicMaterial({ color: 0xffcf7d, toneMapped: false }), WHITE = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.8 });
const HIDE = new THREE.Matrix4().makeScale(0, 0, 0);
export const STATUS_COLOR = { available: 0x2fbf71, hold: 0xf0a43a, sold: 0xd9534f } as const;

/** phones: balcony bars lose their end caps, which no one can see from outside (a third of all railing triangles) */
function trimCaps(g: THREE.BufferGeometry, w: THREE.Matrix4) {
  const ix = g.index, p = g.attributes.position; if (!ix || g.userData.trimmed) return; g.userData.trimmed = true;
  const keep: number[] = [], a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  for (let i = 0; i < ix.count; i += 3) {
    const i0 = ix.getX(i), i1 = ix.getX(i + 1), i2 = ix.getX(i + 2);
    a.fromBufferAttribute(p, i0).applyMatrix4(w); b.fromBufferAttribute(p, i1).applyMatrix4(w).sub(a); c.fromBufferAttribute(p, i2).applyMatrix4(w).sub(a); b.cross(c); const l = b.length();
    if (l < 1e-9 || (Math.abs(b.y) / l > 0.95 && l * 0.5 < 0.004)) continue;
    keep.push(i0, i1, i2);
  }
  g.setIndex(keep);
}
interface FloorStack { block: BlockDef; meshes: THREE.InstancedMesh[]; roof: THREE.Object3D; caps?: THREE.Mesh[] }

export class Campus {
  root = new THREE.Group();
  stacks: FloorStack[] = [];
  towerPick: THREE.Mesh[] = [];
  unitPick: THREE.Mesh[] = [];
  overlay = new THREE.Group();
  heat = new THREE.Group();     // Sales OS demand heatmap (one translucent volume per flat)
  nightUniform = { value: 0 };
  timeUniform = { value: 0 };
  lampLights: THREE.PointLight[] = [];
  private glassMat?: THREE.MeshStandardMaterial;
  carMeshes: THREE.InstancedMesh[] = [];
  street?: Street;
  garden?: Garden;

  constructor(private world: World) {
    this.root.add(this.overlay);
    this.root.add(this.heat);
    world.scene.add(this.root);
    onTexture(() => world.touch());
  }

  async load(onProgress: (p: number) => void) {
    const files = ['towers', 'site', 'props'].map((f) => ver(`./models/${f}.glb`));
    const done = [0, 0, 0];
    const gl = await Promise.all(files.map((f, i) => loader.loadAsync(f, (e) => {
      if (e.total) done[i] = e.loaded / e.total;
      onProgress(done.reduce((a, b) => a + b, 0) / files.length);
    })));
    const [towers, site, props] = gl;
    towers.scene.updateMatrixWorld(true);
    site.scene.updateMatrixWorld(true);
    props.scene.updateMatrixWorld(true);
    this.buildSite(site.scene);
    this.buildTowers(towers.scene);
    this.buildProps(props.scene);
    this.buildPickers();
    this.dress = dressBalconies(BALCONIES as never, UNITS); this.dress.forEach((m) => this.root.add(m));
    this.world.shadows();
  }

  /** the exported models carry no texture coordinates, so every surface gets world-metre ones here (box projection) */
  private worldUV(m: THREE.Mesh) {
    const g = m.geometry; if (g.attributes.uv) return;
    m.updateWorldMatrix(true, false);
    const ps = g.attributes.position, nr = g.attributes.normal, uv = new Float32Array(ps.count * 2), p = new THREE.Vector3(), n = new THREE.Vector3(), nm = new THREE.Matrix3().getNormalMatrix(m.matrixWorld);
    for (let i = 0; i < ps.count; i++) {
      p.fromBufferAttribute(ps, i).applyMatrix4(m.matrixWorld); n.fromBufferAttribute(nr, i).applyMatrix3(nm);
      const ax = Math.abs(n.x), ay = Math.abs(n.y), az = Math.abs(n.z);
      uv.set(ay > ax && ay > az ? [p.x, p.z] : ax > az ? [p.z, p.y] : [p.x, p.y], i * 2);
    }
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  }
  /** remove the triangles whose first corner satisfies `out` (world metres) */
  private cull(m: THREE.Mesh, out: (p: THREE.Vector3) => boolean) {
    const ix = m.geometry.index!, ps = m.geometry.attributes.position, keep: number[] = [], v = new THREE.Vector3(); m.updateWorldMatrix(true, false);
    for (let i = 0; i < ix.count; i += 3) if (!out(v.fromBufferAttribute(ps, ix.getX(i)).applyMatrix4(m.matrixWorld))) keep.push(ix.getX(i), ix.getX(i + 1), ix.getX(i + 2));
    m.geometry.setIndex(keep);
  }

  private tuneMaterial(m: THREE.MeshStandardMaterial) {
    const n = m.name;
    const tx = TEX[n];
    if (tx && !m.map) {
      m.map = tex(tx.f, tx.m);
      if (tx.n) { m.normalMap = relief(tx.f + '_n', tx.m); m.normalScale.set(tx.n, tx.n); }
      if (tx.r) m.roughnessMap = relief(tx.f + '_r', tx.m);
      m.color.set(0xffffff);
      if (n === 'lawn') stripeLawn(m);
      m.roughness = tx.rough; m.metalness = tx.metal ?? 0;
      m.needsUpdate = true;
    }
    const fl = FLAT[n];
    if (fl) { m.color.set(fl.c); m.roughness = fl.rough; m.metalness = fl.metal ?? 0; }
    if (n === 'glass') {
      // dielectric glass: dark interior head-on, sky reflection rising at grazing angles (Fresnel)
      m.color.set(0x0a0d10); m.metalness = 0; m.roughness = 0.05; m.envMapIntensity = 1.15;
      this.glassMat = m;
    }
    if (n === 'carglass') { m.metalness = 0.3; m.roughness = 0.05; m.envMapIntensity = 1.0; }
    if (n === 'railglass') {
      m.color.set(0x5d7274); m.transparent = true; m.opacity = 0.2; m.depthWrite = false;
      m.metalness = 0; m.roughness = 0.05; m.envMapIntensity = 1.2;
    }
    if (n === 'solar') {
      m.metalness = 0; m.roughness = TIER === 2 ? 0.24 : 0.42; m.envMapIntensity = TIER === 2 ? 0.55 : 0.3;
      // framed panels, 1.1 x 2.2 m, with their cells
      m.onBeforeCompile = (q) => {
        q.vertexShader = q.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vSp;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvSp = (modelMatrix * vec4(position, 1.0)).xz;');
        q.fragmentShader = q.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec2 vSp;').replace('#include <color_fragment>', `#include <color_fragment>
          vec2 pn = vSp / vec2(1.12, 2.24), pf = abs(fract(pn) - 0.5), pw = fwidth(pn);
          float fr = max(smoothstep(0.468 - pw.x, 0.468 + pw.x, pf.x), smoothstep(0.484 - pw.y, 0.484 + pw.y, pf.y));
          vec2 cl = abs(fract(pn * vec2(6.0, 12.0)) - 0.5), cw = fwidth(pn * vec2(6.0, 12.0)); float ce = max(smoothstep(0.45 - cw.x, 0.45 + cw.x, cl.x), smoothstep(0.45 - cw.y, 0.45 + cw.y, cl.y)) * (1.0 - smoothstep(0.2, 0.7, max(cw.x, cw.y)));
          diffuseColor.rgb = mix(vec3(0.006, 0.011, 0.028), vec3(0.028, 0.042, 0.075), ce * 0.7);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.30, 0.32, 0.35), fr * (1.0 - smoothstep(0.35, 1.2, max(pw.x, pw.y)) * 0.75));`);
      };
      m.customProgramCacheKey = () => 'vp-solar';
    }
    if (['plaster', 'white', 'wallw', 'charcoal', 'lightgrey', 'wood', 'rust', 'ceiling'].includes(n) && !m.userData.wash) this.washAtNight(m, n === 'charcoal' ? 2.6 : n === 'wood' || n === 'rust' ? 1.6 : 0.8);
    if (n === 'water') { m.metalness = 0.6; m.roughness = 0.03; m.color.set(0x2a6a80); }
    if (n === 'gold') { m.emissiveIntensity = 0; m.userData.nightEmissive = 1.4; }
    if (n === 'lobbyglow' || n === 'lamphead' || n === 'headlight' || n === 'taillight') {
      m.userData.nightEmissive = n === 'lobbyglow' ? 2.2 : n === 'lamphead' ? 4 : 1.5;
      m.emissiveIntensity = 0.05;
    }
    if (n.startsWith('leaf') || n === 'frond' || n.startsWith('canopy') || n.startsWith('hedge') || n === 'lawn' || n === 'lawn2') {
      m.roughness = 0.9; m.envMapIntensity = 0.7;
    }
  }

  /** architectural lighting after dark: uplights graze the charcoal piers, balcony soffits glow, a soft band crowns the roof */
  private washAtNight(m: THREE.MeshStandardMaterial, k: number) {
    m.userData.wash = true; const night = this.nightUniform;
    m.onBeforeCompile = (sh) => {
      sh.uniforms.uNightW = night;
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWaP, vWaN;').replace('#include <begin_vertex>', `#include <begin_vertex>
        vec4 waP = vec4(position, 1.0); vec3 waN = normal;
        #ifdef USE_INSTANCING
          waP = instanceMatrix * waP; waN = mat3(instanceMatrix) * waN;
        #endif
        vWaP = (modelMatrix * waP).xyz; vWaN = mat3(modelMatrix) * waN;`);
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vWaP, vWaN; uniform float uNightW;').replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        if (uNightW > 0.01) {
          vec3 wn = normalize(vWaN); float side = 1.0 - abs(wn.y), top = ${(SITE.groundH + SITE.floors * SITE.floorH).toFixed(1)};
          float up = side * (exp(-max(vWaP.y - 0.5, 0.0) / 11.0) * 0.95 + exp(-max(top - vWaP.y, 0.0) / 4.0) * 0.45) * ${k.toFixed(2)};
          float ly = fract((vWaP.y - ${SITE.groundH.toFixed(2)}) / ${SITE.floorH.toFixed(2)});
          float soffit = max(-wn.y, 0.0) * 0.55 + side * smoothstep(0.35, 1.0, ly) * 0.10 * step(${SITE.groundH.toFixed(1)}, vWaP.y);
          totalEmissiveRadiance += diffuseColor.rgb * vec3(1.0, 0.66, 0.36) * (up + soffit) * uNightW * 0.62;
        }`);
    };
    m.customProgramCacheKey = () => `vp-wash${k}`;
  }

  /** rooms photographed from their windows in Blender (blender/signature/rooms_views.py): 4 x 2 pictures */
  private rooms = { value: null as THREE.Texture | null };
  private roomsOn = { value: 0 };
  private glassShader(m: THREE.MeshStandardMaterial) {
    const night = this.nightUniform;
    if (!this.rooms.value) { this.rooms.value = new THREE.Texture(); new Pics().load(ver(`./tex/rooms.webp`), (t) => { t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; t.needsUpdate = true; this.rooms.value = t; this.roomsOn.value = 1; this.world.touch(); }); }
    m.userData.winShader = true;
    m.onBeforeCompile = (sh) => {
      sh.uniforms.uNight = night; sh.uniforms.tRooms = this.rooms; sh.uniforms.uRooms = this.roomsOn;
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vWinP;\nvarying vec3 vWinN;')
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          vec4 winP = vec4(position, 1.0);
          #ifdef USE_INSTANCING
            winP = instanceMatrix * winP;
          #endif
          vWinP = (modelMatrix * winP).xyz; vWinN = normal;`);
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', `#include <common>
          varying vec3 vWinP; varying vec3 vWinN; uniform float uNight, uRooms; uniform sampler2D tRooms;
          float winHash(vec3 p) { return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453); }`)
        // coated double glazing: a clear reflection head-on that turns into a mirror at a glance; each pane hangs a hair out of true
        .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
          { float pw = abs(vWinN.x) > 0.5 ? vWinP.z : vWinP.x; float ph = winHash(vec3(floor(pw / 0.85), floor((vWinP.y - ${GH.toFixed(2)}) / ${FH.toFixed(2)}), floor(dot(vWinP.xz, vec2(0.11)))));
            normal = normalize(normal + (viewMatrix * vec4((vec3(fract(ph * 17.3), fract(ph * 41.9), fract(ph * 71.1)) - 0.5) * 0.035, 0.0)).xyz); }`)
        .replace('#include <lights_physical_fragment>', '#include <lights_physical_fragment>\nmaterial.specularColor = vec3(0.13, 0.135, 0.14); material.specularColorBlended = material.specularColor;')
        .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
          // a real room behind every window, seen in true perspective from wherever the visitor stands
          bool ew = abs(vWinN.x) > 0.5; vec3 T = ew ? vec3(0.0, 0.0, 1.0) : vec3(1.0, 0.0, 0.0);
          vec3 V = normalize(vWinP - cameraPosition), wn = normalize(vWinN);
          vec2 cell = vec2((ew ? vWinP.z : vWinP.x) / 3.4 + 0.37, (vWinP.y - ${GH.toFixed(2)}) / ${FH.toFixed(2)});
          vec3 id = vec3(floor(cell), floor(dot(vWinP.xz, vec2(abs(vWinN.x), abs(vWinN.z))) / 9.0) + (dot(vWinN, vec3(1.0, 0.0, 2.0))));
          float h = winHash(id), h2 = fract(h * 13.7), h3 = fract(h * 47.3); vec2 ruv = fract(cell); if (h3 > 0.5) ruv.x = 1.0 - ruv.x;
          float vx = dot(V, T) * (h3 > 0.5 ? -1.0 : 1.0);
          vec3 tv = vec3(vx / 1.7, V.y / 1.5, max(dot(V, -wn), 0.02) / 2.1); vec3 q = vec3(ruv * 2.0 - 1.0, -1.0), iv = 1.0 / tv, kk = abs(iv) - q * iv; q += min(min(kk.x, kk.y), kk.z) * tv;
          vec2 ruv2 = clamp(q.xy * (3.4 / (3.4 + (q.z * 0.5 + 0.5) * 4.2)) * 0.5 + 0.5, 0.004, 0.996);
          float pick = floor(h2 * 7.999); vec2 at = (vec2(mod(pick, 4.0), floor(pick / 4.0)) + ruv2) / vec2(4.0, 2.0);
          vec3 room = textureGrad(tRooms, at, dFdx(vWinP.xz + vWinP.y) * 0.08, dFdy(vWinP.xz + vWinP.y) * 0.08).rgb * uRooms;
          room += vec3(0.02, 0.016, 0.012);
          float drawn = step(0.72, fract(h * 91.7)) * smoothstep(0.0, 0.06, abs(ruv.x - 0.5) - 0.18 * fract(h * 7.1));     // some homes have half drawn their curtains
          float fold = 0.72 + 0.28 * sin((ew ? vWinP.z : vWinP.x) * 52.0);
          float on = step(0.34, h) * uNight;
          vec3 cloth = mix(vec3(0.62, 0.55, 0.46), vec3(0.86, 0.82, 0.74), h2) * fold;
          vec3 inside = mix(room * mix(0.42, 1.0, uNight) * mix(1.0, step(0.34, h) * (0.7 + 0.7 * h2) + 0.03, uNight), cloth * mix(0.30, 0.55 * step(0.34, h) + 0.02, uNight), drawn * 0.92);
          float fr = 0.10 + 0.90 * pow(1.0 - clamp(abs(dot(V, wn)), 0.0, 1.0), 4.5);
          totalEmissiveRadiance += inside * (1.0 - fr) * mix(0.9, 1.35, on);`);
    };
    m.customProgramCacheKey = () => 'vp-glass3';
  }

  private eachMesh(o: THREE.Object3D, f: (m: THREE.Mesh) => void) {
    o.traverse((c) => { if ((c as THREE.Mesh).isMesh) f(c as THREE.Mesh); });
  }

  private buildSite(scene: THREE.Object3D) {
    const gone: THREE.Mesh[] = [];
    this.eachMesh(scene, (m) => {
      const n = (m.material as THREE.Material).name;
      if (['footpath', 'asphalt', 'kerb', 'mark', 'rubber', 'rubber2', 'playy', 'water'].includes(n)) { gone.push(m); return; }   // the real road is Street.ts, the garden's details Garden.ts
      const gd = SITE.garden, inGarden = (p: THREE.Vector3) => p.x > gd[0] - 0.6 && p.x < gd[1] + 0.8 && Math.abs(p.z) < 6.6;
      if (n === 'hedge' || n === 'cordyline') this.cull(m, (p) => Math.abs(p.z) > 100 || inGarden(p));
      if (n === 'stone' || n === 'white') this.cull(m, (p) => p.x > 5.5 && p.x < 11 && Math.abs(p.z) < 6.6);
      if (n === 'charcoal') this.cull(m, (p) => p.x < gd[0] + 8 && p.x > gd[0] && Math.abs(p.z) < 5);
      this.worldUV(m);
      m.castShadow = true; m.receiveShadow = true;
      this.tuneMaterial(m.material as THREE.MeshStandardMaterial);
    });
    gone.forEach((m) => m.removeFromParent());
    this.root.add(scene);
    this.garden = new Garden(); this.root.add(this.garden.group);
  }

  private buildTowers(scene: THREE.Object3D) {
    const get = (n: string) => scene.getObjectByName(n)!;
    for (const block of SITE.blocks) {
      const floorNode = get(`${block.id}_floor`);
      const meshes: THREE.InstancedMesh[] = [];
      const caps: THREE.Mesh[] = [];
      this.eachMesh(floorNode, (m) => {
        this.worldUV(m);
        const mat = m.material as THREE.MeshStandardMaterial;
        this.tuneMaterial(mat);
        if (mat.name === 'glass') this.glassShader(mat);
        if (TIER < 2 && /rail/.test((m.material as THREE.Material).name)) trimCaps(m.geometry, m.matrixWorld);
        const im = new THREE.InstancedMesh(m.geometry, mat, NF);
        const base: THREE.Matrix4[] = [];
        for (let f = 0; f < NF; f++) {
          const mm = new THREE.Matrix4().makeTranslation(0, GH + f * FH, 0).multiply(m.matrixWorld);
          im.setMatrixAt(f, mm); base.push(mm);
        }
        im.userData.base = base;
        im.castShadow = true; im.receiveShadow = true;
        im.computeBoundingSphere();
        im.frustumCulled = false;
        meshes.push(im);
        this.root.add(im);
        // cap above the 14th floor: every floor's balcony ceiling, fascia and fin tops come from the floor above,
        // so the top floor needs the lower band of one more module (clipped just above its slab)
        const capMat = mat.clone();
        capMat.clippingPlanes = [new THREE.Plane(new THREE.Vector3(0, -1, 0), GH + NF * FH + 0.13)];
        const cap = new THREE.Mesh(m.geometry, capMat);
        cap.matrixAutoUpdate = false;
        cap.matrix.copy(new THREE.Matrix4().makeTranslation(0, GH + NF * FH, 0).multiply(m.matrixWorld));
        cap.castShadow = true; cap.receiveShadow = true;
        caps.push(cap);
        this.root.add(cap);
      });
      const ground = get(`${block.id}_ground`);
      this.eachMesh(ground, (m) => {
        this.worldUV(m);
        m.castShadow = true; m.receiveShadow = true;
        const mat = m.material as THREE.MeshStandardMaterial;
        this.tuneMaterial(mat);
        if (mat.name === 'glass' && !mat.userData.winShader) this.glassShader(mat);
      });
      this.root.add(ground);
      const roof = get(`${block.id}_roof`);
      roof.position.y = GH + NF * FH;
      this.eachMesh(roof, (m) => { this.worldUV(m); m.castShadow = true; m.receiveShadow = true; this.tuneMaterial(m.material as THREE.MeshStandardMaterial); });
      this.root.add(roof);
      // planters with creepers on selected floors
      const pl = get(`${block.id}_planter`);
      this.eachMesh(pl, (m) => {
        const im = new THREE.InstancedMesh(m.geometry, m.material, SITE.planterFloors.length);
        im.userData.base = SITE.planterFloors.map((f, i) => { const mm = new THREE.Matrix4().makeTranslation(0, GH + (f - 1) * FH, 0).multiply(m.matrixWorld); im.setMatrixAt(i, mm); return mm; });
        im.castShadow = true;
        im.userData.planterFloors = SITE.planterFloors;
        im.frustumCulled = false;
        meshes.push(im);
        this.root.add(im);
      });
      this.stacks.push({ block, meshes, roof, caps });
    }
  }

  private buildProps(scene: THREE.Object3D) {
    const dummy = new THREE.Object3D();
    onLeafTexture(() => this.world.shadows());
    const car = makeCar(); car.updateMatrixWorld(true);
    const onRoad = (p: { x: number }) => p.x > 45.5;                       // everything on the road itself now belongs to Street.ts
    for (const kind of Object.keys(PROPS)) {
      const node = kind === 'car' ? car : scene.getObjectByName(kind);
      const list = PROPS[kind].filter((p) => !onRoad(p) && !(kind === 'car' && p.x > 9 && p.x < 34 && Math.abs(p.y) < 5.2) && !(kind === 'bench' && p.x < SITE.garden[0] + 9.5));
      if (!node || !list?.length) continue;
      if (kind === 'tree') {
        this.root.add(plant('shade', 2, list.flatMap((p) => [p.x, -p.y, p.s * 0.98]), leafMaterial()));
        continue;
      }
      if (kind === 'palm') {
        // keep the modelled trunk, replace blob leaves with painted alpha foliage
        const foliage = new THREE.InstancedMesh(makePalmGeometry(), palmMaterial(), list.length);
        list.forEach((p, i) => {
          dummy.position.copy(toV(p.x, p.y)); dummy.rotation.set(0, p.r, 0); dummy.scale.setScalar(p.s); dummy.updateMatrix();
          foliage.setMatrixAt(i, dummy.matrix);
        });
        foliage.castShadow = true; foliage.frustumCulled = false;
        this.root.add(foliage);
      }
      this.eachMesh(node, (m) => {
        const mat = (m.material as THREE.MeshStandardMaterial);
        if (kind === 'palm' && mat.name !== 'trunk') return;
        this.tuneMaterial(mat);
        const im = new THREE.InstancedMesh(m.geometry, mat, list.length);
        list.forEach((p, i) => {
          dummy.position.copy(toV(p.x, p.y));
          dummy.rotation.set(0, p.r, 0);
          dummy.scale.setScalar(p.s);
          dummy.updateMatrix();
          im.setMatrixAt(i, dummy.matrix.clone().multiply(m.matrixWorld));
          if (kind === 'car' && mat.name === 'carpaint') im.setColorAt(i, new THREE.Color(p.c || '#ffffff'));
        });
        if (im.instanceColor) im.instanceColor.needsUpdate = true;
        im.castShadow = kind !== 'shrub';
        im.receiveShadow = true;
        im.frustumCulled = false;
        this.root.add(im);
        if (kind === 'car') this.carMeshes.push(im);
      });
    }
    this.street = new Street(car, scene.getObjectByName('lamp')!, (m) => this.tuneMaterial(m));
    this.root.add(this.street.group);
    this.world.onTick((dt) => { breeze.value += dt; this.street!.step(dt); this.garden?.tick(dt); });
    // a handful of real point lights near the entrance for night mood
    for (const [e, n] of [[40, -8], [40, 8], [27, 0], [-10, 0], [-28, 0]]) {
      const l = new THREE.PointLight(0xffc98a, 0, 26, 1.6);
      l.position.copy(toV(e, n, 6.5));
      this.lampLights.push(l);
      this.root.add(l);
    }
  }

  private buildPickers() {
    const inv = new THREE.MeshBasicMaterial({ visible: false });
    for (const t of ['A', 'B', 'C', 'D', 'E', 'F']) {
      const flats = SITE.blocks.flatMap((b) => b.flats).filter((f) => f.tower === t);
      const xs = flats.flatMap((f) => [f.rect[0], f.rect[1]]), ys = flats.flatMap((f) => [f.rect[2], f.rect[3]]);
      const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
      const h = GH + NF * FH + 2;
      const m = new THREE.Mesh(new THREE.BoxGeometry(x1 - x0 + 1, h, y1 - y0 + 1), inv);
      m.position.copy(toV((x0 + x1) / 2, (y0 + y1) / 2, h / 2));
      m.userData.tower = t;
      this.towerPick.push(m);
      this.root.add(m);
    }
  }

  towerCenter(t: string) {
    const m = this.towerPick.find((p) => p.userData.tower === t)!;
    return m.position.clone();
  }

  // ------------------------------------------------------------------ the opening: six towers build themselves, floor by floor
  /** pots, chairs and hanging green on the balconies; a sliced tower hides those above the cut */
  private dress: THREE.InstancedMesh[] = [];
  private rising = false; private riseN = 0;
  private riseM = new THREE.Matrix4();
  /** k = 0 (bare plot) … 1 (finished). Each floor plate drops into place on top of the one below. */
  rise(k: number) {
    this.rising = true;
    const ease = (x: number) => 1 - Math.pow(1 - Math.min(1, Math.max(0, x)), 3);
    this.stacks.forEach((s, si) => {
      const lag = si * 0.07, span = 1 - 0.07 * (this.stacks.length - 1);
      const t = (k - lag) / span;                       // this block's own clock
      const step = 0.8 / NF, fall = 0.2;                // floors start one after another, each takes `fall` to land
      const at = (f: number) => (t - f * step) / fall;
      for (const im of s.meshes) {
        const base = im.userData.base as THREE.Matrix4[];
        const pf = im.userData.planterFloors as number[] | undefined;
        let n = 0;
        for (let i = 0; i < base.length; i++) {
          const a = at(pf ? pf[i] : i);
          if (a <= 0) break;
          im.setMatrixAt(i, this.riseM.makeTranslation(0, (1 - ease(a)) * 16, 0).multiply(base[i]));
          n++;
        }
        im.count = n;
        im.instanceMatrix.needsUpdate = true;
      }
      const top = at(NF);
      s.roof.visible = top > 0;
      s.roof.position.y = GH + NF * FH + (1 - ease(top)) * 16;
      s.caps?.forEach((c) => (c.visible = top >= 1));
    });
    if (!IS_MOBILE || ++this.riseN % 4 === 0) this.world.shadows(); else this.world.touch();
    if (k >= 1) this.settle();
  }
  /** put every floor exactly where it belongs (also called if the visitor taps while the towers are still rising) */
  settle() {
    if (!this.rising) return;
    this.rising = false;
    for (const s of this.stacks) {
      for (const im of s.meshes) {
        const base = im.userData.base as THREE.Matrix4[];
        base.forEach((m, i) => im.setMatrixAt(i, m));
        im.count = base.length; im.instanceMatrix.needsUpdate = true;
      }
      s.roof.visible = true; s.roof.position.y = GH + NF * FH;
      s.caps?.forEach((c) => (c.visible = true));
    }
    this.world.shadows();
  }

  /** Open a floor: the storeys above lift away and the homes of that floor stand furnished under the open sky; null = whole again. */
  slice(tower: string | null, floor: number | null) {
    this.settle();
    this.world.shadows();
    for (const s of this.stacks) {
      const active = tower != null && s.block.towers.includes(tower) && floor != null;
      const n = active ? floor! - 1 : NF;
      for (const im of s.meshes) {
        const pf = im.userData.planterFloors as number[] | undefined;
        im.count = pf ? pf.filter((f) => f <= n).length : n;
      }
      s.roof.visible = !active;
      s.caps?.forEach((c) => (c.visible = !active));
      if (active) this.openFloor(s.block, floor!); else if (this.opened?.block === s.block) this.closeFloor();
    }
    const cut = tower && floor ? { t: this.stacks.find((s) => s.block.towers.includes(tower))!.block, f: floor } : null;
    for (const im of this.dress) {
      const hid = im.userData.hid as { b: string; f: number }[], base = im.userData.base as THREE.Matrix4[];
      hid.forEach((h, i) => im.setMatrixAt(i, cut && h.b === cut.t.id && h.f >= cut.f ? HIDE : base[i])); im.instanceMatrix.needsUpdate = true;
    }
  }

  // ------------------------------------------------------------------ the open floor
  light = newLight();
  private opened?: { block: BlockDef; floor: number; group: THREE.Group };
  flatBusy?: (on: boolean) => void;
  /** where a flat of the brochure plan stands in its tower: local x, y up, z towards its balcony */
  static place(f: FlatDef) {
    const [x0, x1, y0, y1] = f.rect, d = DIR_VEC[f.face as keyof typeof DIR_VEC], Z = new THREE.Vector3(d[0], 0, -d[1]);
    const side = f.views[1] ? DIR_VEC[f.views[1].dir as keyof typeof DIR_VEC] : [x0 + x1 < -28 ? 1 : -1, 0];
    const X = new THREE.Vector3(side[0], 0, -side[1]).multiplyScalar(f.type === 'A' ? -1 : 1);
    const along = Math.abs(X.x) > 0.5 ? x1 - x0 : y1 - y0, deep = Math.abs(X.x) > 0.5 ? y1 - y0 : x1 - x0;
    const w = { A: 11.84, B: 10.56, C: 10.72 }[f.type as FlatType], k = Math.min(1.09, along / w), mid = { A: 0.26, B: 0, C: -0.33 }[f.type as FlatType], kz = Math.min(1.04, deep / 7.1);
    const m = new THREE.Matrix4().makeBasis(X.clone().multiplyScalar(k), new THREE.Vector3(0, 1, 0), Z.clone().multiplyScalar(kz));
    m.setPosition(toV((x0 + x1) / 2, (y0 + y1) / 2).addScaledVector(X, -mid * k)); return m;      // walls of neighbouring homes meet, never overlap
  }
  private openFloor(block: BlockDef, floor: number) {
    const y = GH + (floor - 1) * FH + 0.32;
    if (this.opened?.block === block) { this.opened.group.position.y = y; this.opened.floor = floor; return; }
    this.closeFloor();
    const group = new THREE.Group(); group.position.y = y; this.root.add(group); this.opened = { block, floor, group };
    // the slab and the lift lobby
    const [x0, x1, y0, y1] = block.rect, [cx0, cx1, cy0, cy1] = block.core;
    const slabM = new THREE.MeshStandardMaterial({ map: tex('white', 3), color: 0xe9e2d6, roughness: 0.9 }), lob = new THREE.MeshStandardMaterial({ map: tex('paver', 2.4), color: 0xe8dcc9, roughness: 0.35 }), wal = new THREE.MeshStandardMaterial({ color: 0xe6ded1, roughness: 0.9 }), cap = new THREE.MeshStandardMaterial({ color: 0x3b2a20, roughness: 0.8 }), steel = new THREE.MeshStandardMaterial({ color: 0xb9a07a, roughness: 0.3, metalness: 1 });
    const box = (a: number, b: number, c: number, d: number, h0: number, h1: number, m: THREE.Material) => { const g = new THREE.Mesh(new THREE.BoxGeometry(Math.abs(b - a), h1 - h0, Math.abs(d - c)), m); g.position.copy(toV((a + b) / 2, (c + d) / 2, (h0 + h1) / 2)); g.castShadow = g.receiveShadow = true; group.add(g); return g; };
    box(x0 - 0.15, x1 + 0.15, y0 - 0.15, y1 + 0.15, -0.5, -0.14, slabM);
    const tall = cy1 - cy0 > cx1 - cx0; box(cx0 - 0.4, cx1 + 0.4, cy0 - 0.4, cy1 + 0.4, -0.14, 0.0, lob);
    const mx = (cx0 + cx1) / 2, my = (cy0 + cy1) / 2;
    for (const s of [-1, 1]) {      // two lift shafts and a stair, with brass doors
      const a = tall ? mx - 1.1 : mx + s * 3 - 1.1, c = tall ? my + s * 2.2 - 0.9 : my - 0.9;
      for (const [p, q, r, t] of [[a, a + 2.2, c, c + 0.12], [a, a + 2.2, c + 1.7, c + 1.82], [a, a + 0.12, c, c + 1.8], [a + 2.08, a + 2.2, c, c + 1.8]]) { box(p, q, r, t, 0, 2.86, wal); box(p, q, r, t, 2.86, 2.9, cap); }
      box(a + 0.6, a + 1.6, c + (tall ? (s > 0 ? -0.03 : 1.83) : -0.03), c + (tall ? (s > 0 ? 0 : 1.86) : 0), 0, 2.1, steel);
      box(a + 0.15, a + 2.05, c + 0.15, c + 1.67, 0, 0.05, cap);
    }
    const few = TIER === 0;
    this.flatBusy?.(true);
    const types = [...new Set(block.flats.map((f) => f.type as FlatType))];
    void Promise.allSettled(types.map((t) => loadFlat(t, this.light, 'tower'))).then((rs) => {      // one type that will not load never empties the whole floor
      const fs = rs.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : [])); this.flatBusy?.(false);
      if (this.opened?.group !== group) return;
      block.flats.forEach((f) => {
        const src = fs.find((x) => x.type === f.type); if (!src) return; const m = src.root.clone(true);
        m.traverse((o) => { if (/^C\d/.test(o.name)) o.visible = false; if (few && o.name === 'sheer') o.visible = false; });
        m.matrixAutoUpdate = false; m.matrix.copy(Campus.place(f)); m.userData.flat = f; group.add(m);
      });
      group.updateMatrixWorld(true);
      if (this.world.renderer.compileAsync) void this.world.renderer.compileAsync(group, this.world.camera, this.world.scene).then(() => this.world.shadows()); else this.world.shadows();
      this.world.shadows();
    }).catch(() => this.flatBusy?.(false));
  }
  /** fetch a flat ahead of time */
  async warm(t: FlatType) { try { await loadFlat(t, this.light, 'tower'); } catch { /* it will be asked for again when needed */ } }
  private closeFloor() { if (!this.opened) return; this.opened.group.removeFromParent(); this.opened = undefined; }
  /** daylight, sunbeam bounce and lamps for the open floor, from the clock */
  setLight(sunCol: THREE.Color, sunI: number, night: number) {
    const d = 1 - night;
    this.light.sky.value.setRGB(0.9, 0.96, 1.05).multiplyScalar(1.15 * d + 0.012);
    this.light.sun.value.copy(sunCol).multiplyScalar(0.24 * sunI * d);
    this.light.lamp.value.setRGB(1, 0.9, 0.78).multiplyScalar(0.22 + 0.80 * night);
    this.light.open.value.setRGB(0.66 * d + 0.02, 0.74 * d + 0.03, 0.86 * d + 0.06).multiplyScalar(1.35); this.light.lift.value = 1 - 0.7 * night;
    this.light.glow.value = 0.25 + 0.75 * night;
  }

  /** Coloured unit volumes for a tower floor */
  showFloorUnits(tower: string | null, floor: number | null, selected?: string, hoverId?: string) {
    this.world.touch();
    this.overlay.clear();
    this.unitPick = [];
    if (!tower || !floor) return;
    const y = GH + (floor - 1) * FH + 0.32;
    for (const u of UNITS.filter((x) => x.tower === tower && x.floor === floor)) {
      const [x0, x1, y0, y1] = u.flat.rect, sel = u.id === selected, hov = u.id === hoverId;
      const m = new THREE.Mesh(new THREE.BoxGeometry(x1 - x0, 3, y1 - y0), PICK); m.position.copy(toV((x0 + x1) / 2, (y0 + y1) / 2, y + 1.5)); m.userData.unit = u.id;
      this.overlay.add(m); this.unitPick.push(m);
      if (!sel && !hov) continue;
      const w = sel ? 0.06 : 0.04, mat = sel ? GOLD : WHITE;
      for (const [a, b, c, d] of [[x0, x1, y0, y0 + w], [x0, x1, y1 - w, y1], [x0, x0 + w, y0, y1], [x1 - w, x1, y0, y1]]) { const l = new THREE.Mesh(new THREE.BoxGeometry(b - a, 0.05, d - c), mat); l.position.copy(toV((a + b) / 2, (c + d) / 2, y + 2.95)); l.renderOrder = 6; this.overlay.add(l); }
    }
  }

  /** Colour every flat of every tower (demand heatmap); null clears it. */
  showHeat(colorOf: ((u: Unit) => number) | null) {
    this.heat.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { m.geometry.dispose(); (m.material as THREE.Material).dispose(); } });
    this.heat.clear();
    this.world.touch();
    if (!colorOf) return;
    for (const u of UNITS) {
      const [x0, x1, y0, y1] = u.flat.rect;
      const g = new THREE.BoxGeometry(x1 - x0 + 0.7, FH * 0.86, y1 - y0 + 0.7);
      const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: colorOf(u), transparent: true, opacity: u.status === 'sold' ? 0.22 : 0.74, depthWrite: false }));
      m.position.copy(toV((x0 + x1) / 2, (y0 + y1) / 2, GH + (u.floor - 1) * FH + FH / 2));
      m.renderOrder = 4;
      this.heat.add(m);
    }
  }

  setNight(n: number) {
    this.nightUniform.value = n;
    this.street?.setNight(n); this.garden?.setNight(n);
    this.root.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
      if (m && m.userData?.nightEmissive) {
        m.emissiveIntensity = 0.05 + m.userData.nightEmissive * n;
      }
    });
    this.lampLights.forEach((l) => (l.intensity = 34 * n));
  }

  /** Balcony camera pose for a unit + view index */
  balconyPose(u: Unit, viewIdx = 0) {
    const f: FlatDef = u.flat;
    const v = f.views[Math.min(viewIdx, f.views.length - 1)];
    const [x0, x1, y0, y1] = f.rect;
    const [dx, dy] = DIR_VEC[v.dir];
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    const hx = (x1 - x0) / 2, hy = (y1 - y0) / 2;
    let px = cx + dx * (hx + 0.3), py = cy + dy * (hy + 0.3);
    // exact balcony anchor exported from blender/towers.py
    const a = (BALCONIES as Record<string, { e: number; n: number; dir: string }[]>)[`${f.tower}-${f.no}`]?.find((q) => q.dir === v.dir);
    if (a) { px = a.e; py = a.n; }
    const eye = GH + (u.floor - 1) * FH + 1.55;
    const pos = toV(px, py, eye);
    const look = toV(px + dx * 50, py + dy * 50, eye - 9);
    return { pos, look, dir: v.dir, label: v.label };
  }

  /** Hours of direct sun reaching a balcony on a given date (ray-tested against towers + neighbours). */
  sunHours(u: Unit, viewIdx: number, date: Date, blockers: THREE.Object3D[]) {
    const p = this.balconyPose(u, viewIdx);
    const [dx, dy] = DIR_VEC[p.dir as keyof typeof DIR_VEC];
    const out = new THREE.Vector3(dx, 0, -dy);
    const origin = p.pos.clone().addScaledVector(out, 1.4).setY(p.pos.y - 0.4);
    const rc = new THREE.Raycaster();
    let hours = 0;
    for (let h = 5.5; h <= 19; h += 0.25) {
      const sp = sunPosition(istDate(h, date), SITE.geo.lat, SITE.geo.lng);
      if (sp.altitude <= 0.03) continue;
      const dir = new THREE.Vector3(Math.sin(sp.azimuth) * Math.cos(sp.altitude), Math.sin(sp.altitude), -Math.cos(sp.azimuth) * Math.cos(sp.altitude));
      if (dir.dot(out) <= 0.05) continue;
      rc.set(origin, dir);
      rc.far = 600;
      if (rc.intersectObjects(blockers, true).length === 0) hours += 0.25;
    }
    return hours;
  }
}
