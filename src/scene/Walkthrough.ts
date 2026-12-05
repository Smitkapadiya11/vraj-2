import * as THREE from 'three';
import { PhotoProjector } from './PhotoProjector';
import { gamepad, Btn } from './Gamepad';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import type { World } from './World';
import { IS_MOBILE } from './World';

/**
 * First-person walkthrough of the furnished sample flat (type A) — the main "walk inside" experience.
 *  · light baked in Blender Cycles into lightmap atlases (no real-time lights), live floor reflection on desktop
 *  · the real stitched 14th-floor Surat panorama all around
 *  · game controls: WASD/arrows + mouse-look on desktop; twin-zone touch on phones (left joystick, drag to look);
 *    Xbox / PlayStation controllers (Gamepad API): analog walk + accelerated look, triggers run/slow, rumble
 *  · grid path-finding (A*) for room jumps / tap-to-walk, so you never get stuck in furniture
 *  · phones: fullscreen + landscape (orientation lock, or a CSS-rotated landscape fallback on iPhone)
 * Blender is z-up metres; three is y-up with three.z = -blender.y.
 */
type Box = [number, number, number, number];          // three-space x0, x1, z0, z1
type Room = { id: string; name: string; dim?: string; rect: [number, number, number, number] };
type RoomsJson = { rooms: Room[]; spawn: number[]; spawnLook: number[]; balcony: number[]; balconyLook: number[] };

export type WalkText = 'clickLook' | 'rooms' | 'balcony' | 'entrance' | 'exit' | 'enquire' | 'photo' | 'loading' | 'hintDesk' | 'hintTouch' | 'title' | 'loadFail' | 'retry' | 'realNote' | 'back3d';
export type WalkHooks = {
  label: (name: string) => string;
  onExit: () => void;
  hasPhoto: (roomId: string) => boolean;
  openPhoto: (roomId: string, title: string) => void;
  enquireHref: () => string;
  t: (k: WalkText) => string;
};

const BASE = './walk';
const EYE = 1.56;
const R = 0.22;               // body radius (m)
const CELL = 0.1;             // nav-grid cell (m)
const WALK = 1.35, RUN = 2.5; // m/s

/** flaky mobile networks: try a download up to 4 times (0.6 s, 1.5 s, 3 s apart) before giving up */
async function retry<T>(f: (bust: string) => Promise<T>, n = 4, stallMs = 45000): Promise<T> {
  for (let k = 0; ; k++) {
    try {
      // a stalled download (no error, no data) counts as a failure too
      return await Promise.race([f(k ? `&r=${k}${Date.now() % 1000}` : ''), new Promise<never>((_, rej) => setTimeout(() => rej(new Error('stalled')), stallMs))]);
    } catch (e) { console.warn("[walk] download failed, attempt", k + 1, String((e as Error)?.message ?? (e as Event)?.type ?? e)); if (k >= n - 1) throw e; await new Promise((r) => setTimeout(r, [600, 1500, 3000][k] ?? 3000)); }
  }
}

type RealSpot = import('./PhotoProjector').RealSpot;

export class Walkthrough {
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(60, innerWidth / innerHeight, 0.03, 2000);
  active = false;
  ready = false;
  room?: Room;
  hooks?: WalkHooks;
  private loaded?: Promise<void>;
  private boxes: Box[] = [];
  private rooms: Room[] = [];
  private data?: RoomsJson;
  private pos = new THREE.Vector3();
  private vel = new THREE.Vector2();
  private yaw = 0; private pitch = 0;
  private yawT = 0; private pitchT = 0;
  private keys = new Set<string>();
  private joy = new THREE.Vector2();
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
  private plock = false;   // desktop pointer-lock mouse-look
  // ---- photoreal mode: AI-photographed views shot from exact walkthrough camera poses
  private real: RealSpot[] = [];
  private proj?: PhotoProjector;
  private lookDir = new THREE.Vector3();
  private padSeen = false;
  private lookVel = new THREE.Vector2();   // touch-look momentum (rad/s)
  private joyF = new THREE.Vector2();      // filtered joystick
  private joyEdge = 0;                     // seconds the stick has been pushed to the rim (auto-run)
  private bumpT = 0;
  private realIdx = -1;
  private realPhase: 'off' | 'walk' | 'glide' | 'show' = 'off';
  private realShow = true;   // false: just arrive at the photo pose (room list) and keep walking
  private glide?: { p0: THREE.Vector3; p1: THREE.Vector3; q0: THREE.Quaternion; q1: THREE.Quaternion; f0: number; f1: number; t: number; dur: number };

  constructor(private world: World) {
    world.onTick((dt) => { if (this.active && this.ready) this.tick(Math.min(dt, 0.05)); });
  }

