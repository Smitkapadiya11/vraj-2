import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { Pics } from './tex';
import { Q, TIER } from '../quality';
import { ver } from '../ver';

/**
 * The furnished flats (types A, B and C), built and lit in Blender Cycles from the brochure plans (blender/signature).
 * Every surface keeps its own sharp scanned material; the light comes in three baked layers that the clock blends:
 *   sky  = daylight from the windows · sun = what the sunbeam throws back into the room · lamp = the flat's own lights
 * The sunbeam itself is live, with real shadows, so it crawls over the floor as the visitor moves the time.
 */
export type FlatType = 'A' | 'B' | 'C';
export type FlatRoom = { id: string; name: string; dim: string | null; kind: string; rect: [number, number, number, number] };
export type FlatData = { rooms: FlatRoom[]; spawn: number[]; spawnLook: number[]; balcony: number[]; balconyLook: number[]; colliders: [number, number, number, number][]; lamps: number[][] };
type Spec = { map?: string; normalMap?: string; roughnessMap?: string; normalScale?: number; tile?: number; color?: string; roughness?: number; metal?: number; emissive?: string; e?: number };
export interface Flat { type: FlatType; root: THREE.Group; ceil: THREE.Object3D[]; data: FlatData }
/** the three layers of light, shared by all flats of one place (the tower and the walk-in have their own clocks) */
export interface Light { sky: { value: THREE.Color }; sun: { value: THREE.Color }; lamp: { value: THREE.Color }; glow: { value: number }; lift: { value: number }; open: { value: THREE.Color } }
export const newLight = (): Light => ({ sky: { value: new THREE.Color(1, 1, 1) }, sun: { value: new THREE.Color(0, 0, 0) }, lamp: { value: new THREE.Color(0, 0, 0) }, glow: { value: 0 }, lift: { value: 1 }, open: { value: new THREE.Color(0, 0, 0) } });

const BASE = './flat';
const gltf = new GLTFLoader(); gltf.setMeshoptDecoder(MeshoptDecoder);
const pics = new Pics();
const json = <T,>(u: string) => fetch(ver(`${BASE}/${u}`)).then((r) => { if (!r.ok) throw new Error(u); return r.json() as Promise<T>; });
const tex = new Map<string, Promise<THREE.Texture>>();
const S = TIER < 2 ? 'm/' : '';
function picture(f: string) {
  let p = tex.get(f);
  if (!p) { p = pics.loadAsync(ver(`${BASE}/${f}`)).then((t) => { t.flipY = false; return t; }); p.catch(() => tex.delete(f)); tex.set(f, p); }
  return p;
}
let specs: Promise<Record<string, Spec>> | undefined;
const OWN: Record<string, Spec> = {      // the plant keeps the coordinates of its own scan
  potted_plant_01_leaves: { map: 'plant_leaves_c.webp', normalMap: 'plant_leaves_n.webp', roughness: 0.62, tile: 1 },
  potted_plant_01_pot: { map: 'plant_pot_c.webp', normalMap: 'plant_pot_n.webp', roughness: 0.8, tile: 1 },
};

