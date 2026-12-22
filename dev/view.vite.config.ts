/**
 * Server of the dev page of the 3D view: npx vite --config dev/view.vite.config.ts
 * Same project, but with its own cache of dependencies, so that it runs next to the servers of the other modules without disturbing them.
 */
import { mergeConfig } from 'vite';
import base from '../vite.config';

export default mergeConfig(base, { cacheDir: 'node_modules/.vite-view', server: { port: 5185, strictPort: true, hmr: false, watch: { ignored: ['**/tools/**', '**/data/**', '**/docs/**', '**/public/**'] } } });