  // ================================================================ loading
  private load(onProgress?: (p: number) => void) {
    if (this.loaded) return this.loaded;
    this.loaded = (async () => {
      const v = `?v=${__BUILD__}`;
      const [rj, cj] = await Promise.all([
        retry((b) => fetch(`${BASE}/rooms.json${v}${b}`).then((r) => { if (!r.ok) throw new Error(String(r.status)); return r.json(); })) as Promise<RoomsJson>,
        retry((b) => fetch(`${BASE}/colliders.json${v}${b}`).then((r) => { if (!r.ok) throw new Error(String(r.status)); return r.json(); })) as Promise<[number, number, number, number, string][]>,
      ]);
      this.data = rj;
      this.rooms = rj.rooms;
      const realP = fetch(`${BASE}/real/index.json${v}`).then((r) => (r.ok ? r.json() : null)).then((j) => (j?.spots ?? []) as RealSpot[]).catch(() => [] as RealSpot[]);
      this.boxes = cj.map(([x0, x1, y0, y1]) => [x0, x1, -y1, -y0] as Box);
      this.buildNav();

      const loader = new GLTFLoader();
      loader.setMeshoptDecoder(MeshoptDecoder);
      const gltf = await retry((b) => loader.loadAsync(`${BASE}/walk.glb${v}${b}`, (e) => e.total && onProgress?.(0.2 * e.loaded / e.total)));
      const tl = new THREE.TextureLoader();
      const suffix = IS_MOBILE ? '_m' : '';
      const names = new Set<string>();
      gltf.scene.traverse((o) => { const m = (o as THREE.Mesh).material as THREE.Material | undefined; if (m?.name?.startsWith('lm_')) names.add(m.name); });
      const maps = new Map<string, THREE.Texture>();
      let done = 0;
      const aniso = Math.min(IS_MOBILE ? 4 : 8, this.world.renderer.capabilities.getMaxAnisotropy());
      await Promise.all([...names].map(async (n) => {
        const t = await retry((b) => tl.loadAsync(`${BASE}/${n}${suffix}.webp${v}${b}`));
        t.colorSpace = THREE.SRGBColorSpace;
        t.flipY = false;
        t.anisotropy = aniso;
        maps.set(n, t);
        onProgress?.(0.2 + 0.7 * (++done / names.size));
      }));
      const lmMeshes: THREE.Mesh[] = [];
      gltf.scene.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh) return;
        const name = (mesh.material as THREE.Material).name;
        if (name.startsWith('lm_')) { mesh.material = new THREE.MeshBasicMaterial({ map: maps.get(name), toneMapped: false }); lmMeshes.push(mesh); }
        else if (name.startsWith('glass')) { mesh.material = new THREE.MeshBasicMaterial({ color: 0xd9e6ec, transparent: true, opacity: 0.1, depthWrite: false, side: THREE.DoubleSide, toneMapped: false }); mesh.renderOrder = 3; }
        else if (name.startsWith('sheer')) { mesh.material = new THREE.MeshBasicMaterial({ color: 0xf6f3ee, transparent: true, opacity: 0.6, depthWrite: false, side: THREE.DoubleSide, toneMapped: false }); mesh.renderOrder = 2; }
        mesh.matrixAutoUpdate = false;
        mesh.updateMatrix();
      });
      this.scene.add(gltf.scene);
      gltf.scene.updateMatrixWorld(true);

      // photoreal: project photographs back onto the flat (falls back to the lightmaps where no photo sees).
      // walk/hd = geometry-locked photos (blend everywhere); otherwise the loose AI photos (one, at its own spot).
      this.real = await realP;
      const hd = await fetch(`${BASE}/hd/index.json${v}`).then((r) => (r.ok ? r.json() : null)).then((j) => (j?.spots ?? null) as RealSpot[] | null).catch(() => null);
      const spots = hd?.length ? hd : this.real;
      if (spots.length) {
        const pj = new PhotoProjector(this.world.renderer);
        pj.setSpots(spots, !!hd?.length);
        pj.bakeDepth(lmMeshes);
        const d = this.data;
        const start = new THREE.Vector3(d.spawn[0], EYE, -d.spawn[1]);
        await pj.loadImages(hd?.length ? `${BASE}/hd` : `${BASE}/real`, hd?.length ? (IS_MOBILE ? '_m' : '') : (IS_MOBILE ? '_m' : '_p'), v, tl, aniso,
          hd?.length ? pj.nearest(start, undefined, 6) : []);
        for (const m of lmMeshes) {
          const old = m.material as THREE.MeshBasicMaterial;
          m.material = pj.material(old.map!);
          old.dispose();
        }
        this.proj = pj;
      }

