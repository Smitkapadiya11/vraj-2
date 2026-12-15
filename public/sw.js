// Vraj Platinum service worker. One cache per build: pages come from the network when there is one (cache when not),
// everything else is served from the cache once it has been fetched.
const CACHE = 'vp-__BUILD__';
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k.startsWith('vp-') && k !== CACHE) await caches.delete(k);
  await self.clients.claim();
})()));
const put = async (req, res) => { if (res.ok && res.status === 200 && res.type === 'basic') { const c = await caches.open(CACHE); await c.put(req, res.clone()); } return res; };
self.addEventListener('fetch', (e) => {
  const r = e.request, u = new URL(r.url);
  if (r.method !== 'GET' || u.origin !== location.origin || r.headers.has('range') || u.pathname.startsWith('/_vercel') || u.pathname.startsWith('/.well-known')) return;
  if (r.mode === 'navigate' || u.pathname.endsWith('/offline.json')) {
    e.respondWith((async () => {
      const hit = async () => (await caches.match(r, { ignoreSearch: true })) || (r.mode === 'navigate' && u.pathname.endsWith('/') ? caches.match('./index.html') : undefined);
      try {
        const net = fetch(r).then((res) => put(r, res));
        const slow = new Promise((ok) => setTimeout(async () => ok(await hit()), 4000));   // weak signal: don't leave the speaker waiting
        return (await Promise.race([net, slow])) || (await net);
      } catch { return (await hit()) || Response.error(); }
    })());
    return;
  }
  e.respondWith((async () => (await caches.match(r, { ignoreSearch: true })) || put(r, await fetch(r)))());
});
