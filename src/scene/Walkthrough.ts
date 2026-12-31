import * as THREE from 'three';
import type { World } from './World';
import { IS_MOBILE } from './World';
import { release } from './tex';
import { loadFlat, newLight, type Flat, type FlatType } from './FlatModel';
import { Campus, toV } from './Campus';
import { SITE } from '../data/project';
import type { Unit } from '../data/units';
import { Q, TIER } from '../quality';
import { icon } from '../ui/icons';

/**
 * Walk through the very flat that was picked in the tower: type A, B or C, on its own floor, facing its own way.
 *  · scanned materials; daylight, sun bounce and lamps baked in Blender Cycles and blended by the clock (FlatModel.ts)
 *  · a live sunbeam with real shadows, contact shadows, floor reflections, and the real 3D neighbourhood outside the windows
 *  · drag to look, click or tap the floor to walk, WASD, a thumb-stick on phones; path-finding, so nobody gets stuck
 * Blender is z-up metres; three is y-up with three.z = -blender.y.
 */
type Box = [number, number, number, number];          // three-space x0, x1, z0, z1
type Room = { id: string; name: string; dim?: string; rect: [number, number, number, number] };
type RoomsJson = { rooms: Room[]; spawn: number[]; spawnLook: number[]; balcony: number[]; balconyLook: number[]; colliders: [number, number, number, number][] };

export type WalkText = 'clickLook' | 'rooms' | 'balcony' | 'entrance' | 'exit' | 'enquire' | 'photo' | 'loading' | 'hintDesk' | 'hintTouch' | 'title' | 'loadFail' | 'retry' | 'realNote' | 'back3d';
export type WalkHooks = {
  label: (name: string) => string;
  onExit: () => void;
  unitName: (u: Unit) => string;
  onPhotos: () => void;
  enquireHref: () => string;
  t: (k: WalkText) => string;
};

const EYE = 1.56;
const R = 0.16;               // body radius (m): furnished 2 BHK homes are snug
const CELL = 0.05;             // nav-grid cell (m)
const WALK = 1.35, RUN = 2.5; // m/s

/** rooms where the best place to stand was chosen by eye: x, y, looking at x, y, tilt (plan metres) */
const VIEWS: Record<string, [number, number, number, number, number]> = {
  'A/bed2': [-3.2, -1.2, -0.9, -1.75, -0.1], 'A/ctoilet': [-1.1, 1.7, -1.14, 3.3, -0.36], 'C/ctoilet': [1.25, 2.2, 0.72, 2.9, -0.46],
  'A/balcony': [-4.95, -2.5, -5.4, -6, -0.14], 'C/balcony': [4.3, -2.65, 4.45, -6, -0.12],
};

export class Walkthrough {
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(60, innerWidth / innerHeight, 0.03, 2000);
  active = false;
  ready = false;
  room?: Room;
  hooks?: WalkHooks;
  private boxes: Box[] = [];
  private rooms: Room[] = [];
  private data?: RoomsJson;
  private pos = new THREE.Vector3();
  private vel = new THREE.Vector2();
  private yaw = 0; private pitch = 0;
  private yawT = 0; private pitchT = 0;
  private keys = new Set<string>();
  private joy = new THREE.Vector2();
  /** guided walks (a tapped room or spot on the floor) go a little brisker than walking by hand */
  pace = 1.3;
  private tilt = -0.04;
  private bob = 0;
  private path: THREE.Vector2[] = [];
  private pathFace?: number;
  private gx0 = 0; private gz0 = 0; private gw = 0; private gh = 0;
  private blocked?: Uint8Array; private clear?: Float32Array; private reach?: Uint8Array;
  private reflRT?: THREE.WebGLRenderTarget;
  private dpr = 1; private dprMax = 1; private fpsT = 0; private fpsN = 0;
  private ui?: HTMLElement;
  private mini?: HTMLCanvasElement;
  private disposers: (() => void)[] = [];
  private rcaster = new THREE.Raycaster();
  private floorPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private forced = false;
  private locked = false;
  private unit?: Unit; private type: FlatType = 'A';
  private flats = new Map<FlatType, Flat>(); private flat?: Flat;
  private light = newLight();
  private sun = new THREE.DirectionalLight(0xffffff, 0);
  private toLocal = new THREE.Quaternion(); private eyeOut = new THREE.Vector3();
  private outRT?: THREE.WebGLCubeRenderTarget; private envRT?: THREE.WebGLRenderTarget; private refl?: THREE.Mesh;
  private relight?: number; private lastHour = -1;
  private spots: { el: HTMLElement; room: Room; at?: THREE.Vector3 }[] = []; private spotI = 0; private spotT = 0;

  constructor(private world: World) {
    world.onTick((dt) => { if (this.active && this.ready) this.tick(Math.min(dt, 0.05)); });
    world.onSunChange.push(() => { if (this.active && this.flat) this.clock(); });
    const sm = [1024, 2048, 4096][TIER], sc = this.sun.shadow.camera; this.sun.castShadow = true; this.sun.shadow.mapSize.set(sm, sm);
    sc.left = sc.bottom = -8.5; sc.right = sc.top = 8.5; sc.near = 14; sc.far = 38; this.sun.shadow.bias = -0.00004; this.sun.shadow.normalBias = 0.016; this.sun.shadow.radius = 2.5;
    this.scene.add(this.sun, this.sun.target);
  }

  // ================================================================ loading
  private load(onProgress?: (p: number) => void) {
    const t = this.type;
    return loadFlat(t, this.light, 'walk', onProgress).then((f) => {
      if (this.type !== t) return;
      if (this.flat && this.flat !== f) this.scene.remove(this.flat.root);
      this.flat = f; this.flats.set(t, f); this.scene.add(f.root); f.root.updateMatrixWorld(true);
      this.data = f.data as RoomsJson; this.rooms = f.data.rooms as Room[]; this.reachCache.clear();
      this.boxes = f.data.colliders.map(([x0, x1, y0, y1]) => [x0, x1, -y1, -y0] as Box);
      this.buildNav();
      if (TIER === 2) this.addReflection();
      this.stand();
      this.clock(true);
      onProgress?.(1);
    });
  }

