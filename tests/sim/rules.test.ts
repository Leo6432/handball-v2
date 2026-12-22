import { describe, expect, it } from 'vitest';
import { Btn, NO_INPUT, Phase } from '../../src/shared/types';
import type { Controller, MatchEvent, PlayerInput } from '../../src/shared/types';
import { giveBall } from '../../src/sim/flow';
import { Match } from '../../src/sim/match';
import { holderOf } from '../../src/sim/world';
import { sampleConfig } from '../fixtures/sample';

const human = { ...(sampleConfig().controllers[0] ?? {}), side: 0, assist: 1 } as Controller;
function live(seed: number) {
  const m = new Match({ ...sampleConfig(), seed, controllers: [human] });
  m.skipIntro();
  for (let t = 0; t < 600 || !m.world.live; t++) { m.step([]); m.drainEvents(); }
  return { m, w: m.world };
}

describe('side line', () => {
  it('gives the ball to the opponents when the carrier walks out with it', () => {
    for (const sz of [-1, 1]) {
      const { m, w } = live(4), a = w.athletes[3], events: MatchEvent[] = [];
      a.x = 0; a.z = sz * 8.5; a.vx = a.vz = 0;
      giveBall(w, a);
      for (let t = 0; t < 120 && w.live; t++) {
        a.dribble = 1; a.steps = 0; a.holdT = 0; // neither steps nor time may stop him first
        m.step([{ ...NO_INPUT, mx: 0, mz: sz, btn: 0 }]);
        events.push(...m.drainEvents());
      }
      expect(events.some((e) => e.type === 'turnover' && e.data === 'out')).toBe(true);
      expect(w.phase).toBe(Phase.ThrowIn);
      expect(w.restart!.side).toBe(1);
      expect(Math.sign(w.restart!.z)).toBe(sz);
    }
  });
});

describe('hold of a human defender', () => {
  it('stops the carrier most of the time', () => {
    let tries = 0, stops = 0;
    for (let seed = 1; seed <= 3; seed++) {
      const { m, w } = live(seed);
      let since = -999, waiting = false;
      for (let t = 0; t < 60 * 120 && !m.result; t++) {
        const s = w.pilots[0].slot, a = s >= 0 ? w.athletes[s] : null, h = holderOf(w);
        let input: PlayerInput = NO_INPUT;
        if (a && w.live && h && h.side === 1) {
          const dx = h.x - a.x, dz = h.z - a.z, d = Math.hypot(dx, dz) || 1;
          if (d < 1.9 && t - since > 60 && h.slot !== 7) { since = t; tries++; waiting = true; }
          input = { ...NO_INPUT, mx: dx / d, mz: dz / d, btn: t - since < 25 ? Btn.Shoot : 0 };
        }
        m.step([input]);
        for (const e of m.drainEvents()) if (e.type === 'foul' && e.side === 0 && waiting && t - since < 60) { stops++; waiting = false; }
      }
    }
    expect(tries).toBeGreaterThan(20);
    expect(stops / tries).toBeGreaterThan(0.45);
    expect(stops / tries).toBeLessThan(0.9); // a quick pass still saves the attacker
  });
});
