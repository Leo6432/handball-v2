/**
 * Contact sheet of a match seen from above, drawn by dev/sim.html.
 *
 *   tools/dev/slot node tools/sim/film.mjs --out sheet.png --seed 3 --from 30 --to 60 --n 24
 *   ... --attack 5            the 5th possession of the match, from its first to its last second
 *   ... --event goal --at 2   the 4 seconds before the 2nd event of this type
 *   options: --cols 4 --width 460 --crop (half court) --tasks (what the brains think) --teams 0,1 --half 1800
 */
import { writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { createServer } from 'vite';

const { chromium } = createRequire(import.meta.url)('playwright');
const { values: o } = parseArgs({
  options: {
    out: { type: 'string', default: 'sheet.png' }, seed: { type: 'string', default: '3' }, teams: { type: 'string', default: '0,1' },
    half: { type: 'string', default: '1800' }, from: { type: 'string', default: '0' }, to: { type: 'string', default: '60' }, n: { type: 'string', default: '20' },
    cols: { type: 'string', default: '4' }, width: { type: 'string', default: '460' }, attack: { type: 'string' }, event: { type: 'string' },
    at: { type: 'string', default: '1' }, crop: { type: 'boolean', default: false }, tasks: { type: 'boolean', default: false },
  },
});

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const server = await createServer({ configFile: false, root, logLevel: 'error', optimizeDeps: { noDiscovery: true }, server: { port: 5471, hmr: false, watch: null } });
let browser;
try {
  await server.listen();
  browser = await chromium.launch();
  const page = await browser.newPage();
  page.on('pageerror', (e) => console.error(e.message));
  await page.goto(`${server.resolvedUrls.local[0]}dev/sim.html?pause=1&seed=${o.seed}&teams=${o.teams}&half=${o.half}`);
  await page.waitForFunction(() => 'sim' in window);
  const [from, to] = o.attack ? await page.evaluate((k) => window.sim.find('attack', k), Number(o.attack))
    : o.event ? await page.evaluate(([e, k]) => window.sim.find(e, k), [o.event, Number(o.at)]) : [Number(o.from), Number(o.to)];
  const n = Number(o.n), times = Array.from({ length: n }, (_, i) => from + ((to - from) * i) / Math.max(1, n - 1));
  const url = await page.evaluate(([times, cols, width, crop, tasks]) => window.sim.sheet(times, cols, width, crop, tasks), [times, Number(o.cols), Number(o.width), o.crop, o.tasks]);
  writeFileSync(o.out, Buffer.from(url.split(',')[1], 'base64'));
  console.log(`${o.out}: ${n} instants from ${from.toFixed(1)} to ${to.toFixed(1)} s`);
} finally {
  await browser?.close();
  await server.close();
}
