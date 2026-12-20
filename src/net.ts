/**
 * Mobile data drops requests now and then. Without this, one lost file meant a missing building, tree layer or texture
 * for the rest of the visit. Every same-site file (models, textures, data) is now tried up to 4 times before giving up.
 * Import this first, before anything that loads files.
 */
import * as THREE from 'three';

const WAIT = [500, 1300, 3000];
const retryable = (s: number) => s === 0 || s === 408 || s === 425 || s === 429 || s >= 500;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const sameSite = (u: string) => {
  try {
    return new URL(u, location.href).origin === location.origin;
  } catch {
    return false;
  }
};

const raw = window.fetch.bind(window);
window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
  if (method !== 'GET' || !sameSite(url) || init?.signal) return raw(input, init);
  for (let i = 0; ; i++) {
    try {
      const r = await raw(input instanceof Request ? input.clone() : input, init);
      if (r.ok || !retryable(r.status) || i >= WAIT.length) return r;
    } catch (e) {
      if (i >= WAIT.length || !navigator.onLine) throw e;
    }
    await sleep(WAIT[i]);
  }
};

// TextureLoader loads through <img>, not fetch: give it the same second chances
const load = THREE.ImageLoader.prototype.load;
THREE.ImageLoader.prototype.load = function (this: THREE.ImageLoader, url, onLoad, onProgress, onError) {
  let tries = 0;
  const go = (): HTMLImageElement =>
    load.call(this, url, onLoad, onProgress, (e) => {
      if (tries < WAIT.length && sameSite(url)) setTimeout(go, WAIT[tries++]);
      else onError?.(e);
    });
  return go();
};

export {};
