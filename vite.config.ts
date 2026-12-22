import { defineConfig } from 'vite';
import preact from '@preact/preset-vite';

export default defineConfig({
  // relative paths: the game must work from any folder (GitHub Pages, Claude artifact, local file server)
  base: './',
  plugins: [preact()],
  build: { target: 'es2022', chunkSizeWarningLimit: 2500, assetsInlineLimit: 0 },
  server: { port: 5173 },
});
