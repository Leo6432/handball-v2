/**
 * Controls and HUD of a match without the menus: npx vite --config dev/hud.vite.config.ts, then /dev/hud.html
 *   ?real            the engine (src/sim) instead of the scripted match          ?view     the 3D view instead of the flat drawing
 *   ?people=2        people on this device (0 to 4)                              ?versus   the second one plays for the other team
 *   ?device=touch    device of the first person (keyboard1, pad0, touch...)      ?online   the match does not stop for the pause
 *   ?mode=shootout   trainingShoot, trainingKeeper, shootout                     ?intro    starts with the presentation
 *   ?bare            without the desk of buttons (screenshots)                   ?minutes=30  numbers of the statistics
 * The desk triggers every event the HUD knows; window.dev gives the same objects to a script.
 */
import '../src/game/game.css';
import '../src/ui/theme.css';
import { Act } from '../src/shared/actions';
import type { AudioEngine, DeviceId, GameView, NetInfo, Session } from '../src/shared/contracts';
import { Phase } from '../src/shared/types';
import type { Controller, Database, MatchMode, MatchConfig, Side } from '../src/shared/types';
import { runMatch } from '../src/game/loop';
import { LocalSession } from '../src/game/session';
import { createInput } from '../src/input/manager';
import { settings } from '../src/ui/settings';
import { createHud } from '../src/ui/hud/hud';
import { sampleConfig, sampleDatabase } from '../tests/fixtures/sample';
import { ScriptSession } from './hud.session';
import { FlatView } from './hud.view';

const query = new URLSearchParams(location.search);
const number = (name: string, fallback: number) => (query.has(name) ? Number(query.get(name)) : fallback);

async function database(): Promise<Database> {
  if (!query.has('sample')) {
    try {
      const res = await fetch('/data/db.json');
      if (res.ok && res.headers.get('content-type')?.includes('json')) return await res.json() as Database;
    } catch { /* fictional teams below */ }
  }
  return sampleDatabase();
}

/** no sound, but captions: `say` shows a sentence like the commentator does */
class QuietAudio implements AudioEngine {
  caption: AudioEngine['caption'] = null;
  readonly heard: string[] = [];
  say(text: string, seconds = 3.5): void { this.caption = { text, until: performance.now() + seconds * 1000 }; }
  unlock = async () => undefined;
  applySettings() {} startMatch() {} update() {} onEvents() {} stopMatch() {} music() {} setPaused() {}
  ui(sound: string) { this.heard.push(sound); }
}

const people = number('people', 1);
const names = ['Léo', 'Nadia', 'Samir', 'Inès'];
const controllers: Controller[] = Array.from({ length: people }, (_, id) => ({ id, side: (query.has('versus') && id % 2 ? 1 : 0) as Side, name: names[id], assist: 1, locked: null }));
const devices: DeviceId[] = ([query.get('device') ?? 'keyboard1', 'keyboard2', 'pad0', 'pad1'] as DeviceId[]).slice(0, people);
const db = await database();
const home = db.teams.findIndex((t) => t.id === query.get('home')), away = db.teams.findIndex((t) => t.id === query.get('away'));
const config: MatchConfig = sampleConfig({
  db, home: Math.max(0, home), away: away < 0 ? 1 : away, controllers, mode: (query.get('mode') ?? 'match') as MatchMode,
  halfSeconds: number('half', 300), info: { competition: 'Championnat de démonstration', round: 'Journée 12', venue: 'Palais des sports' },
});

const input = createInput();
const audio = new QuietAudio();
const canvas = document.getElementById('view') as HTMLCanvasElement;
let view: GameView;
if (query.has('view')) view = (await import('../src/render/view')).createGameView(canvas);
else view = new FlatView(canvas);

let session: Session;
let script: ScriptSession | null = null;
if (query.has('real')) {
  const { Match } = await import('../src/sim/match');
  session = new LocalSession(new Match(config));
  if (!query.has('intro')) session.skipIntro();
} else {
  session = script = new ScriptSession(config, query.has('online'));
  script.fill(number('minutes', 14));
  if (query.has('intro')) script.phase(Phase.Intro);
}

/* ---------------- desk ---------------- */

