import * as THREE from 'three';

/**
 * Photoreal walk-in: image-based rendering.
 * Every photoreal photograph was made from an exact walkthrough camera pose, so it can be projected back onto the
 * flat's geometry. Each pixel picks the photographs that actually see that surface (depth-tested), weighted by how
 * close each photo's viewing ray is to yours — standing near a photo spot shows that photo; walking between spots
 * blends them. Surfaces no photo sees fall back to the baked lightmap.
 */
export type RealSpot = { key: string; room: string; label: string; pos: [number, number, number]; target: [number, number, number]; hfov: number };

const K = 6;          // photos sampled per pixel (the nearest K spots); 2K+1 texture units stays under the 16 every GPU has
const DEP_W = 640, DEP_H = 360;

type Cam = { s: RealSpot; cam: THREE.PerspectiveCamera; vp: THREE.Matrix4; img?: THREE.Texture; dep: THREE.WebGLRenderTarget };

export class PhotoProjector {
  cams: Cam[] = [];
  readonly uniforms = {
    pvp: { value: Array.from({ length: K }, () => new THREE.Matrix4()) },
    pcam: { value: Array.from({ length: K }, () => new THREE.Vector3()) },
    pon: { value: new Array<number>(K).fill(0) },
    pimg0: { value: null as THREE.Texture | null }, pimg1: { value: null as THREE.Texture | null }, pimg2: { value: null as THREE.Texture | null },
    pimg3: { value: null as THREE.Texture | null }, pimg4: { value: null as THREE.Texture | null }, pimg5: { value: null as THREE.Texture | null },
    pdep0: { value: null as THREE.Texture | null }, pdep1: { value: null as THREE.Texture | null }, pdep2: { value: null as THREE.Texture | null },
    pdep3: { value: null as THREE.Texture | null }, pdep4: { value: null as THREE.Texture | null }, pdep5: { value: null as THREE.Texture | null },
    eye: { value: new THREE.Vector3() },
    real: { value: 0 },
  };
  private active: number[] = [];

  constructor(private renderer: THREE.WebGLRenderer) {}

