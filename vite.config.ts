import { readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import preact from '@preact/preset-vite';

/** binary files become text in the published build, see src/shared/binary.ts */
const binaryAsText = (): Plugin => ({
  name: 'binary-as-text', apply: 'build',
  closeBundle() {
    for (const f of readdirSync('dist/assets', { recursive: true }) as string[]) {
      if (!f.endsWith('.bin')) continue;
      const path = join('dist/assets', f);
      writeFileSync(`${path}.json`, JSON.stringify(readFileSync(path).toString('base64')));
      rmSync(path);
    }
  },
});

export default defineConfig({
  // relative paths: the game must work from any folder (GitHub Pages, Claude artifact, local file server)
  base: './',
  plugins: [preact(), binaryAsText()],
  build: { target: 'es2022', chunkSizeWarningLimit: 2500, assetsInlineLimit: 0 },
  server: { port: 5173 },
});
