import { defineConfig, type Plugin } from 'vite';
import { readdirSync, statSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';

const BUILD = Date.now().toString(36);

/** writes the offline file list and stamps the service worker with this build */
function offline(): Plugin {
  let out = 'dist';
  return {
    name: 'vp-offline', apply: 'build',
    configResolved(c) { out = c.build.outDir; },
    closeBundle() {
      const skip = /^(ar\/vraj-platinum|walk\/ref|site\/tour|site\/pano|media\/|.*\.mp4$|offline\.json|sw\.js|.*\.txt$)/;
      const files: [string, number][] = [['./', statSync(join(out, 'index.html')).size]];
      const walk = (d: string) => { for (const f of readdirSync(d)) { const p = join(d, f), s = statSync(p); if (s.isDirectory()) walk(p); else { const r = relative(out, p).replace(/\\/g, '/'); if (!skip.test(r)) files.push([r, s.size]); } } };
      walk(out);
      writeFileSync(join(out, 'offline.json'), JSON.stringify({ build: BUILD, files }));
      writeFileSync(join(out, 'sw.js'), readFileSync(join(out, 'sw.js'), 'utf8').replace('__BUILD__', BUILD));
    },
  };
}

export default defineConfig({
  base: './',   // relative URLs: the same build runs at a domain root or inside a sandboxed host
  define: { __BUILD__: JSON.stringify(BUILD) },
  plugins: [offline()],
  build: {
    target: 'es2020',
    chunkSizeWarningLimit: 1200,
    rollupOptions: {
      input: { main: 'index.html', console: 'console.html', demo: 'demo.html', ar: 'ar.html' },
      output: { manualChunks: (id: string) => (id.includes('node_modules/three') ? 'three' : id.includes('node_modules/gsap') ? 'gsap' : undefined) } },
  },
  server: { host: true },
});
