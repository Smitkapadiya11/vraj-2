import * as THREE from 'three';
import { FullScreenQuad, Pass } from 'three/examples/jsm/postprocessing/Pass.js';

/**
 * The "camera" the project is photographed with.
 *
 * 1. filmTone(): a photographic response curve in place of the plain tone map. It is compiled into every material, so phones
 *    (which draw straight to the screen) get exactly the same picture as laptops, at no extra cost per frame.
 * 2. ContactPass: soft contact shade where surfaces meet: under balcony slabs, behind railings, at the foot of walls and
 *    trees. Read from the depth picture that is drawn anyway, so nothing is rendered twice.
 */
export function filmTone() {
  const K = THREE.ShaderChunk as unknown as Record<string, string>, id = 'tonemapping_pars_fragment', was = 'vec3 CustomToneMapping( vec3 color ) { return color; }';
  if (!K[id].includes(was)) return false;        // three.js changed: the caller falls back to the neutral curve
  K[id] = K[id].replace(was, `vec3 CustomToneMapping( vec3 color ) {
    vec3 c = NeutralToneMapping( color );
    vec3 g = pow( max( c, vec3( 0.0 ) ), vec3( 1.0 / 2.2 ) );
    g = mix( g, g * g * ( 3.0 - 2.0 * g ), 0.24 );                                          // toe and shoulder of film
    float l = dot( g, vec3( 0.2126, 0.7152, 0.0722 ) );
    g = mix( vec3( l ), g, mix( 0.9, 1.04, smoothstep( 0.08, 0.5, l ) ) );                    // colour fades in deep shade, as the eye sees it
    g += mix( vec3( -0.006, 0.0, 0.016 ), vec3( 0.012, 0.003, -0.014 ), smoothstep( 0.15, 0.8, l ) );   // cool shade, warm light
    return pow( clamp( g, 0.0, 1.0 ), vec3( 2.2 ) );
  }`);
  return true;
}

const VERT = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';
const DEPTH = `uniform sampler2D tDepth; uniform mat4 uInv; uniform float uNear, uFar;
  float zOf(vec2 u) { float d = texture2D(tDepth, u).x; return uNear * uFar / (uFar - d * (uFar - uNear)); }
  vec3 posAt(vec2 u, float z) { vec4 r = uInv * vec4(u * 2.0 - 1.0, 1.0, 1.0); vec3 v = r.xyz / r.w; return v * (z / -v.z); }`;

export class ContactPass extends Pass {
  /** 0 = off (night, where lamps do the work) … 1 */
  strength = 1;
  private half: THREE.WebGLRenderTarget; private soft: THREE.WebGLRenderTarget;
  private ao: THREE.ShaderMaterial; private blur: THREE.ShaderMaterial; private mix: THREE.ShaderMaterial;
  private q = new FullScreenQuad();

