import { describe, expect, it } from 'vitest';
import { Phase } from '../../src/shared/types';
import type { MatchConfig, MatchEvent } from '../../src/shared/types';
import { Match } from '../../src/sim/match';
import { sampleConfig } from '../fixtures/sample';

const TICKS = 60 * 60 * 6;

function run(config: MatchConfig, until: (m: Match) => boolean, ticks = TICKS) {
  const m = new Match(config), events: MatchEvent[] = [];
  m.skipIntro();
  let t = 0;
  for (; t < ticks && !until(m); t++) { m.step([]); events.push(...m.drainEvents()); }
  return { m, events, t };
}
const config = (seed: number, patch: Partial<MatchConfig>): MatchConfig => ({ ...sampleConfig(), seed, controllers: [], ...patch });

describe('seven metre throws', () => {
  it('always ends with a winner, after a fair number of throws', () => {
    let goals = 0, throws = 0;
    for (let seed = 1; seed <= 25; seed++) {
      const { m, events } = run(config(seed, { mode: 'shootout', knockout: true }), (x) => x.result !== null);
      const r = m.result!;
      expect(r, `seed ${seed}`).not.toBeNull();
      expect(r.winner).not.toBe(-1);
      expect(r.score[0]).not.toBe(r.score[1]);
      const by = [0, 1].map((s) => events.filter((e) => e.type === 'shot' && e.side === s).length);
      expect(Math.abs(by[0] - by[1])).toBeLessThanOrEqual(1);
      expect(events.filter((e) => e.type === 'goal').length).toBe(r.score[0] + r.score[1]);
      expect(events.some((e) => e.type === 'throwOff')).toBe(false);
      goals += r.score[0] + r.score[1]; throws += by[0] + by[1];
    }
    // about three out of four in reality
    console.log('conversion', (goals / throws).toFixed(2), 'throws per series', throws / 25);
    expect(goals / throws).toBeGreaterThan(0.55);
    expect(goals / throws).toBeLessThan(0.9);
  }, 20000);

  it('settles a match that is level after extra time, without changing its score', () => {
    const m = new Match(config(3, { mode: 'match', knockout: true }));
    m.skipIntro();
    const w = m.world;
    w.clock.period = 4; w.clock.length = 300; w.clock.seconds = 299.9;
    w.teams[0].score = w.teams[1].score = 27;
    for (let t = 0; t < TICKS && !m.result; t++) { m.step([]); if (m.frame.phase === Phase.Play && !w.series) { w.clock.seconds = 300; w.teams[0].score = w.teams[1].score = 27; } m.drainEvents(); }
    expect(m.result?.score).toEqual([27, 27]);
    expect(m.result?.shootout?.[0]).not.toBe(m.result?.shootout?.[1]);
    expect(m.result?.winner).toBe(m.result!.shootout![0] > m.result!.shootout![1] ? 0 : 1);
  });
});

describe('practice', () => {
  const me = { id: 0, side: 0 as const, name: 'Moi', locked: null, assist: 1 as const, manualKeeper: true };
  for (const mode of ['trainingShoot', 'trainingKeeper'] as const) {
    it(`${mode}: one throw after the other, the right player is driven`, () => {
      const { m, events } = run(config(5, { mode, controllers: [me] }), () => false, 60 * 90);
      expect(m.result).toBeNull();
      const shots = events.filter((e) => e.type === 'shot');
      console.log(mode, 'shots in 90 s', shots.length, 'goals', events.filter((e) => e.type === 'goal').length);
      if (mode === 'trainingKeeper') {
        expect(shots.length).toBeGreaterThan(8);
        expect(shots.every((e) => e.side === 1)).toBe(true);
        expect(m.frame.controlled[0]).toBe(0);
      } else expect(m.frame.controlled[0]).toBeGreaterThan(0);
      expect(m.frame.players.filter((p) => p.on).length).toBe(2);
    });
  }
});
