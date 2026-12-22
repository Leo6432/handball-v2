/**
 * Plays matches without any picture and prints their statistics next to the realism targets of docs/SIM.md.
 *
 *   tools/dev/slot npx tsx tools/sim/run.ts --matches 20 --half 1800 [--home 0 --away 1 --difficulty 2 --seed 1 --jobs 3]
 *
 * --home / --away : index of a fictional team (84, 80, 76, 72) or a level such as "L88" (same team, all levels moved).
 * --half : real seconds of a half; the targets are those of 1800 (60 minutes played in real time).
 * --json : prints the raw result of every match instead of the table.
 */
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { Phase } from '../../src/shared/types';
import type { Database, FieldAttrs, ShotInfo, ShotZone, TeamData, TeamStats } from '../../src/shared/types';
import { Match } from '../../src/sim/match';
import { sampleConfig, sampleDatabase } from '../../tests/fixtures/sample';

const { values: o } = parseArgs({
  options: {
    matches: { type: 'string', default: '8' }, half: { type: 'string', default: '1800' }, home: { type: 'string', default: '0' }, away: { type: 'string', default: '1' },
    difficulty: { type: 'string', default: '2' }, seed: { type: 'string', default: '1' }, jobs: { type: 'string', default: '3' },
    worker: { type: 'boolean', default: false }, json: { type: 'boolean', default: false },
  },
});

/** everything measured in one match, per side */
export interface Report {
  seed: number;
  score: [number, number];
  teams: [TeamStats, TeamStats];
  extra: [Extra, Extra];
  /** goals of each scorer, and by position */
  best: number;
  ms: number;
  ticks: number;
  /** longest time without a live ball, and where */
  longestStop: number;
  stopPhase: string;
}

interface Extra {
  freeThrows: number;
  yellows: number;
  passes: number;
  passFailed: number;
  attackTime: number;
  fumbles: number;
  sevenGoals: number;
  frames: number;
  misses: number;
  passive: number;
  faults: Record<string, number>;
  goalsByPos: Record<string, number>;
  shotsByPos: Record<string, number>;
  xg: number;
  kmh: number;
}

const extra = (): Extra => ({
  freeThrows: 0, yellows: 0, passes: 0, passFailed: 0, attackTime: 0, fumbles: 0, sevenGoals: 0, frames: 0, misses: 0, passive: 0, faults: {}, goalsByPos: {}, shotsByPos: {}, xg: 0, kmh: 0,
});
const add = (r: Record<string, number>, key: string) => { r[key] = (r[key] ?? 0) + 1; };

/* ------------------------------------------------------------------ */
/* One match                                                           */
/* ------------------------------------------------------------------ */

const LEVELS = [84, 80, 76, 72];

/** "2" = third fictional team; "L88" = the first team with all its attributes moved to this level */
function pickTeam(db: Database, text: string, id: string): number {
  if (!text.startsWith('L')) return Number(text);
  const shift = Number(text.slice(1)) - LEVELS[0], base = db.teams[0];
  const team: TeamData = { ...base, id, roster: base.roster.map((r) => ({ ...r, p: `${id}-${r.p}` })) };
  for (const r of base.roster) {
    const p = db.players[r.p], a = Object.fromEntries(Object.entries(p.a).map(([k, v]) => [k, Math.max(30, Math.min(99, v + shift))])) as unknown as FieldAttrs;
    db.players[`${id}-${r.p}`] = { ...p, a, ovr: p.ovr + shift };
  }
  db.teams.push(team);
  return db.teams.length - 1;
}