function lit(m: THREE.MeshStandardMaterial, L: Light, sky: THREE.Texture, sun: THREE.Texture, lamp: THREE.Texture, k: number[], emissive: boolean, leaf: boolean) {
  m.lightMap = sky; m.lightMapIntensity = 1;
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, { tSun: { value: sun }, tLamp: { value: lamp }, uK: { value: new THREE.Vector3(...k) }, uSky: L.sky, uSunB: L.sun, uLamp: L.lamp, uGlow: L.glow, uOpen: L.open, uLift: L.lift });
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D tSun, tLamp; uniform vec3 uK, uSky, uSunB, uLamp, uOpen; uniform float uGlow, uLift;')
      .replace('#include <lights_fragment_begin>', '#include <lights_fragment_begin>\nirradiance = uOpen * (0.45 + 0.55 * inverseTransformDirection(normal, viewMatrix).y);')      // the baked light holds all of the sky already
      .replace('#include <lights_fragment_maps>', `
        #ifdef USE_LIGHTMAP
          float dz = (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) / 255.0;
          vec3 lS = texture2D(lightMap, vLightMapUv).rgb, lU = texture2D(tSun, vLightMapUv).rgb, lL = texture2D(tLamp, vLightMapUv).rgb;
          vec3 lT = max(lS * uK.x * uSky + lU * uK.y * uSunB + lL * uK.z * uLamp, 0.0);
          lT *= 1.0 + 1.5 * uLift / (1.0 + 5.0 * dot(lT, vec3(0.33)));                     // the eye opens up in the rooms away from the windows
          irradiance += PI * max(lT + dz * 0.5, 0.0);
          float seen = clamp(dot(lS * uK.x * uSky + lU * uK.y * uSunB + lL * uK.z * uLamp, vec3(0.55)), 0.0, 1.0);
        #endif
        #if defined( USE_ENVMAP ) && defined( STANDARD )
          radiance += getIBLRadiance( geometryViewDir, geometryNormal, material.roughness );
          #ifdef USE_LIGHTMAP
            radiance *= mix(mix(0.25, 1.0, smoothstep(0.0, 0.35, seen)), 1.0, metalnessFactor * 0.8);                       // corners that get no light reflect none either
          #endif
        #endif`)
      .replace('#include <emissivemap_fragment>', emissive ? '#include <emissivemap_fragment>\ntotalEmissiveRadiance *= uGlow;' : leaf ? `#include <emissivemap_fragment>
        #if NUM_DIR_LIGHTS > 0
          totalEmissiveRadiance += diffuseColor.rgb * vec3(0.9, 1.0, 0.4) * uSunB * 0.05;
        #endif` : '#include <emissivemap_fragment>');
  };
  m.customProgramCacheKey = () => `flat${emissive ? 'e' : ''}${leaf ? 'l' : ''}`;
}

