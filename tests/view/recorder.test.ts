import { describe, expect, it } from 'vitest';
import { createFrame } from '../../src/shared/frame';
import { Phase } from '../../src/shared/types';
import type { MatchEvent } from '../../src/shared/types';
import { Recorder } from '../../src/render/view/recorder';

/** a ball thrown from x = 0 at 30 m/s, one image every 1/60 s */
function film(seconds: number, memory = 12) {
  const r = new Recorder(memory), f = createFrame();
  f.phase = Phase.Play;
  const start = r.now;
  for (let i = 0; i <= seconds * 60; i++) {
    const t = i / 60;
    f.tick = i; f.phaseT = t; f.ball.state = 'air';
    f.ball.x = 30 * (t % 1); f.ball.vx = 30; f.ball.y = 1 + 3 * t - 4.9 * t * t; f.ball.vy = 3 - 9.8 * t;
    const events: MatchEvent[] = i % 60 === 30 ? [{ tick: i, type: 'shot', value: i }] : [];
    r.push(f, events, i ? 1 / 60 : 0);
  }
  return { r, start };
}

describe('memory of the replays', () => {
  it('gives any instant, also between two images, on the real curve of the ball', () => {
    const { r } = film(0.5), out = createFrame();
    for (const t of [0.1, 0.1234, 0.2512, 0.4071]) {
      r.sample(r.start + t, out);
      expect(out.ball.x).toBeCloseTo(30 * t, 2);
      expect(out.ball.y).toBeCloseTo(1 + 3 * t - 4.9 * t * t, 3);
    }
  });

  it('keeps only the last seconds and never stops at the end of its ring', () => {
    const { r } = film(20, 4);
    expect(r.end - r.start).toBeGreaterThan(3.9);
    expect(r.end - r.start).toBeLessThan(4.2);
    expect(r.end).toBeCloseTo(r.now, 5);
  });

  it('gives each event once, at its time', () => {
    const { r } = film(3);
    const seen: number[] = [];
    for (let t = r.start; t < r.end; t += 0.037) r.events(t, Math.min(r.end, t + 0.037), (e) => seen.push(e.value!));
    expect(seen).toEqual([30, 90, 150]);
    expect(r.lastEvent((e) => e.type === 'shot')?.event.value).toBe(150);
  });

  it('starts again when another match begins', () => {
    const { r } = film(2), f = createFrame();
    f.tick = 0;
    r.push(f, [], 1 / 60);
    expect(r.end - r.start).toBeLessThan(0.05);
  });
});
