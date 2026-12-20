import * as THREE from 'three';
import { Q } from '../quality';
import { ver } from '../ver';

/** a picture is handed to the graphics card only after the browser has unpacked it in the background, so its arrival never costs a frame */
export class Pics extends THREE.TextureLoader {
  load(url: string, onLoad?: (t: THREE.Texture<HTMLImageElement>) => void, _p?: (e: ProgressEvent) => void, onError?: (e: unknown) => void) {
    const t = new THREE.Texture<HTMLImageElement>();
    let tries = 0;
    const go = () => {      // mobile data drops a picture now and then: try again up to 3 times before giving up on it
      const im = new Image();
      im.decoding = 'async';
      im.onload = () => { (im.decode ? im.decode() : Promise.resolve()).catch(() => undefined).then(() => { t.image = im; t.needsUpdate = true; onLoad?.(t); }); };
      im.onerror = (e) => { if (tries < 3) setTimeout(go, [500, 1300, 3000][tries++]); else onError?.(e); };
      im.src = url;
    };
    go();
    return t;
  }
}
const loader = new Pics();
const sheets = new Map<string, { t: THREE.Texture; ready: boolean; kids: THREE.Texture[] }>();
const listeners: (() => void)[] = [];
/** call back whenever a surface picture arrives */
export const onTexture = (f: () => void) => listeners.push(f);

/** bring a picture down to what this device can hold */
export function fit(t: THREE.Texture, max: number) {
  const im = t.image as HTMLImageElement | undefined; if (!im || im.width <= max) return;
  const c = document.createElement('canvas'); c.width = max; c.height = Math.max(1, Math.round((im.height / im.width) * max));
  const g = c.getContext('2d'); if (!g) return;
  g.drawImage(im, 0, 0, c.width, c.height); t.image = c; t.needsUpdate = true;
}

/** a scanned surface repeating every `m` metres; every size of the same surface shares one picture in graphics memory */
export function tex(f: string, m: number, color = true) {
  let s = sheets.get(f);
  if (!s) {
    const t = loader.load(ver(`./tex/${Q.tex <= 512 ? 'm/' : ''}${f}.webp`), (x) => { fit(x, Q.tex); s!.ready = true; s!.kids.forEach((k) => (k.needsUpdate = true)); listeners.forEach((l) => l()); });
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = color ? THREE.SRGBColorSpace : THREE.NoColorSpace; t.anisotropy = Q.aniso;
    s = { t, ready: false, kids: [] }; sheets.set(f, s);
  }
  const k = s.t.clone(); k.repeat.set(1 / m, 1 / m);
  if (s.ready) k.needsUpdate = true; else k.version = 0;
  s.kids.push(k);
  return k;
}
/** surface relief (normal or roughness); left out on the smallest devices */
export const relief = (f: string, m: number) => (Q.relief ? tex(f, m, false) : null);

/** give a scene's pictures and shapes back to the graphics card; three.js uploads them again by itself when they are next drawn */
export function release(root: THREE.Object3D, shapes = false) {
  const seen = new Set<THREE.Texture>();
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (shapes) m.geometry?.dispose?.();
    if (!m.material) return;
    for (const k of Array.isArray(m.material) ? m.material : [m.material])
      for (const v of Object.values(k)) if (v && (v as THREE.Texture).isTexture && !(v as { isRenderTargetTexture?: boolean }).isRenderTargetTexture) seen.add(v as THREE.Texture);
  });
  seen.forEach((t) => t.dispose());
}
