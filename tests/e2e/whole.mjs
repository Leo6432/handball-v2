// Whole matches, played faster, up to the result and the return to the menus: node tests/e2e/whole.mjs outDir [what]
import { openBrowser } from './lib.mjs';
const out = process.argv[2] ?? '/tmp', only = process.argv[3], url = process.env.GAME_URL ?? 'http://localhost:5190/';
const browser = await openBrowser();
const text = async (p) => (await p.locator('body').innerText()).replace(/\s+/g, ' ');
const run = async (tag, name, begin, seconds) => {
  if (only && !only.split(',').includes(tag)) return;
  const page = await browser.newPage({ viewport: { width: 640, height: 360 } }); page.setDefaultTimeout(10000); const log = [];
  page.on('pageerror', (e) => log.push(String(e.stack ?? e).slice(0, 400))); page.on('console', (m) => { if (m.type() === 'error') log.push(m.text().slice(0, 300)); });
  try {
    await page.goto(`${url}?vitesse=${process.env.SPEED ?? 30}`); await page.evaluate(() => { try { const s = JSON.parse(localStorage.getItem('sm:settings') ?? '{}'); void s; } catch { /* none */ } });
    await page.waitForTimeout(900);
    await page.keyboard.press('Enter'); await page.waitForTimeout(1400); // the title screen waits for a key
    await page.getByRole('button', { name }).click(); await page.waitForTimeout(600);
    await begin(page);
    const t0 = Date.now(); let shot = 0, body = '';
    while (Date.now() - t0 < seconds * 1000) {
      await page.waitForTimeout(1500); body = await text(page);
      if (Date.now() - t0 > (shot + 1) * seconds * 250 && shot < 3) await page.screenshot({ path: `${out}/w-${tag}-${shot++}.png` });
      if (/Retour au menu|Continuer|Rejouer|Revanche|Quitter le match|Terminer/.test(body) && /Fin|Victoire|Défaite|Nul|Statistiques|résultat/i.test(body)) break;
      if (/Reprendre le match/.test(body)) await page.getByRole('button', { name: /Reprendre le match/ }).click().catch(() => 0);
      await page.keyboard.press('k');
    }
    await page.screenshot({ path: `${out}/w-${tag}-end.png` });
    console.log(tag, `${Math.round((Date.now() - t0) / 1000)} s:`, body.slice(0, 420));
    console.log('  buttons:', (await page.locator('button:visible').allInnerTexts()).join(' | ').slice(0, 200));
    const next = page.getByRole('button', { name: /Continuer/ });
    if (await next.count()) { await next.click(); await page.waitForTimeout(1500); await page.screenshot({ path: `${out}/w-${tag}-after.png` }); console.log('  after:', (await text(page)).slice(0, 330)); }
  } catch (e) { log.push(String(e).slice(0, 300)); await page.screenshot({ path: `${out}/w-${tag}-end.png` }).catch(() => 0); }
  if (log.length) console.log('!!', tag, [...new Set(log)].slice(0, 4).join('\n'));
};
const click = (name) => async (p) => { await p.getByRole('button', { name }).last().click(); };
await Promise.all([
  run('comp', /Compétitions/, async (p) => { await p.locator('.m-comp-kind').first().click(); for (let i = 0; i < 2; i++) await p.getByRole('button', { name: /plus court|précédent|Précédent/ }).last().click().catch(() => 0); await p.locator('.m-tile').first().click(); await p.waitForTimeout(400); await p.getByRole('button', { name: 'Jouer', exact: true }).click(); }, 85),
  run('seven', /Séance de 7/, click(/^Jouer/), 85),
  run('train', /Entraînement/, click(/Commencer/), 60),
]);
await browser.close();