export function play(seed: number): Report {
  const db = sampleDatabase();
  const home = pickTeam(db, o.home!, 'home'), away = pickTeam(db, o.away!, 'away');
  const m = new Match(sampleConfig({ db, home, away, seed, halfSeconds: Number(o.half), difficulty: Number(o.difficulty) as 0 | 1 | 2 | 3 | 4 }));
  const e: [Extra, Extra] = [extra(), extra()];
  m.skipIntro();
  let stop = 0, longestStop = 0, stopPhase = '';
  const breaks = [Phase.Intro, Phase.Play, Phase.HalfTime, Phase.Timeout, Phase.FullTime];
  const start = performance.now();
  while (!m.result && m.frame.tick < 1e6) {
    m.step([]);
    const f = m.frame;
    if (breaks.includes(f.phase)) stop = 0; else if (++stop > longestStop) { longestStop = stop; stopPhase = Phase[f.phase]; }
    const live = m.world.attack.side;
    if (f.phase === Phase.Play && live >= 0) e[live as 0 | 1].attackTime += 1 / 60;
    for (const v of m.drainEvents()) {
      if (v.side === undefined) continue;
      const x = e[v.side], pos = v.pid ? db.players[v.pid].pos : '';
      switch (v.type) {
        case 'freeThrow': x.freeThrows++; break;
        case 'yellow': x.yellows++; break;
        case 'pass': if (f.phase === Phase.Play) x.passes++; break;
        case 'fumble': x.fumbles++; break;
        case 'turnover': add(x.faults, String(v.data)); break;
        case 'passiveOn': x.passive++; break;
        case 'miss': x.misses++; break;
        case 'shot': add(x.shotsByPos, pos); x.xg += (v.data as ShotInfo).xg; x.kmh += v.value ?? 0; break;
        case 'goal': add(x.goalsByPos, pos); break;
      }
    }
  }
  const ms = performance.now() - start, s = m.stats;
  return {
    seed, score: [m.frame.teams[0].score, m.frame.teams[1].score], teams: s.teams, extra: e,
    best: Math.max(...Object.values(s.players).map((p) => p.goals)), ms, ticks: m.frame.tick, longestStop: longestStop / 60, stopPhase,
  };
}

/* ------------------------------------------------------------------ */
/* Many matches in parallel processes                                   */
/* ------------------------------------------------------------------ */

function worker(seeds: number[]): Promise<Report[]> {
  return new Promise((done, fail) => {
    const args = ['--import', 'tsx', fileURLToPath(import.meta.url), '--worker', '--seed', seeds.join(','), '--half', o.half!, '--home', o.home!, '--away', o.away!, '--difficulty', o.difficulty!];
    const child = spawn(process.execPath, args, { stdio: ['ignore', 'pipe', 'inherit'] });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    child.on('close', (code) => (code === 0 ? done(out.trim().split('\n').map((l) => JSON.parse(l) as Report)) : fail(new Error(`worker stopped with code ${code}`))));
  });
}

async function runAll(): Promise<Report[]> {
  const n = Number(o.matches), jobs = Math.max(1, Math.min(n, Number(o.jobs))), base = Number(o.seed);
  const seeds: number[][] = Array.from({ length: jobs }, () => []);
  for (let i = 0; i < n; i++) seeds[i % jobs].push(base + i);
  return (await Promise.all(seeds.map(worker))).flat().sort((a, b) => a.seed - b.seed);
}

/* ------------------------------------------------------------------ */
/* Table                                                               */
/* ------------------------------------------------------------------ */

type Row = [name: string, value: (r: Report, side: 0 | 1) => number, target: string, digits?: number];

/** for the 60 real minutes of the targets, whatever the length of the matches that were played */
const scale = 1800 / Number(o.half);
const goals = (r: Report, s: 0 | 1, zones: ShotZone[]) => zones.reduce((n, z) => n + r.teams[s].byZone[z].goals, 0);
const share = (n: number, d: number) => (d > 0 ? (100 * n) / d : NaN);

