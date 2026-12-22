import { beforeAll, describe, expect, it } from 'vitest';
import { buildTeams } from '../../src/modes/lineup';
import { noteOf, quickSim, sevenMetreShootout } from '../../src/modes/quicksim';
import type { QuickOptions } from '../../src/modes/quicksim';
import { Rng } from '../../src/shared/rng';
import type { MatchResult, PlayerStats, ShotZone, TeamSetup } from '../../src/shared/types';
import { fullDatabase, twinDatabase } from './helpers';

type Pair = [TeamSetup, TeamSetup];
/** two teams with the same players, `gap` rating points apart */
function twins(gap: number, reverse = false): Pair {
  const db = twinDatabase(gap), [a, b] = db.teams;
  return reverse ? buildTeams(db, { id: b.id }, { id: a.id }) : buildTeams(db, { id: a.id }, { id: b.id });
}
const play = (teams: Pair, count: number, options: Omit<QuickOptions, 'seed'> = {}) => Array.from({ length: count }, (_, i) => quickSim(...teams, { ...options, seed: i * 7919 + 13 }));
const mean = (list: readonly number[]) => list.reduce((a, b) => a + b, 0) / list.length;
const margins = (list: readonly MatchResult[]) => list.map((r) => r.score[0] - r.score[1]);
const share = (list: readonly MatchResult[], winner: number) => list.filter((r) => r.winner === winner).length / list.length;
const sum = (list: readonly PlayerStats[], key: keyof PlayerStats) => list.reduce((s, p) => s + (p[key] as number), 0);

describe('distribution of the results, 3 000 matches each', { timeout: 60_000 }, () => {
  let level: MatchResult[];
  beforeAll(() => { level = play(twins(0), 3000, { neutral: true }); }, 60_000);

  it('27 to 33 goals per team at the same level, with a natural spread', () => {
    const goals = level.flatMap((r) => r.score);
    expect(mean(goals)).toBeGreaterThan(28);
    expect(mean(goals)).toBeLessThan(30.5);
    expect(goals.filter((g) => g < 15 || g > 45).length / goals.length).toBeLessThan(0.002);
    expect(Math.abs(mean(margins(level)))).toBeLessThan(0.35);
    const spread = Math.sqrt(mean(margins(level).map((m) => m * m)));
    expect(spread).toBeGreaterThan(5);
    expect(spread).toBeLessThan(6.5);
    expect(share(level, -1)).toBeGreaterThan(0.05);
    expect(share(level, -1)).toBeLessThan(0.1);
    // a little less than half of the goals before half-time
    expect(mean(level.map((r) => (r.halfScore[0] + r.halfScore[1]) / (r.score[0] + r.score[1])))).toBeCloseTo(0.5, 1);
  });

  it('about one goal of home advantage', () => {
    const home = play(twins(0), 5000);
    expect(mean(margins(home))).toBeGreaterThan(0.6);
    expect(mean(margins(home))).toBeLessThan(1.4);
    expect(share(home, 0)).toBeGreaterThan(share(home, 1) + 0.05);
  });

  it('12 rating points = 85 to 90 % of wins and 5 to 9 goals', () => {
    const at = play(twins(12), 3000, { neutral: true }), home = play(twins(12), 3000), away = play(twins(12, true), 3000);
    expect(mean(margins(at))).toBeGreaterThan(5);
    expect(mean(margins(at))).toBeLessThan(9);
    const wins = (share(home, 0) + share(away, 1)) / 2;
    expect(wins).toBeGreaterThan(0.85);
    expect(wins).toBeLessThan(0.905);
    expect(share(at, 0)).toBeGreaterThan(0.85);
    expect(share(at, 0)).toBeLessThan(0.91);
  });

  it('the more points of difference, the more wins', () => {
    const wins = [0, 4, 8, 12, 18, 26].map((gap) => share(play(twins(gap), 1200, { neutral: true }), 0));
    for (let i = 1; i < wins.length; i++) expect(wins[i]).toBeGreaterThan(wins[i - 1] - 0.01);
    expect(wins[5]).toBeGreaterThan(0.985);
  });

  it('the figures of a top division', () => {
    const teams = level.flatMap((r) => r.stats.teams), of = (get: (t: (typeof teams)[number]) => number) => mean(teams.map(get));
    const between = (v: number, low: number, high: number) => { expect(v).toBeGreaterThan(low); expect(v).toBeLessThan(high); };
    between(of((t) => t.shots), 45, 52);
    between(of((t) => t.goals) / of((t) => t.shots), 0.56, 0.64);
    between(of((t) => t.saves), 10, 14);
    between(of((t) => t.turnovers), 8, 12);
    between(of((t) => t.sevenShots), 2.8, 4.5);
    between(of((t) => t.sevenGoals) / of((t) => t.sevenShots), 0.72, 0.81);
    between(of((t) => t.twoMin), 3, 4.5);
    between(of((t) => t.attacks), 50, 60);
    const goals = of((t) => t.goals), zone = (z: ShotZone) => of((t) => t.byZone[z].goals) / goals;
    between(zone('aile'), 0.12, 0.2);
    between(zone('six'), 0.28, 0.42);
    between(zone('neuf'), 0.18, 0.32);
    between(zone('sept'), 0.07, 0.13);
    between(zone('contre'), 0.12, 0.2);
    const players = level.flatMap((r) => Object.values(r.stats.players));
    between(sum(players, 'assists') / teams.length, 14, 21);
    between(mean(level.flatMap((r) => [0, 1].map((side) => Math.max(...Object.values(r.stats.players).filter((p) => p.side === side).map((p) => p.goals))))), 6, 8.5);
    const notes = players.filter((p) => p.time > 0).map((p) => p.note).sort((a, b) => a - b);
    between(notes[notes.length >> 1], 6, 7);
    between(notes[Math.floor(notes.length * 0.97)], 7.8, 9.5);
  });
});

