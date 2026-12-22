// Plays a quick match with the keyboard: node tests/e2e/play.mjs outDir [width height] [keys]
import { openBrowser } from './lib.mjs';
const [out = '/tmp', W = '960', H = '540'] = process.argv.slice(2), url = process.env.GAME_URL ?? 'http://localhost:5190/';
const browser = await openBrowser();
const page = await browser.newPage({ viewport: { width: Number(W), height: Number(H) } });
page.setDefaultTimeout(15000);
const log = [];
page.on('console', (m) => { if (m.type() === 'error') log.push(m.text().slice(0, 300)); });
page.on('pageerror', (e) => log.push(`PAGE: ${String(e.stack ?? e).slice(0, 600)}`));
await page.goto(url); await page.waitForTimeout(800); await page.keyboard.press('Enter'); await page.waitForTimeout(900);
await page.getByRole('button', { name: /Match rapide/ }).click(); await page.waitForTimeout(700);
await page.getByRole('button', { name: /^Jouer/ }).click();
await page.getByRole('button', { name: /Passer/ }).click({ timeout: 30000 });
const t0 = Date.now(), keys = ['d', 'z', 'q', 's'];
for (let i = 0; Date.now() - t0 < 62000; i++) {
  await page.keyboard.down(keys[i % 4]); await page.waitForTimeout(1500);
  await page.keyboard.press(i % 3 === 2 ? 'k' : 'j', { delay: 350 }); await page.keyboard.up(keys[i % 4]);
  if (i % 3 === 0) await page.screenshot({ path: `${out}/p-${String(i / 3).padStart(2, '0')}.png`, timeout: 20000 }).catch(() => 0);
}
console.log([...new Set(log)].join('\n') || 'no error');
await browser.close();