const flat = view instanceof FlatView ? view : null;
const net = (patch: Partial<NetInfo>) => { if (session.net) Object.assign(session.net, patch); };
const replay = () => { if (flat) { flat.cinematic = true; window.setTimeout(() => { flat.cinematic = false; }, 6000); } };

function groups(s: ScriptSession): Record<string, Record<string, () => void>> {
  return {
    Buts: {
      'À 9 m': () => s.goal(0), 'Adverse': () => s.goal(1, { speed: 121 }), 'De l’aile': () => s.goal(0, { pid: config.teams[0].lineup.LW, zone: 'aile', act: Act.ShotWing, speed: 86 }),
      'Pivot': () => s.goal(1, { pid: config.teams[1].lineup.PV, zone: 'six', act: Act.ShotDive, speed: 79 }), 'Lob': () => s.goal(0, { zone: 'six', lob: true, speed: 54 }),
      'Contre-attaque': () => s.goal(0, { pid: config.teams[0].lineup.RW, zone: 'contre', speed: 92 }), 'Sur 7 m': () => s.goal(1, { zone: 'sept', act: Act.Shot7m, speed: 98 }),
    },
    Gardien: { 'Arrêt': () => s.save(1), 'Arrêt adverse': () => s.save(0) },
    Arbitres: {
      'Jaune': () => s.sanction('yellow', 1), '2 minutes': () => s.sanction('twoMin', 1), '2 minutes pour nous': () => s.sanction('twoMin', 0), 'Rouge': () => s.sanction('red', 1), '7 mètres': () => s.sevenMetre(0),
      'Passif, 4 passes': () => s.passive(4), 'Passif, 1 passe': () => s.passive(1), 'Fin du passif': () => s.passive(-1), 'Marcher': () => s.turnover(0, 'marcher'), 'Empiètement': () => s.turnover(1, 'zone'),
    },
    Bancs: { 'Temps mort': () => s.requestTimeout(0), 'Temps mort adverse': () => s.requestTimeout(1), 'Changement': () => s.sub(1), 'Tactique': () => s.nextTactic(0) },
    Moments: {
      'Présentation': () => s.phase(Phase.Intro), 'Jeu': () => s.phase(Phase.Play), 'Ralenti': replay, 'Phrase': () => audio.say('Quelle prise d’intervalle ! Le gardien n’a rien pu faire.'),
      'Mi-temps': () => { s.fill(30); s.frame.clock.seconds = 1800; s.phase(Phase.HalfTime); }, 'Fin': () => { s.fill(60); s.frame.clock.period = 2; s.frame.clock.seconds = 1800; s.end(); },
    },
    Réseau: {
      'Bon': () => net({ quality: 'good', ping: 38, notice: '' }), 'Moyen': () => net({ quality: 'fair', ping: 118 }), 'Faible': () => net({ quality: 'poor', ping: 236 }),
      'Perdu': () => net({ quality: 'lost', ping: 0, notice: 'Connexion perdue, nouvelle tentative…' }), 'Coupé': () => { net({ quality: 'lost', cut: true, notice: 'L’hôte a quitté la partie.' }); s.end(); },
    },
  };
}

const desk = document.getElementById('desk')!;
if (!query.has('bare')) {
  document.body.classList.add('with-desk');
  desk.hidden = false;
  for (const [title, actions] of Object.entries(script ? groups(script) : { Moteur: { 'Passer la présentation': () => session.skipIntro(), 'Temps mort': () => session.requestTimeout(0) } })) {
    const h = document.createElement('h2');
    h.textContent = title;
    desk.append(h);
    for (const [label, act] of Object.entries(actions)) {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = label;
      b.tabIndex = -1;
      b.addEventListener('click', () => { act(); b.blur(); });
      desk.append(b);
    }
  }
}

Object.assign(window, { dev: { session, script, view, input, audio, settings, config, Phase, Act, replay, net } });
const result = await runMatch(
  { root: document.getElementById('stage')!, hudHost: document.getElementById('hud')!, view, audio, input, createHud, settings },
  { config, devices }, session,
);
document.title = result ? 'Match terminé' : 'Match quitté';
desk.hidden = false;
desk.textContent = `${document.title}. Rechargez la page pour recommencer.`;