const cache = new Map<string, Promise<Flat>>();
/** a flat of this type, lit by `L`; geometry and pictures are shared between all copies */
export function loadFlat(type: FlatType, L: Light, tag: string, onProgress?: (p: number) => void): Promise<Flat> {
  const key = type + tag; const hit = cache.get(key); if (hit) return hit;
  const job = (async () => {
    specs ??= json<Record<string, Spec>>('materials.json');
    const [mats, data, lm, g] = await Promise.all([specs, json<FlatData>(`${type}/rooms.json`), json<Record<string, number[]>>(`${type}/lm.json`), shape(type, (p) => onProgress?.(p * 0.35))]);
    const names = new Set<string>(); g.traverse((o) => { const m = (o as THREE.Mesh).material as THREE.Material | undefined; if (m) names.add(clean(m.name)); });
    const files = new Set<string>(); for (const n of names) { const s = OWN[n] ?? mats[n]; if (s) for (const f of [s.map, Q.relief ? s.normalMap : undefined, Q.relief ? s.roughnessMap : undefined]) if (f) files.add(`tex/${S}${f}`); }
    for (const n of Object.keys(lm)) for (const k of ['sky', 'sun', 'lamp']) files.add(`${type}/${S}${n}_${k}.webp`);
    let done = 0; const got = new Map<string, THREE.Texture>();
    await Promise.all([...files].map(async (f) => { got.set(f, await picture(f)); onProgress?.(0.35 + 0.65 * (++done / files.size)); }));
    const made = new Map<string, THREE.Texture>();
    const use = (f: string | undefined, tile: number, colour: boolean) => {
      if (!f) return null; const k = `${f}|${tile}`; let t = made.get(k);
      if (!t) { const s = got.get(`tex/${S}${f}`); if (!s) return null; t = s.clone(); t.colorSpace = colour ? THREE.SRGBColorSpace : THREE.NoColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(1 / tile, 1 / tile); t.anisotropy = Q.aniso; t.needsUpdate = true; made.set(k, t); }
      return t;
    };
    const light = (n: string, k: string) => { const id = `lm${n}${k}`; let t = made.get(id); if (!t) { t = got.get(`${type}/${S}${n}_${k}.webp`)!.clone(); t.colorSpace = THREE.SRGBColorSpace; t.channel = 1; t.needsUpdate = true; made.set(id, t); } return t; };
    const mc = new Map<string, THREE.Material>();
    const make = (name: string, sheet: string) => {
      const id = `${name}|${sheet}`; let m = mc.get(id) as THREE.MeshStandardMaterial | undefined; if (m) return m;
      const s = OWN[name] ?? mats[name] ?? { color: '#d8d0c4', roughness: 0.8 }, tile = s.tile ?? 1, leaf = name.includes('leaves');
      m = new THREE.MeshStandardMaterial({ color: s.map ? 0xffffff : new THREE.Color(s.color ?? '#ccc'), map: use(s.map, tile, true), normalMap: Q.relief ? use(s.normalMap, tile, false) : null, roughnessMap: Q.relief ? use(s.roughnessMap, tile, false) : null, roughness: s.roughness ?? 0.7, metalness: s.metal ?? 0,
        emissive: s.emissive ? new THREE.Color(s.emissive) : new THREE.Color(0), emissiveIntensity: s.emissive ? (name === 'shade' ? 1.5 : 3.2) : 0, side: ['drape', 'linen', 'cotton', 'sage', 'clay', 'mirror', 'art1'].includes(name) || leaf ? THREE.DoubleSide : THREE.FrontSide });
      if (s.normalMap) m.normalScale.setScalar(s.normalScale ?? 1);
      if (leaf) { m.alphaTest = 0.45; m.shadowSide = THREE.DoubleSide; }
      if (name === 'mirror') { m.metalness = 1; m.roughness = 0.02; m.color.set(0xf4f6f6); }
      if (name === 'blackglass') m.envMapIntensity = 1.5;
      const k = lm[sheet]; if (k) lit(m, L, light(sheet, 'sky'), light(sheet, 'sun'), light(sheet, 'lamp'), k, !!s.emissive, leaf);
      m.name = name; mc.set(id, m); return m;
    };
    const root = g.clone(true), ceil: THREE.Object3D[] = [];
    root.traverse((o) => {
      const mesh = o as THREE.Mesh; if (!mesh.isMesh) return;
      let p: THREE.Object3D | null = mesh, sheet = ''; while (p && !sheet) { if (/^([LC]\d+|glass|sheer)$/.test(p.name)) sheet = p.name; p = p.parent; }
      const n = clean((mesh.material as THREE.Material).name);
      if (sheet === 'glass' || n === 'glass') { mesh.material = GLASS; mesh.renderOrder = 4; mesh.castShadow = false; }
      else if (sheet === 'sheer' || n === 'sheer') { mesh.material = sheer(L); mesh.renderOrder = 3; mesh.castShadow = false; }
      else { mesh.material = make(n, sheet); mesh.castShadow = !(mesh.material as THREE.MeshStandardMaterial).emissiveIntensity; mesh.receiveShadow = true; }
      if (sheet[0] === 'C') ceil.push(mesh);
    });
    return { type, root, ceil, data };
  })();
  job.catch(() => cache.delete(key)); cache.set(key, job); return job;
}
const clean = (n: string) => (n || '').replace(/\.\d+$/, '');
const shapes = new Map<FlatType, Promise<THREE.Group>>();
function shape(t: FlatType, p: (v: number) => void) { let s = shapes.get(t); if (!s) { s = gltf.loadAsync(ver(`${BASE}/${t}/flat.glb`), (e) => e.total && p(e.loaded / e.total)).then((g) => g.scene); s.catch(() => shapes.delete(t)); shapes.set(t, s); } return s; }
const GLASS = new THREE.MeshPhysicalMaterial({ color: 0xf2f7f7, roughness: 0.03, metalness: 0, transparent: true, opacity: 0.07, depthWrite: false, side: THREE.DoubleSide, envMapIntensity: 0.42 });
/** curtains of voile: the daylight behind them makes them glow */
function sheer(L: Light) {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, uniforms: { uSky: L.sky, uSunB: L.sun, uLamp: L.lamp, uOpen: L.open },
    vertexShader: 'varying vec3 vN, vV, vP; void main() { vN = normalMatrix * normal; vP = position; vec4 p = modelViewMatrix * vec4(position, 1.0); vV = -p.xyz; gl_Position = projectionMatrix * p; }',
    fragmentShader: `uniform vec3 uSky, uSunB, uLamp, uOpen; varying vec3 vN, vV, vP;
      void main() {
        float f = abs(dot(normalize(vN), normalize(vV)));                      // folds seen edge-on are denser
        float weave = 0.94 + 0.06 * sin(vP.y * 900.0) * sin((vP.x + vP.z) * 900.0);
        vec3 c = vec3(0.98, 0.95, 0.90) * (uSky * 0.36 + uSunB * 0.10 + uLamp * 0.16 + uOpen * 0.4) * mix(0.72, 1.0, f) * weave;
        c /= 1.0 + 0.55 * max(0.0, dot(c, vec3(0.3333)) - 0.7);                    // bright, never a white sheet
        gl_FragColor = vec4(c, mix(0.80, 0.30, f) * smoothstep(0.25, 1.15, length(vV)));      // they part as you step through
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
}
