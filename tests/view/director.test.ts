import { beforeEach, describe, expect, it } from 'vitest';
import { Act } from '../../src/shared/actions';
import { copyFrame, createFrame } from '../../src/shared/frame';
import { Phase } from '../../src/shared/types';
import type { FrameState, MatchEvent } from '../../src/shared/types';
import { Director, goalValue, neededValue, saveValue } from '../../src/render/view/director';
import { Recorder } from '../../src/render/view/recorder';
import { sampleConfig } from '../fixtures/sample';

const DT = 1 / 60;
const KEMPA = { zone: 'six', act: Act.ShotKempa, xg: 0.35, count: 4, score: [5, 4] };
const PLAIN = { zone: 'six', act: Act.ShotJump, xg: 0.75, count: 1, score: [5, 4] };

/** a small world around the director: places in the frame, a match that waits when it is asked */
class Studio {
  readonly frame = createFrame();
  readonly recorder = new Recorder(12);
  readonly director = new Director(this.recorder, { head: (_, out) => { out.set(0, 1.8, 0); return true; }, place: () => ({ x: 0, y: 0, z: 0 }) });
  readonly config = sampleConfig({ seed: 3, controllers: [] });
  waits = true;
  shown = createFrame();
  cuts = 0;
  replayed = 0;

  constructor() {
    this.frame.players.forEach((p, i) => { p.on = true; p.pid = `p${i}`; p.x = p.side ? 14 : 12; p.z = (i % 7) * 2 - 6; p.yaw = 0; });
    this.frame.teams[0].dir = 1; this.frame.teams[1].dir = -1;
    this.phase(Phase.Play);
    this.director.begin(this.config);
  }

  phase(p: Phase): void { this.frame.phase = p; this.frame.phaseT = 0; }

  /** one image */
  image(events: MatchEvent[] = [], dt = DT) {
    const f = this.frame, runs = !(this.waits && this.director.cinematic) && dt > 0;
    if (runs) { f.tick++; f.phaseT += dt; if (f.phase === Phase.Play) f.clock.seconds += dt; }
    const p = this.director.update(f, runs ? events : [], dt);
    if (p.cut) this.cuts++;
    if (p.replay) this.replayed += dt;
    copyFrame(p.frame, this.shown);
    return p;
  }

  run(seconds: number, each?: () => void): void { for (let t = 0; t < seconds; t += DT) { this.image(); each?.(); } }

  /** shot of the athlete 3 of the left team, then the goal or the save */
  shoot(info: object, type: 'goal' | 'save' = 'goal', speed = 112): void {
    const b = this.frame.ball;
    b.x = 12; b.y = 2.4; b.z = 0; b.state = 'air'; b.vx = 27;
    this.image([{ tick: this.frame.tick, type: 'shot', side: 0, pid: 'p3', value: speed, data: info }]);
    this.run(0.27, () => { b.x += 0.45; });
    if (type === 'goal') this.phase(Phase.Goal);
    this.image([type === 'goal' ? { tick: this.frame.tick, type, side: 0, pid: 'p3', other: 'p7', x: 20, y: 1.6, z: 1, value: speed, data: info } : { tick: this.frame.tick, type, side: 1, pid: 'p7', other: 'p3', x: 19.5, y: 1.2, z: 0.6, value: speed }]);
  }
}

const said = (s: Studio) => s.director.log.map((l) => l.what).join('\n');

