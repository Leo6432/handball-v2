import { describe, expect, it } from 'vitest';
import { COURT } from '../../src/shared/constants';
import { goalDistance } from '../../src/shared/court';
import { Rng } from '../../src/shared/rng';
import { Btn, NO_INPUT, Phase } from '../../src/shared/types';
import type { Controller, MatchEvent } from '../../src/shared/types';
import { award, giveBall } from '../../src/sim/flow';
import { Match } from '../../src/sim/match';
import { sampleConfig } from '../fixtures/sample';

const human = { ...(sampleConfig().controllers[0] ?? {}), side: 0, assist: 1 } as Controller;
function live(seed: number) {
  const m = new Match({ ...sampleConfig(), seed, controllers: [human] });
  m.skipIntro();
  for (let t = 0; t < 600 || !m.world.live; t++) { m.step([]); m.drainEvents(); }
  return { m, w: m.world };
}

describe('throw-off', () => {
  it('keeps the thrower inside the circle until his throw', () => {
    for (let seed = 1; seed <= 4; seed++) {
      const { m, w } = live(seed);
      w.ball.owner = -1;
      award(w, 'throwOff', 0, 0, 0);
      let ready = 0, far = 0;
      for (let t = 0; t < 60 * 20 && w.phase === Phase.ThrowOff; t++) {
        const angle = seed * 1.6;
        m.step([{ ...NO_INPUT, mx: Math.cos(angle), mz: Math.sin(angle), btn: t % 30 < 4 ? Btn.Jump : Btn.Sprint }]);
        const a = w.athletes[w.restart?.taker ?? 0];
        if (w.restart?.ready) { ready++; far = Math.max(far, Math.hypot(a.x, a.z)); }
      }
      expect(ready).toBeGreaterThan(60);
      expect(far).toBeLessThan(COURT.throwOffRadius);
    }
  });
});

describe('goalkeeper with the ball', () => {
  it('stays in his area, and the player still decides after walking around', () => {
    for (let seed = 1; seed <= 4; seed++) {
      const { m, w } = live(seed), g = w.athletes[0], end = -w.teams[0].dir;
      g.x = end * 16; g.z = 0; g.vx = g.vz = 0;
      giveBall(w, g);
      expect(w.restart?.kind).toBe('goalThrow');
      let far = 0;
      for (let t = 0; t < 300; t++) {
        m.step([{ ...NO_INPUT, mx: t < 150 ? -end : end, mz: 0.3, btn: Btn.Sprint }]);
        if (w.ball.owner === 0) far = Math.max(far, goalDistance(g.x, g.z, end));
      }
      expect(w.ball.owner).toBe(0);
      expect(far).toBeGreaterThan(4.6);
      expect(far).toBeLessThan(COURT.goalArea);
      for (let t = 0; t < 60 && w.ball.owner === 0; t++) m.step([{ ...NO_INPUT, btn: t < 6 ? Btn.Pass : 0 }]);
      expect(w.ball.owner).not.toBe(0); // the button of the pass works
    }
  });

  it('never gets a pass in his area from the player', () => {
    for (let seed = 1; seed <= 6; seed++) {
      const { m, w } = live(seed), a = w.athletes[3], end = -w.teams[0].dir;
      a.x = end * 8; a.z = 0; a.vx = a.vz = 0;
      giveBall(w, a);
      const flights: number[] = [];
      for (let t = 0; t < 60; t++) {
        m.step([{ ...NO_INPUT, mx: end, btn: t < 5 ? Btn.Pass : 0 }]);
        const f = w.ball.flight;
        if (f?.kind === 'pass' && f.side === 0) flights.push(f.to);
      }
      expect(flights).not.toContain(0);
    }
  });

  it('gives a free throw to the opponents when he takes a pass of a team mate in his area', () => {
    const { m, w } = live(2), a = w.athletes[3], g = w.athletes[0], end = -w.teams[0].dir, events: MatchEvent[] = [];
    a.x = end * 9; a.z = 1; g.x = end * 16.5; g.z = 0; a.vx = a.vz = g.vx = g.vz = 0;
    giveBall(w, a);
    a.intent.act = null;
    m.step([NO_INPUT]);
    w.ball.flight = { kind: 'pass', id: ++w.flights, from: 3, side: 0, act: 1, to: 0, t0: w.time, x0: a.x, y0: 1.6, z0: a.z, x: g.x, y: 1.4, z: g.z, t1: w.time + 0.5, speed: 14, bounce: false, shot: null };
    giveBall(w, g);
    events.push(...m.drainEvents());
    expect(events.some((e) => e.type === 'turnover' && e.data === 'keeper')).toBe(true);
    expect(w.restart).toMatchObject({ kind: 'freeThrow', side: 1 });
    expect(goalDistance(w.restart!.x, w.restart!.z, end)).toBeGreaterThan(COURT.freeThrow - 0.1);
  });

  it('never keeps the ball for ever, whatever the player presses', () => {
    let longest = 0;
    for (const seed of [6, 9, 17]) { // these matches stopped for minutes before
      const rng = new Rng(seed * 77), m = new Match({ ...sampleConfig(), seed, controllers: [human] }), w = m.world;
      m.skipIntro();
      let mx = 0, mz = 0, btn = 0, until = 0, owner = -1, held = 0;
      for (let t = 0; t < 60 * 150; t++) {
        if (t >= until) { until = t + 6 + rng.int(60); const a = rng.range(0, 6.28), l = rng.chance(0.2) ? 0 : 1; mx = Math.cos(a) * l; mz = Math.sin(a) * l; btn = rng.chance(0.5) ? 1 << rng.int(6) : 0; }
        m.step([{ ...NO_INPUT, mx, mz, btn }]);
        held = w.ball.owner === owner && owner >= 0 && w.phase !== Phase.HalfTime ? held + 1 : 0;
        owner = w.ball.owner;
        longest = Math.max(longest, held / 60);
      }
    }
    expect(longest).toBeLessThan(13);
  });
});
