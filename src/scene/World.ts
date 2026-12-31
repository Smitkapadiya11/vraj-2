import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
// @ts-expect-error no types shipped
import { N8AOPass } from 'n8ao';
import { Pics } from './tex';
import { ver } from '../ver';
import gsap from 'gsap';
import { sunPosition, istDate } from './sun';
import { SITE } from '../data/project';
import { Q, TIER, TOUCH } from '../quality';

export const LITE = new URLSearchParams(location.search).has('lite');
if (LITE) gsap.ticker.lagSmoothing(0);
const SHADOW_R = 112;
const MOON = new THREE.Vector3(0.55, 0.72, 0.42).normalize();
const DUSK_AZ = new THREE.Vector3(-0.75, 0.05, -0.65).normalize();   // last light, behind the towers from the opening view
const SHADOW_C = new THREE.Vector3(14, 0, 0); // campus centre (plot + road)
export const IS_MOBILE = TOUCH;

/** where the sun stands in each photograph (fraction of the picture's width) */
const SUN_U = [0.646, 0.629];
/** Photographed skies (Poly Haven, CC0), turned so that their sun stands where ours does, fading through dusk into a painted night. */
export const SKY = {
  tDay: { value: null as THREE.Texture | null }, tDusk: { value: null as THREE.Texture | null }, uReady: { value: 0 }, uDusk: { value: 0 }, uLift: { value: 1 }, uFlat: { value: 0 },
  uZen: { value: new THREE.Color() }, uMid: { value: new THREE.Color() }, uHor: { value: new THREE.Color() }, uGlow: { value: new THREE.Color() }, uSun: { value: new THREE.Vector3(0, 1, 0) }, uNight: { value: 0 },
};
export function makeDome(uniforms: Record<string, THREE.IUniform> = SKY) {
  const m = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, depthTest: false, fog: false, toneMapped: false, uniforms,
    vertexShader: 'varying vec3 vD; void main() { vD = position; vec4 p = projectionMatrix * mat4(mat3(modelViewMatrix)) * vec4(position, 1.0); gl_Position = p.xyww; }',
    fragmentShader: `varying vec3 vD; uniform vec3 uZen, uMid, uHor, uGlow, uSun; uniform float uNight, uReady, uDusk, uLift, uFlat; uniform sampler2D tDay, tDusk;
      float h2(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      void main() {
        vec3 d = normalize(vD); float y = max(d.y, 0.0);
        vec3 c = mix(uHor, uMid, smoothstep(0.0, 0.1, y)); c = mix(c, uZen, smoothstep(0.06, 0.6, y));
        float az = max(dot(normalize(d.xz + 1e-5), normalize(uSun.xz + 1e-5)), 0.0);
        c = mix(c, uGlow, pow(az, 2.0 + uNight) * exp(-y * mix(7.0, 15.0, uNight)) * smoothstep(-0.005, 0.03, y) * 0.7);
        if (uReady > 0.0 && uNight < 0.999) {
          float a = (atan(d.z, d.x) - atan(uSun.z, uSun.x)) * 0.15915494, v = asin(clamp(d.y, 0.0, 1.0)) * 0.63661977;
          vec3 p = mix(texture2D(tDay, vec2(a + ${SUN_U[0]}, v)).rgb, texture2D(tDusk, vec2(a + ${SUN_U[1]}, v)).rgb, uDusk);
          p = pow(p, vec3(1.08)) * uLift;
          p = mix(uHor, p, smoothstep(0.005, mix(0.15, 0.13, uDusk), y));                 // land melts into the sky with no visible edge
          c = mix(c, p, uReady * (1.0 - uNight));
        }
        vec2 sg = floor(d.xz / (0.35 + y) * 190.0);                                  // a few stars after dark
        c += vec3(0.8, 0.88, 1.0) * step(0.9984, h2(sg)) * uNight * uNight * smoothstep(0.16, 0.6, y) * (0.25 + 0.6 * h2(sg + 3.0));
        gl_FragColor = vec4(c, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const d = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 24), m);
  d.frustumCulled = false; d.renderOrder = -10;
  return d;
}
/** last touch, like a camera's: gentle contrast, a little warmth in the lights, soft corners and fine grain */
const GRADE = {
  uniforms: { tDiffuse: { value: null }, uV: { value: 0.3 }, uT: { value: 0 }, uWarm: { value: 1 } },
  vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: `uniform sampler2D tDiffuse; uniform float uV, uT, uWarm; varying vec2 vUv;
    void main() {
      vec3 c = texture2D(tDiffuse, vUv).rgb; float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
      c = mix(vec3(l), c, 1.10); c = mix(c, c * c * (3.0 - 2.0 * c), 0.22);
      c *= mix(vec3(1.0), mix(vec3(0.975, 0.995, 1.03), vec3(1.03, 1.005, 0.96), smoothstep(0.15, 0.8, l)), uWarm);
      vec2 q = vUv - 0.5; c *= 1.0 - uV * smoothstep(0.32, 0.95, length(q * vec2(1.0, 0.9)) * 1.25);
      c += (fract(sin(dot(gl_FragCoord.xy + uT, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) * 0.012;
      gl_FragColor = vec4(c, 1.0);
    }`,
};

export class World {
  private dome = makeDome();
  renderer: THREE.WebGLRenderer;
  scene = new THREE.Scene();
  camera: THREE.PerspectiveCamera;
  controls: OrbitControls;
  composer: EffectComposer;
  bloom: UnrealBloomPass;
  ao?: { configuration: Record<string, unknown>; beautyRenderTarget: THREE.WebGLRenderTarget; enabled: boolean };
  sun = new THREE.DirectionalLight(0xfff1dc, 3.2);
  hemi = new THREE.HemisphereLight(0xcfe3ff, 0x8a7a64, 0.5);
  night = 0; // 0 day .. 1 night
  hour = 16.5;
  private pmrem: THREE.PMREMGenerator;
  private envRT?: THREE.WebGLRenderTarget;
  private skyScene = new THREE.Scene();
  private envLand: THREE.MeshBasicMaterial[] = [];
  private tickers: ((dt: number, t: number) => void)[] = [];
  private last = performance.now(); private elapsed = 0;
  grade!: ShaderPass;
  quality: 'high' | 'balanced' = IS_MOBILE ? 'balanced' : 'high';
  overrideScene?: { scene: THREE.Scene; camera: THREE.PerspectiveCamera; toneMapping?: THREE.ToneMapping; exposure?: number; deep?: boolean };
  private fpsAcc = 0; private fpsN = 0; private dprScale = 1;
  private lastFps = 0; private adaptOff = false; private seenMove = 0;
  /** sharpness within the pixel budget of this device (a 4K screen would otherwise need a gigabyte of graphics memory) */
  private dpr() { return LITE ? 0.5 : Math.min(devicePixelRatio, Q.dpr, Math.max(0.6, Math.sqrt(Q.pixels / Math.max(1, innerWidth * innerHeight)))) * this.dprScale; }
  onSunChange: (() => void)[] = [];

  constructor(public canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance', alpha: false });
    this.renderer.debug.checkShaderErrors = import.meta.env.DEV;      // asking the driver for its log makes it stop and wait
    this.renderer.setPixelRatio(this.dpr());
    this.renderer.setSize(innerWidth, innerHeight, false);
    // Khronos PBR Neutral keeps material colours true (white plaster stays white, charcoal stays charcoal)
    const tm = new URLSearchParams(location.search).get('tm');
    this.renderer.toneMapping = tm === 'neutral' ? THREE.NeutralToneMapping : tm === 'agx' ? THREE.AgXToneMapping : THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.enabled = !LITE;
    this.renderer.localClippingEnabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.shadowMap.autoUpdate = false;   // the sun and the towers stand still: redraw shadows only when something changes

    this.camera = new THREE.PerspectiveCamera(IS_MOBILE ? 50 : 38, innerWidth / innerHeight, 0.05, 9000);
    this.camera.position.set(260, 150, 300);
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.06;
    this.controls.maxPolarAngle = Math.PI * 0.495;
    this.controls.minDistance = 8;
    this.controls.maxDistance = 900;
    this.controls.rotateSpeed = IS_MOBILE ? 0.85 : 0.6;
    this.controls.zoomSpeed = 0.9;
    this.controls.screenSpacePanning = false;

    // sky + sun
    this.scene.add(this.dome);
    const sd = makeDome(); this.skyScene.add(sd); sd.scale.setScalar(1000);
    let n = 0; const pic = (f: string, k: 'tDay' | 'tDusk') => new Pics().load(ver(`./tex/${TIER === 2 ? '' : 'm/'}${f}.webp`), (t) => { t.colorSpace = THREE.SRGBColorSpace; t.wrapS = THREE.RepeatWrapping; t.generateMipmaps = false; t.minFilter = THREE.LinearFilter; SKY[k].value = t; if (++n === 2) { SKY.uReady.value = 1; this.setHour(this.hour); } });
    pic('sky_day', 'tDay'); pic('sky_dusk', 'tDusk');
    // what the windows mirror below the horizon: earth, tree line and a low skyline, not more sky
    const earth = new THREE.Mesh(new THREE.CircleGeometry(900, 48).rotateX(-Math.PI / 2).translate(0, -8, 0), new THREE.MeshBasicMaterial({ color: 0x3a3a30 }));
    const line = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0), new THREE.MeshBasicMaterial({ color: 0x8b8880 }), 70), lm = new THREE.Matrix4();
    for (let i = 0; i < 70; i++) { const a = i * 2.4, r = 150 + (i * 53) % 190, h = i % 3 ? 14 + (i * 17) % 26 : 8; line.setMatrixAt(i, lm.makeRotationY(a).setPosition(Math.cos(a) * r, -9, Math.sin(a) * r).scale(new THREE.Vector3(18, h, 18))); line.setColorAt(i, new THREE.Color().setScalar(0.35 + ((i * 29) % 10) / 18)); }
    this.envLand = [earth.material as THREE.MeshBasicMaterial, line.material as THREE.MeshBasicMaterial];
    this.skyScene.add(earth, line);
    this.pmrem = new THREE.PMREMGenerator(this.renderer);

    this.sun.castShadow = true;
    // one shadow frustum fitted to the campus + front road (≈190 m), so towers always cast crisp shadows
    const sm = Q.shadow;
    this.sun.shadow.mapSize.set(sm, sm);
    const sc = this.sun.shadow.camera as THREE.OrthographicCamera;
    sc.left = -SHADOW_R; sc.right = SHADOW_R; sc.top = SHADOW_R; sc.bottom = -SHADOW_R; sc.near = 20; sc.far = 700;
    this.sun.shadow.bias = -0.00025;
    this.sun.shadow.normalBias = 0.035;
    this.sun.shadow.radius = 3;
    this.scene.add(this.sun, this.sun.target, this.hemi);
    // aerial perspective: exponential-squared haze (clear up close, Surat's humid horizon far away)
    this.scene.fog = new THREE.FogExp2(0xdfe6ee, 0.00026);

    // post
    // multisampled target: without it post-processing renders with no anti-aliasing at all (jagged railings)
    const deep = TIER === 2 && !LITE && !new URLSearchParams(location.search).has('noao');
    this.composer = new EffectComposer(this.renderer, new THREE.WebGLRenderTarget(innerWidth, innerHeight, { type: THREE.HalfFloatType, samples: LITE || deep ? 0 : Q.msaa }));
    this.composer.setPixelRatio(this.renderer.getPixelRatio());
    this.composer.setSize(innerWidth, innerHeight);
    if (deep) {      // contact shadows: every ledge, sill and leaf sits in soft shade (N8AO, open source)
      const ao = (this.ao = new N8AOPass(this.scene, this.camera, innerWidth, innerHeight));
      Object.assign(ao.configuration, { aoRadius: 2.6, distanceFalloff: 0.7, intensity: 2.6, aoSamples: 16, denoiseSamples: 8, denoiseRadius: 8, halfRes: true, gammaCorrection: false, color: new THREE.Color(0x0a0c14) });
      ao.beautyRenderTarget.samples = Q.msaa;
      this.composer.addPass(ao);
    } else this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.35, 0.5, 0.92);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
    this.grade = new ShaderPass(GRADE); this.composer.addPass(this.grade);

    addEventListener('resize', () => this.resize());
    for (const e of ['pointerdown', 'pointermove', 'wheel', 'keydown', 'touchstart']) addEventListener(e, () => this.touch(700), { passive: true });
    document.addEventListener('visibilitychange', () => { if (!document.hidden) this.touch(); });
    this.setHour(this.hour);
    this.loop();
  }

  /** something on screen changed: keep drawing for a moment (the picture is otherwise only redrawn when the camera moves) */
  touch(ms = 1400) { this.wakeUntil = Math.max(this.wakeUntil, performance.now() + ms); }
  /** slide the picture inside the window (pixels) so the subject sits between the panels, not under them */
  private off = { x: 0, y: 0, k: 1 };
  shift(x: number, y: number, zoom = 1) {
    gsap.killTweensOf(this.off);
    if (Math.abs(x - this.off.x) < 1 && Math.abs(y - this.off.y) < 1 && Math.abs(zoom - this.off.k) < 0.005) { this.applyShift(); return; }
    gsap.to(this.off, { x, y, k: zoom, duration: 0.7, ease: 'power3.out', overwrite: true, onUpdate: () => this.applyShift() });
  }
  private applyShift() {
    const w = innerWidth, h = innerHeight; this.camera.zoom = this.off.k;
    if (this.off.x || this.off.y) this.camera.setViewOffset(w, h, -this.off.x, -this.off.y, w, h); else this.camera.clearViewOffset();
    this.camera.updateProjectionMatrix();
    this.touch();
  }
  /** geometry or sun changed: redraw the shadow map once */
  shadows() { this.renderer.shadowMap.needsUpdate = true; this.shadeAt = performance.now(); this.touch(); }
  /** while the sun travels, shadows follow in small steps the device can keep up with; the last step is always drawn */
  private shadeAt = 0; private shadeT?: number;
  private shadowsSoon() {
    const gap = TIER === 2 ? 30 : 110, left = this.shadeAt + gap - performance.now();
    if (left <= 0) { this.shadows(); return; }
    this.touch(); this.shadeT ??= window.setTimeout(() => { this.shadeT = undefined; this.shadows(); }, left);
  }
  private wakeUntil = performance.now() + 4000;
  private idleAt = 0; private owed = 0;
  /** traffic, fountain and leaves keep moving while nobody touches the screen */
  covered = false;   // a sheet lies over the scene: next to nothing needs drawing behind it
  ambient = false;   // never in ?lite (software rendering)
  private camWas = new THREE.Matrix4();

  resize() {
    this.touch();
    const w = innerWidth, h = innerHeight;
    if (!w || !h) return;                        // a minimised window reports zero
    this.renderer.setPixelRatio(this.dpr());
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.applyShift();
    this.renderer.setSize(w, h, false);
    this.composer.setPixelRatio(this.renderer.getPixelRatio());
    this.composer.setSize(w, h);
    this.overrideResize?.(w, h);
  }
  overrideResize?: (w: number, h: number) => void;

  onTick(f: (dt: number, t: number) => void) { this.tickers.push(f); }

  setQuality(q: 'high' | 'balanced') {
    this.quality = q;
    this.resize();
  }

  /** hour in IST (0-24). Updates sky, sun light, env map, night factor */
  /** the calendar day the sun is computed for (the sun study changes it) */
  day?: Date;
  /** 1 = the valley haze; 0 = none (city map from high up) */
  haze = 1;
  setHour(hour: number) {
    this.hour = hour;
    const p = sunPosition(istDate(hour, this.day), SITE.geo.lat, SITE.geo.lng);
    const alt = p.altitude, az = p.azimuth;
    // three: x = East, z = South, y = up
    const dir = new THREE.Vector3(Math.sin(az) * Math.cos(alt), Math.sin(alt), -Math.cos(az) * Math.cos(alt));
    const elev = THREE.MathUtils.radToDeg(alt);
    this.night = THREE.MathUtils.clamp((2 - elev) / 10, 0, 1);
    const day = 1 - this.night;
    const warm = THREE.MathUtils.clamp(1 - elev / 25, 0, 1);
    if (elev > 0.6) {
      this.sunDir.copy(dir);
      this.sun.intensity = 5.2 * THREE.MathUtils.clamp(elev / 9, 0, 1) ** 0.7;
      this.sun.color.setRGB(1, 0.93 - 0.07 * warm - 0.2 * warm ** 3, 0.82 - 0.16 * warm - 0.34 * warm ** 3);
    } else {
      // after sunset a soft moon takes over the key light, so the architecture still reads
      this.sunDir.copy(MOON);
      this.sun.intensity = 0.50 * this.night;
      this.sun.color.setRGB(0.66, 0.74, 1);
    }
    const n = this.night, dusk = THREE.MathUtils.smoothstep(elev, -9, -3) * (1 - THREE.MathUtils.smoothstep(elev, 3, 10));
    this.hemi.intensity = 1.05 - 0.62 * n;
    this.hemi.color.setRGB(0.86 - 0.44 * n, 0.93 - 0.47 * n, 1.0 - 0.36 * n);
    this.hemi.groundColor.setRGB(0.66 * day + 0.26 * n, 0.56 * day + 0.19 * n, 0.42 * day + 0.12 * n);      // at night the street lamps glow back up from the ground
    this.renderer.toneMappingExposure = 0.86 + 0.34 * n + 0.12 * dusk;
    const fog = this.scene.fog as THREE.FogExp2;
    // haze takes the sky's horizon tint: pale blue at noon, warm gold near sunrise/sunset, deep blue at night
    const lift = 1.12;
    fog.color.setRGB(0.66, 0.78, 0.92).lerp(new THREE.Color().setRGB(0.98, 0.70, 0.50), Math.min(1, 0.95 * dusk + 0.16 * warm)).multiplyScalar(IS_MOBILE ? 0.92 : lift)
      .lerp(new THREE.Color().setRGB(0.05, 0.062, 0.115), n);
    fog.density = (0.00042 + 0.00026 * warm * day + 0.00012 * n) * this.haze;
    // ---- sky
    const C = (a: number[], b: number[]) => new THREE.Color().setRGB(a[0], a[1], a[2]).lerp(new THREE.Color().setRGB(b[0], b[1], b[2]), n);
    SKY.uZen.value.copy(C([0.11, 0.31, 0.68], [0.004, 0.009, 0.034]));
    SKY.uMid.value.copy(C([0.38, 0.65, 0.95], [0.014, 0.03, 0.085]));
    SKY.uHor.value.copy(fog.color);
    SKY.uGlow.value.copy(C([1.0, 0.86 - 0.12 * warm, 0.72 - 0.3 * warm], [0.20, 0.11, 0.09]));
    SKY.uSun.value.copy(n > 0.5 ? DUSK_AZ : dir);
    SKY.uNight.value = n; SKY.uDusk.value = dusk; SKY.uLift.value = (IS_MOBILE ? 0.95 : 1.3) * (1 - 0.35 * dusk);
    this.grade.uniforms.uV.value = 0.26 + 0.2 * n;
    // bloom only for lit windows/lamps at dusk & night (HDR sky would wash out the day image)
    this.bloom.strength = 0.5 * this.night;
    this.bloom.threshold = 1.0;
    this.bloom.radius = 0.45;
    this.bloom.enabled = Q.bloom && this.night > 0.05;
    this.updateEnv();
    this.shadowsSoon();
    this.onSunChange.forEach((f) => f());
  }

  /** hour of the day (IST) when the morning sun stands `deg` degrees above the horizon */
  static morningHour(deg = 11) {
    for (let h = 5; h < 11; h += 0.05) if (sunPosition(istDate(h), SITE.geo.lat, SITE.geo.lng).altitude > THREE.MathUtils.degToRad(deg)) return h;
    return 8;
  }

  private envPending = false;
  private updateEnv() {
    if (this.envPending) return;
    this.envPending = true;
    // reflections are rebuilt at most ~6× a second while the sun is moving
    setTimeout(() => {
      this.envPending = false;
      this.touch();
      this.envRT?.dispose();
      const k = 1 - this.night; this.envLand[0].color.setRGB(0.20, 0.19, 0.12).multiplyScalar(0.06 + 0.94 * k); this.envLand[1].color.setRGB(0.55, 0.5, 0.44).multiplyScalar(0.05 + 0.95 * k);
      this.envRT = this.pmrem.fromScene(this.skyScene, 0.004, 0.1, 9000);
      this.scene.environment = this.envRT.texture;
      this.scene.environmentIntensity = 0.95 * k + 0.9 * this.night;
    }, performance.now() < 3000 ? 0 : TIER === 2 ? 160 : 420);
  }

  /** Smooth camera flight. Long moves arc up and over (drone-like) instead of cutting through towers. */
  private landed?: () => void;
  flyTo(pos: THREE.Vector3, target: THREE.Vector3, dur = 2.2, ease = 'power3.inOut') {
    this.stopFlight(); this.onFly?.();
    const p0 = this.camera.position.clone(), t0 = this.controls.target.clone();
    const dist = p0.distanceTo(pos);
    const lift = Math.min(90, dist * 0.32);
    const ctrl = p0.clone().lerp(pos, 0.5);
    ctrl.y = Math.max(ctrl.y, Math.max(p0.y, pos.y) + lift * (dist > 40 ? 1 : 0.2));
    this.flight.t = 0;
    return new Promise<void>((res) => {
      this.landed = res;
      gsap.to(this.flight, {
        t: 1, duration: dur, ease,
        onUpdate: () => {
          const k = this.flight.t, a = (1 - k) * (1 - k), b = 2 * (1 - k) * k, c = k * k;
          this.camera.position.set(a * p0.x + b * ctrl.x + c * pos.x, a * p0.y + b * ctrl.y + c * pos.y, a * p0.z + b * ctrl.z + c * pos.z);
          this.controls.target.lerpVectors(t0, target, k);
        },
        onComplete: () => { this.landed = undefined; res(); },
      });
    });
  }
  flight = { t: 0 };
  onFly?: () => void;
  /** an interrupted flight still reports back, so nobody waits for it for ever */
  stopFlight() { gsap.killTweensOf(this.flight); const l = this.landed; this.landed = undefined; l?.(); }

  /** set the stage for a picture taken from inside a flat: light in place, no labels or helpers */
  outdoors(on: boolean) { this.sun.target.position.copy(SHADOW_C); this.sun.target.updateMatrixWorld(); this.sun.position.copy(SHADOW_C).addScaledVector(this.sunDir, 300); this.sun.updateMatrixWorld(); this.outside.forEach((f) => f(on)); }
  outside: ((on: boolean) => void)[] = [];
  /** a photograph of the current picture */
  snap(done: (url: string, w: number, h: number) => void) {
    if (this.overrideScene?.deep || !IS_MOBILE || this.bloom.enabled) this.composer.render(0); else this.renderer.render(this.scene, this.camera);
    const c = this.canvas, w = c.width, h = c.height; c.toBlob((b) => b && done(URL.createObjectURL(b), w, h), 'image/jpeg', 0.93);
  }
  /** true while a full-screen 2D view (photoreal orbit) covers the canvas: skip 3D rendering to save battery */
  paused = false;
  /** nothing is drawn until the drawing programs are ready: the loader moves smoothly and the first frame is a full one */
  hold = true;
  private async compile(glow: boolean) {
    const r = this.renderer; r.setRenderTarget(glow ? this.composer.renderTarget1 : null);      // the same material needs its own program for the glow pass
    try { const p = r.compileAsync(this.scene, this.camera); r.setRenderTarget(null); await Promise.race([p, new Promise((ok) => setTimeout(ok, 6000))]); } catch { r.setRenderTarget(null); }
  }
  async prepare() { if (!LITE) await this.compile(!IS_MOBILE); this.hold = false; this.shadows(); }
  /** phones draw straight to the screen by day; get the evening programs ready in a quiet moment, long before anyone presses the moon */
  async prepareRest() { if (LITE) return; await this.compile(!IS_MOBILE); if (IS_MOBILE && Q.bloom) await this.compile(true); }
  private loop = () => {
    requestAnimationFrame(this.loop);
    const now = performance.now(), raw = (now - this.last) / 1000;
    if (IS_MOBILE && raw < 0.0095) return;      // 120 Hz phones: 60 steady frames feel smoother than 120 uneven ones, and the phone stays cool
    this.last = now;
    if (this.paused || this.hold) { this.owed = 0; return; }
    this.owed += raw;
    if (this.controls.enabled) this.controls.update();
    this.camera.updateMatrixWorld();
    const moved = !this.camWas.equals(this.camera.matrixWorld);
    if (moved) this.camWas.copy(this.camera.matrixWorld);
    // nothing changed: let the phone (and the projector laptop) rest, refreshing four times a second just in case
    if (!moved && !this.overrideScene && now > this.wakeUntil) {
      this.fpsAcc = this.fpsN = 0;
      if (now < this.idleAt) return;
      this.idleAt = now + (this.covered ? 2000 : this.ambient && !LITE ? 30 : 250);      // life on the street at half rate: smooth to the eye, easy on the laptop
    }
    const dt = Math.min(this.owed, 0.1);
    this.owed = 0; this.elapsed += dt;
    this.tickers.forEach((f) => f(dt, this.elapsed));
    if (this.overrideScene) {
      const o = this.overrideScene, tm = this.renderer.toneMapping, ex = this.renderer.toneMappingExposure;
      if (o.toneMapping !== undefined) this.renderer.toneMapping = o.toneMapping;
      if (o.exposure !== undefined) this.renderer.toneMappingExposure = o.exposure;
      const ao = this.ao as unknown as { scene: THREE.Scene; camera: THREE.Camera; configuration: Record<string, number> } | undefined;
      if (o.deep && ao) {
        const c = ao.configuration, keep = [c.aoRadius, c.distanceFalloff, c.intensity]; ao.scene = o.scene; ao.camera = o.camera; c.aoRadius = 0.55; c.distanceFalloff = 0.5; c.intensity = 1.7;
        const b = this.bloom.enabled, t = this.bloom.threshold, g = this.bloom.strength; this.bloom.enabled = true; this.bloom.threshold = 1.35; this.bloom.strength = 0.16; this.grade.uniforms.uT.value = (this.elapsed * 60) % 97;
        this.composer.render(dt);
        this.bloom.enabled = b; this.bloom.threshold = t; this.bloom.strength = g; ao.scene = this.scene; ao.camera = this.camera; [c.aoRadius, c.distanceFalloff, c.intensity] = keep;
      } else this.renderer.render(o.scene, o.camera);
      this.renderer.toneMapping = tm; this.renderer.toneMappingExposure = ex;
    } else {
      this.sun.target.position.copy(SHADOW_C);
      this.sun.position.copy(SHADOW_C).addScaledVector(this.sunDir, 300);
      // phones draw straight to the screen by day (no post-processing at all); glow is only needed after dark
      if (IS_MOBILE && !this.bloom.enabled) this.renderer.render(this.scene, this.camera);
      else { this.grade.uniforms.uT.value = (this.elapsed * 60) % 97; this.composer.render(dt); }
    }
    this.adapt(raw);
  };

  /** keep motion smooth: lower the resolution only if that actually makes it faster, and give it back when it doesn't */
  private adapt(raw: number) {
    if (LITE || this.adaptOff || this.overrideScene) return;
    if (raw > 0.25 || document.hidden) { this.fpsAcc = 0; this.fpsN = 0; return; } // throttled/background tab
    if (++this.seenMove < 60) return;                                               // ignore start-up hitches
    this.fpsAcc += raw; this.fpsN++;
    if (this.fpsAcc < 2) return;
    const fps = this.fpsN / this.fpsAcc;
    this.fpsAcc = 0; this.fpsN = 0;
    if (this.lastFps && fps < this.lastFps * 1.12 && fps < 40 && this.dprScale < 1) {   // dropping quality didn't help
      this.dprScale = 1; this.adaptOff = true; this.setQuality(this.quality); return;
    }
    if (fps >= 40) { this.lastFps = 0; return; }
    this.lastFps = fps;
    if (this.dprScale > 0.7) { this.dprScale -= 0.15; this.setQuality(this.quality); }
  }
  sunDir = new THREE.Vector3(0, 1, 0);
}
