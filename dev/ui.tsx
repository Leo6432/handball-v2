/**
 * Menus with stand-in services: npx vite --port 5186, then /dev/ui.html
 *   ?open            starts on the home screen, without the title
 *   ?screen=match    opens a screen directly; other parameters are given to it (?screen=player&pid=...)
 *   ?sample          fictional teams even when public/data/db.json exists
 *   ?big             21 clubs and 12 nations with invented players
 *   ?faceless        no portrait: the shirts are shown instead
 *   ?slow            slow loading of a match
 *   ?net=...         see dev/ui-net.ts
 */
import type { AppServices, AudioEngine, InputManager } from '../src/shared/contracts';
import type { Database, MatchResult } from '../src/shared/types';
import { mountApp } from '../src/ui/app';
import { indexOf } from '../src/ui/context';
import { withSavedLook } from '../src/ui/looks';
import { settings } from '../src/ui/settings';
import { go, type ScreenName } from '../src/ui/router';
import { opened } from '../src/ui/screens/home';
import { createInput } from '../src/input/manager';
import { defaultOnlineSetup } from '../src/modes/config';
import { sampleDatabase } from '../tests/fixtures/sample';
import { bigDatabase, drawnPortrait } from './ui-data';
import { fakeNet } from './ui-net';

const query = new URLSearchParams(location.search);

const silent: AudioEngine = {
  unlock: async () => undefined, applySettings() {}, startMatch() {}, update() {}, onEvents() {}, stopMatch() {}, ui() {}, music() {}, caption: null, setPaused() {},
};

async function database(): Promise<Database> {
  if (query.has('big')) return bigDatabase();
  if (!query.has('sample')) {
    try {
      const res = await fetch('/data/db.json');
      if (res.ok && res.headers.get('content-type')?.includes('json')) return await res.json() as Database;
    } catch { /* fictional teams below */ }
  }
  return sampleDatabase();
}

const db = await database();
const input: InputManager = createInput();
const services: AppServices = {
  db, input, settings, audio: silent,
  net: query.get('net') === 'real' ? (await import('../src/net/index')).createNet(db) : fakeNet(query.get('net'), defaultOnlineSetup(db)),
  async portrait(pid, kit) {
    if (query.has('faceless')) throw new Error('no 3D view on this page');
    await new Promise((done) => setTimeout(done, 40));
    const p = withSavedLook(pid, db.players[pid]), at = indexOf(db).teamsOf(pid)[0];
    return drawnPortrait(pid, p, kit ?? at.team.kits.home, at.num);
  },
  async play(req): Promise<MatchResult | null> {
    for (let i = 0; i <= 20; i++) { req.onProgress?.(i / 20, i < 8 ? 'Ouverture de la salle' : i < 15 ? 'Échauffement des joueurs' : 'Présentation des équipes'); await new Promise((r) => setTimeout(r, query.has('slow') ? 600 : 90)); }
    req.onReady?.();
    return null;
  },
};
if (query.has('open') || query.has('screen')) opened.value = true;
mountApp(document.getElementById('app')!, services);
const screen = query.get('screen');
if (screen) go(screen as ScreenName, Object.fromEntries(query));
Object.assign(window, { services });
