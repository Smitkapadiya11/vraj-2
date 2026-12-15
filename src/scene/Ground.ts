import * as THREE from 'three';
import { SITE } from '../data/project';

/**
 * Ground around the real site (21.2318 N, 72.9133 E), local metres (x = East, z = South).
 *
 * Default: a vector-rendered presentation map baked by scripts/build_map.py from OpenStreetMap
 * (© OpenStreetMap contributors) + a land-cover grid classified from satellite imagery —
 * near tile 1.2 km (0.29 m/px desktop, 0.59 m/px mobile), far tile 4.1 km with a haze fade,
 * on a haze-coloured base disk that the fog swallows.
 * Optional: live Esri World Imagery satellite tiles (loaded only when the user switches to them).
 */
const R = 6378137;
const TILE_URL = (z: number, x: number, y: number) =>
  `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`;
const HAZE = '#8f8873';

function lng2tile(lng: number, z: number) { return ((lng + 180) / 360) * 2 ** z; }
function lat2tile(lat: number, z: number) {
  const r = (lat * Math.PI) / 180;
  return ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** z;
}
function tile2lng(x: number, z: number) { return (x / 2 ** z) * 360 - 180; }
function tile2lat(y: number, z: number) {
  const n = Math.PI - (2 * Math.PI * y) / 2 ** z;
  return (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
}

export type GroundMode = 'map' | 'sat';

export class Ground {
  /** 0 = the land runs to the horizon; 1 = only an island of it remains, floating on the city map */
  private isle = { value: 0 };
  private base!: THREE.Mesh; private nearMesh!: THREE.Mesh; private farMesh!: THREE.Mesh;
  group = new THREE.Group();
  mode: GroundMode = 'map';
  loaded = 0;
  failed = 0;
  private map = new THREE.Group();
  private sat?: THREE.Group;
  private loader = new THREE.TextureLoader();

  constructor(private anisotropy: number, private mobile: boolean, private onReady?: () => void) {
    this.loader.setCrossOrigin('anonymous');
    const base = new THREE.Mesh(
      new THREE.CircleGeometry(9000, 64).rotateX(-Math.PI / 2),
      new THREE.MeshStandardMaterial({ color: HAZE, roughness: 1, metalness: 0 }),
    );
    base.position.y = -0.7;
    base.receiveShadow = true;
    this.group.add(base, this.map); this.base = base;
    this.farMesh = this.tile(`./map/far_2k.webp?v=${__BUILD__}`, 4096, -0.45, false);
    this.nearMesh = this.tile(`./map/${mobile ? 'near_2k' : 'near_4k'}.webp?v=${__BUILD__}`, 1200, -0.15, true);
  }

  private grainTex?: THREE.Texture;
  private grain(done: () => void) {
    if (!this.grainTex) { const t = this.loader.load(`./tex/lawn.jpg?v=${__BUILD__}`, done); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = this.anisotropy; this.grainTex = t; }
    return this.grainTex;
  }
  private tile(url: string, size: number, y: number, shadows: boolean) {
    const mat = new THREE.MeshStandardMaterial({ color: HAZE, roughness: 1, metalness: 0 });
    // the neighbourhood is the stage, not the star: calm its colours so the towers carry the picture,
    // and break up the flat map fills with a little ground texture
    const grain = { value: this.grain(() => this.onReady?.()) };
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.uGrain = grain; sh.uniforms.uIsle = this.isle;
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vG;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvG = position.xz;');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
        varying vec2 vG; uniform sampler2D uGrain; uniform float uIsle;
        float gh(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float gn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(gh(i), gh(i + vec2(1, 0)), f.x), mix(gh(i + vec2(0, 1)), gh(i + vec2(1, 1)), f.x), f.y); }`)
        .replace('#include <map_fragment>', `#include <map_fragment>
        float near = 1.0 - smoothstep(80.0, 500.0, length(vViewPosition));
        float mott = 0.5 * gn(vG * 0.045) + 0.3 * gn(vG * 0.21) + 0.2 * mix(0.5, gn(vG * 1.3), near);
        vec3 g0 = diffuseColor.rgb;
        float lum = dot(g0, vec3(0.3, 0.59, 0.11));
        float road = 1.0 - smoothstep(0.015, 0.05, abs(g0.r - g0.g) + abs(g0.g - g0.b));
        float green = smoothstep(0.0, 0.03, g0.g - g0.r);
        g0 = mix(g0, vec3(lum) * vec3(1.06, 1.0, 0.9), mix(0.22, 0.36, green));
        // scanned turf gives both grass and earth a real grain; two scales so it never looks tiled
        float gr = texture2D(uGrain, vG * 0.21).g * 0.6 + texture2D(uGrain, vG.yx * 0.037 + 0.3).g * 0.4;
        float grn = clamp(0.5 + (gr - 0.36) * 2.6, 0.25, 1.6);
        vec3 tint = mix(vec3(1.0), mix(vec3(1.16, 1.02, 0.78), vec3(0.86, 1.0, 0.9), mott), green * 0.6);
        g0 *= mix(1.0, grn, (1.0 - road) * mix(0.35, 0.8, near));
        diffuseColor.rgb = g0 * tint * mix(0.7 + 0.6 * mott, 1.0, road);
        diffuseColor.a *= mix(1.0, 1.0 - smoothstep(430.0, 596.0, length(vG)), uIsle);`);
    };
    mat.customProgramCacheKey = () => 'vp-ground';
    const m = new THREE.Mesh(new THREE.PlaneGeometry(size, size).rotateX(-Math.PI / 2), mat);
    m.position.y = y;
    m.receiveShadow = shadows;
    this.map.add(m);
    this.loader.load(url, (tex) => {
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = this.anisotropy;
      mat.map = tex; mat.color.set(0xffffff); mat.needsUpdate = true;
      this.loaded++; this.onReady?.();
    }, undefined, () => { this.failed++; });
    return m;
  }

  /** k 0…1 */
  island(k: number) {
    this.isle.value = k;
    const on = k > 0.001, m = this.nearMesh.material as THREE.MeshStandardMaterial;
    if (m.transparent !== on) { m.transparent = on; m.needsUpdate = true; }
    this.base.visible = this.farMesh.visible = !on;
  }

  setMode(mode: GroundMode) {
    this.mode = mode;
    if (mode === 'sat' && !this.sat) {
      this.sat = new THREE.Group();
      this.ring(15, this.mobile ? 2 : 3, -0.12);
      this.ring(18, this.mobile ? 3 : 4, -0.1);
      this.group.add(this.sat);
    }
    this.map.visible = mode === 'map';
    if (this.sat) this.sat.visible = mode === 'sat';
  }

  private ring(z: number, rad: number, y: number) {
    const lat = SITE.geo.originLat, lng = SITE.geo.originLng;
    const cx = Math.floor(lng2tile(lng, z)), cy = Math.floor(lat2tile(lat, z));
    const cosLat = Math.cos((lat * Math.PI) / 180);
    const toLocal = (la: number, lo: number) => ({
      x: ((lo - lng) * Math.PI / 180) * R * cosLat,
      z: -((la - lat) * Math.PI / 180) * R,
    });
    for (let dx = -rad; dx <= rad; dx++) {
      for (let dy = -rad; dy <= rad; dy++) {
        const tx = cx + dx, ty = cy + dy;
        const a = toLocal(tile2lat(ty, z), tile2lng(tx, z));
        const b = toLocal(tile2lat(ty + 1, z), tile2lng(tx + 1, z));
        const w = b.x - a.x, h = b.z - a.z;
        const mat = new THREE.MeshStandardMaterial({ color: 0x9a9480, roughness: 1, metalness: 0 });
        const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h).rotateX(-Math.PI / 2), mat);
        m.position.set(a.x + w / 2, y - (z === 15 ? 0.02 : 0), a.z + h / 2);
        m.receiveShadow = true;
        this.sat!.add(m);
        this.loader.load(TILE_URL(z, tx, ty), (tex) => {
          tex.colorSpace = THREE.SRGBColorSpace;
          tex.anisotropy = this.anisotropy;
          mat.map = tex; mat.color.set(0xffffff); mat.needsUpdate = true;
        }, undefined, () => { this.failed++; });
      }
    }
  }
}
