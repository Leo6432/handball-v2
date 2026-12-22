/**
 * Screenshots of dev/view.html in software rendering.
 *   npx vite --config dev/view.vite.config.ts &   then
 *   tools/dev/slot node dev/view.shot.mjs <folder> <name>=<query> [<name>=<query> ...]
 * Environment: SIZE=960x540, STEPS=0.5,1 (more pictures of the same page after these seconds), RATIO=1
 */
import { createRequire } from 'node:module';
import { mkdirSync, rmSync } from 'node:fs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const [out, ...jobs] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const [width, height] = (process.env.SIZE ?? '960x540').split('x').map(Number);
const steps = (process.env.STEPS ?? '').split(',').filter(Boolean).map(Number);
const base = process.env.PAGE ?? 'http://localhost:5185/dev/view.html';

const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: Number(process.env.RATIO ?? 1) });
page.on('pageerror', (e) => console.log('EXCEPTION', e.message.slice(0, 600)));
const picture = (name) => `${out}/${name}.png`;
// GPU messages of the software renderer say nothing about the game
page.on('console', (m) => { if (['error', 'warning'].includes(m.type()) && !/GL Driver Message|KHR_parallel/.test(m.text())) console.log(m.type(), m.text().slice(0, 900)); });
let failed = 0;
for (const job of jobs) {
  const i = job.indexOf('=');
  const name = job.slice(0, i), query = job.slice(i + 1);
  // an old picture must never be taken for the new one
  for (const n of [name, ...steps.map((_, k) => `${name}-${k + 1}`)]) rmSync(picture(n), { force: true });
  const t0 = Date.now();
  try {
    await page.goto(`${base}?${process.env.BARE === '0' ? '' : 'bare=1&'}${query}`);
    await page.waitForFunction(() => window.shotReady === true, null, { timeout: 85000, polling: 100 });
    await page.screenshot({ path: picture(name) });
    const words = await page.evaluate(() => window.describe?.() ?? document.getElementById('info').textContent);
    if (/Error/.test(words)) throw new Error(words);
    console.log(name, `${Date.now() - t0} ms`, words);
    if (process.env.LOG) console.log(await page.evaluate(() => (window.log?.() ?? []).map((l) => `${l.time.toFixed(1)} ${l.what}`).join('\n')));
    let k = 0;
    for (const s of steps) {
      await page.evaluate((v) => window.step(v), s);
      await page.screenshot({ path: picture(`${name}-${++k}`) });
      console.log(`${name}-${k}`, await page.evaluate(() => window.describe?.() ?? ''));
    }
  } catch (e) { failed++; console.log('FAILED', name, String(e.message ?? e).slice(0, 900)); }
}
await browser.close();
process.exit(failed ? 1 : 0);
