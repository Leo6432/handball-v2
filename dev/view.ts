/**
 * Dev page of the 3D view (npx vite --config dev/view.vite.config.ts, then http://localhost:5185/dev/view.html): a real match, AI against AI, or with keyboard control.
 *
 * Keys: 1 tv, 2 tvClose, 3 behind, 4 player ; R replay of the last action ; N next goal or save ; J + 5 s, K + 60 s ; P pause ;
 *       space skips the entrance or the replay ; arrows move the controlled athlete ; Q quality.
 *
 * Parameters:
 *   engine=script       puppet match (dev/view.script.ts) instead of the engine
 *   seed, camera, quality, zoom, half, home, away, humans=0|1|2, bare=1
 *   shot=<seconds>      reproducible picture: runs the match without drawing up to this time, draws, then sets window.shotReady
 *   until=goal|save|sevenMetre|timeout|twoMin|half|full   the same up to the event number `n`, plus `more` seconds; a match without it: next seeds
 *   zone=aile, act=12   with until=goal|save: only the shots from this zone, with this gesture
 *   replay=<seconds>    forces a replay at this moment and shows it after this time
 *   timeout=0|1         the team asks for a time-out at once
 *   check=1             several matches in a row, portraits, loss of the graphics card: results in window.checked
 *   standins=arena,characters,...  uses the temporary bodies of a module
 *   follow=1|keeper     the first controller seems to play the team of the left like a human would: shows markers and cameras while the AI plays
 */
import { sampleConfig, sampleDatabase, setupTeam } from '../tests/fixtures/sample';
import type { CameraMode, Quality, Settings } from '../src/shared/contracts';
import { copyFrame, createFrame, lerpFrame } from '../src/shared/frame';
import { NO_INPUT, Phase } from '../src/shared/types';
import type { Database, FrameState, IMatch, MatchConfig, MatchEvent, PlayerInput } from '../src/shared/types';
import { createGameView } from '../src/render/view';
import { PuppetMatch } from './view.script';

const q = new URLSearchParams(location.search);
const num = (k: string, d: number) => (q.has(k) ? Number(q.get(k)) : d);
const engines = import.meta.glob('../src/sim/match.ts');

type Engine = Pick<IMatch, 'frame' | 'step' | 'drainEvents' | 'skipIntro'>;

async function makeConfig(): Promise<MatchConfig> {
  const humans = num('humans', 0);
  const controllers = Array.from({ length: humans }, (_, i) => ({ id: i, side: (i % 2) as 0 | 1, name: `Joueur ${i + 1}`, assist: 1 as const, manualKeeper: q.has('keeper') }));
  const base = { seed: num('seed', 1), halfSeconds: num('half', 300), controllers, mode: (q.get('mode') ?? 'match') as MatchConfig['mode'], difficulty: 3 as const };
  let db: Database = sampleDatabase();
  if (q.has('home') && Number.isNaN(Number(q.get('home')))) {
    try { db = (await (await fetch('/data/db.json')).json()) as Database; } catch { /* fictional teams */ }
    const home = db.teams.find((t) => t.id === q.get('home')), away = db.teams.find((t) => t.id === q.get('away'));
    if (home && away) return { ...sampleConfig(base), teams: [setupTeam(db, home), setupTeam(db, away, true)] };
  }
  return sampleConfig({ ...base, home: num('home', 0), away: num('away', 1) });
}

async function makeEngine(cfg: MatchConfig): Promise<Engine> {
  if (q.get('engine') !== 'script' && engines['../src/sim/match.ts']) {
    try { const m = (await engines['../src/sim/match.ts']()) as { Match: new (c: MatchConfig) => IMatch }; return new m.Match(cfg); } catch (e) { console.warn('moteur indisponible', e); }
  }
  return new PuppetMatch(cfg);
}

const settings: Settings = {
  quality: (q.get('quality') ?? 'high') as Quality, camera: (q.get('camera') ?? 'tv') as CameraMode, cameraZoom: num('zoom', 1),
  volumes: { master: 0, crowd: 0, effects: 0, voice: 0, music: 0 }, commentary: 'off', replays: q.get('replays') !== '0', radar: true, hints: true, names: true, vibration: false,
  reducedMotion: q.has('calm'),
};

