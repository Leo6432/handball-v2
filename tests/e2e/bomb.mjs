// The hidden bomb with the C key, and the aim with keys and mouse: node tests/e2e/bomb.mjs outDir
import { openBrowser } from './lib.mjs';
const out = process.argv[2] ?? '/tmp', url = process.env.GAME_URL ?? 'http://localhost:5190/';
const browser = await openBrowser(), page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
page.setDefaultTimeout(20000);
page.on('pageerror', (e) => console.log('ERR', String(e.stack ?? e).slice(0, 300)));
page.on('console', (m) => { if (m.type() === 'error') console.log('console', m.text().slice(0, 300)); });
const text = async (what) => (await page.locator(what).allInnerTexts()).join(' ').replace(/\s+/g, ' ');
await page.goto(url); await page.waitForTimeout(1000); await page.keyboard.press('Enter'); await page.waitForTimeout(1300);
await page.getByRole('button', { name: /Match rapide/ }).click(); await page.waitForTimeout(500);
await page.getByRole('button', { name: /^Jouer/ }).click(); await page.waitForSelector('.h-skip', { timeout: 40000 }); await page.waitForTimeout(1500);
await page.keyboard.press('Enter'); await page.waitForSelector('.h-clock'); await page.waitForTimeout(4000);
console.log('before:', await text('.h-board, .h-score'));
await page.keyboard.press('c');
const t0 = Date.now();
for (let i = 0; i < 9; i++) { await page.screenshot({ path: `${out}/bomb${i}.png` }); console.log(i, Date.now() - t0, 'note:', await text('.h-note'), '| banner:', await text('.h-banner')); await page.waitForTimeout(350); }
console.log('after:', await text('.h-board, .h-score'));
await browser.close();
