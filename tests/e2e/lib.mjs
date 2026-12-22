/**
 * Small helpers for the end-to-end checks (Playwright, software rendering).
 *   npx vite build && npx vite preview --port 4173 &   then   tools/dev/slot node tests/e2e/<check>.mjs
 */
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';

const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');

export const URL_BASE = process.env.GAME_URL ?? 'http://localhost:4173/';
export const OUT = process.env.OUT ?? '/tmp/septm-e2e';
mkdirSync(OUT, { recursive: true });

export async function openBrowser() {
  return chromium.launch({
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required', '--mute-audio'],
  });
}

/** page with a log of everything that went wrong */
export async function openPage(browser, options = {}) {
  const { device, ...rest } = options;
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, locale: 'fr-FR', ...(device ? devices[device] : {}), ...rest });
  const page = await context.newPage();
  const problems = [];
  page.on('pageerror', (e) => problems.push(`exception: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') problems.push(`console: ${m.text()}`); });
  page.on('requestfailed', (r) => problems.push(`requête: ${r.url()} ${r.failure()?.errorText}`));
  page.on('response', (r) => { if (r.status() >= 400) problems.push(`HTTP ${r.status()}: ${r.url()}`); });
  return { page, context, problems };
}

export const shot = (page, name) => page.screenshot({ path: `${OUT}/${name}.png` });

export function check(ok, label) {
  console.log(`${ok ? 'OK ' : 'NON'} ${label}`);
  if (!ok) process.exitCode = 1;
  return ok;
}