const canvas = document.getElementById('view') as HTMLCanvasElement;
const info = document.getElementById('info')!;
if (q.has('bare')) document.body.classList.add('bare');

const view = createGameView(canvas);
const inside = view as unknown as {
  director: { force(value?: number): boolean; log: { time: number; what: string }[]; replaying: boolean; away: boolean };
  renderer: { info: { render: { calls: number; triangles: number }; memory: { geometries: number; textures: number }; programs: unknown[] } };
  gameCamera: { setLocals(l: { controller: number; manualKeeper: boolean }[]): void }; markers: { setLocals(l: { controller: number; manualKeeper: boolean }[]): void };
  people: { counts: { drawn: number; total: number; levels: number[] } }; governor: { scale: number; pause(seconds: number): void }; quality: string;
  /** modules replaced by temporary ones */
  standing: Set<string>;
};

/** what stays on the graphics card after several matches, and what happens when the card takes everything back */
async function check(cfg: MatchConfig) {
  const report: Record<string, unknown> = {};
  const other = sampleConfig({ seed: 9, home: 2, away: 3, controllers: [] });
  const played = async (c: MatchConfig, images = 20) => {
    const t0 = performance.now();
    await view.load(c);
    const loading = Math.round(performance.now() - t0);
    const m = await makeEngine(c);
    m.skipIntro();
    for (let i = 0; i < images; i++) { m.step(c.controllers.map(() => NO_INPUT)); m.step(c.controllers.map(() => NO_INPUT)); view.render(m.frame, m.drainEvents(), 1 / 30); }
    const i = inside.renderer.info;
    return { loading, geometries: i.memory.geometries, textures: i.memory.textures, programs: i.programs.length };
  };
  /** mean light of the picture: 0 = black */
  const light = () => {
    const c = document.createElement('canvas'); c.width = 32; c.height = 18;
    const g = c.getContext('2d')!; g.drawImage(canvas, 0, 0, 32, 18);
    const d = g.getImageData(0, 0, 32, 18).data; let sum = 0;
    for (let i = 0; i < d.length; i += 4) sum += d[i] + d[i + 1] + d[i + 2];
    return Math.round(sum / (32 * 18 * 3));
  };
  const matches = [await played(cfg), await played(other), await played(cfg), await played(other), await played(cfg)];
  report.matches = matches; report.light = light();
  const team = cfg.teams[0], t0 = performance.now();
  const urls = await Promise.all(team.squad.slice(0, 5).map((p) => view.portrait(p.data, team.kit, p.num, p.data.pos === 'GK')));
  report.portraits = { ms: Math.round((performance.now() - t0) / 5), same: urls[0] === await view.portrait(team.squad[0].data, team.kit, team.squad[0].num, team.squad[0].data.pos === 'GK'), length: urls.map((u) => u.length) };
  const box = document.createElement('div'); box.id = 'portraits'; box.style.cssText = 'position:fixed;left:0;bottom:0;display:flex;height:45%';
  for (const u of urls) { const im = new Image(); im.src = u; im.style.height = '100%'; box.append(im); }
  document.body.append(box);
  const ext = canvas.getContext('webgl2')!.getExtension('WEBGL_lose_context')!;
  ext.loseContext();
  await new Promise((r) => setTimeout(r, 300));
  report.waitsWhenLost = view.cinematic;
  ext.restoreContext();
  for (let i = 0; i < 400 && (view.cinematic || i < 3); i++) await new Promise((r) => setTimeout(r, 100));
  const m = await makeEngine(cfg); m.skipIntro();
  for (let i = 0; i < 10; i++) { m.step(cfg.controllers.map(() => NO_INPUT)); view.render(m.frame, m.drainEvents(), 1 / 30); }
  report.lightAfterLoss = light();
  (window as unknown as Record<string, unknown>).checked = report;
}

