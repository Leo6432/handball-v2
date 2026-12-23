import { describe, expect, it } from 'vitest';
import { Phase } from '../../src/shared/types';
import type { Controller, MatchEvent } from '../../src/shared/types';
import { Match } from '../../src/sim/match';
import { sampleConfig } from '../fixtures/sample';

const human = { ...(sampleConfig().controllers[0] ?? {}), id: 0, side: 0, assist: 1 } as Controller;

describe('paid referee', () => {
  it('gives a seven metre throw to the one who paid, sends an opponent off, and the match goes on', () => {
    for (let seed = 1; seed <= 6; seed++) {
      const m = new Match({ ...sampleConfig(), seed, controllers: [human] }), w = m.world, events: MatchEvent[] = [];
      m.skipIntro();
      for (let t = 0; t < 700 + seed * 90 || !w.live; t++) { m.step([]); m.drainEvents(); }
      expect(m.payReferee(0)).toBe(true);
      expect(m.payReferee(0)).toBe(false); // one at a time
      expect(w.restart).toMatchObject({ kind: 'sevenMetre', side: 0 });
      for (let t = 0; t < 60 * 45; t++) { m.step([]); events.push(...m.drainEvents()); }
      expect(events.filter((e) => e.type === 'bribe')).toMatchObject([{ side: 0, value: 0 }]);
      expect(events.find((e) => e.type === 'twoMin')).toMatchObject({ side: 1 });
      expect(events.find((e) => e.type === 'shot')).toMatchObject({ side: 0 });
      expect(events.find((e) => e.type === 'back')).toMatchObject({ side: 1 });
      expect(events.at(-1)!.type).not.toBe('end');
      expect(new Set(events.filter((e) => e.type === 'phase')).size).toBeGreaterThan(2);
    }
  });

  it('keeps enough opponents on the court and refuses outside of the play', () => {
    const m = new Match({ ...sampleConfig(), seed: 3, controllers: [human] }), w = m.world;
    expect(m.payReferee(0)).toBe(false);
    m.skipIntro();
    let paid = 0;
    for (let t = 0; t < 60 * 100; t++) { m.step([]); if (t % 60 === 0 && w.phase !== Phase.Intro && m.payReferee(0)) paid++; expect(w.athletes.filter((a) => a.side === 1 && a.on).length).toBeGreaterThanOrEqual(4); }
    expect(paid).toBeGreaterThan(3);
  });
});
