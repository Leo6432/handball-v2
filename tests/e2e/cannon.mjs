// The hidden button of the clock and the toy cannon, with keys and with fingers: node tests/e2e/cannon.mjs outDir [keys|touch]
import { openBrowser } from './lib.mjs';
const out = process.argv[2] ?? '/tmp', only = process.argv[3], url = process.env.GAME_URL ?? 'http://localhost:5190/';
const browser = await openBrowser();
const watch = (page, tag) => { page.setDefaultTimeout(20000); page.on('pageerror', (e) => console.log(tag, String(e.stack ?? e).slice(0, 300))); page.on('console', (m) => { if (m.type() === 'error') console.log(tag, m.text().slice(0, 200)); }); };
const note = async (p) => (await p.locator('.h-note').allInnerTexts()).join(' ').replace(/\s+/g, ' ');
await Promise.all([
  only !== 'touch' && (async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } }); watch(page, 'keys');
    try {
      await page.goto(url); await page.waitForTimeout(1000); await page.keyboard.press('Enter'); await page.waitForTimeout(1300);
      await page.getByRole('button', { name: /Match rapide/ }).click(); await page.waitForTimeout(500);
      await page.getByRole('button', { name: /^Jouer/ }).click(); await page.waitForSelector('.h-skip', { timeout: 40000 }); await page.waitForTimeout(1500);
      await page.keyboard.press('Enter'); await page.waitForSelector('.h-clock'); await page.waitForTimeout(1500);
      await page.locator('.h-clock').click(); await page.waitForTimeout(250);
      console.log('keys note:', await note(page));
      await page.screenshot({ path: `${out}/c-keys-0.png` });
      await page.locator('.h-clock').click(); await page.waitForTimeout(250); console.log('keys note:', await note(page)); // away again, then out with the key
      await page.keyboard.press('c'); await page.waitForTimeout(250); console.log('keys C:', await note(page), '| hints:', (await page.locator('.h-hints').allInnerTexts()).join(' ').replace(/\s+/g, ' '));
      for (let i = 1; i <= 5; i++) { await page.keyboard.press('k'); await page.waitForTimeout(60); await page.screenshot({ path: `${out}/c-keys-${i}.png` }); await page.waitForTimeout(900); }
      await page.keyboard.press('c'); await page.waitForTimeout(250); console.log('keys C:', await note(page));
    } catch (e) { console.log('keys', String(e).slice(0, 300)); }
  })(),
  only !== 'keys' && (async () => {
    const ctx = await browser.newContext({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true }), page = await ctx.newPage(); watch(page, 'touch');
    try {
      await page.goto(url); await page.waitForTimeout(1000); await page.touchscreen.tap(400, 200); await page.waitForTimeout(1300);
      await page.getByRole('button', { name: /Match rapide/ }).tap(); await page.waitForTimeout(500);
      await page.getByRole('button', { name: /^Jouer/ }).tap(); await page.waitForSelector('.h-skip', { timeout: 40000 }); await page.waitForTimeout(1500);
      // a real finger does not wait until a button stands still, as locator.tap() does
      const press = async (what) => { const b = await page.locator(what).first().boundingBox(); await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2); };
      await page.touchscreen.tap(420, 150); await page.waitForSelector('.h-clock'); await page.waitForTimeout(1500);
      console.log('touch before:', await page.locator('.h-cannon').count());
      await press('.h-clock'); await page.waitForSelector('.h-cannon');
      console.log('touch note:', await note(page));
      await press('.h-cannon'); await page.waitForTimeout(150);
      await page.screenshot({ path: `${out}/c-touch.png` });
    } catch (e) { console.log('touch', String(e).slice(0, 300)); }
  })(),
]);
await browser.close();
