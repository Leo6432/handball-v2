/**
 * Pictures of dev/arena.html in software rendering.
 *   npx vite --config dev/arena.vite.config.ts &   then
 *   tools/dev/slot node dev/arena.shot.mjs <folder> <name>=<query> [<name>=<query> ...]
 * Environment: SIZE=960x540, STEPS=0.5,1 (more pictures of the same page after these seconds), RATIO=1
 */
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const [out, ...jobs] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const [width, height] = (process.env.SIZE ?? '960x540').split('x').map(Number);
const steps = (process.env.STEPS ?? '').split(',').filter(Boolean).map(Number);
const base = process.env.PAGE ?? 'http://localhost:5184/dev/arena.html';

const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
try {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: Number(process.env.RATIO ?? 1) });
  page.on('pageerror', (e) => console.log('EXCEPTION', e.message.slice(0, 1500)));
  page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) console.log(m.type(), m.text().slice(0, 1800)); });
  for (const job of jobs) {
    const i = job.indexOf('='), name = job.slice(0, i), query = job.slice(i + 1), t0 = Date.now();
    await page.goto(`${base}?bare=1&${/(^|&)t=/.test(query) ? '' : 't=2&'}${query}`);
    await page.waitForFunction(() => window.shotReady === true, null, { timeout: 80000, polling: 100 });
    await page.screenshot({ path: `${out}/${name}.png`, timeout: 60000 });
    console.log(name, `${Date.now() - t0} ms`, await page.evaluate(() => window.describe()));
    let k = 0;
    for (const s of steps) {
      await page.evaluate((v) => window.step(v), s);
      await page.screenshot({ path: `${out}/${name}-${++k}.png`, timeout: 60000 });
      console.log(`${name}-${k}`, await page.evaluate(() => window.describe()));
    }
  }
} finally { await browser.close(); }
