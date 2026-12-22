// Quick match with the real squads: node tests/e2e/match.mjs [outDir] [seconds]
import { openBrowser } from './lib.mjs';
const out = process.argv[2] ?? '/tmp', secs = Number(process.argv[3] ?? 40), url = process.env.GAME_URL ?? 'http://localhost:5190/';
const browser = await openBrowser();
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const log = [];
page.on('console', (m) => { if (m.type() !== 'log') log.push(`${m.type()}: ${m.text().slice(0, 260)}`); });
page.on('pageerror', (e) => log.push(`PAGE: ${String(e.stack ?? e).slice(0, 600)}`));
const buttons = async () => (await page.locator('button:visible').allInnerTexts()).map((t) => t.replace(/\s+/g, ' ').trim()).filter(Boolean).join(' | ').slice(0, 500);
await page.goto(url); await page.waitForTimeout(1200); page.setDefaultTimeout(9000);
await page.keyboard.press('Enter'); await page.waitForTimeout(1200); await page.screenshot({ path: `${out}/m0-home.png` });
await page.getByRole('button', { name: /Match rapide/ }).click(); await page.waitForTimeout(1200);
await page.screenshot({ path: `${out}/m1-teams.png` }); console.log('equipes:', await buttons());
for (let i = 0; i < 4; i++) {
  const go = page.getByRole('button', { name: /^(Suivant|Continuer|Choisir|Valider|Préparer|Jouer|Au jeu|Lancer|Coup d|Composition|Entrer)/ }).last();
  if (!(await go.count()) || !(await go.isVisible())) break;
  const name = (await go.innerText()).trim(); await go.click(); await page.waitForTimeout(1500);
  await page.screenshot({ path: `${out}/m2-${i}.png` }); console.log('clic', name, '->', await buttons());
  if (await page.locator('#stage canvas').isVisible().catch(() => false)) break;
}
const t0 = Date.now();
for (let i = 0; (Date.now() - t0) / 1000 < secs; i++) { await page.waitForTimeout(8000); await page.screenshot({ path: `${out}/m3-${i}.png`, timeout: 60000 }).catch((e) => console.log('capture', e.message.slice(0, 80))); }
console.log([...new Set(log)].slice(0, 14).join('\n') || 'no error');
await browser.close();
