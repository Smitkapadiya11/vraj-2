import * as THREE from 'three';
import ctx from '../data/context.json';

/**
 * Neighbourhood as a clean architect's "white model".
 * Footprints + building:levels from OpenStreetMap (© OpenStreetMap contributors), a few towers OSM lacks
 * digitised from the Google Earth reference; built offline by scripts/build_map.py.
 * Record: [ring [x,z,...] (x = East, z = South, metres), height m, levels, kind (0 building, 1 sports shed)]
 *
 * Facades are drawn procedurally in the shader (floor bands, window grid, stilt parking, coping) so they stay
 * crisp at any distance — no photo textures. Towers get rooftop solar rows + a lift/water-tank room.
 */
type Rec = [number[], number, number, number, (string | 0)?, number?];

const GH = 3.6, FH = 3.0, PARAPET = 1.0;

function hash(n: number) { const s = Math.sin(n * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); }

function pointIn(px: number, pz: number, r: THREE.Vector2[]) {
  let inside = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const a = r[i], b = r[j];
    if ((a.y > pz) !== (b.y > pz) && px < ((b.x - a.x) * (pz - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

export const NEIGHBOUR = ['', 'fourteen', 'varni', 'veera', 'north', 'victoria', 'maruti', 'mall', 'twin', 'shivant', 'icon'] as const;

export class Context {
  group = new THREE.Group();
  /** neighbours closer than `clear` metres to the camera are cut away (orbit views); 0 in balcony views */
  clear = { value: 25 };
  /** orbit views: a neighbour standing between you and the project slides down into the ground, and rises again once you have passed */
  private sink = { value: 1 };
  private focus = { value: new THREE.Vector3() };
  private night = { value: 0 };
  private front: THREE.Mesh[] = [];
  /** roof centre of each named neighbour, for labels */
  places: Record<string, THREE.Vector3> = {};

  constructor() {
    const all = ctx as unknown as Rec[];
    const cen = (r: Rec) => { let x = 0, z = 0; const n = r[0].length / 2; for (let i = 0; i < n; i++) { x += r[0][i * 2] / n; z += r[0][i * 2 + 1] / n; } return [x, z]; };
    const sum: Record<string, number[]> = {};
    const near: Rec[] = [], rest: Rec[] = [];
    for (const r of all) {
      const [x, z] = cen(r);
      const nm = NEIGHBOUR[r[5] ?? 0]; if (nm) { const s = (sum[nm] ??= [0, 0, 0, 0]); s[0] += x; s[1] += z; s[2] = Math.max(s[2], r[1]); s[3]++; }
      (r[1] > 20 && x > -125 && x < 60 && z > -70 && z < 80 ? near : rest).push(r);
    }
    for (const k in sum) this.places[k] = new THREE.Vector3(sum[k][0] / sum[k][3], sum[k][2], sum[k][1] / sum[k][3]);
    this.make(near, 1); this.make(rest, 2000);
    this.front = [];
    this.group.children.slice(0, 3).forEach((m) => this.front.push(m as THREE.Mesh));
    this.real(false);
  }

  /** true = the neighbourhood exactly as it stands (views from a flat, sun study, walking); false = a clear stage for the project */
  real(on: boolean) { this.sink.value = on ? 0 : 1; this.front.forEach((m) => (m.castShadow = on)); }
  look(target: THREE.Vector3) { this.focus.value.copy(target); }

  private make(list: Rec[], bi: number) {
    const wp: number[] = [], wn: number[] = [], wu: number[] = [], wc: number[] = [], wb: number[] = [];
    const rp: number[] = [], rc: number[] = [], wk: number[] = [], rk: number[] = [];
    const props: { m: THREE.Matrix4; c: THREE.Color; k: number[] }[] = [];
    const col = new THREE.Color();
    const SOLAR = new THREE.Color('#2f3d52'), ROOM = new THREE.Color('#cfccc6'), TANK = new THREE.Color('#d9d4ca');
    const q = new THREE.Quaternion(), e = new THREE.Euler();

    for (const [ring, h, lv, kind, hex] of list) {
      bi++;
      const seed = hash(bi);
      const pts: THREE.Vector2[] = [];
      for (let i = 0; i < ring.length; i += 2) pts.push(new THREE.Vector2(ring[i], ring[i + 1]));
      let kx = 0, kz = 0; for (const q0 of pts) { kx += q0.x / pts.length; kz += q0.y / pts.length; }
      const key = [kx, kz, h];
      // signed area in (x,z): >0 ⇒ outward normal of edge (dx,dz) is (dz,-dx)
      let A = 0;
      for (let i = 0; i < pts.length; i++) { const a = pts[i], b = pts[(i + 1) % pts.length]; A += a.x * b.y - b.x * a.y; }
      const sgn = A > 0 ? 1 : -1;
      // warm off-white with gentle per-building variation; sheds a cooler light grey
      if (kind === 1) col.setRGB(0.86, 0.87, 0.87, THREE.SRGBColorSpace);
      else if (hex) { col.set(hex); const k = (col.r + col.g + col.b) / 3; col.lerp(new THREE.Color(k * 1.0, k * 1.005, k * 1.02), 0.58).multiplyScalar(0.84 + (seed - 0.5) * 0.1); }   // colours seen on the street, held back so the project carries the picture
      else col.setHSL(0.09 + (seed - 0.5) * 0.05, 0.07 + seed * 0.07, 0.62 + (hash(bi + 7) - 0.5) * 0.09, THREE.SRGBColorSpace); // quiet plaster greys: the neighbourhood stays a step behind the project
      const top = h + (kind === 1 ? 0.4 : PARAPET);

      let u = Math.floor(seed * 5) * 1.7;
      for (let i = 0; i < pts.length; i++) {
        const a = pts[i], b = pts[(i + 1) % pts.length];
        const dx = b.x - a.x, dz = b.y - a.y, len = Math.hypot(dx, dz);
        if (len < 0.05) continue;
        const nx = (sgn * dz) / len, nz = (-sgn * dx) / len;
        const v = [[a.x, 0, a.y, u, 0], [b.x, 0, b.y, u + len, 0], [b.x, top, b.y, u + len, top], [a.x, top, a.y, u, top]];
        const order = sgn > 0 ? [0, 2, 1, 0, 3, 2] : [0, 1, 2, 0, 2, 3];
        for (const k of order) {
          wp.push(v[k][0], v[k][1], v[k][2]); wn.push(nx, 0, nz); wu.push(v[k][3], v[k][4]);
          wc.push(col.r, col.g, col.b); wb.push(lv, seed, kind, h); wk.push(...key);
        }
        u += len;
      }
      // roof (slightly darker), parapet comes from the wall extending above it
      const rcol = col.clone().multiplyScalar(kind === 1 ? 0.97 : 0.9);
      const tris = THREE.ShapeUtils.triangulateShape(pts, []);
      for (const t of tris) {
        const [i0, i1, i2] = t;
        const p0 = pts[i0], p1 = pts[i1], p2 = pts[i2];
        // winding so the face points up (+y) in three's x/z (z = South) frame
        const cy = (p1.y - p0.y) * (p2.x - p0.x) - (p1.x - p0.x) * (p2.y - p0.y);
        const tri = cy > 0 ? [p0, p1, p2] : [p0, p2, p1];
        for (const p of tri) { rp.push(p.x, h, p.y); rc.push(rcol.r, rcol.g, rcol.b); rk.push(...key); }
      }

      // tower roof: lift/water-tank room + rows of solar panels
      if (kind === 0 && lv >= 10) {
        let best = 0, ang = 0;
        for (let i = 0; i < pts.length; i++) {
          const a = pts[i], b = pts[(i + 1) % pts.length], L = a.distanceTo(b);
          if (L > best) { best = L; ang = Math.atan2(b.y - a.y, b.x - a.x); }
        }
        const ca = Math.cos(ang), sa = Math.sin(ang);
        const loc = pts.map((p) => new THREE.Vector2(p.x * ca + p.y * sa, -p.x * sa + p.y * ca));
        const bb = new THREE.Box2().setFromPoints(loc);
        const c = bb.getCenter(new THREE.Vector2()), sz = bb.getSize(new THREE.Vector2());
        const toW = (lu: number, lvv: number) => new THREE.Vector2(lu * ca - lvv * sa, lu * sa + lvv * ca);
        e.set(0, -ang, 0); q.setFromEuler(e);
        // machine room
        const rw = Math.min(7, sz.x * 0.35), rd = Math.min(5, sz.y * 0.4);
        const cw = toW(c.x, c.y);
        props.push({ m: new THREE.Matrix4().compose(new THREE.Vector3(cw.x, h + 1.7, cw.y), q, new THREE.Vector3(rw, 3.4, rd)), c: ROOM, k: key });
        if (seed > 0.4) {
          const tw = toW(c.x + rw * 0.25, c.y);
          props.push({ m: new THREE.Matrix4().compose(new THREE.Vector3(tw.x, h + 4.0, tw.y), q, new THREE.Vector3(rw * 0.5, 1.4, rd * 0.8)), c: TANK, k: key });
        }
        // solar rows (tilted 12° to the south), clipped to the footprint
        e.set(-0.21, -ang, 0, 'YXZ'); const qs = new THREE.Quaternion().setFromEuler(e);
        for (let vv = bb.min.y + 2.2; vv < bb.max.y - 2.0; vv += 2.5) {
          if (Math.abs(vv - c.y) < rd / 2 + 1.4) continue;
          const u0 = bb.min.x + 2.0, u1 = bb.max.x - 2.0;
          if (u1 - u0 < 3) continue;
          const mid = toW((u0 + u1) / 2, vv);
          if (!pointIn(mid.x, mid.y, pts)) continue;
          props.push({ m: new THREE.Matrix4().compose(new THREE.Vector3(mid.x, h + 0.75, mid.y), qs, new THREE.Vector3(u1 - u0, 0.12, 1.7)), c: SOLAR, k: key });
        }
      }
    }

    const wg = new THREE.BufferGeometry();
    wg.setAttribute('position', new THREE.Float32BufferAttribute(wp, 3));
    wg.setAttribute('normal', new THREE.Float32BufferAttribute(wn, 3));
    wg.setAttribute('aUV', new THREE.Float32BufferAttribute(wu, 2));
    wg.setAttribute('color', new THREE.Float32BufferAttribute(wc, 3));
    wg.setAttribute('aB', new THREE.Float32BufferAttribute(wb, 4));
    wg.setAttribute('aK', new THREE.Float32BufferAttribute(wk, 3));
    const wallMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88, metalness: 0, side: THREE.DoubleSide });
    this.facadeShader(wallMat);
    const walls = new THREE.Mesh(wg, wallMat);
    walls.castShadow = true; walls.receiveShadow = true;

    const rg = new THREE.BufferGeometry();
    rg.setAttribute('position', new THREE.Float32BufferAttribute(rp, 3));
    rg.setAttribute('color', new THREE.Float32BufferAttribute(rc, 3));
    rg.setAttribute('aK', new THREE.Float32BufferAttribute(rk, 3));
    rg.computeVertexNormals();
    const roofMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 });
    this.fadeShader(roofMat);
    const roofs = new THREE.Mesh(rg, roofMat);
    roofs.receiveShadow = true;

    const pm = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ roughness: 0.55, metalness: 0.1 }), props.length);
    pm.geometry.setAttribute('aK', new THREE.InstancedBufferAttribute(new Float32Array(props.flatMap((p) => p.k)), 3));
    pm.frustumCulled = false;
    props.forEach((p, i) => { pm.setMatrixAt(i, p.m); pm.setColorAt(i, p.c); });
    pm.instanceMatrix.needsUpdate = true;
    this.fadeShader(pm.material as THREE.Material);
    pm.castShadow = true; pm.receiveShadow = true;
    this.group.add(walls, roofs, pm);
  }

  private fadeShader(m: THREE.Material, extra?: (sh: THREE.WebGLProgramParametersWithUniforms) => void) {
    m.onBeforeCompile = (sh) => {
      sh.uniforms.uClear = this.clear; sh.uniforms.uSink = this.sink; sh.uniforms.uFocus = this.focus; sh.uniforms.uFocusF = this.focus;
      sh.vertexShader = sh.vertexShader.replace('#include <common>', `#include <common>
varying vec3 vWP; attribute vec3 aK; uniform float uSink; uniform vec3 uFocus;
float sinkOf() {
  vec2 a = cameraPosition.xz, ab = uFocus.xz - a; float L2 = max(dot(ab, ab), 1.0);
  float t = dot(aK.xy - a, ab) / L2, d = distance(aK.xy, a + ab * clamp(t, 0.0, 1.0));
  float el = (cameraPosition.y - uFocus.y) / distance(cameraPosition, uFocus);
  return uSink * smoothstep(74.0, 56.0, d) * smoothstep(1.07, 0.96, t) * smoothstep(-0.25, -0.05, t) * smoothstep(0.88, 0.68, el) * smoothstep(2.2, 4.5, aK.z);
}`)
        .replace('#include <project_vertex>', `vec3 sunk = transformed; float sk = sinkOf() * (aK.z + 0.6);
vec4 mvPosition = vec4(transformed, 1.0);
#ifdef USE_INSTANCING
  mvPosition = instanceMatrix * mvPosition;
#endif
mvPosition.y -= sk;
mvPosition = modelViewMatrix * mvPosition;
gl_Position = projectionMatrix * mvPosition;`)
        .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvWP = (modelMatrix * vec4(transformed, 1.0)).xyz;');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vWP;\nuniform float uClear, uSink; uniform vec3 uFocusF;')
        .replace('#include <fog_fragment>', `#include <fog_fragment>
          #ifdef USE_FOG
            vec3 hz = fogColor;
            #if defined( TONE_MAPPING )
              hz = linearToOutputTexel(vec4(toneMapping(hz), 1.0)).rgb;      // phones draw straight to the screen: the haze goes through the same lens as the rest
            #endif
            gl_FragColor.rgb = mix(gl_FragColor.rgb, hz, uSink * mix(0.34, 0.58, smoothstep(20.0, 420.0, distance(vWP.xz, uFocusF.xz))));      // the city steps back into the morning haze and leaves the stage to the project
          #endif`)
        .replace('void main() {', 'void main() {\n if (distance(vWP, cameraPosition) < uClear) discard;');
      extra?.(sh);
    };
  }

  /** procedural facade: floor bands, window grid, stilt parking, coping; warm lit windows at night */
  private facadeShader(mat: THREE.MeshStandardMaterial) {
    this.fadeShader(mat, (sh) => {
      sh.uniforms.uNight = this.night;
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec2 aUV;\nattribute vec4 aB;\nvarying vec2 vF;\nvarying vec4 vB;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvF = aUV; vB = aB;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', `#include <common>
varying vec2 vF;
varying vec4 vB;
uniform float uNight;
float hh(vec3 p){ return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453); }
float band(float x, float a, float b, float w){ return smoothstep(a - w, a + w, x) - smoothstep(b - w, b + w, x); }`)
        .replace('#include <color_fragment>', `#include <color_fragment>
  float lv = vB.x, seed = vB.y, kind = vB.z, Hb = vB.w;
  float tower = step(7.5, lv);
  float isGround = step(vF.y, ${GH.toFixed(1)});
  float fl = isGround > 0.5 ? 0.0 : 1.0 + floor((vF.y - ${GH.toFixed(1)}) / ${FH.toFixed(1)});
  float ly = isGround > 0.5 ? vF.y / ${GH.toFixed(1)} : fract((vF.y - ${GH.toFixed(1)}) / ${FH.toFixed(1)});
  float bw = mix(4.4, 3.3, tower) + seed * 0.4;
  float bx = vF.x / bw;
  float lx = fract(bx), bay = floor(bx);
  vec2 fw = fwidth(vec2(bx, vF.y / ${FH.toFixed(1)}));
  float aa = clamp(max(fw.x, fw.y) * 1.3 - 0.2, 0.0, 1.0);
  float para = step(Hb, vF.y), shed = step(0.5, kind) * step(kind, 1.5), raw = step(1.5, kind);
  float sty = floor(seed * 2.99);
  float kindB = tower * step(mod(bay + sty, 3.0), 0.5);                      // every third bay is a balcony
  float strip = tower * step(1.5, mod(bay + sty, 3.0));                      // and one a plain shaft with a small window
  float win = mix(band(lx, 0.2, 0.8, fw.x) * band(ly, 0.32, 0.84, fw.y), band(lx, 0.34, 0.66, fw.x) * band(ly, 0.42, 0.82, fw.y), strip);
  float rec = kindB * band(lx, 0.05, 0.95, fw.x) * band(ly, 0.36, 0.93, fw.y);
  win = mix(win, 0.0, kindB) * (1.0 - para);
  rec *= (1.0 - para) * (1.0 - isGround);
  // sports sheds: one long clerestory band, no punched windows; towers going up: open slabs and columns
  win = mix(win, band(vF.y, Hb - 2.4, Hb - 1.2, fw.y * 3.0) * band(lx, 0.04, 0.96, fw.x), shed);
  win = mix(win, 0.0, raw); rec = mix(rec, band(lx, 0.1, 0.92, fw.x) * band(ly, 0.06, 0.86, fw.y), raw);
  float stilt = tower * isGround * (1.0 - band(lx, -0.1, 0.16, fw.x)) * step(0.05, ly);
  win *= (1.0 - tower * isGround);
  vec3 wall = diffuseColor.rgb;
  wall = mix(wall, wall * (seed > 0.5 ? vec3(0.6, 0.6, 0.63) : vec3(0.82, 0.7, 0.6)), strip * 0.75 * step(0.3, seed));
  wall = mix(wall, min(wall * 1.18, vec3(0.9)), kindB * (1.0 - isGround));
  vec3 glass = vec3(0.07, 0.09, 0.11) + vec3(0.05, 0.06, 0.07) * ly;
  vec3 c = wall * (1.0 - 0.14 * band(ly, -0.02, 0.06, fw.y) * (1.0 - isGround));   // slab lines
  c *= 1.0 - 0.1 * smoothstep(3.0, 0.0, vF.y);                                       // grounded, a little dusty at the foot
  // what you see from a balcony across the gap: frames, sliding panes, curtains, AC units, weathered plaster
  float near = (1.0 - smoothstep(0.02, 0.16, max(fw.x, fw.y)));
  float r1 = hh(vec3(mod(bay, 64.0), fl, floor(seed * 97.0 + 0.5) + 3.0)), r2 = fract(r1 * 7.31);
  vec2 wl = strip > 0.5 ? vec2(0.34, 0.66) : vec2(0.2, 0.8); vec2 wh = strip > 0.5 ? vec2(0.42, 0.82) : vec2(0.32, 0.84);
  vec2 wq = vec2((lx - wl.x) / (wl.y - wl.x), (ly - wh.x) / (wh.y - wh.x));
  vec3 pane = mix(glass, mix(vec3(0.46, 0.42, 0.36), vec3(0.32, 0.36, 0.4), r2), step(0.62, r1) * step(wq.x, 0.35 + 0.65 * r2) * 0.55);
  float mull = 1.0 - band(abs(wq.x - 0.5), 0.014, 2.0, fw.x * 2.0), bord = 1.0 - band(wq.x, 0.035, 0.965, fw.x * 2.0) * band(wq.y, 0.05, 0.95, fw.y * 2.0);
  pane = mix(pane, vec3(0.5, 0.5, 0.49), max(mull, bord) * (1.0 - shed));
  float sill = band(lx, wl.x - 0.03, wl.y + 0.03, fw.x) * band(ly, wh.x - 0.045, wh.x, fw.y) * (1.0 - kindB) * (1.0 - isGround);
  c = mix(c, wall * 1.12, sill * near);
  float ac = step(0.66, r2) * (1.0 - kindB) * (1.0 - isGround) * band(lx, 0.83, 0.97, fw.x) * band(ly, 0.36, 0.56, fw.y) * tower * (1.0 - raw);
  c = mix(c, vec3(0.62) * (0.86 + 0.14 * step(0.5, fract(vF.y * 14.0))), ac * near);
  float stain = hh(vec3(floor(vF.x * 1.7), floor(vF.y * 0.35), 5.0)) * 0.5 + hh(vec3(floor(vF.x * 0.45), floor(vF.y * 0.12), 9.0)) * 0.5;
  c *= 1.0 - 0.07 * stain * near;
  c = mix(c, mix(glass, pane, near), win);
  vec3 deep = mix(wall * 0.3, glass, band(lx, 0.3, 0.86, fw.x)) * (1.0 - 0.5 * smoothstep(0.6, 0.93, ly));
  c = mix(c, deep, rec);
  float rail = kindB * (1.0 - isGround) * band(lx, 0.05, 0.95, fw.x) * near * (1.0 - raw);
  float bars = max(band(fract(vF.x * 7.0), 0.0, 0.22, fwidth(vF.x) * 7.0) * band(ly, 0.06, 0.36, fw.y), band(ly, 0.34, 0.37, fw.y) + band(ly, 0.05, 0.075, fw.y));
  c = mix(c, mix(wall * 0.32, vec3(0.16, 0.17, 0.19), bars), rail * band(ly, 0.05, 0.37, fw.y) * step(0.45, seed));
  c = mix(c, wall * 0.2, stilt);
  c = mix(c, wall * 1.05, para);
  win = max(win, rec * 0.8 * band(lx, 0.3, 0.86, fw.x));
  vec3 avg = mix(wall, glass, mix(0.3, 0.12, shed) * (1.0 - para));
  diffuseColor.rgb = mix(c, avg, aa);
  float lit = step(0.6, hh(vec3(mod(bay, 64.0), fl, floor(seed * 97.0 + 0.5)))) * win;`)
        .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n  roughnessFactor = mix(roughnessFactor, 0.12, win * (1.0 - aa));')
        .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n  totalEmissiveRadiance += vec3(1.0, 0.70, 0.40) * 0.42 * uNight * mix(lit, 0.1, aa);');
    });
  }

  setNight(n: number) { this.night.value = n; }
}
