// Opens every entry of the home screen and reports errors: node tests/e2e/tour.mjs outDir
import { openBrowser } from './lib.mjs';
const out = process.argv[2] ?? '/tmp', url = process.env.GAME_URL ?? 'http://localhost:5190/';
const browser = await openBrowser();
await Promise.all([/À plusieurs/, /Compétitions/, /Entraînement/, /Séance de 7/, /Effectifs/, /Réglages/].map(async (name, i) => {
  const page = await browser.newPage({ viewport: { width: 960, height: 540 } }); page.setDefaultTimeout(15000);
  const log = [];
  page.on('pageerror', (e) => log.push(`PAGE ${String(e.stack ?? e).slice(0, 300)}`)); page.on('console', (m) => { if (m.type() === 'error') log.push(m.text().slice(0, 200)); });
  try {
    await page.goto(url); await page.waitForTimeout(1000); await page.keyboard.press('Enter'); await page.waitForTimeout(1300);
    await page.getByRole('button', { name }).click(); await page.waitForTimeout(2500);
    await page.screenshot({ path: `${out}/t-${i}.png` });
    console.log(`${name}: ${(await page.locator('#app').innerText()).replace(/\s+/g, ' ').slice(0, 260)}`);
  } catch (e) { log.push(String(e).slice(0, 200)); }
  if (log.length) console.log(`  !! ${name}`, [...new Set(log)].slice(0, 4).join('\n'));
}));
await browser.close();
