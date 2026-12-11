import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// En desarrollo, /api y /telegram se envían a `wrangler dev` (puerto 8787).
export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      '/api': { target: 'http://localhost:8787', headers: { origin: 'http://localhost:8787' } },
      '/telegram': 'http://localhost:8787',
    },
  },
  build: { outDir: 'dist', sourcemap: false, chunkSizeWarningLimit: 300 },
});
