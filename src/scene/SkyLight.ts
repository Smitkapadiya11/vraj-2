import * as THREE from 'three';
import { ver } from '../ver';

/**
 * How much open sky every point around the plot can see (baked by scripts/skyvis.py, 3 m voxels). It shades the courts
 * between the towers, the undersides and the street canyon the way daylight really does, at the price of one texture read.
 */
const NX = 76, NY = 20, NZ = 76;
const vol = new THREE.Data3DTexture(new Uint8Array(4).fill(255), 1, 1, 1);
vol.format = THREE.RGBAFormat; vol.minFilter = vol.magFilter = THREE.LinearFilter; vol.needsUpdate = true;
const U = { tex: { value: vol as THREE.Data3DTexture }, k: { value: 0 } };

export function loadSkyVis(done: () => void) {
  const im = new Image();
  im.onload = () => {
    const c = document.createElement('canvas'); c.width = NX; c.height = NZ * NY;
    const g = c.getContext('2d', { willReadFrequently: true })!; g.drawImage(im, 0, 0);
    const d = g.getImageData(0, 0, NX, NZ * NY).data;
    const t = new THREE.Data3DTexture(new Uint8Array(d.buffer.slice(0)), NX, NZ, NY);      // x, z, height
    t.format = THREE.RGBAFormat; t.minFilter = t.magFilter = THREE.LinearFilter;
    t.wrapS = t.wrapT = t.wrapR = THREE.ClampToEdgeWrapping; t.unpackAlignment = 1; t.needsUpdate = true;
    U.tex.value = t; U.k.value = 1; done();
  };
  im.src = ver(`./tex/skyvis.png`);
}

const done = new WeakSet<THREE.Material>();
/** teach every lit material under `root` about the baked sky */
export function skyLit(root: THREE.Object3D) {
  root.traverse((o) => {
    const mm = (o as THREE.Mesh).material; if (!mm) return;
    for (const m of Array.isArray(mm) ? mm : [mm]) {
      if (!(m as THREE.MeshStandardMaterial).isMeshStandardMaterial || done.has(m)) continue;
      done.add(m);
      const prev = m.onBeforeCompile, key = m.customProgramCacheKey();
      m.onBeforeCompile = (sh, r) => {
        prev.call(m, sh, r);
        sh.uniforms.uSkyTex = U.tex; sh.uniforms.uSkyK = U.k;
        sh.fragmentShader = sh.fragmentShader
          .replace('#include <common>', '#include <common>\nuniform mediump sampler3D uSkyTex; uniform float uSkyK;')
          .replace('#include <aomap_fragment>', `#include <aomap_fragment>
          {
            vec3 sP = cameraPosition + (vec4(-vViewPosition, 0.0) * viewMatrix).xyz;
            vec3 sN = inverseTransformDirection(normal, viewMatrix);
            vec3 sQ = sP + sN * 1.8;
            vec3 sU = vec3((sQ.x + 100.0) / 228.0, (sQ.z + 114.0) / 228.0, (sQ.y + 0.5) / 60.0);
            vec3 sE = smoothstep(vec3(0.0), vec3(0.06, 0.06, 0.001), sU) * smoothstep(vec3(1.0), vec3(0.94, 0.94, 0.93), sU);
            float sIn = uSkyK * sE.x * sE.y * smoothstep(1.0, 0.93, sU.z);
            if (sIn > 0.0) {
              vec4 sT = texture(uSkyTex, clamp(sU, 0.001, 0.999));
              vec3 sB = vec3(sT.r * 2.0 - 1.0, 0.0, sT.g * 2.0 - 1.0); sB.y = sqrt(max(0.0, 1.0 - dot(sB, sB)));
              float sV = sT.b;
              float sX = sN.y > 0.0 ? mix(0.43, 1.0, sN.y) : mix(0.43, 0.3, -sN.y);
              float sF = clamp(sV * (0.5 + 0.5 * dot(sN, sB)) / sX, 0.0, 1.12);
              sF = mix(1.0, 0.36 + 0.64 * sF, sIn);
              // what the sky no longer reaches is filled by warm light bouncing off sunlit walls and paving
              reflectedLight.indirectDiffuse *= mix(vec3(1.1, 0.98, 0.84), vec3(1.0), clamp(sF, 0.0, 1.0)) * sF;
              reflectedLight.indirectSpecular *= mix(1.0, 0.35 + 0.65 * min(1.0, sV * 1.6), sIn);
            }
          }`);
      };
      m.customProgramCacheKey = () => key + '|sky';
      m.needsUpdate = true;
    }
  });
}
