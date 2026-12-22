// Creates a competition, simulates matches, visits its pages; also the settings: node tests/e2e/competition.mjs outDir
import { openBrowser } from './lib.mjs';
const out = process.argv[2] ?? '/tmp', url = process.env.GAME_URL ?? 'http://localhost:5190/';
const browser = await openBrowser();
const start = async (name, size = { width: 1280, height: 720 }) => {
  const page = await browser.newPage({ viewport: size }); page.setDefaultTimeout(8000); page.log = [];
  page.on('pageerror', (e) => page.log.push(String(e.stack ?? e).slice(0, 400))); page.on('console', (m) => { if (m.type() === 'error') page.log.push(m.text().slice(0, 300)); });
  await page.goto(url); await page.waitForTimeout(900);
  await page.keyboard.press('Enter'); await page.waitForTimeout(1400); // the title screen waits for a key
  await page.getByRole('button', { name }).click(); await page.waitForTimeout(700); return page;
};
const league = async (which, size) => {
  const page = await start(/Compétitions/, size), tag = `c${which}`;
  try {
    if (!which) await page.screenshot({ path: `${out}/${tag}-list.png` });
    await page.locator('.m-comp-kind').nth(which).click(); await page.waitForTimeout(500);
    if (!which) await page.screenshot({ path: `${out}/${tag}-new.png` });
    await page.locator('.m-tile').first().click(); await page.waitForTimeout(700);
    await page.screenshot({ path: `${out}/${tag}-hub.png` });
    const t0 = Date.now(); let n = 0;
    for (; n < 60; n++) { const b = page.getByRole('button', { name: /Simuler ce match|Voir la fin/ }); if (!(await b.count())) break; await b.first().click(); await page.waitForTimeout(30); if (n === 3) await page.screenshot({ path: `${out}/${tag}-mid.png` }); }
    console.log(tag, 'steps', n, `${Date.now() - t0} ms`);
    for (const t of ['Tableau final', 'Calendrier', 'Joueurs']) { const b = page.getByRole('tab', { name: t }); if (await b.count()) { await b.click(); await page.waitForTimeout(250); await page.screenshot({ path: `${out}/${tag}-${t.slice(0, 3)}.png` }); } }
    console.log((await page.locator('#app').innerText()).replace(/\s+/g, ' ').slice(0, 300));
  } catch (e) { page.log.push(String(e).slice(0, 300)); }
  if (page.log.length) console.log('!!', tag, [...new Set(page.log)].slice(0, 4).join('\n'));
};
await Promise.all([league(0), league(1), league(2), league(3, { width: 844, height: 390 }), (async () => {
  const page = await start(/Réglages/); await page.screenshot({ path: `${out}/settings.png` }); if (page.log.length) console.log('!! settings', page.log.slice(0, 3).join('\n'));
})()]);
await browser.close();
