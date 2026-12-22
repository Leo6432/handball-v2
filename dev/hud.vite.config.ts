/**
 * Server of the dev page of the HUD: npx vite --config dev/hud.vite.config.ts, then http://localhost:5187/dev/hud.html
 * Same project with its own cache of dependencies, so that it runs next to the servers of the other modules.
 */
import { mergeConfig } from 'vite';
import base from '../vite.config';

export default mergeConfig(base, { cacheDir: 'node_modules/.vite-hud', server: { port: 5187, strictPort: true, hmr: false, watch: { ignored: ['**/tools/**', '**/data/**', '**/docs/**', '**/public/**'] } } });
