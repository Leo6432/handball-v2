import { describe, expect, it } from 'vitest';
import { Act } from '../../src/shared/actions';
import { Btn, NO_INPUT } from '../../src/shared/types';
import type { Controller, MatchEvent } from '../../src/shared/types';
import { giveBall } from '../../src/sim/flow';
import { Match } from '../../src/sim/match';
import { sampleConfig } from '../fixtures/sample';

const human = { ...(sampleConfig().controllers[0] ?? {}), side: 0, assist: 1 } as Controller;
function live(seed: number) {
  const m = new Match({ ...sampleConfig(), seed, controllers: [human] });
  m.skipIntro();
  for (let t = 0; t < 600 || !m.world.live; t++) { m.step([]); m.drainEvents(); }
  return { m, w: m.world };
}
/** the human has the ball in front of the goal */
function shooter(seed: number) {
  const s = live(seed), a = s.w.athletes[3];
  a.x = s.w.teams[0].dir * 10; a.z = 0; a.vx = a.vz = 0;
  giveBall(s.w, a);
  s.m.step([NO_INPUT]);
  return s;
}

describe('hidden toy cannon', () => {
  it('throws the ball at the goal at the first press, very fast, and mostly scores', () => {
    let goals = 0;
    for (let seed = 1; seed <= 8; seed++) {
      const { m } = shooter(seed), events: MatchEvent[] = [];
      expect(m.frame.cannons).toEqual([]);
      expect(m.fireCannon(0)).toBe(true);
      for (let t = 0; t < 90; t++) { m.step([NO_INPUT]); events.push(...m.drainEvents()); }
      expect(events.find((e) => e.type === 'shot')!.value).toBeGreaterThan(150);
      if (events.some((e) => e.type === 'goal' && e.side === 0)) goals++;
    }
    expect(goals).toBeGreaterThanOrEqual(5);
  });

  it('is aimed while the button of the shot is down, throws at the release, in the wanted corner', () => {
    for (const [side, high] of [[1, 1], [-1, -1]]) {
      const { m, w } = shooter(4), events: MatchEvent[] = [];
      w.pilots[0].cannon = true; w.pilots[0].cannonAt = w.time;
      for (let t = 0; t < 30; t++) { m.step([{ ...NO_INPUT, aimSide: side, aimHigh: high, btn: Btn.Shoot }]); events.push(...m.drainEvents()); }
      expect(events.some((e) => e.type === 'shot')).toBe(false);
      const [z, y] = m.frame.aim[0]!;
      expect(z * side).toBeGreaterThan(1.1);
      if (high > 0) expect(y).toBeGreaterThan(1.6); else expect(y).toBeLessThan(0.4);
      m.step([{ ...NO_INPUT, aimSide: side, aimHigh: high }]);
      expect(m.drainEvents().some((e) => e.type === 'shot')).toBe(true);
      expect(Math.sign(w.ball.vz)).toBe(side);
      expect(m.frame.aim[0]).toBeNull();
    }
  });

  it('fires in a burst without the ball, never more balls than the pictures carry, and goes away by itself', () => {
    const { m, w } = live(6);
    let thrown = 0, most = 0;
    for (let t = 0; t < 180; t++) {
      giveBall(w, w.athletes[10]);
      if (t % 5 === 0) m.fireCannon(0); // twelve presses a second
      m.step([NO_INPUT]);
      thrown += m.drainEvents().filter((e) => e.type === 'cannon').length;
      most = Math.max(most, m.frame.shells.length);
    }
    expect(thrown).toBeGreaterThan(24);
    expect(most).toBeLessThanOrEqual(24);
    expect(m.frame.cannons).toHaveLength(1);
    for (let t = 0; t < 60 * 6; t++) m.step([NO_INPUT]);
    expect(m.frame.cannons).toEqual([]);
    expect(m.frame.shells).toEqual([]);
  });

  it('also throws in a series of seven metre throws', () => {
    const m = new Match({ ...sampleConfig(), seed: 5, mode: 'shootout', controllers: [human] }), events: MatchEvent[] = [];
    m.skipIntro();
    for (let t = 0; t < 60 * 40 && !events.some((e) => e.type === 'shot' && e.side === 0); t++) { m.fireCannon(0); m.step([NO_INPUT]); events.push(...m.drainEvents()); }
    expect(events.find((e) => e.type === 'shot' && e.side === 0)!.value).toBeGreaterThan(150);
  });

  it('is aimed at the opponent of the mouse, or at the closest one', () => {
    const { m, w } = live(6);
    giveBall(w, w.athletes[10]);
    m.step([NO_INPUT]);
    m.fireCannon(0);
    m.step([NO_INPUT]);
    const a = w.athletes[w.pilots[0].slot];
    expect(m.frame.cannons[0].foe).toBeGreaterThanOrEqual(7);
    for (const f of w.athletes.filter((q) => q.side === 1 && q.on && Math.hypot(q.x - a.x, q.z - a.z) < 20)) {
      const dx = f.x - a.x, dz = f.z - a.z, d = Math.hypot(dx, dz);
      m.step([{ ...NO_INPUT, aimHigh: dx / d, aimSide: dz / d }]);
      const foe = w.athletes[m.frame.cannons[0].foe];
      if (!foe) continue; // already on the floor
      const off = Math.atan2(foe.z - a.z, foe.x - a.x) - Math.atan2(dz, dx);
      expect(Math.abs(Math.atan2(Math.sin(off), Math.cos(off)))).toBeLessThan(0.25);
    }
  });

  it('knocks over the opponent who has the ball; he drops it, gets up and the match goes on', () => {
    let falls = 0;
    for (let seed = 1; seed <= 8; seed++) {
      const { m, w } = live(seed), h = w.athletes[10], score = w.teams[0].score + w.teams[1].score;
      giveBall(w, h);
      m.step([NO_INPUT]);
      const a = w.athletes[w.pilots[0].slot];
      a.x = h.x + 5 * w.teams[1].dir; a.z = h.z; a.yaw = Math.atan2(h.z - a.z, h.x - a.x);
      expect(m.fireCannon(0)).toBe(true);
      expect(w.shells.length).toBe(1);
      let down = false;
      for (let t = 0; t < 30 && !down; t++) { m.step([NO_INPUT]); down = h.act === Act.FallBack || h.act === Act.FallForward; }
      if (down) { falls++; expect(w.ball.owner).not.toBe(h.slot); }
      for (let t = 0; t < 60 * 25; t++) m.step([NO_INPUT]);
      expect(h.act === Act.FallBack || h.act === Act.FallForward).toBe(false);
      expect(w.shells.length).toBe(0);
      expect(w.teams[0].score + w.teams[1].score).toBeGreaterThanOrEqual(score);
    }
    expect(falls).toBeGreaterThanOrEqual(6);
  });
});
