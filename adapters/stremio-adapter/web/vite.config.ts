import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));

// The settings page (/configure). Built into ../dist/web; the adapter serves index.html with the
// page state inlined, and these files under /ui/. Under `npm run dev:web` the page fetches its
// state from a running adapter (/configure.json, ADAPTER_URL, default http://localhost:7010).
export default defineConfig({
  root: here('.'),
  base: '/ui/',
  plugins: [react(), tailwindcss()],
  resolve: { alias: { '@': here('./src') } },
  build: { outDir: here('../dist/web'), emptyOutDir: true },
  server: { proxy: { '/configure.json': process.env.ADAPTER_URL ?? 'http://localhost:7010' } },
});
