import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { Btn } from '../../src/shared/types';
import type { Database, PlayerInput } from '../../src/shared/types';
import { cleanAvatar, townConfig } from '../../src/town/config';
import { COURT_AT, GATES, clearWay, isFree } from '../../src/town/plan';
import { ME, TownSession } from '../../src/town/session';
import type { TownNote } from '../../src/town/session';
import { memory, show } from '../../src/town/show';

const db = JSON.parse(readFileSync('public/data/db.json', 'utf8')) as Database;
const key = (mx = 0, mz = 0, btn = 0, aimSide = 0, aimHigh = 0): PlayerInput => ({ mx, mz, btn, aimSide, aimHigh });
let notes: TownNote[] = [];
function open(taken: number[] = []): TownSession {
  const s = new TownSession(townConfig(db, cleanAvatar(db, null, db.teams[0].id), 5), 20000, taken);
  notes = []; s.onNote = (n) => { notes.push(n); };
  return s;
}
const run = (s: TownSession, seconds: number, input: (t: number) => PlayerInput) => { for (let i = 0; i < seconds * 60; i++) s.update(1 / 60, [input(i / 60)]); };

describe('walk in the town', () => {
  beforeEach(() => { Object.assign(memory, { x: 0, z: 20, yaw: -Math.PI / 2 }); });

  it('invites different players of real clubs, with the shirt of their club', () => {
    for (const t of db.teams.slice(0, 12)) {
      const c = townConfig(db, cleanAvatar(db, null, t.id), 3), all = c.teams.flatMap((x) => x.squad);
      expect(new Set(all.map((p) => p.pid)).size).toBe(all.length);
      expect(all.length).toBeGreaterThanOrEqual(12);
      for (const p of all) expect(p.kit).toBeTruthy();
      expect(t.roster.some((r) => r.p === c.teams[0].squad[ME].pid)).toBe(true);
    }
  });

  it('walks, bounces the ball, runs faster, and stops at the walls', () => {
    const s = open(), z = s.me.z;
    run(s, 2, () => key(1, 0));
    expect(s.me.x).toBeGreaterThan(6.5);
    expect(Math.abs(s.me.z - z)).toBeLessThan(3);
    expect(s.me.dribble).toBeGreaterThanOrEqual(0);
    const x = s.me.x; run(s, 1, () => key(1, 0, Btn.Sprint));
    expect(s.me.x - x).toBeGreaterThan(4);
    run(s, 20, () => key(0.2, -1, Btn.Sprint));
    expect(isFree(s.me.x, s.me.z, 0.2)).toBe(true);
    for (const p of s.frame.players) if (p.on) { expect(Number.isFinite(p.x + p.z + p.yaw)).toBe(true); expect(isFree(p.x, p.z, 0.2)).toBe(true); }
  });

  it('gives a golden ball once, and forgets those already taken', () => {
    const s = open([0]), c = show.coins[1];
    expect(show.coins[0].on).toBe(false);
    s.me.x = c.x; s.me.z = c.z; run(s, 0.1, () => key());
    expect(notes).toEqual([{ t: 'coin', left: show.coins.length - 2 }]);
  });

  it('scores on the targets from behind six metres', () => {
    const s = open(); s.startTargets();
    run(s, 41.5, (t) => { const g = show.target!, load = t % 1.5 < 0.5; return key(0, 0, load && g ? Btn.Shoot : 0, g ? g.z / 1.36 : 0, g ? ((g.y - 0.2) / 1.66) * 2 - 1 : 0); });
    const end = notes.find((n) => n.t === 'targets');
    expect(end && end.t === 'targets' && end.score).toBeGreaterThan(8);
    expect(s.challenge).toBeNull(); expect(show.target).toBeNull();
  });

  it('gives a medal to somebody who runs through the gates', () => {
    const s = open(); s.startRace();
    // straight to the next gate, a little to the side while a wall stands between
    run(s, 80, () => {
      if (!s.challenge) return key();
      const [x, z] = GATES[Math.max(0, show.gate)], a = Math.atan2(z - s.me.z, x - s.me.x);
      let best = a;
      for (const d of [0, 0.3, -0.3, 0.6, -0.6, 0.9, -0.9, 1.3, -1.3]) if (clearWay(s.me.x, s.me.z, s.me.x + Math.cos(a + d) * 4, s.me.z + Math.sin(a + d) * 4, 0.45) === 1) { best = a + d; break; }
      return key(Math.cos(best), Math.sin(best), Btn.Sprint);
    });
    const end = notes.find((n) => n.t === 'race');
    console.log(end);
    expect(end && end.t === 'race' && end.medal).toBeGreaterThanOrEqual(0);
  });

  it('gives the ball back after a throw anywhere, and counts the goals of the court', () => {
    const s = open(); run(s, 0.5, () => key(0, 0, Btn.Shoot)); run(s, 5, () => key());
    expect(s.me.ball).toBe(true);
    s.me.x = COURT_AT.x + 9; s.me.z = COURT_AT.z; s.me.yaw = 0;
    run(s, 0.6, () => key(0, 0, Btn.Shoot, 0.6, 0.2)); run(s, 4, () => key());
    expect(notes.some((n) => n.t === 'goal')).toBe(true);
    expect(s.me.ball).toBe(true);
  });

  it('meets a passer-by who waits, and the action button calls', () => {
    const s = open(), p = s.frame.players[8]; let called = 0; s.onAction = () => { called++; };
    s.me.x = 0; s.me.z = 14; p.x = 1.2; p.z = 14; run(s, 0.2, () => key());
    expect(s.near && 'slot' in s.near).toBe(true);
    run(s, 0.1, () => key(0, 0, Btn.Pass)); expect(called).toBe(1);
  });
});
