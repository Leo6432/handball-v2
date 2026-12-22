/**
 * Server of the dev page of the athletes: npx vite --config dev/characters.vite.config.ts
 * Same project, with its own cache of dependencies: it runs next to the servers of the other modules.
 */
import { mergeConfig } from 'vite';
import base from '../vite.config';

export default mergeConfig(base, { cacheDir: 'node_modules/.vite-characters', server: { port: 5182, strictPort: true, hmr: false, watch: { ignored: ['**/tools/**', '**/data/**', '**/docs/**', '**/public/**'] } } });
