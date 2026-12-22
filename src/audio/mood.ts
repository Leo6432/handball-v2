/**
 * What the public feels, from the frames and the events. Pure logic: the sound is made by crowd.ts.
 *
 * All the values go from 0 to 1. `tension` follows the ball (attack near the goal, fast break, last minutes), `joy`, `sorrow` and
 * `anger` are pushed by the events and fade away by themselves. The public belongs to the home team, except on neutral ground.
 */
import { clamp01, invLerp, lerp, smooth } from '../shared/math';
import { Phase } from '../shared/types';
import type { FrameState, MatchEvent, Side } from '../shared/types';
import type { BedName } from './levels';

const smoothstep = (a: number, b: number, v: number) => smooth(invLerp(a, b, v));

/** seconds until a feeling has lost two thirds of its strength */
const FADE = { joy: 5.5, sorrow: 5, anger: 4.5, ovation: 4 };

export interface MoodOptions { neutral: boolean; knockout: boolean; /** seats of the hall */ capacity: number; }

export class Mood {
  tension = 0.1;
  joy = 0;
  sorrow = 0;
  anger = 0;
  /** hands only: respect, thanks, encouragement */
  ovation = 0;
  /** how much the result is at stake: close score, little time left */
  stakes = 0.2;
  /** the hall holds its breath before a seven metre throw */
  hush = 0;
  /** goals of the home team minus goals of the visitors over the last actions, -1..1 */
  momentum = 0;
  /** public that supports `side`: 1 = everybody, 0.5 = neutral */
  private readonly home: number;
  /** level of the hall in dB: a small gymnasium is not a big arena */
  readonly size: number;

  constructor(private readonly o: MoodOptions) {
    this.home = o.neutral ? 0.5 : 1;
    this.size = Math.max(-4, Math.min(1.5, 4.2 * Math.log10(Math.max(500, o.capacity || 4000) / 8000)));
  }

  /** part of the public that is for this side */
  love(side: Side): number { return side === 0 ? this.home : this.o.neutral ? 0.5 : 0.12; }

  private push(key: 'joy' | 'sorrow' | 'anger' | 'ovation', amount: number): void {
    this[key] = Math.min(1, this[key] + amount * (1 - this[key] * 0.5));
  }

  onEvent(e: MatchEvent, f: FrameState): void {
    const side = e.side;
    if (side === undefined) {
      if (e.type === 'end') { this.push('ovation', 1); const w = f.teams[0].score - f.teams[1].score; if (w > 0) this.push('joy', 1); else if (w < 0) this.push('sorrow', 0.8); }
      return;
    }
    const love = this.love(side), hate = this.o.neutral ? 0.5 : 1 - love;
    switch (e.type) {
      case 'goal': {
        const big = 0.62 + 0.38 * this.stakes;
        this.push('joy', love * big);
        this.push('sorrow', hate * 0.55);
        this.push('ovation', love * 0.8);
        this.momentum = Math.max(-1, Math.min(1, this.momentum * 0.72 + (side === 0 ? 0.4 : -0.4)));
        break;
      }
      case 'save': this.push('joy', love * 0.55); this.push('ovation', love * 0.75); this.push('sorrow', hate * 0.3); break;
      case 'steal': case 'block': this.push('joy', love * 0.35); this.push('ovation', love * 0.5); break;
      case 'miss': this.push('sorrow', love * 0.35); this.push('joy', hate * 0.18); break;
      case 'turnover': this.push('joy', hate * 0.22); this.push('ovation', hate * 0.35); if (e.data !== 'pass' && e.data !== 'out') this.push('anger', love * 0.35); break;
      case 'foul': if ((e.value ?? 0) > 0.55) this.push('anger', hate * 0.3); break;
      case 'yellow': this.push('anger', love * 0.4); break;
      case 'twoMin': this.push('anger', love * 0.85); this.push('joy', hate * 0.3); break;
      case 'red': this.push('anger', love); this.push('joy', hate * 0.4); break;
      case 'sevenMetre': this.push('anger', hate * 0.55); this.push('joy', love * 0.35); break;
      case 'timeout': this.push('ovation', 0.45); break;
      case 'passiveOn': this.push('anger', love * 0.25); break;
      default:
    }
  }

  update(f: FrameState, dt: number): void {
    for (const key of ['joy', 'sorrow', 'anger', 'ovation'] as const) this[key] *= Math.exp(-dt / FADE[key]);
    this.momentum *= Math.exp(-dt / 60);
    this.stakes = stakesOf(f, this.o.knockout);
    const target = this.tensionOf(f);
    // the noise climbs quickly and falls slowly
    this.tension += (target - this.tension) * (1 - Math.exp(-dt / (target > this.tension ? 0.55 : 2.4)));
    const quiet = f.phase === Phase.SevenMetre && f.possession >= 0 ? this.love(f.possession as Side) * smoothstep(0.4, 1.6, f.phaseT) : 0;
    this.hush += (quiet - this.hush) * (1 - Math.exp(-dt / 0.5));
  }

  private tensionOf(f: FrameState): number {
    const base = 0.08 + 0.3 * this.stakes;
    const side = f.possession;
    if (f.phase === Phase.SevenMetre) return base + 0.25;
    if (f.phase !== Phase.Play || side < 0) return base * 0.7;
    const love = this.love(side as Side), dir = f.teams[side as Side].dir;
    const ball = 20 - f.ball.x * dir; // metres from the goal under attack
    const near = 1 - smoothstep(8, 19, ball);
    let t = base + near * lerp(0.12, 0.3, love);
    // fast break: the ball runs towards the goal and few defenders are still in front of it
    if (ball < 30 && f.ball.vx * dir > 3.5) {
      let back = 0;
      for (const p of f.players) if (p.on && p.side !== side && p.pos !== 'GK' && 20 - p.x * dir < ball) back++;
      if (back <= 2) t += lerp(0.16, 0.42, love) * (1 - back * 0.25);
    }
    if (f.passive > 0) t += 0.1;
    if (f.ball.shot) t += 0.12;
    return clamp01(t);
  }

  /** level of each layer in dB under its full loudness (-60 = silent) */
  beds(): Record<BedName, number> {
    const db = (v: number, floor = 0.012) => (v < floor ? -60 : 20 * Math.log10(v));
    const s = this.size, t = this.tension, hush = 1 - 0.75 * this.hush;
    return {
      murmur: s + lerp(-2.5, 2.5, t) - 3.5 * this.joy + 20 * Math.log10(hush),
      buzz: s + db(smoothstep(0.06, 0.95, t + 0.25 * this.anger) * hush),
      cheer: s + db(clamp01(this.joy ** 1.25 * 1.05 + 0.10 * smoothstep(0.55, 1, t))),
      claps: s + db(clamp01(Math.max(this.ovation, this.joy * 0.8) ** 1.3)),
      protest: s + db(clamp01(this.anger ** 1.3)),
    };
  }
}

/** 0 = decided or just started, 1 = everything is decided now */
export function stakesOf(f: FrameState, knockout: boolean): number {
  const diff = Math.abs(f.teams[0].score - f.teams[1].score);
  const half = f.clock.period >= 3 ? 1 : clamp01((f.clock.period - 1 + f.clock.seconds / 1800) / 2);
  const close = Math.exp(-((diff / lerp(5, 2.6, half)) ** 2));
  return clamp01(close * (0.22 + 0.78 * half ** 3) + (knockout ? 0.08 * close : 0));
}
