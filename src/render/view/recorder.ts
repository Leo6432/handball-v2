/**
 * Memory of the last seconds of the match, for the replays: a ring of copied frames with their events. Nothing is allocated for the
 * players and the ball while the match runs.
 */
import { TICK_RATE } from '../../shared/constants';
import { copyFrame, createFrame, lerpFrame } from '../../shared/frame';
import type { FrameState, MatchEvent } from '../../shared/types';

/** no need for more images than the engine computes, even on a 144 Hz screen */
const MIN_STEP = 1 / 75;

interface Entry { time: number; frame: FrameState; events: MatchEvent[]; }

export interface TimedEvent { time: number; event: MatchEvent; }

export class Recorder {
  private readonly ring: Entry[] = [];
  /** index of the oldest entry and number of entries */
  private first = 0;
  private count = 0;
  private clock = 0;
  private lastPhase = -1;
  private lastPhaseT = 0;
  private lastTick = -1;
  /** events of images that were not stored: attached to the next one */
  private waiting: MatchEvent[] = [];

  constructor(readonly seconds = 12, rate = 60) {
    const size = Math.ceil(seconds * rate) + 2;
    for (let i = 0; i < size; i++) this.ring.push({ time: 0, frame: createFrame(), events: [] });
  }

  get empty(): boolean { return this.count === 0; }
  /** time of the oldest and of the newest image, in seconds of game */
  get start(): number { return this.count ? this.at(0).time : 0; }
  get end(): number { return this.count ? this.at(this.count - 1).time : 0; }
  /** time of the current instant, also when the last image was not stored */
  get now(): number { return this.clock; }

  private at(i: number): Entry { return this.ring[(this.first + i) % this.ring.length]; }

  clear(): void {
    this.first = 0; this.count = 0; this.waiting.length = 0; this.lastTick = -1; this.lastPhase = -1;
  }

  /** stores the frame of this image. `dt` is only used where the frame itself has no continuous time (change of phase) */
  push(frame: FrameState, events: readonly MatchEvent[], dt: number): void {
    if (this.lastTick >= 0 && frame.tick < this.lastTick) this.clear();        // another match
    const same = frame.phase === this.lastPhase && frame.phaseT >= this.lastPhaseT;
    const step = this.lastTick < 0 ? 0 : same ? Math.min(0.5, frame.phaseT - this.lastPhaseT) : Math.min(0.1, dt);
    this.clock += step;
    this.lastPhase = frame.phase; this.lastPhaseT = frame.phaseT; this.lastTick = frame.tick;
    for (const e of events) this.waiting.push(e);
    if (this.count && (this.clock - this.end < MIN_STEP)) return;
    let entry: Entry;
    if (this.count < this.ring.length) entry = this.at(this.count++);
    else { entry = this.ring[this.first]; this.first = (this.first + 1) % this.ring.length; }
    entry.time = this.clock;
    copyFrame(frame, entry.frame);
    // two images may show the same tick (fast screen): a tick with decimals keeps them apart for lerpFrame
    entry.frame.tick = this.clock * TICK_RATE;
    entry.events.length = 0;
    for (const e of this.waiting) entry.events.push(e);
    this.waiting.length = 0;
  }

  /** index of the last entry at or before `time` */
  private find(time: number): number {
    let lo = 0, hi = this.count - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.at(mid).time <= time) lo = mid; else hi = mid - 1;
    }
    return lo;
  }

  /** picture of the past at `time`, interpolated: slow motion stays smooth */
  sample(time: number, out: FrameState): FrameState {
    if (!this.count) return out;
    const i = this.find(time);
    const a = this.at(i);
    if (i + 1 >= this.count || time <= a.time) return copyFrame(a.frame, out);
    const b = this.at(i + 1);
    const t = (time - a.time) / Math.max(1e-6, b.time - a.time);
    lerpFrame(a.frame, b.frame, t, out);
    curveBall(a.frame, b.frame, t, b.time - a.time, out);
    return out;
  }

  /** events with from < time <= to, oldest first */
  events(from: number, to: number, visit: (e: MatchEvent, time: number) => void): void {
    for (let i = 0; i < this.count; i++) {
      const entry = this.at(i);
      if (entry.time <= from) continue;
      if (entry.time > to) break;
      for (const e of entry.events) visit(e, entry.time);
    }
  }

  /** last event that satisfies the test, with its time */
  lastEvent(test: (e: MatchEvent) => boolean): TimedEvent | null {
    for (let i = this.count - 1; i >= 0; i--) {
      const entry = this.at(i);
      for (let k = entry.events.length - 1; k >= 0; k--) if (test(entry.events[k])) return { time: entry.time, event: entry.events[k] };
    }
    return null;
  }

  /** raw stored frames between two times, without interpolation (analysis of an action) */
  frames(from: number, to: number, visit: (f: FrameState, time: number) => void): void {
    for (let i = this.find(from); i < this.count; i++) {
      const entry = this.at(i);
      if (entry.time > to) break;
      if (entry.time >= from) visit(entry.frame, entry.time);
    }
  }
}

/** in slow motion a straight line between two images is visible on a fast ball: uses the speeds as tangents, except across a bounce */
function curveBall(a: FrameState, b: FrameState, t: number, dt: number, out: FrameState): void {
  const p = a.ball, q = b.ball;
  if (p.state !== 'air' || q.state !== 'air') return;
  const dot = p.vx * q.vx + p.vy * q.vy + p.vz * q.vz;
  const na = Math.hypot(p.vx, p.vy, p.vz), nb = Math.hypot(q.vx, q.vy, q.vz);
  if (na < 1 || nb < 1 || dot < 0.985 * na * nb || Math.abs(na - nb) > 0.15 * na) return;
  if (Math.hypot(q.x - p.x, q.y - p.y, q.z - p.z) > 1.6 * na * dt + 0.05) return;
  const t2 = t * t, t3 = t2 * t;
  const h00 = 2 * t3 - 3 * t2 + 1, h10 = (t3 - 2 * t2 + t) * dt, h01 = -2 * t3 + 3 * t2, h11 = (t3 - t2) * dt;
  out.ball.x = h00 * p.x + h10 * p.vx + h01 * q.x + h11 * q.vx;
  out.ball.y = h00 * p.y + h10 * p.vy + h01 * q.y + h11 * q.vy;
  out.ball.z = h00 * p.z + h10 * p.vz + h01 * q.z + h11 * q.vz;
}
