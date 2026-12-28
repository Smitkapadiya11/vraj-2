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
interface FloorStack { block: BlockDef; meshes: THREE.InstancedMesh[]; roof: THREE.Object3D; ghost: THREE.Mesh; caps?: THREE.Mesh[] }

export class Campus {
  root = new THREE.Group();
  stacks: FloorStack[] = [];
  towerPick: THREE.Mesh[] = [];
  unitPick: THREE.Mesh[] = [];
  overlay = new THREE.Group();
  heat = new THREE.Group();     // Sales OS demand heatmap (one translucent volume per flat)
  nightUniform = { value: 0 };
  /** the colour of the sky just above the land, mirrored in the windows */
  horizon = { value: new THREE.Color(0.62, 0.72, 0.82) };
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
      m.color.set(0x1c242b); m.metalness = 0.25; m.roughness = 0.04; m.envMapIntensity = 2.4;
      this.glassMat = m;
    }
    if (n === 'carglass') { m.metalness = 0.6; m.roughness = 0.05; m.envMapIntensity = 1.6; }
    if (n === 'railglass') {
      m.color.set(0xc9d6d8); m.transparent = true; m.opacity = 0.26; m.depthWrite = false;
      m.metalness = 0.15; m.roughness = 0.04; m.envMapIntensity = 2.0;
    }
    if (n === 'solar') {
      m.metalness = 0.3; m.roughness = 0.2; m.envMapIntensity = 1.5;
      // framed panels, 1.1 x 2.2 m, with their cells
      m.onBeforeCompile = (q) => {
        q.vertexShader = q.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vSp;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvSp = (modelMatrix * vec4(position, 1.0)).xz;');
        q.fragmentShader = q.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec2 vSp;').replace('#include <color_fragment>', `#include <color_fragment>
          vec2 pn = vSp / vec2(1.12, 2.24), pf = abs(fract(pn) - 0.5), pw = fwidth(pn);
          float fr = max(smoothstep(0.468 - pw.x, 0.468 + pw.x, pf.x), smoothstep(0.484 - pw.y, 0.484 + pw.y, pf.y));
          vec2 cl = abs(fract(pn * vec2(6.0, 12.0)) - 0.5), cw = fwidth(pn * vec2(6.0, 12.0)); float ce = max(smoothstep(0.45 - cw.x, 0.45 + cw.x, cl.x), smoothstep(0.45 - cw.y, 0.45 + cw.y, cl.y)) * (1.0 - smoothstep(0.2, 0.7, max(cw.x, cw.y)));
          diffuseColor.rgb = mix(vec3(0.012, 0.03, 0.085), vec3(0.06, 0.1, 0.19), ce * 0.7);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.55, 0.58, 0.62), fr * (1.0 - smoothstep(0.35, 1.2, max(pw.x, pw.y)) * 0.75));`);
      };
      m.customProgramCacheKey = () => 'vp-solar';
    }
    if (n === 'water') { m.metalness = 0.6; m.roughness = 0.03; m.color.set(0x2a6a80); }
    if (n === 'gold') { m.emissiveIntensity = 0; m.userData.nightEmissive = 1.4; }
    if (n === 'lobbyglow' || n === 'lamphead' || n === 'headlight' || n === 'taillight') {
      m.userData.nightEmissive = n === 'lobbyglow' ? 2.2 : n === 'lamphead' ? 4 : 1.5;
      m.emissiveIntensity = 0.05;
    }
    if (n.startsWith('leaf') || n === 'frond' || n.startsWith('canopy') || n.startsWith('hedge') || n === 'lawn' || n === 'lawn2') {
      m.roughness = 0.9; m.envMapIntensity = 0.6;
    }
  }

  private glassShader(m: THREE.MeshStandardMaterial) {
    const night = this.nightUniform;
    m.userData.winShader = true;
    m.onBeforeCompile = (sh) => {
      sh.uniforms.uNight = night; sh.uniforms.uHorizon = this.horizon;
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
          varying vec3 vWinP; varying vec3 vWinN; uniform float uNight; uniform vec3 uHorizon;
          float winHash(vec3 p) { return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453); }`)
        .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
          // one random value per window bay and floor: some homes are lit, some dark, like a real evening
          float along = abs(vWinN.x) > 0.5 ? vWinP.z : vWinP.x;
          vec3 bay = vec3(floor(along / 2.6), floor((vWinP.y - ${GH.toFixed(2)}) / ${FH.toFixed(2)}), floor(dot(vWinP.xz, vec2(abs(vWinN.x), abs(vWinN.z))) / 9.0));
          float vWin = winHash(bay);
          float lit = step(0.5, vWin);
          vec3 warm = mix(vec3(1.0, 0.72, 0.42), vec3(1.0, 0.86, 0.66), fract(vWin * 13.7));
          // daytime: a hint of curtains / interiors behind some panes so the glass isn't a flat black void
          vec3 gV = normalize(vWinP - cameraPosition);
          // look into the room: a box behind each window bay (walls, ceiling, floor), found by following the line of sight
          vec3 rN = abs(vWinN.x) > 0.5 ? vec3(sign(vWinN.x), 0.0, 0.0) : vec3(0.0, 0.0, sign(vWinN.z));
          float rD = max(1e-3, -dot(gV, rN)), rS = abs(vWinN.x) > 0.5 ? gV.z : gV.x;
          vec2 rP = vec2(fract(along / 2.6) * 2.6, fract((vWinP.y - ${GH.toFixed(2)}) / ${FH.toFixed(2)}) * ${FH.toFixed(2)});
          float rTx = rS > 0.0 ? (2.6 - rP.x) / max(rS, 1e-3) : rP.x / max(-rS, 1e-3);
          float rTy = gV.y > 0.0 ? (${FH.toFixed(2)} - rP.y) / max(gV.y, 1e-3) : rP.y / max(-gV.y, 1e-3);
          float rT = min(min(rTx, rTy), 3.8 / rD), rIn = rT * rD;
          vec3 wallC = mix(vec3(0.62, 0.57, 0.5), vec3(0.5, 0.53, 0.55), fract(vWin * 19.7));
          vec3 roomC = rT == rTy ? (gV.y > 0.0 ? vec3(0.7) : vec3(0.36, 0.31, 0.26)) : wallC * (rT == rTx ? 0.8 : 1.0);
          roomC *= 0.2 * exp(-rIn * 0.42);
          // curtains drawn part of the way in many homes
          float cw = 0.16 + 0.34 * fract(vWin * 7.9), cx = min(rP.x, 2.6 - rP.x) / 1.3, cur = step(0.38, fract(vWin * 3.7)) * step(cx, cw);
          vec3 drape = mix(vec3(0.44, 0.4, 0.35), vec3(0.8, 0.77, 0.71), fract(vWin * 29.1)) * (0.72 + 0.28 * sin(rP.x * 46.0));
          float dayK = (1.0 - uNight) * (0.55 + 0.45 * clamp(rD, 0.0, 1.0));
          totalEmissiveRadiance += mix(roomC, drape * 0.24, cur) * dayK;
          // evening: the lamp hangs in the room, so the back wall and ceiling glow, corners fall away and drawn curtains shine softly
          vec3 rH = vec3(rP + vec2(rS, gV.y) * rT, rIn); float lampD = length((rH - vec3(1.3, 2.35, 1.9)) * vec3(0.8, 1.0, 0.8));
          vec3 glow = (rT == rTy && gV.y > 0.0 ? vec3(0.95) : wallC * 1.35) * (0.22 + 1.25 / (1.0 + 1.5 * lampD * lampD));
          float tv = step(0.93, fract(vWin * 61.3));                      // here and there a television
          totalEmissiveRadiance += mix(mix(glow, drape * 0.5, cur) * warm, glow * vec3(0.35, 0.55, 1.0), tv) * lit * uNight * (0.5 + 0.8 * fract(vWin * 5.3));
          // each pane hangs a hair out of true, so the sky breaks up differently in every window
          vec3 gN = normalize(vWinN + (vec3(fract(vWin * 17.3), fract(vWin * 41.9), fract(vWin * 71.1)) - 0.5) * 0.07);
          vec3 gR = reflect(gV, gN);
          float gF = 0.13 + 0.87 * pow(1.0 - clamp(abs(dot(gV, gN)), 0.0, 1.0), 4.0);
          vec3 gS = mix(uHorizon, vec3(0.2, 0.4, 0.7), smoothstep(0.0, 0.5, gR.y));
          float gC = sin(gR.x * 7.0 + gR.z * 3.0) * sin(gR.z * 9.0 - gR.y * 11.0) * 0.5 + 0.5; gS = mix(gS, vec3(0.93, 0.92, 0.9), smoothstep(0.62, 0.95, gC) * 0.5);      // thin cloud in the panes
          float ridge = 0.07 + 0.05 * sin(gR.x * 21.0) + 0.04 * sin(gR.z * 37.0 + gR.x * 9.0);          // the skyline opposite
          gS = mix(vec3(0.16, 0.165, 0.15), gS, smoothstep(ridge - 0.012, ridge + 0.012, gR.y));
          totalEmissiveRadiance += gS * gF * (1.0 - uNight) * 0.85;`);
    };
    m.customProgramCacheKey = () => 'vp-glass';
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
      // ghost volume shown above a sliced floor
      const [x0, x1, y0, y1] = block.rect;
      const ghost = new THREE.Mesh(
        new THREE.BoxGeometry(x1 - x0 + 0.3, 1, y1 - y0 + 0.3),
        new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.07, depthWrite: false }),
      );
      ghost.position.copy(toV((x0 + x1) / 2, (y0 + y1) / 2));
      const edges = new THREE.LineSegments(new THREE.EdgesGeometry(ghost.geometry), new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.35 }));
      ghost.add(edges);
      ghost.visible = false;
      this.root.add(ghost);
      this.stacks.push({ block, meshes, roof, ghost, caps });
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
      l.position.copy(toV(e, n, 4));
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

  /** Slice: show floors 1..floor for the block containing `tower`; null = show all. */
  slice(tower: string | null, floor: number | null) {
    this.settle();
    this.world.shadows();
    for (const s of this.stacks) {
      const active = tower != null && s.block.towers.includes(tower) && floor != null;
      const n = active ? floor! : NF;
      for (const im of s.meshes) {
        const pf = im.userData.planterFloors as number[] | undefined;
        im.count = pf ? pf.filter((f) => f <= n - (active ? 1 : 0)).length : n;
      }
      s.roof.visible = !active;
      s.caps?.forEach((c) => (c.visible = !active));
      s.ghost.visible = active;
      if (active) {
        const top = GH + n * FH, full = GH + NF * FH + 1.5;
        s.ghost.scale.y = full - top;
        s.ghost.position.y = top + (full - top) / 2;
      }
    }
  }

  /** Coloured unit volumes for a tower floor */
  showFloorUnits(tower: string | null, floor: number | null, selected?: string, hoverId?: string) {
    this.world.touch();
    this.overlay.clear();
    this.unitPick = [];
    if (!tower || !floor) return;
    for (const u of UNITS.filter((x) => x.tower === tower && x.floor === floor)) {
      const [x0, x1, y0, y1] = u.flat.rect;
      const sel = u.id === selected, hov = u.id === hoverId;
      // translucent plate on the exposed (sliced) floor top + a light volume rising from it
      const g = new THREE.BoxGeometry(x1 - x0 - 0.2, 0.22, y1 - y0 - 0.2);
      const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({
        color: STATUS_COLOR[u.status], transparent: true, opacity: sel ? 0.92 : hov ? 0.8 : 0.58, depthWrite: false,
      }));
      const top = GH + floor * FH;
      m.position.copy(toV((x0 + x1) / 2, (y0 + y1) / 2, top + 0.14));
      m.renderOrder = 5;
      m.userData.unit = u.id;
      const e = new THREE.LineSegments(new THREE.EdgesGeometry(g), new THREE.LineBasicMaterial({ color: sel || hov ? 0xffffff : STATUS_COLOR[u.status], transparent: true, opacity: sel ? 1 : 0.9, depthTest: false }));
      e.renderOrder = 6;
      m.add(e);
      if (sel || hov) {
        const vg = new THREE.BoxGeometry(x1 - x0 + 0.4, FH, y1 - y0 + 0.4);
        const v = new THREE.Mesh(vg, new THREE.MeshBasicMaterial({ color: STATUS_COLOR[u.status], transparent: true, opacity: sel ? 0.3 : 0.16, depthWrite: false }));
        v.position.y = FH / 2;
        const ve = new THREE.LineSegments(new THREE.EdgesGeometry(vg), new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9 }));
        v.add(ve);
        m.add(v);
      }
      this.overlay.add(m);
      this.unitPick.push(m);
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
    const fog = this.world.scene.fog as THREE.FogExp2 | null; if (fog) this.horizon.value.copy(fog.color).multiplyScalar(0.85);
    this.street?.setNight(n); this.garden?.setNight(n);
    this.root.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
      if (m && m.userData?.nightEmissive) {
        m.emissiveIntensity = 0.05 + m.userData.nightEmissive * n;
      }
    });
    this.lampLights.forEach((l) => (l.intensity = 60 * n));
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