      const view = await retry((b) => tl.loadAsync(`${BASE}/view${suffix}.jpg${v}${b}`));
      view.colorSpace = THREE.SRGBColorSpace;
      view.mapping = THREE.EquirectangularReflectionMapping;
      this.scene.background = view;
      this.scene.backgroundRotation.set(0, -Math.PI / 2, 0);
      if (!IS_MOBILE) this.addReflection();
      onProgress?.(1);
    })();
    return this.loaded;
  }

  private addReflection() {
    const xs = this.rooms.flatMap((r) => [r.rect[0], r.rect[1]]), ys = this.rooms.flatMap((r) => [r.rect[2], r.rect[3]]);
    const w = Math.max(...xs) - Math.min(...xs) + 1, d = Math.max(...ys) - Math.min(...ys) + 1;
    const cx = (Math.max(...xs) + Math.min(...xs)) / 2, cz = -(Math.max(...ys) + Math.min(...ys)) / 2;
    const rt = new THREE.WebGLRenderTarget(Math.round(innerWidth * 0.5), Math.round(innerHeight * 0.5), { type: THREE.HalfFloatType });
    this.reflRT = rt;
    const texMatrix = new THREE.Matrix4();
    const mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, toneMapped: false,
      uniforms: { tDiffuse: { value: rt.texture }, textureMatrix: { value: texMatrix }, opacity: { value: 0.15 } },
      vertexShader: 'uniform mat4 textureMatrix; varying vec4 vUv; void main(){ vUv = textureMatrix * vec4(position,1.0); gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
      fragmentShader: `uniform sampler2D tDiffuse; uniform float opacity; varying vec4 vUv;
        void main(){ vec2 uv = vUv.xy / vUv.w; vec3 c = vec3(0.0); float k = 0.0;
          for (int i=-2;i<=2;i++){ for(int j=-2;j<=2;j++){ float wgt = 1.0/(1.0+float(i*i+j*j)); c += texture2D(tDiffuse, uv + vec2(float(i),float(j))*0.0018).rgb*wgt; k+=wgt; } }
          c /= k; float l = dot(c, vec3(0.299,0.587,0.114));
          gl_FragColor = vec4(c, opacity * smoothstep(0.1, 0.9, l)); }`,
    });
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), mat);
    m.rotation.x = -Math.PI / 2;
    m.position.set(cx, 0.002, cz);
    m.renderOrder = 1;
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
    const inRoom = (x: number, z: number) => this.rooms.some((r) => x >= r.rect[0] - 0.06 && x <= r.rect[1] + 0.06 && -z >= r.rect[2] - 0.06 && -z <= r.rect[3] + 0.06);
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
    for (let r = 1; r < 40; r++) {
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
        const ng = g[k] + cst + (cl < 3 ? (3 - cl) * 0.6 : 0);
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

  async open(onProgress?: (p: number) => void, at: 'door' | 'balcony' = 'door') {
    if (this.active) { if (this.ready) this.place(at); return; }
    this.active = true;
    document.body.classList.add('walking');
    this.world.controls.enabled = false;
    this.world.overrideScene = { scene: this.scene, camera: this.camera };
    this.world.overrideResize = () => this.fit();
    this.dprMax = Math.min(devicePixelRatio, IS_MOBILE ? 1.5 : 1.75);
    this.dpr = this.dprMax;
    this.buildUi();
    this.fit();
    try {
      await this.load((p) => { onProgress?.(p); this.setLoading(p); });
    } catch {
      this.loaded = undefined;
      this.loadFailed();
      return;
    }
    if (!this.active) return;
    this.place(at);
    this.ready = true;
    this.setLoading(1);
    this.bindInput();
  }

  close() {
    this.exitReal();
    const wasActive = this.active;
    this.active = false;
    this.ready = false;
    this.path = [];
    this.keys.clear();
    this.joy.set(0, 0); this.joyF.set(0, 0); this.lookVel.set(0, 0);
    this.vel.set(0, 0);
    this.room = undefined;
    if (document.pointerLockElement) document.exitPointerLock?.();
    this.plock = false;
    this.disposers.splice(0).forEach((f) => f());
    this.ui?.remove(); this.ui = undefined; this.mini = undefined;
    document.body.classList.remove('walking');
    this.setForced(false);
    if (wasActive && IS_MOBILE) {
      try { (screen.orientation as ScreenOrientation & { unlock?: () => void })?.unlock?.(); } catch { /* not supported */ }
      if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
    }
    this.locked = false;
    this.world.overrideScene = undefined;
    this.world.overrideResize = undefined;
    this.world.controls.enabled = true;
    this.world.renderer.setPixelRatio(Math.min(devicePixelRatio, IS_MOBILE ? 1.6 : 2));
    this.world.resize();
  }

  /** Size the renderer; on a phone held upright (and no orientation lock) draw a rotated landscape view. */
  private fit() {
    if (!this.active) return;
    this.setForced(IS_MOBILE && innerHeight > innerWidth && !this.locked);
    const w = this.forced ? innerHeight : innerWidth, h = this.forced ? innerWidth : innerHeight;
    this.world.renderer.setPixelRatio(this.dpr);
    this.world.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    // natural wide lens (~82° horizontal desktop, ~90° phones) without fish-eye distortion
    const hfov = THREE.MathUtils.degToRad(IS_MOBILE ? 90 : 82);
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
    // rooms with a photoreal spot: walk to it and settle into its exact framing — the most photographic view of the room
    const si = this.real.findIndex((s) => s.room === id);
    if (si >= 0) { this.startReal(si, false); return; }
    const r = this.rooms.find((x) => x.id === id);
    if (!r || !this.clear) return;
    const a = this.cellOf(r.rect[0] + 0.15, -r.rect[3] + 0.15), b = this.cellOf(r.rect[1] - 0.15, -r.rect[2] - 0.15);
    const cx = (r.rect[0] + r.rect[1]) / 2, cz = -(r.rect[2] + r.rect[3]) / 2;
    let best: THREE.Vector2 | null = null, bs = -1e9;
    for (let j = Math.min(a[1], b[1]); j <= Math.max(a[1], b[1]); j++) for (let i = Math.min(a[0], b[0]); i <= Math.max(a[0], b[0]); i++) {
      if (!this.ok(i, j)) continue;
      const p = this.centre(i, j);
      const s = Math.min(this.clear[j * this.gw + i], 6) * CELL * 2.2 - Math.hypot(p.x - cx, p.y - cz) * 0.6;
      if (s > bs) { bs = s; best = p; }
    }
    if (!best) return;
    const corners = [[r.rect[0], -r.rect[2]], [r.rect[0], -r.rect[3]], [r.rect[1], -r.rect[2]], [r.rect[1], -r.rect[3]]];
    let far = corners[0], fd = -1;
    for (const c of corners) { const d = Math.hypot(c[0] - best.x, c[1] - best.y); if (d > fd) { fd = d; far = c; } }
    this.walkTo(best, Math.atan2(-(far[0] - best.x), -(far[1] - best.y)));
  }

  private walkTo(target: THREE.Vector2, face?: number) {
    const p = this.findPath(new THREE.Vector2(this.pos.x, this.pos.z), target);
    if (!p) return;
    this.path = p;
    this.pathFace = face;
    if (!p.length && face !== undefined) this.yawT = this.unwrap(face);
  }

  // ================================================================ UI
  private buildUi() {
    const H = this.hooks!;
    const ui = document.createElement('div');
    ui.className = 'walk-ui';
    ui.innerHTML = `
      <div class="w-top">
        <div class="w-room"><small>${H.t('title')}</small><b id="wRoom">${H.label('Living Room')}</b><span id="wDim"></span></div>
        <div class="w-btns">
          <button class="w-btn w-realbtn" id="wPhoto" hidden>📸 <span>${H.t('photo')}</span></button>
          <button class="w-btn" id="wBal">🌇 <span>${H.t('balcony')}</span></button>
          <button class="w-btn" id="wRooms">☰ <span>${H.t('rooms')}</span></button>
          <a class="w-btn w-enq" id="wEnq" target="_blank" rel="noopener">${H.t('enquire')}</a>
          <button class="w-btn w-x" id="wX" aria-label="${H.t('exit')}">✕ <span>${H.t('exit')}</span></button>
        </div>
      </div>
      <canvas class="w-mini" width="300" height="180" aria-label="Floor plan — tap a room to walk there"></canvas>
      <div class="w-list" hidden></div>
      <div class="joy" aria-label="Move"><i></i></div>
      <div class="w-cross" aria-hidden="true"></div>
      ${IS_MOBILE ? '' : `<div class="w-clickto">🖱️ ${H.t('clickLook')}</div>`}
      <div class="walk-keys">${IS_MOBILE ? H.t('hintTouch') : H.t('hintDesk')}</div>
      <div class="w-real" aria-hidden="true">
        <img class="w-real-img" alt="" decoding="async">
        <div class="w-real-bar">
          <button class="w-btn" id="wRealPrev" aria-label="Previous view">‹</button>
          <div class="w-real-cap"><b></b><small>${H.t('realNote')}</small></div>
          <button class="w-btn" id="wRealNext" aria-label="Next view">›</button>
          <button class="w-btn" id="wReal3D">${H.t('back3d')}</button>
        </div>
      </div>
      <div class="w-load"><div class="w-load-in"><small>${H.t('title')}</small><b>${H.t('loading')}</b><i><em></em></i><span>0%</span></div></div>`;
    document.body.appendChild(ui);
    this.ui = ui;
    this.mini = ui.querySelector('.w-mini') as HTMLCanvasElement;
    (ui.querySelector('#wEnq') as HTMLAnchorElement).href = H.enquireHref();
    (ui.querySelector('#wX') as HTMLElement).onclick = () => H.onExit();
    (ui.querySelector('#wBal') as HTMLElement).onclick = () => { this.hideList(); this.place('balcony'); };
    (ui.querySelector('#wPhoto') as HTMLElement).onclick = () => { this.hideList(); if (document.pointerLockElement) document.exitPointerLock(); this.startReal(this.nearestSpot()); };
    (ui.querySelector('#wRealPrev') as HTMLElement).onclick = () => this.stepReal(-1);
    (ui.querySelector('#wRealNext') as HTMLElement).onclick = () => this.stepReal(1);
    (ui.querySelector('#wReal3D') as HTMLElement).onclick = () => this.exitReal();
    const list = ui.querySelector('.w-list') as HTMLElement;
    (ui.querySelector('#wRooms') as HTMLElement).onclick = () => { list.hidden = !list.hidden; };
    this.mini.onclick = (e) => this.miniClick(e);
  }

  private fillList() {
    const H = this.hooks!, list = this.ui?.querySelector('.w-list') as HTMLElement | null;
    if (!list) return;
    const named = this.rooms.filter((r) => (r.dim || r.id === 'roadbalcony') && this.reachable(r));
    list.innerHTML = `<button data-door>🚪 ${H.t('entrance')}</button>` + named.map((r) => `<button data-r="${r.id}"${r.id === this.room?.id ? ' class="on"' : ''}>${H.label(r.name)}</button>`).join('');
    list.querySelectorAll<HTMLElement>('[data-r]').forEach((b) => (b.onclick = () => { this.hideList(); this.goRoom(b.dataset.r!); }));
    (list.querySelector('[data-door]') as HTMLElement).onclick = () => { this.hideList(); this.place('door'); };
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
  private hideList() { const l = this.ui?.querySelector('.w-list') as HTMLElement | null; if (l) l.hidden = true; }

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
      }).catch(() => { this.loaded = undefined; this.loadFailed(); });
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
    const ph = this.ui?.querySelector('#wPhoto') as HTMLElement | null;
    if (ph) ph.hidden = !this.real.length;
    this.ui?.querySelectorAll<HTMLElement>('.w-list [data-r]').forEach((b) => b.classList.toggle('on', b.dataset.r === r?.id));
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
      g.fillStyle = on ? 'rgba(211,154,106,.55)' : this.reachable(r) ? 'rgba(255,255,255,.12)' : 'rgba(255,255,255,.03)';
      g.strokeStyle = 'rgba(255,255,255,.45)'; g.lineWidth = 1;
      const x = X(r.rect[0]), y = Y(r.rect[3]), w = X(r.rect[1]) - x, h = Y(r.rect[2]) - y;
      g.fillRect(x, y, w, h); g.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
    }
    const px = X(this.pos.x), py = Y(-this.pos.z), a = -this.yaw;
    g.fillStyle = 'rgba(255,214,160,.38)';
    g.beginPath(); g.moveTo(px, py); g.arc(px, py, 28, -Math.PI / 2 + a - 0.62, -Math.PI / 2 + a + 0.62); g.closePath(); g.fill();
    g.fillStyle = '#fff'; g.strokeStyle = '#d39a6a'; g.lineWidth = 2.5;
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
      if (['w', 'a', 's', 'd', 'q', 'e', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright', 'shift'].includes(k)) { if (k !== 'shift') this.exitReal(); this.keys.add(k); this.path = []; e.preventDefault(); }
      if (k === 'escape' && this.realPhase !== 'off') { this.exitReal(); return; }
      if (k === 'escape' && !this.plock) this.hooks?.onExit();
    });
    on(window, 'keyup', (e: KeyboardEvent) => this.keys.delete(e.key.toLowerCase()));
    on(window, 'blur', () => this.keys.clear());

    // ---- joystick (fixed pad, or floating wherever the left thumb lands)
    const joy = this.ui!.querySelector('.joy') as HTMLElement, knob = joy.querySelector('i') as HTMLElement;
    let jid: number | null = null;
    let fl: { id: number; cx: number; cy: number } | null = null;
    const JR = 66;                                      // joystick radius in px
    const setStick = (x: number, y: number, rad: number) => {
      const l = Math.hypot(x, y);
      if (l > 1) { x /= l; y /= l; }
      this.joy.set(x, y);
      knob.style.transform = `translate(${x * rad * 0.55}px, ${y * rad * 0.55}px)`;
    };
    const flStart = (e: PointerEvent, v: { x: number; y: number }) => {
      e.preventDefault();
      this.exitReal(); this.hideList(); this.path = []; this.lookVel.set(0, 0);
      fl = { id: e.pointerId, cx: v.x, cy: v.y };
      c.setPointerCapture?.(e.pointerId);
      joy.style.left = `${v.x - JR}px`; joy.style.top = `${v.y - JR}px`; joy.style.bottom = 'auto';
      joy.classList.add('on', 'float');
      setStick(0, 0, JR);
      navigator.vibrate?.(6);
    };
    const flMove = (e: PointerEvent) => {
      if (!fl) return;
      const v = this.toView(e.clientX, e.clientY);
      let dx = v.x - fl.cx, dy = v.y - fl.cy;
      // drag past the rim and the stick follows the thumb, so you never "run off" it
      const d = Math.hypot(dx, dy);
      if (d > JR * 1.35) { const k = (d - JR * 1.35) / d; fl.cx += dx * k; fl.cy += dy * k; dx = v.x - fl.cx; dy = v.y - fl.cy; joy.style.left = `${fl.cx - JR}px`; joy.style.top = `${fl.cy - JR}px`; }
      setStick(dx / JR, dy / JR, JR);
    };
    const flEnd = () => {
      fl = null; this.joy.set(0, 0); knob.style.transform = '';
      joy.classList.remove('on', 'float'); joy.style.left = joy.style.top = joy.style.bottom = '';
    };
    let look: { id: number; x: number; y: number; moved: number; t: number; lt: number } | null = null;
    // desktop: game mouse-look (pointer lock) — click once, then just move the mouse; Esc frees the cursor
    on(document, 'pointerlockchange', () => {
      this.plock = document.pointerLockElement === c;
      this.ui?.classList.toggle('w-locked', this.plock);
    });
    on(document, 'mousemove', (e: MouseEvent) => {
      if (!this.plock) return;
      if (this.realPhase !== 'off' && Math.abs(e.movementX) + Math.abs(e.movementY) > 6) this.exitReal();
      const s2 = 0.0021 * (this.camera.fov / 60);
      this.yawT -= e.movementX * s2;
      this.pitchT = THREE.MathUtils.clamp(this.pitchT - e.movementY * s2, -1.3, 1.3);
    });
    on(c, 'pointerdown', (e: PointerEvent) => {
      if (!IS_MOBILE && e.pointerType === 'mouse') {
        if (!this.plock) { this.hideList(); c.requestPointerLock?.(); return; }
        // locked: a click walks to the floor spot under the centre crosshair
        const w = this.forced ? innerHeight : innerWidth, h = this.forced ? innerWidth : innerHeight;
        this.tapWalk(w / 2, h / 2);
        return;
      }
      // phones: a thumb anywhere on the lower-left of the screen grabs a floating joystick right where it lands
      if (IS_MOBILE && e.pointerType === 'touch' && !fl && jid === null) {
        const v0 = this.toView(e.clientX, e.clientY);
        const w = this.forced ? innerHeight : innerWidth, h = this.forced ? innerWidth : innerHeight;
        if (v0.x < w * 0.38 && v0.y > h * 0.32) { flStart(e, v0); return; }
      }
      if (look) return;
      const v = this.toView(e.clientX, e.clientY);
      this.lookVel.set(0, 0);
      look = { id: e.pointerId, x: v.x, y: v.y, moved: 0, t: performance.now(), lt: performance.now() };
      c.setPointerCapture?.(e.pointerId);
      this.hideList();
    });
    on(c, 'pointermove', (e: PointerEvent) => {
      if (fl && e.pointerId === fl.id) { flMove(e); return; }
      if (!look || e.pointerId !== look.id) return;
      // every sample the touchscreen took since the last frame (120 Hz panels), not just the last one: no stepping
      const evs = (e.getCoalescedEvents?.() ?? []).length ? e.getCoalescedEvents() : [e];
      let tx = 0, ty = 0;
      for (const ev of evs) {
        const v = this.toView(ev.clientX, ev.clientY);
        tx += v.x - look.x; ty += v.y - look.y; look.x = v.x; look.y = v.y;
      }
      look.moved += Math.abs(tx) + Math.abs(ty);
      if (this.realPhase !== 'off' && look.moved > 14) this.exitReal();
      const s = (IS_MOBILE ? 0.0058 : 0.0032) * (this.camera.fov / 60);
      this.yawT += tx * s;
      this.pitchT = THREE.MathUtils.clamp(this.pitchT + ty * s, -1.25, 1.25);
      // track the swipe speed for a little momentum after the finger lifts
      const now = performance.now(), dtm = Math.max(8, now - look.lt);
      const k = Math.min(1, dtm / 60);
      this.lookVel.x += ((tx * s) / (dtm / 1000) - this.lookVel.x) * k;
      this.lookVel.y += ((ty * s) / (dtm / 1000) - this.lookVel.y) * k;
      look.lt = now;
      if (look.moved > 8) this.path = [];
    });
    const up = (e: PointerEvent) => {
      if (fl && e.pointerId === fl.id) { flEnd(); return; }
      if (!look || e.pointerId !== look.id) return;
      const tap = look.moved < 8 && performance.now() - look.t < 350;
      const v = { x: look.x, y: look.y };
      // glide on only after a real flick (finger still moving when lifted), never after a slow, careful drag
      const fresh = performance.now() - look.lt < 50;
      if (!IS_MOBILE || !fresh || tap) this.lookVel.set(0, 0);
      else { const m = this.lookVel.length(); if (m > 3.2) this.lookVel.multiplyScalar(3.2 / m); }
      look = null;
      if (tap && (IS_MOBILE || e.detail >= 2)) { this.tapWalk(v.x, v.y); navigator.vibrate?.(8); }
    };
    on(c, 'pointerup', up);
    on(c, 'pointercancel', up);
    on(c, 'wheel', (e: WheelEvent) => { this.pitchT = THREE.MathUtils.clamp(this.pitchT - e.deltaY * 0.0015, -1.25, 1.25); }, { passive: true });
    on(document, 'fullscreenchange', () => { if (!document.fullscreenElement) this.locked = false; this.fit(); });

    const jmove = (e: PointerEvent) => {
      if (e.pointerId !== jid) return;
      const rc = joy.getBoundingClientRect();
      const ctr = this.toView(rc.left + rc.width / 2, rc.top + rc.height / 2), v = this.toView(e.clientX, e.clientY);
      const rad = Math.min(rc.width, rc.height) / 2;
      setStick((v.x - ctr.x) / rad, (v.y - ctr.y) / rad, rad);
    };
    on(joy, 'pointerdown', (e: PointerEvent) => { e.stopPropagation(); e.preventDefault(); if (fl) return; this.exitReal(); jid = e.pointerId; joy.setPointerCapture(e.pointerId); joy.classList.add('on'); this.path = []; this.hideList(); this.lookVel.set(0, 0); navigator.vibrate?.(6); jmove(e); });
    on(joy, 'pointermove', jmove);
    const jend = (e: PointerEvent) => { if (e.pointerId !== jid) return; jid = null; this.joy.set(0, 0); knob.style.transform = ''; joy.classList.remove('on'); };
    on(joy, 'pointerup', jend);
    on(joy, 'pointercancel', jend);
    setTimeout(() => this.ui?.querySelector('.walk-keys')?.classList.add('fade'), 8000);
  }

  // ================================================================ photoreal mode
  private nearestSpot() {
    if (!this.real.length) return -1;
    let best = 0, bd = 1e9;
    this.real.forEach((s, i) => {
      const d = Math.hypot(s.pos[0] - this.pos.x, -s.pos[1] - this.pos.z) + (s.room === this.room?.id ? 0 : 6);
      if (d < bd) { bd = d; best = i; }
    });
    return best;
  }

  /** go to a photoreal spot: walk there through the flat, glide into the exact camera pose, then the photo fades in */
  private startReal(i: number, show = true) {
    this.realShow = show;
    if (i < 0 || !this.real[i]) return;
    const s = this.real[i];
    this.realIdx = i;
    const img = this.ui!.querySelector('.w-real-img') as HTMLImageElement;
    if (show) this.ui!.classList.add('w-realmode');
    const src = `${BASE}/real/${s.key}${IS_MOBILE ? '_m' : ''}.webp?v=${__BUILD__}`;
    if (!img.src.endsWith(src)) { img.classList.remove('in'); img.src = src; }
    (this.ui!.querySelector('.w-real-cap b') as HTMLElement).textContent = this.hooks!.label(s.label ?? "");
    this.keys.clear(); this.joy.set(0, 0); this.joyF.set(0, 0); this.lookVel.set(0, 0); this.vel.set(0, 0);
    const tgt = new THREE.Vector2(s.pos[0], -s.pos[1]);
    const near = tgt.distanceTo(new THREE.Vector2(this.pos.x, this.pos.z)) < 1.2 || s.room === this.room?.id;
    if (!near) {
      const c = this.cellOf(tgt.x, tgt.y), f = this.nearestFree(c[0], c[1], true);
      const p = f && this.findPath(new THREE.Vector2(this.pos.x, this.pos.z), this.centre(f[0], f[1]));
      if (p && p.length) { this.path = p; this.pathFace = undefined; this.realPhase = 'walk'; return; }
    }
    this.beginGlide();
  }

  private beginGlide() {
    const s = this.real[this.realIdx];
    if (!s) { this.realPhase = 'off'; return; }
    this.path = [];
    const p1 = new THREE.Vector3(s.pos[0], s.pos[2], -s.pos[1]);
    const t1 = new THREE.Vector3(s.target[0], s.target[2], -s.target[1]);
    const m = new THREE.Matrix4().lookAt(p1, t1, new THREE.Vector3(0, 1, 0));
    const q1 = new THREE.Quaternion().setFromRotationMatrix(m);
    // match the photo's lens: 90° wide on a 16:9 frame, cropped like object-fit: cover
    const asp = this.camera.aspect, h = Math.tan(THREE.MathUtils.degToRad(s.hfov) / 2);
    const f1 = this.realShow ? THREE.MathUtils.radToDeg(2 * Math.atan(asp >= 16 / 9 ? h / asp : h / (16 / 9))) : this.camera.fov;
    const d = this.camera.position.distanceTo(p1);
    this.glide = { p0: this.camera.position.clone(), p1, q0: this.camera.quaternion.clone(), q1, f0: this.camera.fov, f1, t: 0, dur: THREE.MathUtils.clamp(0.9 + d * 0.5, 1.1, 2.6) };
    this.realPhase = 'glide';
    this.ui!.querySelector('.w-real')!.classList.remove('show');
  }

  private realTick(dt: number) {
    const g = this.glide;
    if (this.realPhase === 'glide' && g) {
      g.t = Math.min(1, g.t + dt / g.dur);
      const e = g.t < 0.5 ? 4 * g.t ** 3 : 1 - Math.pow(-2 * g.t + 2, 3) / 2;
      this.camera.position.lerpVectors(g.p0, g.p1, e);
      this.camera.quaternion.slerpQuaternions(g.q0, g.q1, e);
      this.camera.fov = g.f0 + (g.f1 - g.f0) * e;
      this.camera.updateProjectionMatrix();
      this.camera.updateMatrixWorld();
      this.proj?.update(this.camera.position, this.real[this.realIdx]?.room, this.camera.getWorldDirection(this.lookDir));
      if (g.t >= 1 && !this.realShow) { this.exitReal(); this.adapt(dt); return; }
      if (g.t >= 1) {
        this.realPhase = 'show';
        const ov = this.ui!.querySelector('.w-real') as HTMLElement, img = ov.querySelector('img') as HTMLImageElement;
        const reveal = () => { ov.classList.add('show'); img.classList.add('in'); };
        if (img.complete && img.naturalWidth) reveal(); else img.decode().then(reveal).catch(reveal);
      }
    }
    this.adapt(dt);
  }

  private stepReal(d: number) {
    if (!this.real.length) return;
    const n = (Math.max(0, this.realIdx) + d + this.real.length) % this.real.length;
    const ov = this.ui!.querySelector('.w-real') as HTMLElement;
    ov.classList.remove('show');
    setTimeout(() => this.startReal(n), 380);
  }

  private exitReal() {
    if (this.realPhase === 'off') return;
    this.realPhase = 'off';
    this.glide = undefined;
    this.ui?.querySelector('.w-real')?.classList.remove('show');
    this.ui?.classList.remove('w-realmode');
    // hand the camera back to the walker where it stands
    const e = new THREE.Euler().setFromQuaternion(this.camera.quaternion, 'YXZ');
    this.yaw = this.yawT = e.y; this.pitch = this.pitchT = THREE.MathUtils.clamp(e.x, -1.25, 1.25);
    const c = this.cellOf(this.camera.position.x, this.camera.position.z), f = this.nearestFree(c[0], c[1], true);
    if (f) { const v = this.centre(f[0], f[1]); this.pos.set(v.x, EYE, v.y); }
    this.path = [];
    this.fit();
  }

  private tapWalk(vx: number, vy: number) {
    const w = this.forced ? innerHeight : innerWidth, h = this.forced ? innerWidth : innerHeight;
    this.rcaster.setFromCamera(new THREE.Vector2((vx / w) * 2 - 1, -(vy / h) * 2 + 1), this.camera);
    const hit = new THREE.Vector3();
    if (!this.rcaster.ray.intersectPlane(this.floorPlane, hit) || hit.distanceTo(this.pos) > 16) return;
    this.walkTo(new THREE.Vector2(hit.x, hit.z));
  }

  // ================================================================ simulation
  /** controller buttons; sticks are read in tick(). Returns true if the frame was taken over by a button action. */
  private padButtons(): boolean {
    const g = gamepad;
    if (g.hit(Btn.Menu)) { this.hooks?.onExit(); return true; }
    if (this.realPhase === 'show' || this.realPhase === 'glide') {
      if (g.hit(Btn.Left) || g.hit(Btn.LB)) { this.stepReal(-1); g.rumble(0.1, 0.15, 40); }
      else if (g.hit(Btn.Right) || g.hit(Btn.RB)) { this.stepReal(1); g.rumble(0.1, 0.15, 40); }
      else if (g.hit(Btn.B) || g.hit(Btn.A) || Math.hypot(g.move.x, g.move.y) > 0.35 || Math.hypot(g.look.x, g.look.y) > 0.5) { this.exitReal(); return false; }
      return (this.realPhase as string) !== 'off';
    }
    if (g.hit(Btn.B)) {
      const l = this.ui?.querySelector('.w-list') as HTMLElement | null;
      if (l && !l.hidden) this.hideList(); else this.hooks?.onExit();
      return true;
    }
    if (g.hit(Btn.A) && this.real.length) { this.hideList(); this.startReal(this.nearestSpot()); return true; }
    if (g.hit(Btn.X)) { this.hideList(); this.place('balcony'); g.rumble(0.2, 0.2, 60); return true; }
    if (g.hit(Btn.View)) { this.hideList(); this.place('door'); return true; }
    if (g.hit(Btn.Y)) { (this.ui?.querySelector('#wRooms') as HTMLElement | null)?.click(); return true; }
    if (g.hit(Btn.LB) || g.hit(Btn.RB)) {
      const order = this.rooms.filter((r) => this.reachable(r));
      if (order.length) {
        const i = Math.max(0, order.findIndex((r) => r.id === this.room?.id));
        const n = order[(i + (g.hit(Btn.RB) ? 1 : -1) + order.length) % order.length];
        this.hideList(); this.goRoom(n.id); g.rumble(0.1, 0.2, 50);
      }
      return true;
    }
    if (g.hit(Btn.Left)) { this.yawT += Math.PI / 4; this.path = []; }
    if (g.hit(Btn.Right)) { this.yawT -= Math.PI / 4; this.path = []; }
    return false;
  }

  private tick(dt: number) {
    const pad = gamepad.poll(dt);
    if (pad) {
      if (!this.padSeen) { this.padSeen = true; this.ui?.classList.add('w-pad'); const k = this.ui?.querySelector('.walk-keys'); if (k) { k.innerHTML = this.padHint(); k.classList.remove('fade'); setTimeout(() => k.classList.add('fade'), 9000); } }
      if (this.padButtons()) { if (this.realPhase === 'glide' || this.realPhase === 'show') { this.realTick(dt); this.drawMini(); } else { this.apply(); this.drawMini(); } return; }
    }
    if (this.realPhase === 'glide' || this.realPhase === 'show') { this.realTick(dt); this.drawMini(); return; }
    if (this.realPhase === 'walk' && !this.path.length) this.beginGlide();
    const k = this.keys;
    let f = 0, s = 0;
    if (k.has('w') || k.has('arrowup')) f += 1;
    if (k.has('s') || k.has('arrowdown')) f -= 1;
    if (k.has('d') || k.has('e')) s += 1;
    if (k.has('a') || k.has('q')) s -= 1;
    if (k.has('arrowleft')) this.yawT += 1.9 * dt;
    if (k.has('arrowright')) this.yawT -= 1.9 * dt;
    // touch joystick: low-pass so a jittery thumb never makes the camera shudder, curve for fine control
    this.joyF.lerp(this.joy, 1 - Math.exp(-18 * dt));
    if (this.joy.lengthSq() === 0 && this.joyF.lengthSq() < 1e-4) this.joyF.set(0, 0);
    const jl = this.joyF.length();
    if (jl > 0.1) {
      const m = Math.pow((jl - 0.1) / 0.9, 1.5) / jl;
      f += -this.joyF.y * m; s += this.joyF.x * m;
    }
    // hold the stick at the rim for a moment to break into a jog (like mobile games)
    this.joyEdge = this.joy.length() > 0.93 ? this.joyEdge + dt : 0;
    const touchRun = Math.min(1, Math.max(0, (this.joyEdge - 0.6) / 0.5));
    this.ui?.querySelector('.joy')?.classList.toggle('run', touchRun > 0.5);
    // touch-look momentum after a flick, decays in ~0.3 s
    if (this.lookVel.lengthSq() > 1e-4) {
      this.yawT += this.lookVel.x * dt;
      this.pitchT = THREE.MathUtils.clamp(this.pitchT + this.lookVel.y * dt, -1.25, 1.25);
      this.lookVel.multiplyScalar(Math.exp(-9 * dt));
    } else this.lookVel.set(0, 0);
    let speed = THREE.MathUtils.lerp(k.has('shift') ? RUN : WALK, RUN * 0.85, touchRun);
    if (pad) {
      const g = gamepad;
      if (Math.hypot(g.move.x, g.move.y) > 0.01) { f += -g.move.y; s += g.move.x; this.path = []; this.hideList(); }
      if (g.down(Btn.Up)) { f += 1; this.path = []; }
      if (g.down(Btn.Down)) { f -= 1; this.path = []; }
      // look: expo-shaped stick, turn rate ramps up over ~0.6 s of holding so small nudges stay precise
      const ramp = 0.55 + 0.45 * Math.min(1, g.lookHeld / 0.6);
      if (g.look.x || g.look.y) {
        this.yawT -= g.look.x * 2.7 * ramp * dt;
        this.pitchT = THREE.MathUtils.clamp(this.pitchT - g.look.y * 1.7 * ramp * dt, -1.25, 1.25);
        if (Math.abs(g.look.x) > 0.05) this.path = [];
      }
      speed = THREE.MathUtils.lerp(speed, RUN, g.run) * (1 - 0.55 * g.slow);
    }
    const want = new THREE.Vector2();
    const mag = Math.min(1, Math.hypot(f, s));
    if (mag > 0.01) {
      const a = Math.atan2(s, f);
      want.set(-Math.sin(this.yaw - a), -Math.cos(this.yaw - a)).multiplyScalar(speed * mag);
    } else if (this.path.length) {
      const p = this.path[0];
      const dx = p.x - this.pos.x, dz = p.y - this.pos.z, d = Math.hypot(dx, dz);
      if (d < 0.12) {
        this.path.shift();
        if (!this.path.length && this.pathFace !== undefined) { this.yawT = this.unwrap(this.pathFace); this.pathFace = undefined; }
      } else {
        const last = this.path.length === 1;
        want.set(dx / d, dz / d).multiplyScalar(WALK * (last ? Math.min(1, 0.3 + d * 0.9) : 1));
        if (!last || d > 0.6) this.yawT = this.unwrap(Math.atan2(-dx, -dz));
        this.pitchT += (-0.04 - this.pitchT) * Math.min(1, dt * 3);
      }
    }
    const acc = want.lengthSq() > this.vel.lengthSq() ? 9 : 7;
    this.vel.lerp(want, 1 - Math.exp(-acc * dt));
    if (this.vel.lengthSq() > 1e-6) {
      const ox = this.pos.x, oz = this.pos.z;
      this.move(this.vel.x * dt, this.vel.y * dt);
      // controller: a soft thud when you walk into a wall or furniture
      this.bumpT = Math.max(0, this.bumpT - dt);
      if (pad && mag > 0.3 && this.vel.length() > 0.6 && Math.hypot(this.pos.x - ox, this.pos.z - oz) < this.vel.length() * dt * 0.35 && !this.bumpT) { gamepad.rumble(0.25, 0.1, 70); this.bumpT = 0.8; }
      this.bob += dt * 8.5 * Math.min(1, this.vel.length() / WALK);
    }
    this.unstick();
    const kl = 1 - Math.exp(-(IS_MOBILE ? 16 : 22) * dt);
    const turn = (this.path.length ? 0.35 : 1);
    this.yaw += (this.yawT - this.yaw) * kl * turn;
    this.pitch += (this.pitchT - this.pitch) * kl;
    this.apply();
    this.drawMini();
    this.adapt(dt);
  }

  private padHint() {
    return '🎮 <b>Left stick</b> walk · <b>Right stick</b> look · <b>RT</b> run · <b>LT</b> slow · <b>LB/RB</b> rooms · <b>Ⓐ</b> photo view · <b>Ⓧ</b> balcony · <b>Ⓨ</b> room list · <b>Ⓑ</b> back';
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
    this.proj?.update(this.camera.position, this.room?.id, this.camera.getWorldDirection(this.lookDir));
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
