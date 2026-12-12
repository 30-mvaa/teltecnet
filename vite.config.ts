import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

// Cada publicación le pone una versión nueva al service worker: así los teléfonos
// con la app instalada descartan los archivos viejos y toman la versión nueva.
function versionServiceWorker(): Plugin {
  return {
    name: 'version-service-worker',
    apply: 'build',
    closeBundle() {
      const archivo = resolve(__dirname, 'dist/sw.js');
      const version = `teltec-${new Date().toISOString().replace(/\D/g, '').slice(0, 14)}`;
      writeFileSync(archivo, readFileSync(archivo, 'utf8').replace("'teltec-v1'", `'${version}'`));
    },
  };
}

// En desarrollo, /api y /telegram se envían a `wrangler dev` (puerto 8787).
export default defineConfig({
  plugins: [react(), versionServiceWorker()],
  server: {
    proxy: {
      '/api': { target: 'http://localhost:8787', headers: { origin: 'http://localhost:8787' } },
      '/telegram': 'http://localhost:8787',
    },
  },
  build: { outDir: 'dist', sourcemap: false, chunkSizeWarningLimit: 300 },
});