  constructor(private camera: THREE.PerspectiveCamera, private fog: () => number) {
    super();
    const o = { depthBuffer: false, type: THREE.UnsignedByteType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter };
    this.half = new THREE.WebGLRenderTarget(1, 1, o); this.soft = new THREE.WebGLRenderTarget(1, 1, o);
    const cam = () => ({ tDepth: { value: null }, uInv: { value: new THREE.Matrix4() }, uNear: { value: 0.1 }, uFar: { value: 1 } });
    const mk = (uniforms: Record<string, THREE.IUniform>, fragmentShader: string) => new THREE.ShaderMaterial({ uniforms, vertexShader: VERT, fragmentShader, depthTest: false, depthWrite: false, toneMapped: false });
    this.ao = mk({ ...cam(), uScale: { value: 1 }, uAsp: { value: 1 } }, `varying vec2 vUv; uniform float uScale, uAsp; ${DEPTH}
      void main() {
        float z = zOf(vUv); if (z > 900.0) { gl_FragColor = vec4(1.0); return; }
        vec3 p = posAt(vUv, z);
        vec3 n = normalize(cross(dFdx(p), dFdy(p)));
        // two reaches: a hand's breadth (slab edges, frames) and a few metres (courts, stilts, foot of the towers)
        float a = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) * 6.2831, sum = 0.0;
        for (int i = 0; i < 14; i++) {
          float k = (float(i) + 0.5) / 14.0, th = a + float(i) * 2.39996;
          float R = i < 7 ? 1.1 : 5.0, r = min(0.16, R * uScale / z) * (i < 7 ? k * 2.0 : k);
          vec2 u = vUv + vec2(cos(th) / uAsp, sin(th)) * max(r, 0.0016);
          vec3 v = posAt(u, zOf(u)) - p; float d = length(v);
          sum += max(0.0, dot(v / max(d, 1e-3), n) - 0.09) * smoothstep(R, R * 0.35, d);
        }
        gl_FragColor = vec4(vec3(clamp(1.0 - sum / 14.0 * 2.7, 0.0, 1.0)), 1.0);
      }`);
    this.blur = mk({ ...cam(), tAO: { value: null }, uPx: { value: new THREE.Vector2() } }, `varying vec2 vUv; uniform sampler2D tAO; uniform vec2 uPx; ${DEPTH}
      void main() {
        float z = zOf(vUv), s = 0.0, w = 0.0;
        for (int x = -2; x <= 2; x++) for (int y = -2; y <= 2; y++) {
          vec2 u = vUv + vec2(float(x), float(y)) * uPx; float k = 1.0 / (0.02 + abs(zOf(u) - z) / z * 40.0);
          s += texture2D(tAO, u).r * k; w += k;
        }
        gl_FragColor = vec4(vec3(s / w), 1.0);
      }`);
    this.mix = mk({ ...cam(), tDiffuse: { value: null }, tAO: { value: null }, uK: { value: 1 }, uFog: { value: 0 }, uAsp: { value: 1 } }, `varying vec2 vUv; uniform sampler2D tDiffuse, tAO; uniform float uK, uFog, uAsp; ${DEPTH}
      void main() {
        vec4 c = texture2D(tDiffuse, vUv); float z = zOf(vUv), h = uFog * z;
        float ao = mix(1.0, texture2D(tAO, vUv).r, uK * exp(-h * h * 1.6));                      // haze lies in front of the shade, never behind it
        c.rgb *= mix(vec3(ao), vec3(1.0), 0.12 * (1.0 - ao)) * mix(vec3(1.0), vec3(1.05, 0.99, 0.93), (1.0 - ao) * 0.6);
        vec2 q = (vUv - 0.5) * vec2(min(uAsp, 1.4), 1.0);
        c.rgb *= 1.0 - 0.26 * smoothstep(0.34, 1.0, length(q));                                 // light falls off to the corners of a real lens
        gl_FragColor = c;
      }`);
  }
  setSize(w: number, h: number) {
    const a = Math.max(1, w >> 1), b = Math.max(1, h >> 1);
    this.half.setSize(a, b); this.soft.setSize(a, b);
    this.blur.uniforms.uPx.value.set(1 / a, 1 / b);
    this.ao.uniforms.uAsp.value = this.mix.uniforms.uAsp.value = w / h;
  }
  render(r: THREE.WebGLRenderer, writeBuffer: THREE.WebGLRenderTarget, readBuffer: THREE.WebGLRenderTarget) {
    const c = this.camera;
    for (const m of [this.ao, this.blur, this.mix]) {
      m.uniforms.tDepth.value = readBuffer.depthTexture; m.uniforms.uInv.value.copy(c.projectionMatrixInverse);
      m.uniforms.uNear.value = c.near; m.uniforms.uFar.value = c.far;
    }
    this.ao.uniforms.uScale.value = c.projectionMatrix.elements[5] * 0.5;
    const pass = (m: THREE.ShaderMaterial, to: THREE.WebGLRenderTarget | null) => { this.q.material = m; r.setRenderTarget(to); this.q.render(r); };
    if (this.strength > 0.01) { pass(this.ao, this.half); this.blur.uniforms.tAO.value = this.half.texture; pass(this.blur, this.soft); }
    this.mix.uniforms.tAO.value = this.soft.texture; this.mix.uniforms.uK.value = this.strength; this.mix.uniforms.uFog.value = this.fog();
    this.mix.uniforms.tDiffuse.value = readBuffer.texture;
    pass(this.mix, this.renderToScreen ? null : writeBuffer);
  }
  dispose() { this.half.dispose(); this.soft.dispose(); this.ao.dispose(); this.blur.dispose(); this.mix.dispose(); this.q.dispose(); }
}
