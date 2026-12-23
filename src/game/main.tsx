/** Entry point: loads the database, then shows the menus. The heavy modules (3D, engine) are loaded in the background. */
import './game.css';
import type {
  AppServices, AudioEngine, CreateHud, GameView, InputManager, NetService, PlayRequest, Session, Settings,
} from '../shared/contracts';
import type { Database, Kit, MatchResult } from '../shared/types';
import { mountApp } from '../ui/app';
import { settings } from '../ui/settings';
import { withSavedLook } from '../ui/looks';
import { createInput } from '../input/manager';
import { createAudio } from '../audio/engine';
import { createNet } from '../net/index';
import { runMatch } from './loop';
import { LocalSession } from './session';
import { TownSession } from '../town/session';
import { runTown } from '../town/run';

const root = document.getElementById('app')!;
const stageRoot = document.getElementById('stage')!;
const canvas = document.getElementById('view') as HTMLCanvasElement;
const hudHost = document.getElementById('hud')!;

async function loadDatabase(): Promise<Database> {
  const res = await fetch(new URL('data/db.json', document.baseURI));
  if (!res.ok) throw new Error(`db.json: ${res.status}`);
  return res.json() as Promise<Database>;
}

/** 3D view and engine: big modules, imported once, as soon as the menus are on screen */
let heavy: Promise<{ view: GameView; createHud: CreateHud; Match: typeof import('../sim/match').Match }> | null = null;
function loadHeavy() {
  heavy ??= Promise.all([import('../render/view'), import('../sim/match'), import('../ui/hud/hud')]).then(([v, m, h]) => ({
    view: v.createGameView(canvas), createHud: h.createHud, Match: m.Match,
  }));
  heavy.catch(() => { heavy = null; });
  return heavy;
}

function message(text: string) {
  const p = document.createElement('p');
  p.className = 'boot-error';
  p.textContent = text;
  root.replaceChildren(p);
}

async function boot() {
  const db = await loadDatabase();
  const audio: AudioEngine = createAudio();
  const input: InputManager = createInput();
  const net: NetService = createNet(db);
  audio.applySettings(settings.get());
  settings.subscribe((s: Settings) => audio.applySettings(s));

  const teamOf = new Map<string, { team: (typeof db.teams)[number]; num: number }>();
  for (const team of db.teams) for (const r of team.roster) if (!teamOf.has(r.p) || team.kind === 'club') teamOf.set(r.p, { team, num: r.num });

  let current: Session | null = null;
  const services: AppServices = {
    db, audio, input, net, settings,
    async portrait(pid: string, kit?: Kit) {
      const p = db.players[pid];
      const at = teamOf.get(pid);
      const { view } = await loadHeavy();
      const keeper = p.pos === 'GK';
      return view.portrait(withSavedLook(pid, p), kit ?? (keeper ? at?.team.kits.gk : at?.team.kits.home) ?? db.teams[0].kits.home, at?.num ?? 0, keeper);
    },
    async play(req: PlayRequest): Promise<MatchResult | null> {
      req.onProgress?.(0.02, 'Ouverture de la salle');
      const { view, createHud, Match } = await loadHeavy();
      for (const t of req.config.teams) for (const s of t.squad) s.data = withSavedLook(s.pid, s.data);
      const session = req.session ?? new LocalSession(new Match(req.config));
      current = session;
      try {
        return await runMatch({ root: stageRoot, hudHost, view, audio, input, createHud, settings }, req, session);
      } finally {
        current = null;
      }
    },
    async town(req) {
      req.onProgress?.(0.02, 'Ouverture de la ville');
      const [{ view, createHud }, { createTownHud }] = await Promise.all([loadHeavy(), import('../ui/town/hud')]);
      for (const t of req.config.teams) for (const s of t.squad) s.data = withSavedLook(s.pid, s.data);
      return runTown({ root: stageRoot, hudHost, view, audio, input, createHud, settings }, req, new TownSession(req.config, req.day, req.taken), createTownHud);
    },
  };

  window.addEventListener('beforeunload', (e) => {
    if (current && !current.result) e.preventDefault();
  });
  mountApp(root, services);
  // the menus are visible: prepare the rest without blocking them
  const idle = window.requestIdleCallback ?? ((cb: () => void) => window.setTimeout(cb, 400));
  idle(() => { void loadHeavy().catch(() => undefined); });
}

boot().catch((e) => {
  console.error(e);
  message('Le jeu n’a pas pu démarrer. Rechargez la page ; si le problème continue, essayez un autre navigateur.');
});
