// The main screens at several sizes: node tests/e2e/sizes.mjs outDir
import { openBrowser } from './lib.mjs';
const out = process.argv[2] ?? '/tmp', url = process.env.GAME_URL ?? 'http://localhost:5190/';
const browser = await openBrowser();
await Promise.all([['pc', 1280, 720], ['small', 960, 540], ['land', 844, 390], ['port', 390, 844]].map(async ([tag, width, height]) => {
  const phone = width < 900, ctx = await browser.newContext({ viewport: { width, height }, hasTouch: phone, isMobile: phone }), page = await ctx.newPage(); page.setDefaultTimeout(8000);
  page.on('pageerror', (e) => console.log(tag, String(e).slice(0, 300)));
  try {
    await page.goto(url); await page.waitForTimeout(1000); await page.screenshot({ path: `${out}/s-${tag}-title.png` });
    if (phone) await page.touchscreen.tap(width / 2, height * 0.6); else await page.keyboard.press('Enter');
    await page.waitForTimeout(1400); await page.screenshot({ path: `${out}/s-${tag}-home.png` });
    const tap = async (n) => { const b = page.getByRole('button', { name: n }).first(); if (phone) await b.tap(); else await b.click(); await page.waitForTimeout(700); };
    await tap(/Match rapide/); await page.screenshot({ path: `${out}/s-${tag}-match.png` });
    await tap(/Retour/); await tap(/Réglages/); await page.screenshot({ path: `${out}/s-${tag}-settings.png` });
  } catch (e) { console.log(tag, String(e).slice(0, 400)); }
}));
await browser.close();