/** the instant of the event `until`: the engine is still being tuned, a match without this event gives way to the next seed */
async function search(cfg: MatchConfig): Promise<{ cfg: MatchConfig; time: number } | null> {
  const wanted = q.get('until'), from = num('shot', 0), count = num('n', 1);
  if (!wanted) return null;
  let info: { zone?: string; act?: number } | undefined;
  const test = (e: MatchEvent) => {
    if (e.type === 'shot') info = e.data as typeof info;
    if (wanted === 'half') return e.type === 'phase' && e.data === Phase.HalfTime;
    if (wanted === 'full') return e.type === 'phase' && e.data === Phase.FullTime;
    return e.type === wanted && (!q.has('zone') || info?.zone === q.get('zone')) && (!q.has('act') || info?.act === num('act', 0));
  };
  for (let k = 0; k < 8; k++) {
    const c = { ...cfg, seed: cfg.seed + k }, m = await makeEngine(c), inputs = c.controllers.map(() => NO_INPUT);
    if (!q.has('intro')) m.skipIntro();
    let found = 0;
    for (let time = 0; time < 4000; time += 1 / 60) {
      m.step(inputs);
      for (const e of m.drainEvents()) if (test(e) && time >= from) found++;
      if (found >= count) return { cfg: c, time };
      if (m.frame.phase === Phase.FullTime) break;
    }
  }
  throw new Error(`Error: no ${wanted} in 8 matches`);
}

