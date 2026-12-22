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

describe('hidden toy cannon', () => {
  it('does nothing before the hidden button', () => {
    const { m } = live(3);
    expect(m.fireCannon(0)).toBe(false);
    expect(m.frame.cannons).toEqual([]);
  });

  it('throws the ball at the goal, very fast, and mostly scores', () => {
    let goals = 0;
    for (let seed = 1; seed <= 8; seed++) {
      const { m, w } = live(seed), a = w.athletes[3];
      a.x = w.teams[0].dir * 10; a.z = 0; a.vx = a.vz = 0;
      giveBall(w, a);
      m.step([NO_INPUT]);
      expect(m.toggleCannon(0)).toBe(true);
      expect(m.fireCannon(0)).toBe(true);
      expect(m.fireCannon(0)).toBe(false); // it has to load again
      const events: MatchEvent[] = [];
      for (let t = 0; t < 90; t++) { m.step([NO_INPUT]); events.push(...m.drainEvents()); }
      expect(events.find((e) => e.type === 'shot')!.value).toBeGreaterThan(150);
      if (events.some((e) => e.type === 'goal' && e.side === 0)) goals++;
    }
    expect(goals).toBeGreaterThanOrEqual(5);
  });

  it('throws with the button of the shot, and gives the button back when it is put away', () => {
    for (const out of [true, false]) {
      const { m, w } = live(4), a = w.athletes[3], events: MatchEvent[] = [];
      a.x = w.teams[0].dir * 10; a.z = 0; a.vx = a.vz = 0;
      giveBall(w, a);
      m.step([NO_INPUT]);
      m.toggleCannon(0);
      if (!out) m.toggleCannon(0);
      for (let t = 0; t < 70; t++) { m.step([{ ...NO_INPUT, btn: t < 20 ? Btn.Shoot : 0 }]); events.push(...m.drainEvents()); }
      const speed = events.find((e) => e.type === 'shot')?.value ?? 0;
      if (out) expect(speed).toBeGreaterThan(150); else expect(speed).toBeLessThan(150);
    }
  });

  it('also throws in a series of seven metre throws', () => {
    const m = new Match({ ...sampleConfig(), seed: 5, mode: 'shootout', controllers: [human] }), events: MatchEvent[] = [];
    m.skipIntro();
    m.toggleCannon(0);
    for (let t = 0; t < 60 * 40 && !events.some((e) => e.type === 'shot' && e.side === 0); t++) { m.step([{ ...NO_INPUT, btn: t % 40 < 5 ? Btn.Shoot : 0 }]); events.push(...m.drainEvents()); }
    expect(events.find((e) => e.type === 'shot' && e.side === 0)!.value).toBeGreaterThan(150);
  });

  it('knocks over the opponent who has the ball; he drops it, gets up and the match goes on', () => {
    let falls = 0;
    for (let seed = 1; seed <= 8; seed++) {
      const { m, w } = live(seed), h = w.athletes[10], score = [w.teams[0].score, w.teams[1].score];
      giveBall(w, h);
      m.toggleCannon(0);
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
      expect(w.teams[0].score + w.teams[1].score).toBeGreaterThanOrEqual(score[0] + score[1]);
    }
    expect(falls).toBeGreaterThanOrEqual(6);
  });
});