describe('every sheet is consistent', { timeout: 60_000 }, () => {
  const db = fullDatabase();
  const rng = new Rng(4);
  const results = Array.from({ length: 600 }, (_, i) => {
    const a = rng.pick(db.teams), b = rng.pick(db.teams.filter((t) => t !== a));
    const teams = buildTeams(db, { id: a.id }, { id: b.id });
    return { teams, r: quickSim(...teams, { seed: i, knockout: i % 2 === 0, scale: i % 5 === 0 ? 0.3 : 1 }) };
  });

  it('players, teams, score and timeline agree', () => {
    for (const { r, teams } of results) {
      const list = Object.values(r.stats.players);
      expect(list.length).toBe(teams[0].squad.length + teams[1].squad.length);
      for (const side of [0, 1] as const) {
        const t = r.stats.teams[side], mine = list.filter((p) => p.side === side), against = list.filter((p) => p.side !== side);
        expect(sum(mine, 'goals')).toBe(r.score[side]);
        expect(t.goals).toBe(r.score[side]);
        for (const key of ['shots', 'sevenGoals', 'sevenShots', 'saves', 'turnovers', 'steals', 'blocks', 'twoMin'] as const) expect(sum(mine, key)).toBe(t[key]);
        expect(Object.values(t.byZone).reduce((s, z) => s + z.goals, 0)).toBe(t.goals);
        expect(Object.values(t.byZone).reduce((s, z) => s + z.shots, 0)).toBe(t.shots);
        expect(t.byZone.sept).toEqual({ goals: t.sevenGoals, shots: t.sevenShots });
        expect(t.byZone.contre.goals).toBe(t.fastBreakGoals);
        // shots on target: goals and saves of the other goalkeepers
        expect(t.onTarget).toBe(t.goals + r.stats.teams[side ? 0 : 1].saves);
        expect(sum(against, 'faced')).toBeLessThanOrEqual(t.onTarget);
        expect(sum(against, 'faced')).toBeGreaterThanOrEqual(t.onTarget - t.byZone.loin.goals);
        expect(sum(mine, 'assists')).toBeLessThanOrEqual(t.goals - t.sevenGoals);
        expect(sum(mine, 'yellow')).toBeLessThanOrEqual(3);
      }
      for (const p of list) {
        expect(p.goals).toBeLessThanOrEqual(p.shots);
        expect(p.sevenGoals).toBeLessThanOrEqual(p.sevenShots);
        expect(p.saves).toBeLessThanOrEqual(p.faced);
        expect(p.twoMin).toBeLessThanOrEqual(3);
        expect(p.note).toBe(noteOf(p));
        if (p.twoMin === 3) expect(p.red).toBe(1);
        if (p.time === 0) expect([p.goals, p.assists, p.steals, p.saves]).toEqual([0, 0, 0, 0]);
      }
      expect(r.stats.timeline.length).toBe(r.score[0] + r.score[1]);
      expect(r.stats.timeline.every((g, i, all) => i === 0 || (g.t >= all[i - 1].t && g.score[0] + g.score[1] === i + 1))).toBe(true);
      expect(r.stats.players[r.mvp].time).toBeGreaterThan(0);
      const late = r.stats.timeline.some((g) => g.t > 3600), full = late || r.shootout ? 4200 : 3600;
      // seven players on court all the time, except during the suspensions
      for (const side of [0, 1] as const) {
        const played = sum(list.filter((p) => p.side === side), 'time');
        expect(played).toBeLessThanOrEqual(7 * full + 20);
        expect(played).toBeGreaterThan(7 * 3600 - 120 * r.stats.teams[side].twoMin - 60);
      }
    }
  });

  it('a knock-out match always has a winner; the seven metre throws are only used when everything is level', () => {
    let extra = 0, throws = 0;
    for (const { r } of results.filter((_, i) => i % 2 === 0)) {
      expect(r.winner).not.toBe(-1);
      if (r.shootout) {
        throws++;
        expect(r.score[0]).toBe(r.score[1]);
        expect(r.shootout[r.winner as 0 | 1]).toBeGreaterThan(r.shootout[r.winner ? 0 : 1]);
      } else expect(r.score[r.winner as 0 | 1]).toBeGreaterThan(r.score[r.winner ? 0 : 1]);
      if (r.stats.timeline.some((g) => g.t > 3600)) extra++;
    }
    expect(extra).toBeGreaterThan(3);
    expect(throws).toBeGreaterThan(0);
  });

  it('is the same for the same seed, and different for another one', () => {
    const teams = buildTeams(db, { id: 'psg' }, { id: 'nantes' });
    expect(quickSim(...teams, { seed: 8 })).toEqual(quickSim(...buildTeams(fullDatabase(), { id: 'psg' }, { id: 'nantes' }), { seed: 8 }));
    expect(quickSim(...teams, { seed: 8 })).not.toEqual(quickSim(...teams, { seed: 9 }));
  });

  it('counts fewer goals at the scale of a short match', () => {
    const teams = twins(0), goals = (scale: number) => mean(play(teams, 500, { scale }).flatMap((r) => r.score));
    const full = goals(1), short = goals(0.25);
    expect(short / full).toBeGreaterThan(0.2);
    expect(short / full).toBeLessThan(0.3);
  });

  it('follows the choices of the coach: a tired or weakened team wins less often', () => {
    const base = twinDatabase(0), [a, b] = base.teams;
    const strong = buildTeams(base, { id: a.id }, { id: b.id });
    const tired = buildTeams(base, { id: a.id, tired: Object.fromEntries(a.roster.map((x) => [x.p, 4])) }, { id: b.id });
    const upset = buildTeams(base, { id: a.id, lineup: { LW: strong[0].lineup.PV, PV: strong[0].lineup.LW, LB: strong[0].lineup.RW, RW: strong[0].lineup.LB } }, { id: b.id });
    const usual = mean(margins(play(strong, 2500)));
    expect(mean(margins(play(tired, 2500)))).toBeLessThan(usual - 1);
    expect(mean(margins(play(upset, 2500)))).toBeLessThan(usual - 1);
  });
});

describe('seven metre throws', { timeout: 30_000 }, () => {
  it('stop as soon as nobody can come back, and never end level', () => {
    const teams = twins(0);
    let first = 0;
    for (let seed = 0; seed < 5000; seed++) {
      const [a, b] = sevenMetreShootout(...teams, new Rng(seed));
      expect(a).not.toBe(b);
      expect(Math.abs(a - b)).toBeLessThanOrEqual(3);
      if (a > b) first++;
    }
    expect(first / 5000).toBeGreaterThan(0.46);
    expect(first / 5000).toBeLessThan(0.54);
  });
});