  /** cameras exactly as the photos were rendered: hfov on a 16:9 frame */
  setSpots(spots: RealSpot[]) {
    this.cams = spots.map((s) => {
      const asp = 16 / 9;
      const vf = THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(s.hfov) / 2) / asp));
      const cam = new THREE.PerspectiveCamera(vf, asp, 0.05, 40);
      cam.position.set(s.pos[0], s.pos[2], -s.pos[1]);
      cam.lookAt(s.target[0], s.target[2], -s.target[1]);
      cam.updateMatrixWorld(true);
      cam.updateProjectionMatrix();
      const vp = new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
      const dep = new THREE.WebGLRenderTarget(DEP_W, DEP_H, { type: THREE.HalfFloatType, magFilter: THREE.NearestFilter, minFilter: THREE.NearestFilter, depthBuffer: true });
      return { s, cam, vp, dep };
    });
  }

  /** distance-from-camera maps for the depth test (rendered once, from the flat's own geometry) */
  bakeDepth(meshes: THREE.Mesh[]) {
    const scene = new THREE.Scene();
    const mat = new THREE.ShaderMaterial({
      side: THREE.DoubleSide,
      uniforms: { cpos: { value: new THREE.Vector3() } },
      vertexShader: 'varying vec3 vW; void main(){ vec4 w = modelMatrix*vec4(position,1.0); vW = w.xyz; gl_Position = projectionMatrix*viewMatrix*w; }',
      fragmentShader: 'uniform vec3 cpos; varying vec3 vW; void main(){ gl_FragColor = vec4(length(vW - cpos), 0.0, 0.0, 1.0); }',
    });
    const proxies = meshes.map((m) => { const p = new THREE.Mesh(m.geometry, mat); p.matrixAutoUpdate = false; p.matrix.copy(m.matrixWorld); p.matrixWorld.copy(m.matrixWorld); scene.add(p); return p; });
    const prevRT = this.renderer.getRenderTarget(), prevClear = this.renderer.getClearColor(new THREE.Color()), prevA = this.renderer.getClearAlpha();
    this.renderer.setClearColor(new THREE.Color(1000, 0, 0), 1);
    for (const c of this.cams) {
      mat.uniforms.cpos.value.copy(c.cam.position);
      this.renderer.setRenderTarget(c.dep);
      this.renderer.clear();
      this.renderer.render(scene, c.cam);
    }
    this.renderer.setRenderTarget(prevRT);
    this.renderer.setClearColor(prevClear, prevA);
    mat.dispose();
    proxies.length = 0;
  }

  async loadImages(base: string, suffix: string, v: string, loader: THREE.TextureLoader, aniso: number, onEach?: () => void) {
    await Promise.all(this.cams.map(async (c) => {
      try {
        const t = await loader.loadAsync(`${base}/real/${c.s.key}${suffix}.webp${v}`);
        t.colorSpace = THREE.SRGBColorSpace;
        t.anisotropy = aniso;
        t.generateMipmaps = true;
        c.img = t;
      } catch { /* a missing photo just isn't used */ }
      onEach?.();
    }));
  }

  /**
   * The photographs are AI-enhanced, so their furniture does not match the 3D model's shapes exactly: projected from
   * anywhere but their own camera they smear across other surfaces. So only ONE photo is ever shown, and only when the
   * viewer stands near that photo's camera and looks the same way; it fades out as you step or turn away, and the
   * clean baked 3D render takes over. Standing at a spot looks exactly like the photo; walking never tears.
   */
  update(eye: THREE.Vector3, _room?: string, dir?: THREE.Vector3) {
    this.uniforms.eye.value.copy(eye);
    const f = dir ?? this._dir.set(0, 0, -1);
    let best = -1, bw = 0;
    this.cams.forEach((c, i) => {
      if (!c.img) return;
      const d = c.cam.position.distanceTo(eye);
      if (d > 0.9) return;
      c.cam.getWorldDirection(this._cd);
      const near = 1 - THREE.MathUtils.smoothstep(d, 0.12, 0.85);
      const facing = THREE.MathUtils.smoothstep(f.dot(this._cd), Math.cos(THREE.MathUtils.degToRad(42)), Math.cos(THREE.MathUtils.degToRad(12)));
      const w = near * facing;
      if (w > bw) { bw = w; best = i; }
    });
    // ease the weight so the hand-over is a soft cross-fade, never a pop
    this.weight += ((best >= 0 ? bw : 0) - this.weight) * 0.18;
    if (best >= 0 && best !== this.active[0]) {
      if (this.weight > 0.04) this.weight = 0;   // switching photos: restart the fade from the clean 3D view
      this.active = [best];
      const u = this.uniforms as unknown as Record<string, { value: unknown }>;
      for (let k = 0; k < K; k++) {
        const c = k === 0 ? this.cams[best] : undefined;
        this.uniforms.pon.value[k] = c ? 1 : 0;
        if (c) { this.uniforms.pvp.value[k].copy(c.vp); this.uniforms.pcam.value[k].copy(c.cam.position); }
        u[`pimg${k}`].value = c?.img ?? null;
        u[`pdep${k}`].value = c?.dep.texture ?? null;
      }
    }
    this.uniforms.real.value = this.weight < 0.01 ? 0 : this.weight;
  }
  private weight = 0;
  private _dir = new THREE.Vector3();
  private _cd = new THREE.Vector3();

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
            // standing at the photo's own camera the photo is exact as it is: no visibility test, so no specks or seams
            float atCam = 1.0 - smoothstep(0.06, 0.45, length(eye - pcam[${k}]));
            if (atCam > 0.5 || (d < dd + 0.04 + 0.012 * d && facing > 0.04)) {
              float ang = acos(clamp(dot(toC, toE), -1.0, 1.0));
              float edge = smoothstep(0.0, 0.06, min(min(uv.x, 1.0 - uv.x), min(uv.y, 1.0 - uv.y)));
              float a2 = ang * ang; float w = edge * mix(smoothstep(0.04, 0.35, facing), 1.0, atCam) / (0.0015 + a2 * a2) / (1.0 + 0.25 * d * d);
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
        uniform mat4 pvp[${K}]; uniform vec3 pcam[${K}]; uniform float pon[${K}];
        uniform sampler2D pimg0, pimg1, pimg2, pimg3, pimg4, pimg5;
        uniform sampler2D pdep0, pdep1, pdep2, pdep3, pdep4, pdep5;
        uniform vec3 eye; uniform float real;
        varying vec3 vW; varying vec2 vUv;
        void main(){
          vec3 base = texture2D(lm, vUv).rgb;
          // photo-like grade on the fallback so uncovered surfaces sit with the photographs
          base = mix(vec3(dot(base, vec3(0.2126, 0.7152, 0.0722))), base, 1.06) * vec3(1.03, 0.995, 0.955);
          vec3 N = normalize(cross(dFdx(vW), dFdy(vW)));
          vec3 toE = normalize(eye - vW);
          if (dot(N, toE) < 0.0) N = -N;
          vec3 acc = vec3(0.0); float ws = 0.0;
          if (real > 0.0) {
            ${samp(0)}
          }
          vec3 col = base;
          if (ws > 0.0) col = mix(base, acc / ws, real * smoothstep(0.0, 0.6, ws));
          gl_FragColor = vec4(col, 1.0);
          #include <colorspace_fragment>
        }`,
    });
  }

  dispose() {
    for (const c of this.cams) { c.dep.dispose(); c.img?.dispose(); }
    this.cams = [];
  }
}
