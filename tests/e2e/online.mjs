// Two pages of the same browser play online: node tests/e2e/online.mjs outDir
import { openBrowser } from './lib.mjs';
const out = process.argv[2] ?? '/tmp', url = process.env.GAME_URL ?? 'http://localhost:5190/';
const browser = await openBrowser(), ctx = await browser.newContext({ viewport: { width: 800, height: 450 } });
if (process.argv[3] !== 'peer') await ctx.addInitScript(() => { delete window.RTCPeerConnection; delete window.webkitRTCPeerConnection; }); // tabs only
const log = [], open = async (who) => {
  const p = await ctx.newPage(); p.setDefaultTimeout(12000);
  p.on('pageerror', (e) => log.push(`${who} PAGE ${String(e.stack ?? e).slice(0, 400)}`)); p.on('console', (m) => { if (m.type() === 'error') log.push(`${who} ${m.text().slice(0, 200)}`); });
  await p.goto(url); await p.waitForTimeout(700); await p.keyboard.press('Enter'); await p.waitForTimeout(900);
  await p.getByRole('button', { name: /En ligne/ }).click(); await p.waitForTimeout(1500); return p;
};
const say = async (p, w) => console.log(w, (await p.locator('body').innerText()).replace(/\s+/g, ' ').slice(0, 420));
const a = await open('A'), b = await open('B');
await a.screenshot({ path: `${out}/o-a0.png` }); await say(a, 'A');
await a.getByRole('button', { name: /Créer/ }).first().click(); await a.waitForTimeout(2500); await say(a, 'A');
await a.screenshot({ path: `${out}/o-a1.png` });
const line = /Code à donner (.*?) Copier/.exec((await a.locator('body').innerText()).replace(/\s+/g, ' '))?.[1] ?? '';
const letters = line.split(' ').filter((x) => x.length === 1), code = letters.length === 5 ? ['', ...letters] : null;
console.log('code', code?.slice(1).join(''));
if (!code) console.log(await a.locator('button:visible,input:visible').allInnerTexts());
if (code) {
  await b.locator('input[data-key=code]').fill(code.slice(1).join('')); await b.keyboard.press('Enter'); await b.waitForTimeout(5000);
  await say(b, 'B'); await b.screenshot({ path: `${out}/o-b1.png` });
  for (const p of [b, a]) { const r = p.getByRole('button', { name: /prêt|Prêt/ }).first(); if (await r.count()) await r.click(); await p.waitForTimeout(500); }
  const go = a.getByRole('button', { name: /Lancer|Commencer|Jouer|Coup d/ }).last(); console.log('start:', await go.count(), await go.innerText().catch(() => ''));
  if (await go.count()) await go.click();
  for (let i = 0; i < 3; i++) { await a.waitForTimeout(6000); await a.screenshot({ path: `${out}/o-a${i + 2}.png` }).catch(() => 0); await b.screenshot({ path: `${out}/o-b${i + 2}.png` }).catch(() => 0); }
  await say(a, 'A'); await say(b, 'B');
  // toy cannon: B takes his, A is told and takes his too; then B pays the referee
  const note = async (p) => (await p.locator('.h-note').allInnerTexts()).join(' ').replace(/\s+/g, ' ');
  await b.keyboard.press('c'); await b.waitForTimeout(400); console.log('B after C:', await note(b)); await a.waitForTimeout(900); console.log('A is told:', await note(a));
  await a.keyboard.press('c'); await a.waitForTimeout(400); console.log('A after C:', await note(a)); await b.waitForTimeout(900); console.log('B is told:', await note(b));
  await b.keyboard.press('b'); await a.waitForTimeout(1500); console.log('referee, A is told:', await note(a));
  for (let i = 0; i < 3; i++) { await a.keyboard.press('k'); await b.keyboard.press('k'); await a.waitForTimeout(500); await a.screenshot({ path: `${out}/o-ca${i}.png` }); await b.screenshot({ path: `${out}/o-cb${i}.png` }); }
}
console.log([...new Set(log)].slice(0, 8).join('\n') || 'no error');
await browser.close();