async function main() {
  const cfg = await makeConfig();
  view.applySettings(settings);
  if (q.has('check')) { await check(cfg); info.textContent = JSON.stringify((window as unknown as Record<string, unknown>).checked, null, 1); (window as unknown as Record<string, unknown>).shotReady = true; return; }
  const t0 = performance.now();
  await view.load(cfg, (r, label) => { info.textContent = `${Math.round(r * 100)} % ${label}`; });
  const loaded = performance.now() - t0;
  view.resize();
  const found = await search(cfg);
  const match = await makeEngine(found?.cfg ?? cfg);
  const before = createFrame(), now = createFrame();
  copyFrame(match.frame, before); copyFrame(match.frame, now);
  let late = 0, time = 0;
  let events: MatchEvent[] = [];
  const keys = new Set<string>();
  const input = (): PlayerInput[] => cfg.controllers.map((_, i) => {
    if (i) return NO_INPUT;
    const u = view.screenUp, r = view.screenRight;
    const y = (keys.has('ArrowUp') ? 1 : 0) - (keys.has('ArrowDown') ? 1 : 0), x = (keys.has('ArrowRight') ? 1 : 0) - (keys.has('ArrowLeft') ? 1 : 0);
    return { ...NO_INPUT, mx: u[0] * y + r[0] * x, mz: u[1] * y + r[1] * x, btn: (keys.has('s') ? 1 : 0) | (keys.has('d') ? 2 : 0) | (keys.has('f') ? 4 : 0) | (keys.has('Shift') ? 8 : 0) };
  });

  /** the athlete that a human would control: the one with the ball, otherwise the closest to it */
  let mine = 3, since = 0;
  const pretend = (f: FrameState, dt: number) => {
    since += dt;
    const owner = f.ball.owner >= 0 && f.ball.owner < 7 ? f.ball.owner : -1;
    let want = owner;
    if (want < 0) {
      let best = Infinity;
      for (const p of f.players) if (p.on && p.side === 0 && p.slot) { const d = Math.hypot(p.x - f.ball.x, p.z - f.ball.z); if (d < best) { best = d; want = p.slot; } }
    }
    if (want >= 0 && want !== mine && (owner >= 0 || since > 1)) { mine = want; since = 0; }
    f.controlled = [mine]; f.aim = [f.phase === Phase.SevenMetre && f.ball.owner === mine ? [0.95, 0.5] : null]; f.charge = [f.players[mine]?.act >= 10 && f.ball.owner === mine ? 0.6 : 0];
  };

  /** advances the match like the loop of the game: the session waits while the view shows a replay */
  const advance = (dt: number) => {
    if (!view.cinematic) {
      late += dt; time += dt;
      let n = 0;
      while (late >= 1 / 60 - 1e-9 && n++ < 12) { copyFrame(match.frame, before); match.step(input()); late -= 1 / 60; events.push(...match.drainEvents()); }
      lerpFrame(before, match.frame, Math.min(1, late * 60), now);
    }
    const list = events; events = [];
    if (q.has('follow')) pretend(now, dt);
    return list;
  };
  /** without pictures: only the memory of the last seconds is needed, the view is fed with the final part */
  const jump = (seconds: number) => { for (let t = 0; t < seconds; t += 1 / 60) { match.step(input()); events = match.drainEvents(); time += 1 / 60; } copyFrame(match.frame, before); copyFrame(match.frame, now); events = []; };

  const describe = () => {
    const i = inside.renderer.info, c = inside.people.counts;
    const f = now;
    return `${Phase[f.phase]} ${f.phaseT.toFixed(1)} s  ${f.teams[0].score}-${f.teams[1].score}  t ${time.toFixed(1)}  tick ${f.tick}  seed ${found?.cfg.seed ?? cfg.seed}  ${settings.camera}  ${inside.quality} x${inside.governor.scale.toFixed(2)}\n`
      + `${i.render.calls} appels  ${(i.render.triangles / 1000).toFixed(0)} k triangles  ${i.memory.geometries} géométries  ${i.memory.textures} textures  gens ${c.drawn}/${c.total} [${c.levels}]  chargement ${loaded.toFixed(0)} ms${inside.standing.size ? `  PROVISOIRE : ${[...inside.standing].join(', ')}` : ''}`;
  };
  if (q.has('follow')) { const l = [{ controller: 0, manualKeeper: q.get('follow') === 'keeper' }]; inside.gameCamera.setLocals(l); inside.markers.setLocals(l); }
  Object.assign(window, { view, match, now: () => now, describe, log: () => inside.director.log });

  if (q.has('shot') || q.has('until')) {
    const dt = 1 / num('fps', 30);
    const target = num('shot', 0), lead = num('lead', 1.5);
    const drawn = (n: number) => { for (let k = 0; k < n; k++) view.render(now, advance(dt), dt); };
    if (!q.has('intro')) match.skipIntro();
    // software rendering is slow: the resolution must not go down
    inside.governor.pause(1e9);
    // runs without drawing, then draws the last moments so that the springs and the poses are settled
    jump(Math.max(0, (found ? found.time - num('early', 0) : target) - lead));
    drawn(Math.max(1, Math.round(lead / dt)));
    for (let left = num('more', 0); left > 0; left -= dt) view.render(now, advance(dt), dt);
    if (q.has('replay')) {
      inside.director.force(num('value', 1));
      for (let t = 0; t < num('replay', 1); t += dt) view.render(now, advance(dt), dt);
    }
    info.textContent = describe();
    if (q.has('timeout')) (match as Partial<IMatch>).requestTimeout?.(num('timeout', 0) as 0 | 1);
    const w = window as unknown as Record<string, unknown>;
    w.step = (seconds: number) => { for (let t = 0; t < seconds; t += dt) view.render(now, advance(dt), dt); info.textContent = describe(); };
    w.shotReady = true;
    return;
  }

  let paused = false;
  addEventListener('keyup', (e) => keys.delete(e.key));
  addEventListener('keydown', (e) => {
    keys.add(e.key);
    const modes: Record<string, CameraMode> = { 1: 'tv', 2: 'tvClose', 3: 'behind', 4: 'player' };
    if (modes[e.key]) { settings.camera = modes[e.key]; view.applySettings(settings); }
    if (e.key === 'r') inside.director.force(1.5);
    if (e.key === 'p') paused = !paused;
    if (e.key === ' ') { if (now.phase === Phase.Intro) match.skipIntro(); view.skipCinematic(); }
    if (e.key === 'j') jump(5);
    if (e.key === 'k') jump(60);
    if (e.key === 'n') { for (let t = 0; t < 300; t += 1 / 60) { match.step(input()); if (match.drainEvents().some((x) => x.type === 'shot')) break; } }
    if (e.key === 'q') { const all: Quality[] = ['low', 'medium', 'high', 'ultra']; settings.quality = all[(all.indexOf(settings.quality as Quality) + 1) % 4]; view.applySettings(settings); }
  });
  addEventListener('resize', () => view.resize());
  let last = performance.now(), images = 0;
  const image = (t: number) => {
    requestAnimationFrame(image);
    const dt = Math.min(0.1, Math.max(0, (t - last) / 1000)); last = t;
    view.render(now, paused ? [] : advance(dt), paused ? 0 : dt);
    if (++images % 15 === 0) info.textContent = describe();
  };
  requestAnimationFrame(image);
}
main().catch((e) => { console.error(e); info.textContent = String(e?.stack ?? e); (window as unknown as Record<string, unknown>).shotReady = true; });
