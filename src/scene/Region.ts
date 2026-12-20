import * as THREE from 'three';
import { Pics } from './tex';
import raw from '../data/places.json';
import { Q, TIER } from '../quality';
import { ver } from '../ver';

export interface Place { id: string; cat: 'edu' | 'road' | 'transit' | 'health' | 'fun' | 'shop'; x: number; z: number; n: [string, string, string]; note: string; km: number; min: number; r: number[] }
export const PLACES = raw as unknown as Place[];

/**
 * Surat as a platinum relief map under the real neighbourhood: roads, the Tapi, the railways (OpenStreetMap, baked by
 * scripts/region_map.py) and the true driving route from the gate to every place. By night the roads glow.
 */
const SIZE = 20480, CX = -2260, CZ = 1740;

export class Region {
  group = new THREE.Group();
  private k = { value: 0 };
  private night = { value: 0 };
  private time = { value: 0 };
  private width = { value: 4 };
  private lines = new Map<string, { mesh: THREE.Mesh; u: { on: { value: number }; rev: { value: number } } }>();
  private map?: THREE.Mesh;

  constructor(private done: (t: THREE.Texture) => void) { this.group.visible = false; }

  private build() {
    if (this.map) return;
    const blank = new THREE.DataTexture(new Uint8Array(4), 1, 1); blank.needsUpdate = true;
    const tex = { value: blank as THREE.Texture };
    new Pics().load(ver(`./map/${Q.region}.webp`), (t) => { t.colorSpace = THREE.NoColorSpace; t.anisotropy = 8; t.generateMipmaps = true; tex.value = t; this.done(t); });
    const mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, depthTest: false, toneMapped: false, fog: false,
      uniforms: { uT: tex, uK: this.k, uN: this.night },
      vertexShader: 'varying vec2 vU; varying vec3 vP; void main() { vU = uv; vec4 w = modelMatrix * vec4(position, 1.0); vP = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }',
      fragmentShader: `uniform sampler2D uT; uniform float uK, uN; varying vec2 vU; varying vec3 vP;
        float h(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float n(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h(i), h(i + vec2(1, 0)), f.x), mix(h(i + vec2(0, 1)), h(i + vec2(1, 1)), f.x), f.y); }
        void main() {
          vec3 t = texture2D(uT, vU).rgb;
          float r = length(vP.xz - vec2(-1500.0, 1000.0));
          float tone = 0.94 + 0.06 * n(vP.xz / 900.0) + 0.04 * n(vP.xz / 210.0);
          vec3 land = mix(vec3(0.70, 0.745, 0.785), vec3(0.016, 0.034, 0.072), uN) * tone;
          vec3 sea = mix(vec3(0.27, 0.50, 0.66), vec3(0.02, 0.085, 0.17), uN);
          float shore = smoothstep(0.02, 0.5, t.g) * (1.0 - smoothstep(0.5, 0.98, t.g));
          vec3 c = mix(land, sea, smoothstep(0.25, 0.75, t.g));
          c = mix(c, mix(vec3(0.86), vec3(0.06, 0.2, 0.34), uN), shore * 0.8);
          c = mix(c, mix(vec3(0.42, 0.47, 0.55), vec3(0.2, 0.3, 0.46), uN), t.b * 0.55 * (1.0 - smoothstep(0.3, 0.8, t.r)));
          float rd = smoothstep(0.06, 0.75, t.r);
          c = mix(c, mix(vec3(0.97), vec3(1.0, 0.68, 0.34) * (0.35 + 0.75 * t.r), uN), rd * mix(0.95, 0.9, uN));
          c = mix(c, mix(vec3(0.62, 0.70, 0.78), vec3(0.02, 0.03, 0.06), uN), smoothstep(7200.0, 10500.0, r));   // the edge dissolves into haze
          gl_FragColor = vec4(c, uK);
          #include <colorspace_fragment>
        }`,
    });
    this.map = new THREE.Mesh(new THREE.PlaneGeometry(SIZE, SIZE).rotateX(-Math.PI / 2), mat);
    this.map.position.set(CX, -0.3, CZ); this.map.renderOrder = -6;
    this.group.add(this.map);
    for (const p of PLACES) this.route(p);
  }

  /** a ribbon of constant screen width along the driving route */
  private route(p: Place) {
    const P: THREE.Vector2[] = []; for (let i = 0; i < p.r.length; i += 2) P.push(new THREE.Vector2(p.r[i], p.r[i + 1]));
    const pos: number[] = [], nr: number[] = [], sd: number[] = [], len: number[] = [], idx: number[] = [];
    let L = 0;
    P.forEach((q, i) => {
      if (i) L += q.distanceTo(P[i - 1]);
      const a = (i ? q.clone().sub(P[i - 1]) : P[1].clone().sub(q)).normalize(), b = (i < P.length - 1 ? P[i + 1].clone().sub(q) : a.clone()).normalize();
      const t = a.clone().add(b); if (t.lengthSq() < 0.01) t.copy(a); t.normalize();
      const m = 1 / Math.max(0.45, t.dot(b)), n = new THREE.Vector2(-t.y, t.x).multiplyScalar(m);
      for (const s of [-1, 1]) { pos.push(q.x, 2, q.y); nr.push(n.x, n.y); sd.push(s); len.push(L); }
      if (i) { const k = i * 2; idx.push(k - 2, k, k - 1, k - 1, k, k + 1); }
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('aN', new THREE.Float32BufferAttribute(nr, 2)); g.setAttribute('aS', new THREE.Float32BufferAttribute(sd, 1)); g.setAttribute('aL', new THREE.Float32BufferAttribute(len, 1)); g.setIndex(idx);
    const u = { on: { value: 0 }, rev: { value: 0 } };
    const m = new THREE.ShaderMaterial({
      transparent: true, depthTest: false, depthWrite: false, toneMapped: false, side: THREE.DoubleSide,
      uniforms: { uW: this.width, uT: this.time, uOn: u.on, uRev: u.rev, uLen: { value: L }, uK: this.k, uN: this.night },
      vertexShader: 'attribute vec2 aN; attribute float aS, aL; uniform float uW, uOn; varying float vS, vL; void main() { vS = aS; vL = aL; vec3 p = position; p.xz += aN * aS * uW * mix(0.45, 1.5, uOn); gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0); }',
      fragmentShader: `uniform float uT, uOn, uRev, uLen, uK, uW, uN; varying float vS, vL;
        void main() {
          if (vL > uRev * uLen + 0.01) discard;
          float e = abs(vS), core = 1.0 - smoothstep(0.5, 0.62, e), edge = 1.0 - smoothstep(0.82, 1.0, e);
          float run = fract((vL / uW) * 0.02 - uT * 0.55);                                        // light running towards the place
          float pulse = smoothstep(0.55, 1.0, run);
          vec3 blue = mix(vec3(0.0, 0.16, 0.36), vec3(0.1, 0.42, 0.8), uN), gold = vec3(1.0, 0.72, 0.16);
          vec3 c = mix(vec3(1.0), mix(blue, gold, pulse), core);
          float a = mix(0.0, edge, uOn);
          gl_FragColor = vec4(c, a * uK);
          #include <colorspace_fragment>
        }`,
    });
    const mesh = new THREE.Mesh(g, m); mesh.renderOrder = 8; mesh.frustumCulled = false; mesh.visible = false;
    this.group.add(mesh); this.lines.set(p.id, { mesh, u });
  }

  /** fetch the city map ahead of time, so the first tap shows it at once */
  warm() { this.build(); }
  show(on: boolean) { if (on) this.build(); else if (TIER < 1 && this.map) (this.map.material as THREE.ShaderMaterial).uniforms.uT.value.dispose(); this.group.visible = on; }
  set opacity(v: number) { this.k.value = v; }
  get opacity() { return this.k.value; }
  setNight(n: number) { this.night.value = n; }
  line(id: string) { return this.lines.get(id); }
  each(f: (id: string, l: { mesh: THREE.Mesh; u: { on: { value: number }; rev: { value: number } } }) => void) { this.lines.forEach((l, id) => f(id, l)); }
  tick(dt: number, dist: number) { this.time.value += dt; this.width.value = dist * 0.0042; }
}
