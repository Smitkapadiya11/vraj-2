// Offline use: the service worker (public/sw.js) keeps everything that was opened once; "Save for offline use" fetches the rest,
// so the whole presentation runs in a hall with no signal.
const reg = 'serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost') && !new URLSearchParams(location.search).has('nosw')
  ? navigator.serviceWorker.register('./sw.js').catch(() => undefined) : undefined;

const files = () => fetch('./offline.json', { cache: 'no-cache' }).then((r) => { if (!r.ok) throw new Error('no list'); return r.json() as Promise<{ build: string; files: [string, number][] }>; });
const KEY = 'vp-offline';

export async function offlineReady() {
  try { return localStorage.getItem(KEY) === __BUILD__; } catch { return false; }
}

export async function saveOffline(onProgress: (p: number) => void) {
  if (!('caches' in window)) throw new Error('no cache storage');
  await reg;
  const { files: all } = await files();
  // laptops don't need the phone-sized walkthrough images
  const list = matchMedia('(pointer: coarse)').matches ? all.filter(([f]) => !/^tex\/[^/]+\.webp$/.test(f) || /leaves|frond/.test(f)) : all.filter(([f]) => !/^walk\/.*_[mp]\.(webp|jpg)$/.test(f));
  const cache = await caches.open(`vp-${__BUILD__}`);
  const total = list.reduce((s, f) => s + f[1], 0);
  let done = 0, i = 0;
  onProgress(0);
  const worker = async () => {
    while (i < list.length) {
      const [f, size] = list[i++];
      if (!(await cache.match(f, { ignoreSearch: true }))) {
        const r = await fetch(f);
        if (!r.ok) throw new Error(`${f} ${r.status}`);
        if (!navigator.serviceWorker?.controller) await cache.put(f, r); else await r.blob();   // the service worker has already stored it
      }
      done += size;
      onProgress(Math.min(0.999, done / total));
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
  try { await navigator.storage?.persist?.(); } catch { /* optional */ }
  try { localStorage.setItem(KEY, __BUILD__); } catch { /* private mode */ }
  onProgress(1);
}