  /** where this flat hangs in the real tower: the view outside and the sun follow from it */
  private stand() {
    const u = this.unit!, m = Campus.place(u.flat), Z = new THREE.Vector3().setFromMatrixColumn(m, 2).setY(0).normalize(), X = new THREE.Vector3(0, 1, 0).cross(Z), c = new THREE.Vector3().setFromMatrixPosition(m);
    const q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(X, new THREE.Vector3(0, 1, 0), Z));
    this.toLocal.copy(q).invert();
    this.eyeOut.copy(c).addScaledVector(Z, 6.2).setY(SITE.groundH + (u.floor - 1) * SITE.floorH + EYE);
    const e = new THREE.Euler().setFromQuaternion(q, 'YXZ'); this.scene.backgroundRotation.set(0, -e.y, 0);      // three turns the picture, not the eye
    void toV;
  }

  /** the time of day, indoors: sunbeam, sky glow, lamps, the view, and what the shiny things mirror */
  private clock(now = false) {
    const w = this.world, n = w.night, d = 1 - n, dir = w.sunDir.clone().applyQuaternion(this.toLocal), face = Math.max(0, dir.z), up = n > 0.5 ? 0 : 1;
    this.sun.position.copy(dir).multiplyScalar(26); this.sun.color.copy(w.sun.color); this.sun.intensity = up * w.sun.intensity * 1.75;
    const warm = THREE.MathUtils.clamp(1 - w.sunDir.y * 3, 0, 1) * d;
    this.light.sky.value.setRGB(1.0 + 0.10 * warm, 0.98, 1.0 - 0.16 * warm).multiplyScalar(2.9 * Math.min(1, d * 1.15) * (1 - 0.25 * warm) + 0.02);
    this.light.sun.value.copy(w.sun.color).multiplyScalar(0.52 * w.sun.intensity * up * Math.pow(face, 0.6));
    this.light.lamp.value.setRGB(1, 0.93, 0.83).multiplyScalar(0.42 + 0.98 * n + 0.30 * warm);
    this.light.glow.value = 0.6 + 0.4 * n + 0.2 * warm; this.light.lift.value = 1 - 0.55 * n;
    this.scene.backgroundIntensity = 1.15 - 0.1 * n;
    if (this.world.overrideScene) this.world.overrideScene.exposure = 0.80 + 0.06 * n;
    w.renderer.shadowMap.needsUpdate = true; w.touch();
    if (now) { this.outside(); this.captureProbe(); return; }
    this.relight ??= window.setTimeout(() => { this.relight = undefined; if (!this.active) return; this.outside(); this.captureProbe(); w.renderer.shadowMap.needsUpdate = true; w.touch(); }, TIER === 2 ? 140 : 420);
  }

  /** the neighbourhood as it looks from this very balcony at this hour, painted once onto the horizon */
  private outside() {
    const w = this.world, r = w.renderer, size = [512, 768, 1536][TIER];
    this.outRT ??= new THREE.WebGLCubeRenderTarget(size, { type: THREE.HalfFloatType, generateMipmaps: false });
    const cam = new THREE.CubeCamera(1.2, 6000, this.outRT); cam.position.copy(this.eyeOut); cam.updateMatrixWorld(true);
    const keep = r.shadowMap.needsUpdate; w.outdoors(true); r.shadowMap.needsUpdate = true;
    cam.update(r, w.scene); w.outdoors(false); r.shadowMap.needsUpdate = keep;
    this.scene.background = this.outRT.texture;
  }

  /** a reflection probe from the middle of the living room */
  private captureProbe() {
    const r = this.world.renderer, liv = this.rooms.find((x) => x.id === 'living') ?? this.rooms[0];
    const rt = new THREE.WebGLCubeRenderTarget(TIER === 2 ? 256 : 128, { type: THREE.HalfFloatType }), cam = new THREE.CubeCamera(0.05, 200, rt);
    cam.position.set((liv.rect[0] + liv.rect[1]) / 2, 1.5, -(liv.rect[2] + liv.rect[3]) / 2); cam.updateMatrixWorld(true);
    const m = this.refl; if (m) m.visible = false;
    r.shadowMap.needsUpdate = true; cam.update(r, this.scene); if (m) m.visible = true;
    const pm = new THREE.PMREMGenerator(r), old = this.envRT; this.envRT = pm.fromCubemap(rt.texture); this.scene.environment = this.envRT.texture; this.scene.environmentIntensity = 0.9;
    pm.dispose(); rt.dispose(); old?.dispose();
  }

  private addReflection() {
    if (this.refl) { this.refl.removeFromParent(); this.refl.geometry.dispose(); this.reflRT?.dispose(); }
    const xs = this.rooms.flatMap((r) => [r.rect[0], r.rect[1]]), ys = this.rooms.flatMap((r) => [r.rect[2], r.rect[3]]);
    const w = Math.max(...xs) - Math.min(...xs) + 1, d = Math.max(...ys) - Math.min(...ys) + 1;
    const cx = (Math.max(...xs) + Math.min(...xs)) / 2, cz = -(Math.max(...ys) + Math.min(...ys)) / 2;
    const rt = new THREE.WebGLRenderTarget(Math.round(innerWidth * 0.5), Math.round(innerHeight * 0.5), { type: THREE.HalfFloatType });
    this.reflRT = rt;
    const texMatrix = new THREE.Matrix4();
    const mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, toneMapped: false,
      uniforms: { tDiffuse: { value: rt.texture }, textureMatrix: { value: texMatrix }, opacity: { value: 0.42 } },
      vertexShader: 'uniform mat4 textureMatrix; varying vec4 vUv; varying vec3 vW; void main(){ vUv = textureMatrix * modelMatrix * vec4(position,1.0); vW = (modelMatrix * vec4(position,1.0)).xyz; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
      fragmentShader: `uniform sampler2D tDiffuse; uniform float opacity; varying vec4 vUv; varying vec3 vW;
        void main(){ vec2 uv = vUv.xy / vUv.w; vec3 c = vec3(0.0); float k = 0.0, far = distance(vW, cameraPosition);
          for (int i=-2;i<=2;i++){ for(int j=-2;j<=2;j++){ float wgt = 1.0/(1.0+float(i*i+j*j)); c += min(texture2D(tDiffuse, uv + vec2(float(i),float(j)) * 0.0022).rgb, vec3(3.0))*wgt; k+=wgt; } }
          c /= k; float f = 0.07 + 0.93 * pow(1.0 - clamp(abs(normalize(cameraPosition - vW).y), 0.0, 1.0), 4.0);
          gl_FragColor = vec4(c, clamp(opacity * f * 1.9, 0.0, 0.62)); }`,
    });
    void w; void d; void cx; void cz;
    const fl = this.rooms.filter((r) => ['living', 'kitchen', 'pass', 'bed'].includes((r as { kind?: string }).kind ?? '')), g = new THREE.BufferGeometry(), ps: number[] = [];      // polished floors only; rugs and wet rooms keep to themselves
    for (const { rect: [x0, x1, y0, y1] } of fl) ps.push(x0 - 0.1, 0, -y0 + 0.1, x1 + 0.1, 0, -y0 + 0.1, x1 + 0.1, 0, -y1 - 0.1, x0 - 0.1, 0, -y0 + 0.1, x1 + 0.1, 0, -y1 - 0.1, x0 - 0.1, 0, -y1 - 0.1);
    g.setAttribute('position', new THREE.Float32BufferAttribute(ps, 3));
    const m = new THREE.Mesh(g, mat); m.position.y = 0.0045;
    m.renderOrder = 1; this.refl = m;
    this.scene.add(m);
    const vcam = new THREE.PerspectiveCamera();
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -0.002);
    const reflect = new THREE.Matrix4().set(1, 0, 0, 0, 0, -1, 0, 0.004, 0, 0, 1, 0, 0, 0, 0, 1);
    const bias = new THREE.Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);
    m.onBeforeRender = (renderer) => {
      vcam.copy(this.camera);
      vcam.matrixWorld.premultiply(reflect);
      vcam.matrixWorldInverse.copy(vcam.matrixWorld).invert();
      vcam.projectionMatrix.copy(this.camera.projectionMatrix);
      texMatrix.copy(bias).multiply(vcam.projectionMatrix).multiply(vcam.matrixWorldInverse);
      const cur = renderer.getRenderTarget(), clip = renderer.clippingPlanes;
      m.visible = false;
      renderer.clippingPlanes = [plane];
      renderer.setRenderTarget(rt); renderer.clear(); renderer.render(this.scene, vcam);
      renderer.setRenderTarget(cur); renderer.clippingPlanes = clip;
      m.visible = true;
    };
  }

  // ================================================================ navigation grid (A*)
  private buildNav() {
    const xs = this.rooms.flatMap((r) => [r.rect[0], r.rect[1]]);
    const zs = this.rooms.flatMap((r) => [-r.rect[2], -r.rect[3]]);
    this.gx0 = Math.min(...xs) - 0.3; this.gz0 = Math.min(...zs) - 0.3;
    this.gw = Math.ceil((Math.max(...xs) + 0.3 - this.gx0) / CELL);
    this.gh = Math.ceil((Math.max(...zs) + 0.3 - this.gz0) / CELL);
    const n = this.gw * this.gh, b = new Uint8Array(n);
    const inRoom = (x: number, z: number) => this.rooms.some((r) => x >= r.rect[0] - 0.1 && x <= r.rect[1] + 0.1 && -z >= r.rect[2] - 0.1 && -z <= r.rect[3] + 0.1);
    for (let j = 0; j < this.gh; j++) for (let i = 0; i < this.gw; i++) {
      const x = this.gx0 + (i + 0.5) * CELL, z = this.gz0 + (j + 0.5) * CELL;
      let bl = inRoom(x, z) ? 0 : 1;
      if (!bl) for (const [x0, x1, z0, z1] of this.boxes) {
        const cx = Math.max(x0, Math.min(x, x1)), cz = Math.max(z0, Math.min(z, z1));
        if ((x - cx) ** 2 + (z - cz) ** 2 < (R + 0.02) ** 2) { bl = 1; break; }
      }
      b[j * this.gw + i] = bl;
    }
    this.blocked = b;
    const c = new Float32Array(n).fill(1e9);
    for (let k = 0; k < n; k++) if (b[k]) c[k] = 0;
    const W = this.gw, H = this.gh;
    for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
      const k = j * W + i; let v = c[k];
      if (i > 0) v = Math.min(v, c[k - 1] + 1);
      if (j > 0) v = Math.min(v, c[k - W] + 1);
      if (i > 0 && j > 0) v = Math.min(v, c[k - W - 1] + 1.414);
      if (i < W - 1 && j > 0) v = Math.min(v, c[k - W + 1] + 1.414);
      c[k] = v;
    }
    for (let j = H - 1; j >= 0; j--) for (let i = W - 1; i >= 0; i--) {
      const k = j * W + i; let v = c[k];
      if (i < W - 1) v = Math.min(v, c[k + 1] + 1);
      if (j < H - 1) v = Math.min(v, c[k + W] + 1);
      if (i < W - 1 && j < H - 1) v = Math.min(v, c[k + W + 1] + 1.414);
      if (i > 0 && j < H - 1) v = Math.min(v, c[k + W - 1] + 1.414);
      c[k] = v;
    }
    this.clear = c;
    const s = this.cellOf(this.data!.spawn[0], -this.data!.spawn[1]);
    const start = this.nearestFree(s[0], s[1]);
    const reach = new Uint8Array(n);
    if (start) {
      const q = [start[1] * W + start[0]]; reach[q[0]] = 1;
      while (q.length) {
        const k = q.pop()!, i = k % W, j = (k / W) | 0;
        for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const ni = i + di, nj = j + dj;
          if (ni < 0 || nj < 0 || ni >= W || nj >= H) continue;
          const nk = nj * W + ni;
          if (!b[nk] && !reach[nk]) { reach[nk] = 1; q.push(nk); }
        }
      }
    }
    this.reach = reach;
  }

  private cellOf(x: number, z: number): [number, number] {
    return [Math.floor((x - this.gx0) / CELL), Math.floor((z - this.gz0) / CELL)];
  }
  private centre(i: number, j: number) { return new THREE.Vector2(this.gx0 + (i + 0.5) * CELL, this.gz0 + (j + 0.5) * CELL); }
  private ok(i: number, j: number, needReach = true) {
    if (i < 0 || j < 0 || i >= this.gw || j >= this.gh) return false;
    const k = j * this.gw + i;
    return !this.blocked![k] && (!needReach || !this.reach || this.reach[k] === 1);
  }
  private nearestFree(i: number, j: number, needReach = false): [number, number] | null {
    if (this.ok(i, j, needReach)) return [i, j];
    for (let r = 1; r < 80; r++) {
      let best: [number, number] | null = null, bd = 1e9;
      for (let dj = -r; dj <= r; dj++) for (let di = -r; di <= r; di++) {
        if (Math.max(Math.abs(di), Math.abs(dj)) !== r) continue;
        if (this.ok(i + di, j + dj, needReach)) { const d = di * di + dj * dj; if (d < bd) { bd = d; best = [i + di, j + dj]; } }
      }
      if (best) return best;
    }
    return null;
  }

  private findPath(from: THREE.Vector2, to: THREE.Vector2): THREE.Vector2[] | null {
    const W = this.gw, H = this.gh;
    const fc = this.cellOf(from.x, from.y), tc = this.cellOf(to.x, to.y);
    const a = this.nearestFree(fc[0], fc[1], true), b = this.nearestFree(tc[0], tc[1], true);
    if (!a || !b) return null;
    const sk = a[1] * W + a[0], gk = b[1] * W + b[0];
    const g = new Float32Array(W * H).fill(1e9), f = new Float32Array(W * H).fill(1e9);
    const came = new Int32Array(W * H).fill(-1), closed = new Uint8Array(W * H);
    const open: number[] = [sk];
    g[sk] = 0; f[sk] = Math.hypot(a[0] - b[0], a[1] - b[1]);
    const nb: [number, number, number][] = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, 1.414], [1, -1, 1.414], [-1, 1, 1.414], [-1, -1, 1.414]];
    let it = 0;
    while (open.length && it++ < 80000) {
      let bi = 0;
      for (let q = 1; q < open.length; q++) if (f[open[q]] < f[open[bi]]) bi = q;
      const k = open[bi]; open[bi] = open[open.length - 1]; open.pop();
      if (k === gk) break;
      if (closed[k]) continue;
      closed[k] = 1;
      const i = k % W, j = (k / W) | 0;
      for (const [di, dj, cst] of nb) {
        const ni = i + di, nj = j + dj;
        if (!this.ok(ni, nj)) continue;
        if (di && dj && (!this.ok(i + di, j) || !this.ok(i, j + dj))) continue;
        const nk = nj * W + ni;
        const cl = this.clear![nk];
        const ng = g[k] + cst + (cl < 7 ? (7 - cl) * 0.28 : 0);
        if (ng < g[nk]) { g[nk] = ng; came[nk] = k; f[nk] = ng + Math.hypot(ni - b[0], nj - b[1]); open.push(nk); }
      }
    }
    if (sk !== gk && came[gk] < 0) return null;
    const cells: number[] = [];
    for (let k = gk; k !== -1 && k !== sk; k = came[k]) cells.push(k);
    cells.reverse();
    const pts = cells.map((k) => this.centre(k % W, (k / W) | 0));
    if (!pts.length) return [];
    const out: THREE.Vector2[] = [];
    let anchor = from.clone();
    for (let q = 0; q < pts.length; q++) {
      if (q + 1 < pts.length && this.los(anchor, pts[q + 1])) continue;
      out.push(pts[q]); anchor = pts[q];
    }
    return out;
  }

  private los(a: THREE.Vector2, b: THREE.Vector2) {
    const n = Math.ceil(a.distanceTo(b) / (CELL * 0.5));
    for (let s = 1; s <= n; s++) {
      const [i, j] = this.cellOf(a.x + (b.x - a.x) * s / n, a.y + (b.y - a.y) * s / n);
      if (!this.ok(i, j, false) || this.clear![j * this.gw + i] < 1.5) return false;
    }
    return true;
  }

  // ================================================================ open / close
  /** Call synchronously from the tap so fullscreen + orientation lock are allowed. */
  enterImmersive() {
    if (!IS_MOBILE) return;
    const el = document.documentElement as HTMLElement & { webkitRequestFullscreen?: () => Promise<void> };
    let req: Promise<void> | undefined;
    try { req = el.requestFullscreen ? el.requestFullscreen({ navigationUI: 'hide' }) : el.webkitRequestFullscreen?.(); } catch { req = undefined; }
    Promise.resolve(req).then(async () => {
      try {
        const o = screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> };
        if (o?.lock && document.fullscreenElement) { await o.lock('landscape'); this.locked = true; }
      } catch { this.locked = false; }
      this.fit();
    }).catch(() => this.fit());
  }

  async open(unit: Unit, onProgress?: (p: number) => void, at: 'door' | 'balcony' = 'door') {
    if (this.active && this.unit === unit) { if (this.ready) this.place(at); return; }
    if (this.active) this.close();
    this.unit = unit; this.type = unit.type;
    this.active = true;
    document.body.classList.add('walking');
    this.world.controls.enabled = false;
    this.world.overrideScene = { scene: this.scene, camera: this.camera, deep: true };
    this.world.overrideResize = () => this.fit();
    this.dprMax = Math.min(devicePixelRatio, IS_MOBILE ? 1.5 : 1.75, Math.max(0.6, Math.sqrt(Q.pixels / (innerWidth * innerHeight))));
    this.dpr = this.dprMax;
    this.buildUi();
    this.fit();
    this.world.hold = true;      // the loading screen covers everything: prepare in small steps, then show a finished room
    try {
      await this.load((p) => { onProgress?.(p); this.setLoading(p * 0.9); });
      await this.ready3d();
    } catch (e) {
      console.warn('[walk]', e);
      this.world.hold = false;
      this.loadFailed();
      return;
    }
    this.world.hold = false;
    if (!this.active) return;
    this.place(at);
    this.ready = true;
    this.setLoading(1);
    this.bindInput();
  }

  /** programs and pictures go to the graphics card one by one, so the loading bar keeps moving */
  private async ready3d() {
    const r = this.world.renderer;
    const p = r.compileAsync(this.scene, this.camera).catch(() => undefined);
    await Promise.race([p, new Promise((ok) => setTimeout(ok, 5000))]);
    const pics = new Set<THREE.Texture>();
    this.scene.traverse((o) => { const m = (o as THREE.Mesh).material; for (const k of Array.isArray(m) ? m : m ? [m] : []) for (const v of Object.values(k)) if ((v as THREE.Texture)?.isTexture && (v as THREE.Texture).image && !(v as { isRenderTargetTexture?: boolean }).isRenderTargetTexture) pics.add(v as THREE.Texture); });
    let i = 0; for (const t of pics) { if (!this.active) return; r.initTexture(t); this.setLoading(0.9 + 0.09 * (++i / pics.size)); await new Promise((ok) => requestAnimationFrame(ok)); }
  }

  /** undo enterImmersive(): also needed when only the photo walkthrough was open */
  leaveImmersive() {
    if (!IS_MOBILE) return;
    try { (screen.orientation as ScreenOrientation & { unlock?: () => void })?.unlock?.(); } catch { /* not supported */ }
    if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
  }

  close() {
    const wasActive = this.active;
    this.active = false;
    this.ready = false;
    this.path = [];
    this.keys.clear();
    this.joy.set(0, 0);
    this.vel.set(0, 0);
    this.room = undefined;
    this.disposers.splice(0).forEach((f) => f());
    this.ui?.remove(); this.ui = undefined; this.mini = undefined;
    document.body.classList.remove('walking');
    this.setForced(false);
    if (wasActive) this.leaveImmersive();
    this.locked = false;
    if (wasActive && TIER < 2) release(this.scene, true);
    if (wasActive) this.world.hold = false;
    this.world.overrideScene = undefined;
    this.world.overrideResize = undefined;
    this.world.controls.enabled = true;
    this.world.setQuality(this.world.quality);
  }

  /** Size the renderer; on a phone held upright (and no orientation lock) draw a rotated landscape view. */
  private fit() {
    if (!this.active) return;
    this.setForced(IS_MOBILE && innerHeight > innerWidth && !this.locked);
    const w = this.forced ? innerHeight : innerWidth, h = this.forced ? innerWidth : innerHeight;
    this.world.renderer.setPixelRatio(this.dpr);
    this.world.renderer.setSize(w, h, false);
    this.world.composer.setPixelRatio(this.dpr); this.world.composer.setSize(w, h);
    this.camera.aspect = w / h;
    // natural wide lens (~82° horizontal desktop, ~90° phones) without fish-eye distortion
    const hfov = THREE.MathUtils.degToRad(IS_MOBILE ? 86 : 78);
    this.camera.fov = THREE.MathUtils.clamp(THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(hfov / 2) / this.camera.aspect)), 48, 80);
    this.camera.updateProjectionMatrix();
    this.reflRT?.setSize(Math.round(w * 0.5), Math.round(h * 0.5));
  }

  private setForced(on: boolean) {
    this.forced = on;
    document.documentElement.classList.toggle('walk-land', on);
    const rot = { transformOrigin: '0 0', transform: 'rotate(90deg) translateY(-100%)', left: '0', top: '0', width: `${innerHeight}px`, height: `${innerWidth}px` };
    const none = { transformOrigin: '', transform: '', left: '', top: '', width: '', height: '' };
    Object.assign(this.world.canvas.style, on ? { ...rot, position: 'fixed' } : { ...none, position: '' });
    if (this.ui) Object.assign(this.ui.style, on ? { ...rot, right: 'auto', bottom: 'auto' } : { ...none, right: '', bottom: '' });
  }

  /** client (screen) point -> point in the landscape view */
  private toView(cx: number, cy: number) {
    return this.forced ? { x: cy, y: innerWidth - cx } : { x: cx, y: cy };
  }

  place(at: 'door' | 'balcony') {
    const d = this.data;
    if (!d) return;
    const p = at === 'balcony' ? d.balcony : d.spawn, l = at === 'balcony' ? d.balconyLook : d.spawnLook;
    const cc = this.cellOf(p[0], -p[1]);
    const c = this.nearestFree(cc[0], cc[1], true);
    const v = c ? this.centre(c[0], c[1]) : new THREE.Vector2(p[0], -p[1]);
    this.pos.set(v.x, EYE, v.y);
    this.yawT = this.yaw = Math.atan2(-(l[0] - v.x), -(-l[1] - v.y));
    this.pitchT = this.pitch = -0.04;
    this.path = []; this.vel.set(0, 0);
    this.apply();
  }

  /** Walk (path-finding) to a good open spot in a room and face across it. */
  goRoom(id: string) {
    const r = this.rooms.find((x) => x.id === id);
    if (!r || !this.clear) return;
    // what the room is about (its largest pieces: the bed, the sofa, the table), then a spot that takes it in from a little distance
    const [x0, x1, y0, y1] = r.rect, look = new THREE.Vector2(); let sum = 0;
    for (const [a0, a1, b0, b1] of this.boxes) {
      const cx = (a0 + a1) / 2, cz = (b0 + b1) / 2, ar = (a1 - a0) * (b1 - b0);
      if (cx < x0 || cx > x1 || -cz < y0 || -cz > y1 || a1 - a0 < 0.32 || b1 - b0 < 0.32) continue;
      const w = ar * ar; look.x += cx * w; look.y += cz * w; sum += w;
    }
    if (sum) look.divideScalar(sum); else look.set((x0 + x1) / 2, -(y0 + y1) / 2);
    // a bed is seen from its foot: the headboard stands against the nearest wall
    let foot: THREE.Vector2 | null = null;
    if (/^bed/.test(r.id)) {
      const bed = this.boxes.filter(([a0, a1, b0, b1]) => { const cx = (a0 + a1) / 2, cz = (b0 + b1) / 2; return cx > x0 && cx < x1 && -cz > y0 && -cz < y1; }).sort((u, v) => (v[1] - v[0]) * (v[3] - v[2]) - (u[1] - u[0]) * (u[3] - u[2]))[0];
      if (bed) {
        look.set((bed[0] + bed[1]) / 2, (bed[2] + bed[3]) / 2); const lying = bed[1] - bed[0] > bed[3] - bed[2];      // the bed is longer than wide
        const sides: [number, number, number][] = lying ? [[bed[0] - x0, 1, 0], [x1 - bed[1], -1, 0]] : [[-y0 - bed[3], 0, -1], [bed[2] + y1, 0, 1]];
        const head = sides.sort((u, v) => u[0] - v[0])[0]; foot = new THREE.Vector2(head[1], head[2]); look.addScaledVector(foot, -0.55);
      }
    }
    if (r.id === 'living') look.lerp(new THREE.Vector2((x0 + x1) / 2, -y0), 0.55);                            // with the balcony behind the sofa
    if (/balcony/.test(r.id)) look.set((x0 + x1) / 2, -y0 + 3);
    const a = this.cellOf(x0 + 0.12, -y1 + 0.12), b = this.cellOf(x1 - 0.12, -y0 - 0.12);
    const all: { p: THREE.Vector2; s: number }[] = [];
    for (let j = Math.min(a[1], b[1]); j <= Math.max(a[1], b[1]); j++) for (let i = Math.min(a[0], b[0]); i <= Math.max(a[0], b[0]); i++) {
      if (!this.ok(i, j)) continue;
      const p = this.centre(i, j), d = p.distanceTo(look);
      all.push({ p, s: Math.min(this.clear[j * this.gw + i], 8) * CELL * 0.9 + Math.min(d, 3.4) * 0.9 + (foot ? ((p.x - look.x) * foot.x + (p.y - look.y) * foot.y) / Math.max(d, 0.1) * 1.5 : 0) });
    }
    all.sort((u, v) => v.s - u.s);
    // an open door or a wardrobe may stand in the way: try the best few spots and keep the one with the widest view
    const tried: THREE.Vector2[] = []; let best: THREE.Vector2 | undefined, bs = -1e9;
    const ray = new THREE.Raycaster(), eye = new THREE.Vector3(), dir = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0), solid: THREE.Object3D[] = [];
    this.flat?.root.traverse((o) => { if ((o as THREE.Mesh).isMesh && !/^(glass|sheer|C\d)/.test(o.name) && !/^(glass|sheer|C\d)/.test(o.parent?.name ?? '')) solid.push(o); });
    // what should be in the picture: the whole bed from side to side, or every piece that stands in the room
    const goals: THREE.Vector3[] = [];
    if (foot) for (const t of [-0.7, 0, 0.7]) for (const h of [0.6, 1.0]) goals.push(new THREE.Vector3(look.x - foot.x * (h > 0.8 ? 0.35 : 0) - foot.y * t, h, look.y - foot.y * (h > 0.8 ? 0.35 : 0) + foot.x * t));
    else if (/toilet|wash|kitchen/.test(r.id)) for (const [a0, a1, b0, b1] of this.boxes) { const cx = (a0 + a1) / 2, cz = (b0 + b1) / 2; if (cx > x0 && cx < x1 && -cz > y0 && -cz < y1 && (a1 - a0) * (b1 - b0) > 0.09) goals.push(new THREE.Vector3(cx, 0.8, cz)); }
    for (const c of all) {
      if (tried.length >= 14) break; if (tried.some((t) => t.distanceTo(c.p) < 0.3)) continue; tried.push(c.p);
      let open = 0; const far = c.p.distanceTo(look);
      for (const h of [EYE, 1.0]) for (const t of [-0.6, -0.4, -0.2, 0, 0.2, 0.4, 0.6]) {
        eye.set(c.p.x, EYE, c.p.y); dir.set(look.x - c.p.x, (h - EYE) * 0.9, look.y - c.p.y).normalize().applyAxisAngle(up, t); ray.set(eye, dir); ray.far = 3.2; ray.near = 0.05;
        const q = ray.intersectObjects(solid, false)[0]?.distance ?? 3.2, need = Math.min(far * 0.8, 1.5); open += q * 0.09 - Math.max(0, need - q) * 0.75;      // whatever stands right before the eyes counts against the spot
      }
      let seen = 0; for (const g of goals) { eye.set(c.p.x, EYE, c.p.y); dir.copy(g).sub(eye); const gd = dir.length(); ray.set(eye, dir.normalize()); ray.far = gd; ray.near = 0.05; if ((ray.intersectObjects(solid, false)[0]?.distance ?? gd) > gd - 0.3) seen++; }
      const v = c.s + open + seen / Math.max(1, goals.length) * 3; if (v > bs) { bs = v; best = c.p; }
    }
    const own = VIEWS[`${this.flat?.type}/${r.id}`];
    if (own) { let bd = 1e9; const q = new THREE.Vector2(own[0], -own[1]); for (let j = 0; j < this.gh; j++) for (let i = 0; i < this.gw; i++) if (this.ok(i, j)) { const c = this.centre(i, j), d = c.distanceTo(q); if (d < bd) { bd = d; best = c; } } look.set(own[2], -own[3]); }
    if (!best) return;
    this.tilt = own?.[4] ?? (/toilet/.test(r.id) ? -0.34 : /balcony/.test(r.id) ? -0.1 : -0.06);
    this.walkTo(best, Math.atan2(-(look.x - best.x), -(look.y - best.y)));
  }

  private walkTo(target: THREE.Vector2, face?: number) {
    const p = this.findPath(new THREE.Vector2(this.pos.x, this.pos.z), target);
    if (!p) return;
    this.path = p;
    this.pathFace = face;
    if (!p.length && face !== undefined) { this.yawT = this.unwrap(face); this.pitchT = this.tilt; }
  }

  // ================================================================ UI
  private buildUi() {
    const H = this.hooks!;
    const ui = document.createElement('div');
    ui.className = 'walk-ui';
    ui.innerHTML = `
      <div class="w-top">
        <button class="w-btn" id="wX" aria-label="${H.t('exit')}">${icon('back')}<span>${H.unitName(this.unit!)}</span></button>
        <div class="w-room"><b id="wRoom">${H.label('Living Room')}</b><span id="wDim"></span></div>
        <div class="w-btns">
          <button class="w-btn" id="wPhotos">${icon('cam')}<span>${H.t('photo')}</span></button>
          <a class="w-btn w-enq" id="wEnq" target="_blank" rel="noopener">${H.t('enquire')}</a>
        </div>
      </div>
      <div class="w-spots"></div>
      <canvas class="w-mini" width="300" height="180" aria-label="Floor plan, tap a room to walk there"></canvas>
      <div class="w-foot"><div class="w-chips" role="tablist"></div><div class="w-clock"></div></div>
      <div class="joy" aria-label="Move"><i></i></div>
      <div class="walk-keys">${IS_MOBILE ? H.t('hintTouch') : H.t('hintDesk')}</div>
      <div class="w-load"><button class="w-btn" id="wX0" aria-label="${H.t('exit')}">${icon('back')}</button><div class="w-load-in"><b>${H.unitName(this.unit!)}</b><small>${H.t('loading')}</small><i><em></em></i><span>0%</span></div></div>`;
    document.body.appendChild(ui);
    this.ui = ui;
    this.mini = ui.querySelector('.w-mini') as HTMLCanvasElement;
    const ck = document.getElementById('clock'); if (ck) ui.querySelector('.w-clock')!.appendChild(ck);      // the same clock, now inside the room
    this.disposers.push(() => { if (ck) document.body.appendChild(ck); });
    (ui.querySelector('#wEnq') as HTMLAnchorElement).href = H.enquireHref();
    (ui.querySelector('#wX') as HTMLElement).onclick = (ui.querySelector('#wX0') as HTMLElement).onclick = () => H.onExit();      // also while it is still loading: never trapped behind a slow connection
    (ui.querySelector('#wPhotos') as HTMLElement).onclick = () => H.onPhotos();
    this.mini.onclick = (e) => this.miniClick(e);
  }

  private fillList() {
    const H = this.hooks!, chips = this.ui?.querySelector('.w-chips') as HTMLElement | null, lay = this.ui?.querySelector('.w-spots') as HTMLElement | null;
    if (!chips || !lay) return;
    const rank = ['living', 'kitchen', 'bed2', 'bed1', 'atoilet', 'ctoilet', 'roadbalcony'];
    const named = rank.map((id) => this.rooms.find((r) => r.id === id)!).filter((r) => r && this.reachable(r));
    chips.innerHTML = named.map((r) => `<button data-r="${r.id}">${H.label(r.name)}</button>`).join('');
    chips.querySelectorAll<HTMLElement>('[data-r]').forEach((b) => (b.onclick = () => this.goRoom(b.dataset.r!)));
    lay.innerHTML = '';
    this.spots = named.map((room) => { const el = document.createElement('button'); el.className = 'w-spot'; el.innerHTML = `<i></i><span>${H.label(room.name)}</span>`; el.onclick = () => this.goRoom(room.id); lay.appendChild(el); return { el, room }; });
  }
  /** a small sign in every doorway you can see, naming the room behind it */
  private signs(dt: number) {
    if (!this.spots.length) return;
    this.spotT += dt;
    if (this.spotT > 0.12) {
      this.spotT = 0; const s = this.spots[this.spotI = (this.spotI + 1) % this.spots.length], me = new THREE.Vector2(this.pos.x, this.pos.z), c = s.room.rect; s.at = undefined;
      if (s.room.id !== this.room?.id) {
        const f = this.cellOf((c[0] + c[1]) / 2, -(c[2] + c[3]) / 2), n = this.nearestFree(f[0], f[1], true), p = n && this.findPath(me, this.centre(n[0], n[1]));
        if (p?.length) {
          let a = me; const inside = (v: THREE.Vector2) => v.x > c[0] && v.x < c[1] && -v.y > c[2] && -v.y < c[3];
          for (const b of p) { const k = Math.ceil(a.distanceTo(b) / 0.1); let hit: THREE.Vector2 | null = null; for (let i = 1; i <= k && !hit; i++) { const v = a.clone().lerp(b, i / k); if (inside(v)) hit = v; } if (hit) { if (this.los(me, hit)) s.at = new THREE.Vector3(hit.x, 1.42, hit.y); break; } a = b; }
        }
      }
    }
    const w = this.forced ? innerHeight : innerWidth, h = this.forced ? innerWidth : innerHeight, v = new THREE.Vector3();
    for (const s of this.spots) {
      let on = false; if (s.at) { v.copy(s.at).project(this.camera); on = v.z < 1 && Math.abs(v.x) < 0.95 && Math.abs(v.y) < 0.8; if (on) s.el.style.transform = `translate(-50%,-50%) translate(${(v.x * 0.5 + 0.5) * w}px, ${(-v.y * 0.5 + 0.5) * h}px)`; }
      s.el.classList.toggle('on', on);
    }
  }
  /** does any reachable floor cell lie inside this room? */
  private reachCache = new Map<string, boolean>();
  private reachable(r: Room) {
    const hit = this.reachCache.get(r.id);
    if (hit !== undefined) return hit;
    const v = this.reachableCalc(r);
    this.reachCache.set(r.id, v);
    return v;
  }
  private reachableCalc(r: Room) {
    const a = this.cellOf(r.rect[0], -r.rect[3]), b = this.cellOf(r.rect[1], -r.rect[2]);
    for (let j = Math.min(a[1], b[1]); j <= Math.max(a[1], b[1]); j++) for (let i = Math.min(a[0], b[0]); i <= Math.max(a[0], b[0]); i++) if (this.ok(i, j)) return true;
    return false;
  }

  /** the network dropped the flat: say so plainly and offer one tap to try again */
  private loadFailed() {
    const el = this.ui?.querySelector('.w-load') as HTMLElement | null;
    if (!el || !this.hooks) return;
    const H = this.hooks;
    el.classList.add('fail');
    (el.querySelector('span') as HTMLElement).innerHTML = `${H.t('loadFail')} <button class="w-retry">${H.t('retry')}</button>`;
    (el.querySelector('.w-retry') as HTMLElement).onclick = () => {
      el.classList.remove('fail');
      (el.querySelector('span') as HTMLElement).textContent = '0%';
      this.load((p) => this.setLoading(p)).then(() => {
        if (!this.active) return;
        this.place('door'); this.ready = true; this.setLoading(1); this.bindInput();
      }).catch(() => this.loadFailed());
    };
  }

  private setLoading(p: number) {
    const el = this.ui?.querySelector('.w-load') as HTMLElement | null;
    if (!el) return;
    (el.querySelector('em') as HTMLElement).style.width = `${Math.round(p * 100)}%`;
    (el.querySelector('span') as HTMLElement).textContent = `${Math.round(p * 100)}%`;
    if (p >= 1 && this.ready) { el.classList.add('done'); setTimeout(() => el.remove(), 700); this.fillList(); this.roomChanged(); }
  }

  private roomChanged() {
    const H = this.hooks!;
    const r = this.room;
    const n = this.ui?.querySelector('#wRoom'), d = this.ui?.querySelector('#wDim');
    if (n && r) n.textContent = H.label(r.name);
    if (d) d.textContent = r?.dim ?? '';
    this.ui?.querySelectorAll<HTMLElement>('.w-chips [data-r]').forEach((b) => { const on = b.dataset.r === r?.id; b.classList.toggle('on', on); if (on) b.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' }); });
  }

  private miniBounds() {
    const xs = this.rooms.flatMap((r) => [r.rect[0], r.rect[1]]), ys = this.rooms.flatMap((r) => [r.rect[2], r.rect[3]]);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    const c = this.mini!, pad = 10;
    const s = Math.min((c.width - 2 * pad) / (x1 - x0), (c.height - 2 * pad) / (y1 - y0));
    const ox = (c.width - (x1 - x0) * s) / 2, oy = (c.height - (y1 - y0) * s) / 2;
    return { X: (x: number) => ox + (x - x0) * s, Y: (y: number) => oy + (y1 - y) * s, inv: (px: number, py: number) => [x0 + (px - ox) / s, y1 - (py - oy) / s] };
  }
  private drawMini() {
    const c = this.mini;
    if (!c || !this.rooms.length) return;
    const g = c.getContext('2d')!;
    const { X, Y } = this.miniBounds();
    g.clearRect(0, 0, c.width, c.height);
    for (const r of this.rooms) {
      const on = r.id === this.room?.id;
      g.fillStyle = on ? 'rgba(233,205,150,.62)' : this.reachable(r) ? 'rgba(255,255,255,.12)' : 'rgba(255,255,255,.03)';
      g.strokeStyle = 'rgba(255,255,255,.45)'; g.lineWidth = 1;
      const x = X(r.rect[0]), y = Y(r.rect[3]), w = X(r.rect[1]) - x, h = Y(r.rect[2]) - y;
      g.fillRect(x, y, w, h); g.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
    }
    const px = X(this.pos.x), py = Y(-this.pos.z), a = -this.yaw;
    g.fillStyle = 'rgba(255,236,196,.42)';
    g.beginPath(); g.moveTo(px, py); g.arc(px, py, 28, -Math.PI / 2 + a - 0.62, -Math.PI / 2 + a + 0.62); g.closePath(); g.fill();
    g.fillStyle = '#fff'; g.strokeStyle = '#8a6a3a'; g.lineWidth = 2.5;
    g.beginPath(); g.arc(px, py, 5, 0, Math.PI * 2); g.fill(); g.stroke();
  }
  private miniClick(e: MouseEvent) {
    const c = this.mini!, rc = c.getBoundingClientRect();
    const v = this.toView(e.clientX, e.clientY), o1 = this.toView(rc.left, rc.top), o2 = this.toView(rc.right, rc.bottom);
    const lx = (v.x - Math.min(o1.x, o2.x)) / Math.abs(o2.x - o1.x) * c.width, ly = (v.y - Math.min(o1.y, o2.y)) / Math.abs(o2.y - o1.y) * c.height;
    const [bx, by] = this.miniBounds().inv(lx, ly);
    const r = this.rooms.find((q) => bx >= q.rect[0] && bx <= q.rect[1] && by >= q.rect[2] && by <= q.rect[3]);
    if (r && this.reachable(r)) this.goRoom(r.id);
  }

  // ================================================================ input
  private bindInput() {
    const c = this.world.canvas;
    const on = (t: EventTarget, ev: string, f: (e: never) => void, opt?: AddEventListenerOptions) => {
      t.addEventListener(ev, f as EventListener, opt);
      this.disposers.push(() => t.removeEventListener(ev, f as EventListener, opt));
    };
    on(window, 'keydown', (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest?.('input,textarea,select')) return;
      const k = e.key.toLowerCase();
      if (['w', 'a', 's', 'd', 'q', 'e', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright', 'shift'].includes(k)) { this.keys.add(k); this.path = []; e.preventDefault(); }
      if (k === 'escape') this.hooks?.onExit();
    });
    on(window, 'keyup', (e: KeyboardEvent) => this.keys.delete(e.key.toLowerCase()));
    on(window, 'blur', () => this.keys.clear());

    let look: { id: number; x: number; y: number; moved: number; t: number } | null = null;
    on(c, 'pointerdown', (e: PointerEvent) => {
      if (look) return;
      const v = this.toView(e.clientX, e.clientY);
      look = { id: e.pointerId, x: v.x, y: v.y, moved: 0, t: e.timeStamp };
      c.setPointerCapture?.(e.pointerId);
    });
    on(c, 'pointermove', (e: PointerEvent) => {
      if (!look || e.pointerId !== look.id) return;
      const v = this.toView(e.clientX, e.clientY);
      const dx = v.x - look.x, dy = v.y - look.y;
      look.x = v.x; look.y = v.y; look.moved += Math.abs(dx) + Math.abs(dy);
      const s = (IS_MOBILE ? 0.0058 : 0.0032) * (this.camera.fov / 60);
      this.yawT += dx * s;
      this.pitchT = THREE.MathUtils.clamp(this.pitchT + dy * s, -1.25, 1.25);
      if (look.moved > (IS_MOBILE ? 18 : 8)) this.path = [];
    });
    const up = (e: PointerEvent) => {
      if (!look || e.pointerId !== look.id) return;
      const tap = look.moved < (IS_MOBILE ? 18 : 8) && e.timeStamp - look.t < (IS_MOBILE ? 500 : 350);
      const v = { x: look.x, y: look.y };
      look = null;
      if (tap) this.tapWalk(v.x, v.y);
    };
    on(c, 'pointerup', up);
    on(c, 'pointercancel', up);
    on(c, 'wheel', (e: WheelEvent) => { this.pitchT = THREE.MathUtils.clamp(this.pitchT - e.deltaY * 0.0015, -1.25, 1.25); }, { passive: true });
    on(document, 'fullscreenchange', () => { if (!document.fullscreenElement) this.locked = false; this.fit(); });

    const joy = this.ui!.querySelector('.joy') as HTMLElement, knob = joy.querySelector('i') as HTMLElement;
    let jid: number | null = null;
    const jmove = (e: PointerEvent) => {
      if (e.pointerId !== jid) return;
      const rc = joy.getBoundingClientRect();
      const ctr = this.toView(rc.left + rc.width / 2, rc.top + rc.height / 2), v = this.toView(e.clientX, e.clientY);
      const rad = Math.min(rc.width, rc.height) / 2;
      let x = (v.x - ctr.x) / rad, y = (v.y - ctr.y) / rad;
      const l = Math.hypot(x, y);
      if (l > 1) { x /= l; y /= l; }
      this.joy.set(x, y);
      knob.style.transform = `translate(${x * rad * 0.55}px, ${y * rad * 0.55}px)`;
    };
    on(joy, 'pointerdown', (e: PointerEvent) => { e.stopPropagation(); e.preventDefault(); jid = e.pointerId; joy.setPointerCapture(e.pointerId); joy.classList.add('on'); this.path = []; jmove(e); });
    on(joy, 'pointermove', jmove);
    const jend = (e: PointerEvent) => { if (e.pointerId !== jid) return; jid = null; this.joy.set(0, 0); knob.style.transform = ''; joy.classList.remove('on'); };
    on(joy, 'pointerup', jend);
    on(joy, 'pointercancel', jend);
    setTimeout(() => this.ui?.querySelector('.walk-keys')?.classList.add('fade'), 8000);
  }

  private tapWalk(vx: number, vy: number) {
    const w = this.forced ? innerHeight : innerWidth, h = this.forced ? innerWidth : innerHeight;
    this.rcaster.setFromCamera(new THREE.Vector2((vx / w) * 2 - 1, -(vy / h) * 2 + 1), this.camera);
    const hit = new THREE.Vector3();
    if (!this.rcaster.ray.intersectPlane(this.floorPlane, hit) || hit.distanceTo(this.pos) > 16) return;
    this.walkTo(new THREE.Vector2(hit.x, hit.z));
  }

  // ================================================================ simulation
  private tick(dt: number) {
    const k = this.keys;
    let f = 0, s = 0;
    if (k.has('w') || k.has('arrowup')) f += 1;
    if (k.has('s') || k.has('arrowdown')) f -= 1;
    if (k.has('d') || k.has('e')) s += 1;
    if (k.has('a') || k.has('q')) s -= 1;
    if (k.has('arrowleft')) this.yawT += 1.9 * dt;
    if (k.has('arrowright')) this.yawT -= 1.9 * dt;
    const jl = this.joy.length();
    if (jl > 0.12) {
      const m = Math.pow((jl - 0.12) / 0.88, 1.35) / jl;
      f += -this.joy.y * m; s += this.joy.x * m;
    }
    const want = new THREE.Vector2();
    const mag = Math.min(1, Math.hypot(f, s));
    if (mag > 0.01) {
      const a = Math.atan2(s, f);
      want.set(-Math.sin(this.yaw - a), -Math.cos(this.yaw - a)).multiplyScalar((k.has('shift') ? RUN : WALK) * mag);
    } else if (this.path.length) {
      const p = this.path[0];
      const dx = p.x - this.pos.x, dz = p.y - this.pos.z, d = Math.hypot(dx, dz);
      if (d < 0.12) {
        this.path.shift();
        if (!this.path.length && this.pathFace !== undefined) { this.yawT = this.unwrap(this.pathFace); this.pathFace = undefined; this.pitchT = this.tilt; }
      } else {
        const last = this.path.length === 1;
        want.set(dx / d, dz / d).multiplyScalar(WALK * this.pace * (last ? Math.min(1, 0.3 + d * 0.9) : 1));
        if (!last || d > 0.6) this.yawT = this.unwrap(Math.atan2(-dx, -dz));
        this.pitchT += (-0.04 - this.pitchT) * Math.min(1, dt * 3);
      }
    }
    const acc = want.lengthSq() > this.vel.lengthSq() ? 9 : 7;
    this.vel.lerp(want, 1 - Math.exp(-acc * dt));
    if (this.vel.lengthSq() > 1e-6) {
      this.move(this.vel.x * dt, this.vel.y * dt);
      this.bob += dt * 8.5 * Math.min(1, this.vel.length() / WALK);
    }
    this.unstick();
    const kl = 1 - Math.exp(-(IS_MOBILE ? 16 : 22) * dt);
    const turn = (this.path.length ? 0.35 : 1);
    this.yaw += (this.yawT - this.yaw) * kl * turn;
    this.pitch += (this.pitchT - this.pitch) * kl;
    this.apply();
    this.drawMini();
    this.signs(dt);
    this.adapt(dt);
  }

  private unwrap(target: number) { const d = Math.atan2(Math.sin(target - this.yawT), Math.cos(target - this.yawT)); return this.yawT + d; }

  private move(dx: number, dz: number) {
    const steps = Math.max(1, Math.ceil(Math.hypot(dx, dz) / 0.06));
    for (let i = 0; i < steps; i++) {
      this.pos.x += dx / steps; this.resolve();
      this.pos.z += dz / steps; this.resolve();
    }
  }
  private resolve() {
    const p = this.pos;
    for (const [x0, x1, z0, z1] of this.boxes) {
      const cx = Math.max(x0, Math.min(p.x, x1)), cz = Math.max(z0, Math.min(p.z, z1));
      const dx = p.x - cx, dz = p.z - cz, d2 = dx * dx + dz * dz;
      if (d2 >= R * R) continue;
      if (d2 > 1e-8) { const d = Math.sqrt(d2), push = (R - d) / d; p.x += dx * push; p.z += dz * push; }
      else {
        const o = [[x0 - R - p.x, 0], [x1 + R - p.x, 0], [0, z0 - R - p.z], [0, z1 + R - p.z]].sort((a, b) => Math.abs(a[0] + a[1]) - Math.abs(b[0] + b[1]))[0];
        p.x += o[0]; p.z += o[1];
      }
    }
  }
  /** never stay trapped: if the body ends up in a blocked / unreachable cell, glide back to open floor */
  private unstick() {
    if (!this.blocked) return;
    const [i, j] = this.cellOf(this.pos.x, this.pos.z);
    if (this.ok(i, j, true)) return;
    const n = this.nearestFree(i, j, true);
    if (!n) return;
    const c = this.centre(n[0], n[1]);
    const d = Math.hypot(c.x - this.pos.x, c.y - this.pos.z);
    if (d > 0.45) { this.pos.x = c.x; this.pos.z = c.y; }
  }

  private apply() {
    const sp = Math.min(1, this.vel.length() / WALK);
    this.camera.position.set(this.pos.x, EYE + Math.sin(this.bob) * 0.013 * sp, this.pos.z);
    this.camera.rotation.set(this.pitch, this.yaw, Math.sin(this.bob * 0.5) * 0.003 * sp, 'YXZ');
    this.camera.updateMatrixWorld();
    const by = -this.pos.z;
    const r = this.rooms.find((q) => this.pos.x >= q.rect[0] && this.pos.x <= q.rect[1] && by >= q.rect[2] && by <= q.rect[3]);
    if (r && r.id !== this.room?.id) { this.room = r; this.roomChanged(); }
  }

  /** keep it smooth: scale the pixel ratio with the frame rate */
  private adapt(dt: number) {
    this.fpsT += dt; this.fpsN++;
    if (this.fpsT < 1.5) return;
    const fps = this.fpsN / this.fpsT; this.fpsT = 0; this.fpsN = 0;
    let d = this.dpr;
    if (fps < 45 && d > 0.85) d = Math.max(0.85, d - 0.15);
    else if (fps > 57 && d < this.dprMax) d = Math.min(this.dprMax, d + 0.1);
    if (d !== this.dpr) { this.dpr = d; this.fit(); }
  }
}
