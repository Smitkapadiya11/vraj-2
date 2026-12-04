import { defineConfig } from 'vite';

export default defineConfig({
  base: './',   // relative URLs: the same build runs at a domain root or inside a sandboxed host
  define: { __BUILD__: JSON.stringify(Date.now().toString(36)) },
  build: {
    target: 'es2020',
    chunkSizeWarningLimit: 1200,
    rollupOptions: {
      input: { main: 'index.html', console: 'console.html', demo: 'demo.html' },
      output: { manualChunks: (id: string) => (id.includes('node_modules/three') ? 'three' : id.includes('node_modules/gsap') ? 'gsap' : undefined) } },
  },
  server: { host: true },
});