describe('television direction', () => {
  let s: Studio;
  beforeEach(() => { s = new Studio(); });

  it('shows a great goal again, makes the match wait, then gives the game back', () => {
    s.run(60);
    s.shoot(KEMPA);
    let first = -1, last = -1, tick = -1;
    for (let i = 0; i < 60 * 18; i++) {
      if (s.director.cinematic) { if (first < 0) { first = i; tick = s.frame.tick; } last = i; }
      s.image();
    }
    expect(first).toBeGreaterThan(60);                                // the goal itself stays on the main camera
    expect(first).toBeLessThan(60 * 5);
    expect((last - first) / 60).toBeGreaterThan(2.5);
    expect((last - first) / 60).toBeLessThan(9.5);
    expect(tick).toBeGreaterThan(0);
    expect(s.director.cinematic).toBe(false);
    expect(s.director.wipe).toBe(null);
    expect(said(s)).toContain('replay of a goal');
  });

  it('plays the action in order, in slow motion, from the shot to the net', () => {
    s.run(60);
    s.shoot(KEMPA);
    const xs: number[] = [];
    let jumps = 0;
    for (let i = 0; i < 60 * 18; i++) { const p = s.image(); if (p.replay) { if (p.jump) jumps++; xs.push(p.frame.ball.x); } }
    expect(jumps).toBeGreaterThanOrEqual(2);                          // at least two angles for such a goal
    expect(Math.min(...xs)).toBeLessThan(12.5);
    expect(Math.max(...xs)).toBeGreaterThan(18.5);
  });

  it('does not repeat an ordinary goal, nor two goals in a row', () => {
    s.run(40);
    s.shoot(PLAIN, 'goal', 88);
    s.run(12);
    expect(s.replayed).toBe(0);
    s.phase(Phase.Play); s.run(50);
    s.shoot(KEMPA); s.run(14);
    const once = s.replayed;
    expect(once).toBeGreaterThan(1);
    s.phase(Phase.Play); s.run(8);
    s.shoot(KEMPA); s.run(14);
    expect(s.replayed).toBe(once);
  });

  it('stops at once when somebody presses a button', () => {
    s.run(60);
    s.shoot(KEMPA);
    while (!s.director.cinematic) s.image();
    s.run(0.5);
    s.director.skip();
    const p = s.image();
    expect(p.replay).toBe(false);
    expect(p.pose).toBe(null);
    expect(p.cut).toBe(true);
    expect(s.director.cinematic).toBe(false);
    s.run(10);
    expect(s.director.cinematic).toBe(false);
  });

  it('no replay when the setting is off or when the session cannot wait', () => {
    for (const k of ['replaysAllowed', 'canPause'] as const) {
      const t = new Studio();
      t.director[k] = false;
      t.run(60); t.shoot(KEMPA);
      for (let i = 0; i < 60 * 12; i++) { t.image(); expect(t.director.cinematic).toBe(false); }
    }
  });

  it('gives up when the match goes on under a replay, and does not try again', () => {
    s.run(60);
    s.waits = false;
    s.shoot(KEMPA);
    s.run(14);
    expect(s.replayed).toBeLessThan(0.15);
    expect(said(s)).toContain('does not wait');
    s.phase(Phase.Play); s.run(100);
    const before = s.replayed;
    s.shoot(KEMPA); s.run(14);
    expect(s.replayed).toBe(before);
  });

  it('the pause menu freezes a replay without ending it', () => {
    s.run(60);
    s.shoot(KEMPA);
    while (!s.director.cinematic) s.image();
    s.run(1);
    const x = s.image().frame.ball.x;
    for (let i = 0; i < 100; i++) expect(s.image([], 0).frame.ball.x).toBeCloseTo(x, 1);
    expect(s.director.cinematic).toBe(true);
  });

  it('the entrance never blocks the match and can be skipped', () => {
    s = new Studio();
    s.phase(Phase.Intro);
    let p = s.image();
    expect(p.pose).not.toBe(null);
    expect(p.dark).toBeGreaterThan(0.9);
    s.run(3, () => expect(s.director.cinematic).toBe(false));
    s.director.skip();
    p = s.image();
    expect(p.pose).toBe(null);
    s.phase(Phase.ThrowOff);
    s.run(2);
    expect(s.image().dark).toBe(0);
  });

  it('no live shot survives the restart of the play', () => {
    s.run(60);
    s.director.replaysAllowed = false;
    s.shoot(KEMPA);
    s.run(1.2);
    expect(s.image().pose).not.toBe(null);
    s.phase(Phase.ThrowOff);
    expect(s.image().pose).toBe(null);
  });

  it('uses a simple fade instead of the wipe for people who are sensitive to motion', () => {
    s.director.calm = true;
    s.run(60);
    s.shoot(KEMPA);
    let fade = 0;
    s.run(8, () => { expect(s.director.wipe).toBe(null); fade = Math.max(fade, s.director.fade); });
    expect(fade).toBe(1);
  });
});

describe('value of an action', () => {
  const o = { left: 900, margin: 5, human: false, lastPeriod: false };
  it('orders the goals like a spectator', () => {
    const plain = goalValue(PLAIN as never, 88, o), hard = goalValue({ ...PLAIN, zone: 'loin', xg: 0.2 } as never, 125, o), kempa = goalValue(KEMPA as never, 95, o);
    const penalty = goalValue({ ...PLAIN, zone: 'sept', act: Act.Shot7m } as never, 95, o), last = goalValue(PLAIN as never, 88, { ...o, left: 5, margin: 1, lastPeriod: true });
    expect(penalty).toBeLessThan(plain);
    expect(plain).toBeLessThan(0.6);
    expect(Math.min(hard, kempa, last)).toBeGreaterThan(1);
  });
  it('a save against a clear chance is worth more', () => {
    expect(saveValue({ xg: 0.8 }, 95, o)).toBeGreaterThan(saveValue({ xg: 0.15 }, 95, o) + 0.4);
  });
  it('needs less after a long time without replay', () => {
    expect(neededValue(10)).toBe(Infinity);
    expect(neededValue(40)).toBeGreaterThan(1);
    expect(neededValue(300)).toBeLessThan(0.7);
  });
});