const ROWS: Row[] = [
  ['goals', (r, s) => r.score[s] * scale, '27-33'],
  ['shots', (r, s) => r.teams[s].shots * scale, '45-52'],
  ['shots scored %', (r, s) => share(r.teams[s].goals, r.teams[s].shots), '56-66'],
  ['saves of the goalkeeper %', (r, s) => share(r.teams[s].saves, r.teams[s].saves + r.score[s === 0 ? 1 : 0]), '26-34'],
  ['turnovers', (r, s) => r.teams[s].turnovers * scale, '8-13'],
  ['7 m throws', (r, s) => r.teams[s].sevenShots * scale, '3-6'],
  ['7 m scored %', (r, s) => share(r.teams[s].sevenGoals, r.teams[s].sevenShots), '75'],
  ['2 minutes', (r, s) => r.teams[s].twoMin * scale, '3-5'],
  ['yellow cards', (r, s) => r.extra[s].yellows, '2-3'],
  ['fast break goals', (r, s) => r.teams[s].fastBreakGoals * scale, '4-8'],
  ['free throws', (r, s) => r.extra[s].freeThrows * scale, '25-45'],
  ['possessions', (r, s) => r.teams[s].attacks * scale, '45-58'],
  ['steals', (r, s) => r.teams[s].steals * scale, '3-7'],
  ['blocks', (r, s) => r.teams[s].blocks * scale, '2-6'],
  ['fumbles', (r, s) => r.extra[s].fumbles * scale, ''],
  ['passive warnings', (r, s) => r.extra[s].passive * scale, '2-6'],
  ['shots off target', (r, s) => r.extra[s].misses * scale, '4-9'],
  ['goals 9 m %', (r, s) => share(goals(r, s, ['neuf', 'loin']), r.score[s]), '25-35'],
  ['goals 6 m %', (r, s) => share(goals(r, s, ['six']), r.score[s]), '32-50 with the pivot'],
  ['goals wing %', (r, s) => share(goals(r, s, ['aile']), r.score[s]), '12-20'],
  ['goals fast break %', (r, s) => share(goals(r, s, ['contre']), r.score[s]), '12-20'],
  ['goals 7 m %', (r, s) => share(goals(r, s, ['sept']), r.score[s]), '8-14'],
  ['goals of the pivots %', (r, s) => share(r.extra[s].goalsByPos.PV ?? 0, r.score[s]), '12-20'],
  ['goals of the wings %', (r, s) => share((r.extra[s].goalsByPos.LW ?? 0) + (r.extra[s].goalsByPos.RW ?? 0), r.score[s]), '25-35'],
  ['goals of the backs %', (r, s) => share((r.extra[s].goalsByPos.LB ?? 0) + (r.extra[s].goalsByPos.CB ?? 0) + (r.extra[s].goalsByPos.RB ?? 0), r.score[s]), '45-60'],
  ['passes per attack', (r, s) => r.extra[s].passes / Math.max(1, r.teams[s].attacks), '6-14'],
  ['attack duration, s', (r, s) => r.extra[s].attackTime / Math.max(1, r.teams[s].attacks), '20-32'],
  ['mean shot, km/h', (r, s) => r.extra[s].kmh / Math.max(1, r.teams[s].shots), '85-105'],
  ['expected goals / goals', (r, s) => r.extra[s].xg / Math.max(1, r.score[s]), '0.9-1.1', 2],
];

function table(list: Report[]): void {
  const mean = (f: (r: Report) => number) => { const v = list.map(f).filter((x) => !Number.isNaN(x)); return v.reduce((a, b) => a + b, 0) / Math.max(1, v.length); };
  const text = (v: number, digits = 1) => v.toFixed(digits).padStart(9);
  console.log(`${list.length} matches, half ${o.half} s, team ${o.home} against ${o.away}, difficulty ${o.difficulty}. Values per match of 60 minutes.\n`);
  console.log(`${''.padEnd(28)}${'home'.padStart(9)}${'away'.padStart(9)}${'mean'.padStart(9)}   target`);
  for (const [name, value, target, digits] of ROWS) {
    const a = mean((r) => value(r, 0)), b = mean((r) => value(r, 1));
    console.log(`${name.padEnd(28)}${text(a, digits)}${text(b, digits)}${text((a + b) / 2, digits)}   ${target}`);
  }
  const faults: Record<string, number> = {};
  for (const r of list) for (const x of r.extra) for (const k in x.faults) faults[k] = (faults[k] ?? 0) + x.faults[k] / (2 * list.length);
  console.log(`\nturnovers by reason: ${Object.entries(faults).map(([k, v]) => `${k} ${v.toFixed(1)}`).join(', ')}`);
  const wins = list.filter((r) => r.score[0] > r.score[1]).length, draws = list.filter((r) => r.score[0] === r.score[1]).length;
  console.log(`home wins ${wins}, draws ${draws}, away wins ${list.length - wins - draws}; mean difference ${mean((r) => r.score[0] - r.score[1]).toFixed(1)}; best scorer ${mean((r) => r.best).toFixed(1)} goals (target 5-10)`);
  console.log(`scores: ${list.map((r) => r.score.join('-')).join('  ')}`);
  const worst = list.reduce((a, b) => (b.longestStop > a.longestStop ? b : a));
  console.log(`longest stoppage ${worst.longestStop.toFixed(1)} s (${worst.stopPhase}, seed ${worst.seed}); ${(list.reduce((n, r) => n + r.ms, 0) / list.reduce((n, r) => n + r.ticks, 0)).toFixed(3)} ms per step (target < 0.4)`);
}

if (o.worker) for (const s of o.seed!.split(',')) console.log(JSON.stringify(play(Number(s))));
else {
  const list = await runAll();
  if (o.json) for (const r of list) console.log(JSON.stringify(r)); else table(list);
}
