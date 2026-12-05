import * as THREE from 'three';

/**
 * Photoreal walk-in: image-based rendering.
 *
 * Two photo sets can drive it:
 *  - "exact" (walk/hd): photoreal images made from Cycles renders of this very 3D flat with the AI locked to each
 *    render's depth, so every pixel lines up with the geometry. The nearest K photos are depth-tested and blended
 *    everywhere you walk, weighted by how close each photo's viewing ray is to yours: the whole flat is photoreal.
 *  - "loose" (walk/real): free AI photos whose furniture does not match the model's shapes. Projected from anywhere but
 *    their own camera they would smear, so only one is shown, near its own camera and facing its way.
 * Surfaces no photo sees fall back to the baked lightmap. Photos and their depth maps load lazily, nearest first.
 */
export type RealSpot = { key: string; room: string; label?: string; pos: [number, number, number]; target: [number, number, number]; hfov: number; gpt?: boolean };

const K = 6;          // photos sampled per pixel; 2K+1 texture units stays under the 16 every GPU has
const DEP_W = 960, DEP_H = 540;
const KEEP = 14;      // photos kept on the GPU at once (nearest), the rest are released

type Cam = { s: RealSpot; cam: THREE.PerspectiveCamera; vp: THREE.Matrix4; img?: THREE.Texture; dep?: THREE.WebGLRenderTarget; loading?: boolean; used: number };

export class PhotoProjector {
  cams: Cam[] = [];
  exact = false;
  readonly uniforms = {
    pvp: { value: Array.from({ length: K }, () => new THREE.Matrix4()) },
    pcam: { value: Array.from({ length: K }, () => new THREE.Vector3()) },
    pon: { value: new Array<number>(K).fill(0) },
    pw: { value: new Array<number>(K).fill(1) },     // per-photo trust: the photoreal GPT shots outweigh the older ones
    pimg0: { value: null as THREE.Texture | null }, pimg1: { value: null as THREE.Texture | null }, pimg2: { value: null as THREE.Texture | null },
    pimg3: { value: null as THREE.Texture | null }, pimg4: { value: null as THREE.Texture | null }, pimg5: { value: null as THREE.Texture | null },
    pdep0: { value: null as THREE.Texture | null }, pdep1: { value: null as THREE.Texture | null }, pdep2: { value: null as THREE.Texture | null },
    pdep3: { value: null as THREE.Texture | null }, pdep4: { value: null as THREE.Texture | null }, pdep5: { value: null as THREE.Texture | null },
    eye: { value: new THREE.Vector3() },
    real: { value: 0 },
    exact: { value: 0 },
  };
  private active: number[] = [];
  private weight = 0;
  private frame = 0;
  private depthScene?: THREE.Scene;
  private depthMat?: THREE.ShaderMaterial;
  private src?: { base: string; suffix: string; v: string; loader: THREE.TextureLoader; aniso: number };
  private _dir = new THREE.Vector3();
  private _cd = new THREE.Vector3();

  constructor(private renderer: THREE.WebGLRenderer) {}

