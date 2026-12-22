// First walk through the game: home, quick match, a few seconds of play. node tests/e2e/smoke.mjs [url] [outDir]
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
const url = process.argv[2] ?? 'http://localhost:5190/', out = process.argv[3] ?? '/tmp';
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const log = [];
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') log.push(`${m.type()}: ${m.text().slice(0, 300)}`); });
page.on('pageerror', (e) => log.push(`PAGE: ${String(e.stack ?? e).slice(0, 500)}`));
await page.goto(url, { waitUntil: 'load' });
await page.waitForTimeout(5000);
await page.screenshot({ path: `${out}/s1-home.png` });
console.log('buttons:', (await page.locator('button,a[role=button],[role=button]').allInnerTexts()).map((t) => t.replace(/\s+/g, ' ').trim()).join(' | ').slice(0, 900));
console.log(log.join('\n') || 'no error');
await browser.close();
