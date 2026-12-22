/**
 * Clock of the pictures of a guest. Pictures are drawn a little late, so that the next one is always there to draw what
 * lies between two of them. How late follows the network: just enough for the late arrivals of the last seconds.
 */
import { clamp } from '../shared/math';

/** one tick in ms */
export const TICK_MS = 1000 / 60;
/** arrivals of the last seconds that count */
const MEMORY = 3000;
/** share of the arrivals that the delay must cover */
const COVER = 0.97;
/** least and most delay behind the fastest possible picture, ms */
const LEAST = 40, MOST = 400;
/** longest time drawn without any new picture, ticks */
export const MAX_AHEAD = 12;
/** the clock never runs more than this faster or slower than real time: nobody sees it */
const BEND = 0.1;
/** beyond this error, ticks, it jumps */
const JUMP = 30;

export class Playout {
  /** tick drawn at this moment, with its fraction */
  position = 0;
  /** newest tick received; -1 = none */
  newest = -1;
  /** true when the last call of advance() jumped over more than half a second */
  jumped = false;
  private arrivals: { at: number; offset: number; age: number }[] = [];
  private started = false;
  /** the match itself does not advance (waiting for somebody): nothing to guess */
  private still = true;

  /** `interval` = usual time between two pictures, ms */
  constructor(private readonly interval: number) {}

  /** a picture arrived; false when it is older than what is already here */
  add(tick: number, now: number): boolean {
    if (tick < this.newest) return false;
    if (tick === this.newest) { this.still = true; this.arrivals = []; return true; }
    const offset = now - tick * TICK_MS;
    // age of the previous picture just before this one came: the delay that was needed to keep moving
    const age = this.still ? offset + this.interval * 1.5 : now - this.newest * TICK_MS;
    this.still = false;
    this.arrivals.push({ at: now, offset, age });
    while (this.arrivals.length > 1 && this.arrivals[0].at < now - MEMORY) this.arrivals.shift();
    this.newest = tick;
    if (!this.started) { this.started = true; this.position = Math.max(0, tick - (this.interval * 1.5) / TICK_MS); }
    return true;
  }

  /** delay between the arrival of the fastest pictures and their drawing, ms */
  get delay(): number {
    if (!this.arrivals.length) return LEAST;
    let base = Infinity;
    for (const a of this.arrivals) base = Math.min(base, a.offset);
    const ages = this.arrivals.map((a) => a.age).sort((a, b) => a - b);
    return clamp(ages[Math.min(ages.length - 1, Math.floor(ages.length * COVER))] - base + 6, LEAST, MOST);
  }

  /** variation of the time of arrival, ms: for the quality shown to the player */
  get jitter(): number { return Math.max(0, this.delay - this.interval - 6); }

  /** moves the clock by dt seconds */
  advance(dt: number, now: number): void {
    this.jumped = false;
    if (!this.started) return;
    if (this.still) { this.position = Math.min(this.newest, this.position + dt * 60); return; }
    let base = Infinity;
    for (const a of this.arrivals) base = Math.min(base, a.offset);
    const goal = Math.min((now - base - this.delay) / TICK_MS, this.newest + MAX_AHEAD);
    const next = this.position + dt * 60, error = goal - next;
    if (Math.abs(error) > JUMP) { this.position = Math.max(0, goal); this.jumped = true; return; }
    this.position = Math.min(this.newest + MAX_AHEAD, next + clamp(error / 20, -BEND, BEND) * dt * 60);
  }
}
