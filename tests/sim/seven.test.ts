import { describe, expect, it } from 'vitest';
import { goalDistance } from '../../src/shared/court';
import { Btn, Phase } from '../../src/shared/types';
import type { Controller, PlayerInput } from '../../src/shared/types';
import { award } from '../../src/sim/flow';
import { Match } from '../../src/sim/match';
import { plays } from '../../src/sim/world';
import { sampleConfig } from '../fixtures/sample';

const human = { ...(sampleConfig().controllers[0] ?? {}), side: 0, assist: 1 } as Controller;

/** a match with a seven metre throw for the first team after some seconds of play */
function start(seed: number, controllers: Controller[]) {
  const m = new Match({ ...sampleConfig(), seed, controllers });
  m.skipIntro();
  const w = m.world;
  for (let t = 0; t < 60 * (12 + seed * 3) || !w.live; t++) { m.step([]); m.drainEvents(); }
  award(w, 'sevenMetre', 0, w.teams[0].dir * 12.75, 0);
  return { m, w };
}

describe('seven metre throw in a match', () => {
  it('leaves nobody between the thrower and the goalkeeper', () => {
    for (let seed = 1; seed <= 14; seed++) {
      const { m, w } = start(seed, []), dir = w.teams[0].dir;
      let wait = 0;
      for (; !w.restart?.ready && wait < 60 * 20; wait++) { m.step([]); m.drainEvents(); }
      expect(wait / 60, `seed ${seed}: waiting time`).toBeLessThan(12);
      while (w.phase === Phase.SevenMetre) {
        for (const a of w.athletes) {
          if (!plays(a) || a.slot === w.restart!.taker || a.slot === 7) continue;
          expect(goalDistance(a.x, a.z, dir), `seed ${seed}, slot ${a.slot}`).toBeGreaterThan(8.8);
        }
        m.step([]); m.drainEvents();
      }
    }
  });

  it('keeps the feet of a human thrower on the ground', () => {
    for (let seed = 1; seed <= 6; seed++) {
      const { m, w } = start(seed, [human]);
      const input = (btn: number): PlayerInput => ({ mx: 1, mz: seed % 2 ? 1 : -1, aimSide: 0.8, aimHigh: -0.5, btn });
      for (let t = 0; !w.restart?.ready && t < 60 * 20; t++) { m.step([input(0)]); m.drainEvents(); }
      const a = w.athletes[w.restart!.taker], x = a.x, z = a.z;
      expect(a.human).toBe(0);
      let far = 0, shot = false;
      for (let t = 0; t < 60 * 4 && w.phase === Phase.SevenMetre; t++) {
        m.step([input(t < 60 ? Btn.Sprint | (t % 20 === 5 ? Btn.Jump | Btn.Pass : 0) : t < 90 ? Btn.Shoot : 0)]);
        shot ||= m.drainEvents().some((e) => e.type === 'shot');
        far = Math.max(far, Math.hypot(a.x - x, a.z - z));
      }
      expect(far, `seed ${seed}: metres moved`).toBeLessThan(0.35);
      expect(shot, `seed ${seed}: throw`).toBe(true);
    }
  });
});
