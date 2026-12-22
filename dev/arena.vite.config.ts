/** Server of the dev page of the hall: npx vite --config dev/arena.vite.config.ts, then http://localhost:5184/dev/arena.html */
import { mergeConfig } from 'vite';
import base from '../vite.config';

export default mergeConfig(base, { cacheDir: 'node_modules/.vite-arena', server: { port: 5184, strictPort: true, hmr: false, watch: { ignored: ['**/tools/**', '**/data/**', '**/docs/**', '**/public/**'] } } });
