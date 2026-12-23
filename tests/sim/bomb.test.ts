import { describe, expect, it } from 'vitest';
import { isDown } from '../../src/shared/actions';
import { BOMB } from '../../src/shared/constants';
import { NO_INPUT, Phase } from '../../src/shared/types';
import type { Controller, MatchEvent } from '../../src/shared/types';
import { Match } from '../../src/sim/match';
import { sampleConfig } from '../fixtures/sample';

const human = { ...(sampleConfig().controllers[0] ?? {}), side: 0, assist: 1 } as Controller;
const TICKS = Math.ceil(BOMB.fall * 60) + 1;

describe('hidden bomb', () => {
  it('knocks everybody over, gives one point to the person who asked, and the match goes on with the throw-off of the others', () => {
    for (let seed = 1; seed <= 10; seed++) {
      const m = new Match({ ...sampleConfig(), seed, controllers: [human] }), w = m.world, events: MatchEvent[] = [];
      m.skipIntro();
      for (let t = 0; t < 400 + seed * 97 || w.phase === Phase.Goal; t++) { m.step([NO_INPUT]); m.drainEvents(); }
      const score = [w.teams[0].score, w.teams[1].score];
      expect(m.dropBomb(0)).toBe(true);
      expect(m.dropBomb(0)).toBe(false); // one at a time
      let down = 0;
      for (let t = 0; t < TICKS; t++) { m.step([NO_INPUT]); events.push(...m.drainEvents()); }
      down = w.athletes.filter((a) => a.on && isDown(a.act)).length;
      expect(down).toBeGreaterThan(5);
      const real = events.filter((e) => e.type === 'goal' && !(e.data as { bomb?: boolean }).bomb);
      expect(w.teams[0].score + w.teams[1].score).toBe(score[0] + score[1] + 1 + real.length);
      expect(events.filter((e) => e.type === 'goal' && e.side === 0 && (e.data as { bomb?: boolean }).bomb)).toHaveLength(1);
      expect(w.phase).toBe(Phase.Goal);
      expect(w.restart!.side).toBe(1);
      const s = m.stats.teams[0];
      expect(s.goals).toBeLessThanOrEqual(s.shots);
      let played = false;
      for (let t = 0; t < 60 * 25 && !played; t++) { m.step([NO_INPUT]); m.drainEvents(); played = w.live; }
      expect(played).toBe(true);
      expect(m.frame.players.every((p) => Math.abs(p.x) < 26 && Math.abs(p.z) < 16)).toBe(true);
    }
  });

  it('still counts when the time runs out while it falls', () => {
    const m = new Match({ ...sampleConfig(), seed: 3, controllers: [human] }), w = m.world;
    m.skipIntro();
    for (let t = 0; t < 700 || w.phase !== Phase.Play; t++) { m.step([NO_INPUT]); m.drainEvents(); }
    const mine = w.teams[0].score;
    w.clock.seconds = w.clock.length - 1;
    expect(m.dropBomb(0)).toBe(true);
    for (let t = 0; t < TICKS + 3; t++) m.step([NO_INPUT]);
    expect(w.teams[0].score).toBe(mine + 1);
    expect(w.phase).toBe(Phase.HalfTime);
    expect(m.dropBomb(0)).toBe(false);
  });

  it('does not fall in the training', () => {
    const m = new Match({ ...sampleConfig(), seed: 3, mode: 'trainingShoot', controllers: [human] });
    for (let t = 0; t < 200; t++) m.step([NO_INPUT]);
    expect(m.dropBomb(0)).toBe(false);
  });
});
