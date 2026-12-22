/**
 * Screenshots of dev/characters.html in software rendering.
 *   npx vite --config dev/characters.vite.config.ts &   then
 *   tools/dev/slot node dev/characters.shot.mjs <folder> <name>=<query> [<name>=<query> ...]
 * Environment: SIZE=960x540. A query beginning with ">" does not load the page again: it is a piece of script run on the current page.
 */
import { createRequire } from 'node:module';
import { mkdirSync, rmSync } from 'node:fs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const [out, ...jobs] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const [width, height] = (process.env.SIZE ?? '960x540').split('x').map(Number);
const base = process.env.PAGE ?? 'http://localhost:5182/dev/characters.html';

const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
page.on('pageerror', (e) => console.log('EXCEPTION', e.message.slice(0, 1500)));
page.on('console', (m) => { if (['error', 'warning'].includes(m.type()) && !/GL Driver Message|KHR_parallel/.test(m.text())) console.log(m.type(), m.text().slice(0, 2500)); });
let failed = 0;
for (const job of jobs) {
  const i = job.indexOf('='), name = job.slice(0, i), query = job.slice(i + 1), t0 = Date.now(), path = `${out}/${name}.png`;
  rmSync(path, { force: true });
  try {
    if (query.startsWith('>')) await page.evaluate(`(async()=>{${query.slice(1)}})()`);
    else {
      await page.goto(`${base}?shot=1&${query}`);
      await page.waitForFunction(() => document.title === 'ready' || document.title === 'error', null, { timeout: 85000, polling: 100 });
      if (await page.title() === 'error') throw new Error('the page failed');
    }
    await page.screenshot({ path });
    console.log(name, `${Date.now() - t0} ms`, JSON.stringify(await page.evaluate(() => window.stats)));
  } catch (e) { failed++; console.log('FAILED', name, String(e.message ?? e).slice(0, 900)); }
}
await browser.close();
process.exit(failed ? 1 : 0);