  /** cameras exactly as the photos were rendered: hfov on a 16:9 frame (Blender z-up → three y-up) */
  setSpots(spots: RealSpot[], exact = false) {
    this.exact = exact;
    this.uniforms.exact.value = exact ? 1 : 0;
    this.cams = spots.map((s) => {
      const asp = 16 / 9;
      const vf = THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(s.hfov) / 2) / asp));
      const cam = new THREE.PerspectiveCamera(vf, asp, 0.05, 40);
      cam.position.set(s.pos[0], s.pos[2], -s.pos[1]);
      cam.lookAt(s.target[0], s.target[2], -s.target[1]);
      cam.updateMatrixWorld(true);
      cam.updateProjectionMatrix();
      const vp = new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
      return { s, cam, vp, used: 0 };
    });
  }

  /** geometry used for the depth test (each photo's depth map is drawn when that photo is first needed) */
  bakeDepth(meshes: THREE.Mesh[]) {
    const scene = new THREE.Scene();
    const mat = new THREE.ShaderMaterial({
      side: THREE.DoubleSide,
      uniforms: { cpos: { value: new THREE.Vector3() } },
      vertexShader: 'varying vec3 vW; void main(){ vec4 w = modelMatrix*vec4(position,1.0); vW = w.xyz; gl_Position = projectionMatrix*viewMatrix*w; }',
      fragmentShader: 'uniform vec3 cpos; varying vec3 vW; void main(){ gl_FragColor = vec4(length(vW - cpos), 0.0, 0.0, 1.0); }',
    });
    for (const m of meshes) { const p = new THREE.Mesh(m.geometry, mat); p.matrixAutoUpdate = false; p.matrix.copy(m.matrixWorld); p.matrixWorld.copy(m.matrixWorld); scene.add(p); }
    this.depthScene = scene; this.depthMat = mat;
  }
  private drawDepth(c: Cam) {
    if (c.dep || !this.depthScene || !this.depthMat) return;
    c.dep = new THREE.WebGLRenderTarget(DEP_W, DEP_H, { type: THREE.HalfFloatType, magFilter: THREE.NearestFilter, minFilter: THREE.NearestFilter, depthBuffer: true });
    const r = this.renderer;
    const prevRT = r.getRenderTarget(), prevClear = r.getClearColor(new THREE.Color()), prevA = r.getClearAlpha();
    r.setClearColor(new THREE.Color(1000, 0, 0), 1);
    this.depthMat.uniforms.cpos.value.copy(c.cam.position);
    r.setRenderTarget(c.dep); r.clear(); r.render(this.depthScene, c.cam);
    r.setRenderTarget(prevRT); r.setClearColor(prevClear, prevA);
  }

  /** remember where photos come from; with `eager`, load the given ones now (await) */
  async loadImages(base: string, suffix: string, v: string, loader: THREE.TextureLoader, aniso: number, eager: number[] = []) {
    this.src = { base, suffix, v, loader, aniso };
    await Promise.all(eager.map((i) => this.fetch(i)));
  }
  private fetch(i: number) {
    const c = this.cams[i];
    if (!c || c.img || c.loading || !this.src) return Promise.resolve();
    c.loading = true;
    const { base, suffix, v, loader, aniso } = this.src;
    return loader.loadAsync(`${base}/${c.s.key}${suffix}.webp${v}`).then((t) => {
      t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = aniso; t.generateMipmaps = true;
      c.img = t;
    }).catch(() => undefined).finally(() => { c.loading = false; });
  }
  /** spots nearest a point (room-aware), for warming up the first view */
  nearest(eye: THREE.Vector3, room?: string, n = K) {
    return this.cams.map((c, i) => ({ i, d: c.cam.position.distanceTo(eye) + (c.s.room === room ? 0 : 2.5) })).sort((a, b) => a.d - b.d).slice(0, n).map((r) => r.i);
  }

  update(eye: THREE.Vector3, room?: string, dir?: THREE.Vector3) {
    this.uniforms.eye.value.copy(eye);
    this.frame++;
    if (this.exact) this.updateExact(eye, room, dir);
    else this.updateLoose(eye, dir);
  }

  /** exact photos: blend the K nearest that face the way you look; load the next few ahead */
  private updateExact(eye: THREE.Vector3, room?: string, dir?: THREE.Vector3) {
    const f = dir ?? this._dir.set(0, 0, -1);
    const rank = this.cams.map((c, i) => {
      c.cam.getWorldDirection(this._cd);
      const face = f.dot(this._cd);            // photos looking away from your view see little of it
      return { i, d: c.cam.position.distanceTo(eye) + (c.s.room === room ? 0 : 2.5) + (1 - face) * 1.2 - (c.s.gpt ? 0.9 : 0) };
    }).sort((a, b) => a.d - b.d);
    for (const r of rank.slice(0, K + 4)) this.fetch(r.i);
    const ready = rank.filter((r) => this.cams[r.i].img).slice(0, K).map((r) => r.i);
    for (const i of ready) { this.drawDepth(this.cams[i]); this.cams[i].used = this.frame; }
    this.evict();
    this.uniforms.real.value = 1;
    this.bind(ready);
  }

  /** loose AI photos: only one, only near its own camera and facing its way, with a soft fade */
  private updateLoose(eye: THREE.Vector3, dir?: THREE.Vector3) {
    const f = dir ?? this._dir.set(0, 0, -1);
    let best = -1, bw = 0;
    this.cams.forEach((c, i) => {
      const d = c.cam.position.distanceTo(eye);
      if (d > 0.9) return;
      c.cam.getWorldDirection(this._cd);
      const near = 1 - THREE.MathUtils.smoothstep(d, 0.12, 0.85);
      const facing = THREE.MathUtils.smoothstep(f.dot(this._cd), Math.cos(THREE.MathUtils.degToRad(42)), Math.cos(THREE.MathUtils.degToRad(12)));
      const w = near * facing;
      if (w > bw) { bw = w; best = i; }
    });
    if (best >= 0) { this.fetch(best); this.drawDepth(this.cams[best]); }
    if (best >= 0 && !this.cams[best].img) best = -1;
    this.weight += ((best >= 0 ? bw : 0) - this.weight) * 0.18;
    if (best >= 0 && best !== this.active[0]) {
      if (this.weight > 0.04) this.weight = 0;   // switching photos: restart the fade from the clean 3D view
      this.bind([best]);
    }
    this.uniforms.real.value = this.weight < 0.01 ? 0 : this.weight;
  }

  private bind(rank: number[]) {
    if (rank.join() === this.active.join()) return;
    this.active = rank;
    const u = this.uniforms as unknown as Record<string, { value: unknown }>;
    for (let k = 0; k < K; k++) {
      const c = this.cams[rank[k]];
      this.uniforms.pon.value[k] = c ? 1 : 0;
      this.uniforms.pw.value[k] = c?.s.gpt ? 8 : 1;
      if (c) { this.uniforms.pvp.value[k].copy(c.vp); this.uniforms.pcam.value[k].copy(c.cam.position); }
      u[`pimg${k}`].value = c?.img ?? null;
      u[`pdep${k}`].value = c?.dep?.texture ?? null;
    }
  }

  /** keep GPU memory flat: release the photos used longest ago beyond KEEP */
  private evict() {
    const held = this.cams.filter((c) => c.img && !this.active.includes(this.cams.indexOf(c)));
    if (held.length + this.active.length <= KEEP) return;
    held.sort((a, b) => a.used - b.used);
    for (const c of held.slice(0, held.length + this.active.length - KEEP)) {
      c.img?.dispose(); c.img = undefined;
      c.dep?.dispose(); c.dep = undefined;
    }
  }

  material(lightmap: THREE.Texture) {
    const samp = (k: number) => `
      if (pon[${k}] > 0.5) {
        vec4 c = pvp[${k}] * vec4(vW, 1.0);
        if (c.w > 0.0) {
          vec2 uv = c.xy / c.w * 0.5 + 0.5;
          if (uv.x > 0.0 && uv.x < 1.0 && uv.y > 0.0 && uv.y < 1.0) {
            vec3 toC = pcam[${k}] - vW; float d = length(toC); toC /= d;
            float dd = texture2D(pdep${k}, uv).r;
            float facing = dot(N, toC);
            // at a photo's own camera the photo is exact as it is: no visibility test there
            float atCam = 1.0 - smoothstep(0.06, 0.45, length(eye - pcam[${k}]));
            if (atCam > 0.5 || (d < dd + mix(0.04, 0.07, exact) + mix(0.012, 0.025, exact) * d && facing > 0.04)) {
              float ang = acos(clamp(dot(toC, toE), -1.0, 1.0));
              float edge = smoothstep(0.0, 0.06, min(min(uv.x, 1.0 - uv.x), min(uv.y, 1.0 - uv.y)));
              float a2 = ang * ang; float w = edge * mix(smoothstep(0.04, 0.35, facing), 1.0, atCam) / (0.0015 + a2 * a2) / (1.0 + 0.25 * d * d);
              w *= pw[${k}];
              acc += w * texture2D(pimg${k}, uv).rgb; ws += w;
            }
          }
        }
      }`;
    return new THREE.ShaderMaterial({
      toneMapped: false,
      uniforms: { ...this.uniforms, lm: { value: lightmap } },
      vertexShader: `varying vec3 vW; varying vec2 vUv;
        void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; vUv = uv; gl_Position = projectionMatrix * viewMatrix * w; }`,
      fragmentShader: `
        uniform sampler2D lm;
        uniform mat4 pvp[${K}]; uniform vec3 pcam[${K}]; uniform float pon[${K}]; uniform float pw[${K}];
        uniform sampler2D pimg0, pimg1, pimg2, pimg3, pimg4, pimg5;
        uniform sampler2D pdep0, pdep1, pdep2, pdep3, pdep4, pdep5;
        uniform vec3 eye; uniform float real; uniform float exact;
        varying vec3 vW; varying vec2 vUv;
        void main(){
          vec3 base = texture2D(lm, vUv).rgb;
          base = mix(vec3(dot(base, vec3(0.2126, 0.7152, 0.0722))), base, 1.06) * vec3(1.03, 0.995, 0.955);
          vec3 N = normalize(cross(dFdx(vW), dFdy(vW)));
          vec3 toE = normalize(eye - vW);
          if (dot(N, toE) < 0.0) N = -N;
          vec3 acc = vec3(0.0); float ws = 0.0;
          if (real > 0.0) {
            ${samp(0)}
            if (exact > 0.5) {
              ${[1, 2, 3, 4, 5].map(samp).join('\n')}
            }
          }
          vec3 col = base;
          if (ws > 0.0) col = mix(base, acc / ws, real * smoothstep(0.0, exact > 0.5 ? 0.15 : 0.6, ws));
          gl_FragColor = vec4(col, 1.0);
          #include <colorspace_fragment>
        }`,
    });
  }

  dispose() {
    for (const c of this.cams) { c.dep?.dispose(); c.img?.dispose(); }
    this.depthMat?.dispose();
    this.cams = [];
  }
}
