// Two people on one keyboard, and a phone with touch controls: node tests/e2e/players.mjs outDir
import { openBrowser } from './lib.mjs';
const out = process.argv[2] ?? '/tmp', url = process.env.GAME_URL ?? 'http://localhost:5190/';
const browser = await openBrowser();
const watch = (page, tag) => { page.setDefaultTimeout(9000); page.on('pageerror', (e) => console.log(tag, String(e.stack ?? e).slice(0, 300))); page.on('console', (m) => { if (m.type() === 'error') console.log(tag, m.text().slice(0, 200)); }); };
const text = async (p) => (await p.locator('body').innerText()).replace(/\s+/g, ' ').slice(0, 260);
await Promise.all([
  (async () => {
    const page = await browser.newPage({ viewport: { width: 800, height: 450 } }); watch(page, 'two');
    try {
      await page.goto(url); await page.waitForTimeout(1000); await page.keyboard.press('Enter'); await page.waitForTimeout(1300);
      await page.getByRole('button', { name: /À plusieurs/ }).click(); await page.waitForTimeout(500);
      await page.getByRole('button', { name: /Choisir les équipes/ }).click(); await page.waitForTimeout(500);
      await page.getByRole('button', { name: /^Jouer/ }).click(); await page.waitForTimeout(14000);
      for (let i = 0; i < 4; i++) { await page.keyboard.press('Enter'); await page.waitForTimeout(400); }
      await page.keyboard.down('d'); await page.keyboard.down('ArrowLeft'); await page.waitForTimeout(5000);
      await page.screenshot({ path: `${out}/p-two.png` }); console.log('two', await text(page));
    } catch (e) { console.log('two', String(e).slice(0, 300)); }
  })(),
  (async () => {
    const ctx = await browser.newContext({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true }), page = await ctx.newPage(); watch(page, 'phone');
    try {
      await page.goto(url); await page.waitForTimeout(1000); await page.touchscreen.tap(400, 200); await page.waitForTimeout(1300);
      await page.getByRole('button', { name: /Match rapide/ }).tap(); await page.waitForTimeout(500);
      await page.getByRole('button', { name: /^Jouer/ }).tap(); await page.waitForTimeout(14000);
      for (let i = 0; i < 3; i++) { await page.touchscreen.tap(420, 150); await page.waitForTimeout(500); }
      await page.waitForTimeout(6000);
      await page.screenshot({ path: `${out}/p-phone.png` }); console.log('phone', await text(page));
    } catch (e) { console.log('phone', String(e).slice(0, 300)); }
  })(),
]);
await browser.close();
