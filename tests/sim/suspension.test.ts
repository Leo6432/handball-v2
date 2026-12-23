import { describe, expect, it } from 'vitest';
import { RULES } from '../../src/shared/constants';
import { Btn, Phase } from '../../src/shared/types';
import type { Controller } from '../../src/shared/types';
import { Match } from '../../src/sim/match';
import { sampleConfig } from '../fixtures/sample';

const human = { ...(sampleConfig().controllers[0] ?? {}), side: 0, assist: 1 } as Controller;

describe('two minutes', () => {
  it('the play waits until the punished player has left, his time starts with the restart, and the human leaves with him', () => {
    let seen = 0, mine = 0;
    for (let seed = 1; seed <= 6; seed++) {
      const m = new Match(sampleConfig({ seed, controllers: [human] })), w = m.world;
      m.skipIntro();
      let out = -1, own = false;
      for (let t = 0; t < 60 * 420 && !m.result; t++) {
        const p = m.frame.players[m.frame.controlled[0]], b = m.frame.ball, dx = p ? b.x - p.x : 0, dz = p ? b.z - p.z : 0, l = Math.hypot(dx, dz) || 1;
        const before = w.pilots[0].slot;
        m.step([{ mx: dx / l, mz: dz / l, aimSide: 0, aimHigh: 0, btn: t % 40 < 25 ? Btn.Shoot : 0 }]);
        for (const e of m.drainEvents()) if (e.type === 'twoMin') {
          const a = w.athletes.find((q) => q.out && q.member.pid === e.pid);
          if (a) { out = a.slot; own = before === out; seen++; if (own) mine++; }
        }
        if (out < 0) continue;
        const a = w.athletes[out], s = w.teams[a.side].suspensions.find((q) => q.slot === out);
        if (!a.on) { out = -1; if (own) expect(w.live).toBe(false); continue; }
        expect(s!.left).toBe(RULES.suspension);
        if (w.phaseT < 9 && w.phase !== Phase.Goal) expect(w.live).toBe(false);
        if (own && t % 10 === 0) expect(w.pilots[0].slot).toBe(out);
      }
    }
    expect(seen).toBeGreaterThan(5);
    expect(mine).toBeGreaterThan(1);
  }, 60000);
});
