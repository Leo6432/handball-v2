/** Sounds of the game itself: ball, bodies, shoes, whistles. Placed in the stereo picture and in depth according to the camera. */
import { Act } from '../shared/actions';
import { BOMB } from '../shared/constants';
import { clamp, clamp01, lerp } from '../shared/math';
import type { CameraMode } from '../shared/contracts';
import type { Rng } from '../shared/rng';
import type { FrameState, MatchEvent, PlayerFrame } from '../shared/types';
import type { Mixer } from './mixer';
import type { Player } from './player';

/** an event older than this (ticks) has no sound any more: online, events may arrive late and in groups */
const STALE = 36;
/** shortest time between two sounds of a family */
const MIN_GAP: Record<string, number> = { squeak: 0.09, step: 0.07, land: 0.05, contact: 0.12, bounce: 0.05, catch: 0.05, throw: 0.05, bench: 1.2, whistle: 0.25, post: 0.1 };

export interface Ear { x: number; z: number; /** unit vector to the right of the screen */ rx: number; rz: number; /** metres before a sound starts to fade */ near: number; }

/** place of the camera when the view does not give it: it follows the ball from the +Z stand, or a player */
export function guessEar(mode: CameraMode, f: FrameState, out: Ear): Ear {
  const b = f.ball;
  if (mode === 'behind' || mode === 'player') {
    const dir = f.possession === -1 ? 1 : f.teams[f.possession].dir;
    out.x = b.x - dir * 9; out.z = b.z; out.rx = 0; out.rz = dir; out.near = 7;
  } else {
    out.x = clamp(b.x * 0.8, -14, 14); out.z = mode === 'tvClose' ? 13 : 17; out.rx = 1; out.rz = 0; out.near = mode === 'tvClose' ? 10 : 14;
  }
  return out;
}

export class CourtSounds {
  readonly ear: Ear = { x: 0, z: 17, rx: 1, rz: 0, near: 14 };
  private readonly before = new Float64Array(16);
  private readonly lastAt = new Map<string, number>();

  constructor(private readonly ctx: BaseAudioContext, private readonly mixer: Mixer, private readonly player: Player, private readonly rng: Rng) {}

  private play(name: string, x: number, z: number, o: { gain?: number; rate?: number; spread?: number; wet?: number; delay?: number; variant?: number; seconds?: number; family?: string } = {}): void {
    const now = this.ctx.currentTime, family = o.family ?? name;
    const gap = MIN_GAP[family];
    if (gap !== undefined) {
      if (now - (this.lastAt.get(family) ?? -9) < gap) return;
      this.lastAt.set(family, now);
    }
    const { ear, rng } = this;
    const dx = x - ear.x, dz = z - ear.z, d = Math.hypot(dx, dz);
    const across = dx * ear.rx + dz * ear.rz;
    // microphones along the court help the far side: the level falls less than in free air
    const far = Math.max(0, d - ear.near);
    const spread = o.spread ?? 0.05;
    this.player.play(name, {
      to: this.mixer.court,
      send: { to: this.mixer.send, amount: (o.wet ?? 0.5) * (0.8 + far * 0.03) },
      gain: (o.gain ?? 0) - Math.min(9, far * 0.42) + rng.gauss() * 0.9,
      rate: (o.rate ?? 1) * (1 + spread * (rng.next() * 2 - 1)),
      pan: clamp(across / 17, -0.85, 0.85),
      cut: lerp(15000, 6500, clamp01(far / 22)),
      at: now + (o.delay ?? 0), variant: o.variant, seconds: o.seconds,
    });
  }

  /** a falling bomb of the cartoons: a whistle that goes down */
  private whine(seconds: number): void {
    const { ctx } = this, now = ctx.currentTime, o = ctx.createOscillator(), g = ctx.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(1750, now);
    o.frequency.exponentialRampToValueAtTime(320, now + seconds);
    g.gain.setValueAtTime(0.0001, now);
    g.gain.exponentialRampToValueAtTime(0.16, now + 0.25);
    g.gain.exponentialRampToValueAtTime(0.0001, now + seconds);
    o.connect(g).connect(this.mixer.court);
    o.start(now); o.stop(now + seconds + 0.05);
  }

  /** explosion: a low note that falls, and a rumble that closes slowly */
  private boom(): void {
    const { ctx } = this, now = ctx.currentTime, long = 3.2, low = ctx.createOscillator(), lowGain = ctx.createGain();
    low.frequency.setValueAtTime(110, now);
    low.frequency.exponentialRampToValueAtTime(26, now + 1.1);
    lowGain.gain.setValueAtTime(0.9, now);
    lowGain.gain.exponentialRampToValueAtTime(0.0001, now + 1.6);
    low.connect(lowGain).connect(this.mixer.court);
    low.start(now); low.stop(now + 1.7);
    const n = Math.round(ctx.sampleRate * long), buffer = ctx.createBuffer(1, n, ctx.sampleRate), data = buffer.getChannelData(0);
    let v = 0;
    for (let i = 0; i < n; i++) { v = v * 0.94 + (this.rng.next() * 2 - 1) * 0.34; data[i] = clamp(v * 1.6, -1, 1); }
    const noise = ctx.createBufferSource(), filter = ctx.createBiquadFilter(), g = ctx.createGain();
    noise.buffer = buffer;
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(3800, now);
    filter.frequency.exponentialRampToValueAtTime(140, now + 2.2);
    g.gain.setValueAtTime(0.0001, now);
    g.gain.exponentialRampToValueAtTime(0.95, now + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, now + long);
    noise.connect(filter).connect(g).connect(this.mixer.court);
    noise.connect(filter).connect(g).connect(this.mixer.send);
    noise.start(now);
  }

  onEvents(events: readonly MatchEvent[], f: FrameState): void {
    const has = (type: string) => events.some((e) => e.type === type);
    for (const e of events) {
      if (f.tick - e.tick > STALE) continue;
      const x = e.x ?? f.ball.x, z = e.z ?? f.ball.z, v = e.value ?? 0;
      switch (e.type) {
        case 'dribble': this.play('dribble', x, z, { gain: clamp((v - 5) * 0.9, -4, 4), rate: 1 }); break;
        case 'bounce': if (v > 0.7) this.play('bounce', x, z, { gain: clamp(20 * Math.log10(v / 9), -18, 5), spread: 0.06 }); break;
        case 'pass': this.play('throw', x, z, { gain: clamp((v - 15) * 0.5, -5, 3) }); break;
        case 'catch': {
          // a fast ball slaps, a slow one is only received
          const hard = v > 14.5;
          this.play(hard ? 'catchHard' : 'catch', x, z, { gain: clamp((v - (hard ? 19 : 10)) * 0.5, -6, 4), family: 'catch' });
          break;
        }
        case 'fumble': this.play('catch', x, z, { gain: 1, rate: 1.12 }); break;
        case 'steal': this.play('block', x, z, { gain: -5, rate: 1.15 }); break;
        case 'shot': this.play('shot', x, z, { gain: clamp((v - 95) * 0.09, -5, 3), rate: lerp(0.92, 1.06, clamp01((v - 60) / 60)) }); break;
        case 'cannon': this.play('contact', x, z, { gain: 3, rate: 0.62, spread: 0.08, wet: 0.6 }); this.play('shot', x, z, { gain: 1, rate: 0.7, spread: 0.08 }); break;
        case 'bomb': this.whine(BOMB.fall); break;
        case 'blast': this.boom(); this.play('contact', x, z, { gain: 5, rate: 0.5, wet: 0.9 }); break;
        case 'net': this.play('net', x, z, { gain: clamp(20 * Math.log10(Math.max(0.5, v) / 24), -14, 3), rate: lerp(0.9, 1.06, clamp01(v / 30)) }); break;
        case 'frame': this.play(e.data === 'bar' ? 'bar' : 'post', x, z, { gain: clamp(20 * Math.log10(Math.max(2, v) / 24), -13, 2), spread: 0.02, wet: 0.9, family: 'post' }); break;
        case 'save': {
          const y = e.y ?? 1.2;
          this.play(y < 0.7 ? 'saveLeg' : y > 1.55 || this.rng.chance(0.55) ? 'saveArm' : 'saveBody', x, z, { gain: clamp((v - 85) * 0.07, -5, 2) });
          break;
        }
        case 'block': this.play('block', x, z, {}); break;
        case 'contact': if (v > 0.25) this.play('contact', x, z, { gain: lerp(-10, 1, clamp01(v)), rate: lerp(1.1, 0.94, clamp01(v)), spread: 0.08 }); break;
        case 'foul': this.play('contact', x, z, { gain: lerp(-2, 4, clamp01(v)), rate: 0.96, spread: 0.08 }); break;
        case 'step': this.shoe(f.players.find((p) => p.on && p.pid === e.pid), x, z, v); break;
        case 'whistle': this.whistle(e, f, has('sevenMetre') || has('twoMin') || has('red') || has('yellow')); break;
        case 'timeout': this.play('buzzer', 0, 11, { gain: -5, seconds: 0.8, wet: 0.9, spread: 0 }); break;
        case 'buzzer': this.play('buzzer', 0, 11, { wet: 1, spread: 0 }); break;
        case 'goal': case 'twoMin': case 'sevenMetre': case 'end': this.bench(e); break;
        default:
      }
    }
    this.bodies(f);
  }

  /** a jump or a landing is a foot on the floor; a hard stop makes the rubber sing */
  private shoe(p: PlayerFrame | undefined, x: number, z: number, v: number): void {
    const jump = p && (p.y > 0.02 || (p.act >= Act.ShotStand && p.act <= Act.ShotKempa) || p.act === Act.PassJump || p.act === Act.Block || p.act === Act.SaveStar);
    if (jump) {
      if (v > 0.7) this.play('land', x, z, { gain: lerp(-3, 1, clamp01(v)) });
      else this.play('step', x, z, { gain: 2, rate: 0.95 });
      return;
    }
    this.play('step', x, z, { gain: lerp(-6, 1, clamp01(v)), spread: 0.1 });
    // not every stop squeaks, and never twice in the same way
    if (this.rng.chance(0.35 + 0.5 * v)) this.play('squeak', x, z, { gain: lerp(-7, 1.5, clamp01(v)) + this.rng.gauss() * 1.5, rate: this.rng.range(0.86, 1.16), spread: 0.04, wet: 0.8 });
  }

  private whistle(e: MatchEvent, f: FrameState, serious: boolean): void {
    // the referee near the action whistles; each one has his own whistle (even and odd variants)
    const x = e.x ?? f.ball.x, z = e.z ?? f.ball.z;
    const [a, b] = f.referees;
    const which = Math.hypot(a.x - x, a.z - z) <= Math.hypot(b.x - x, b.z - z) ? 0 : 1;
    const r = f.referees[which];
    const at = r.x || r.z ? r : { x, z };
    const take = this.rng.int(2) * 2 + which;
    if (e.data === 'double') this.play('whistleDouble', at.x, at.z, { wet: 0.8, spread: 0.008, variant: which, family: 'whistle' });
    else if (serious) this.play('whistleLong', at.x, at.z, { wet: 0.8, spread: 0.008, variant: which === 0 ? this.rng.int(2) * 2 : 1, family: 'whistle' });
    else this.play('whistleShort', at.x, at.z, { wet: 0.75, spread: 0.008, variant: take, family: 'whistle', gain: e.data === 'start' ? -1.5 : 0 });
  }

  /** benches: home on the left of the table, visitors on the right */
  private bench(e: MatchEvent): void {
    if (e.side === undefined) return;
    const x = e.side === 0 ? -8 : 8;
    if (e.type === 'goal') this.play('bench', x, 11.5, { gain: -1, variant: this.rng.int(2), delay: 0.12 });
    else if (e.type === 'twoMin') this.play('bench', x, 11.5, { gain: -1, variant: 2, delay: 0.35 });
    else this.play('bench', e.side === 0 ? x : -x, 11.5, { gain: -4, variant: 3 + this.rng.int(3), delay: 0.3 });
  }

  /** falls and slides have no event: the start of the action is seen in the frame */
  private bodies(f: FrameState): void {
    for (let i = 0; i < f.players.length; i++) {
      const p = f.players[i], was = this.before[i];
      this.before[i] = p.on ? p.act : 0;
      if (!p.on || p.act === was) continue;
      if (p.act === Act.FallForward || p.act === Act.FallBack) {
        const wait = clamp((p.actKey || 0.4) - p.actT, 0, 0.6);
        this.play('fall', p.x, p.z, { delay: wait, gain: -1 });
        if (Math.hypot(p.vx, p.vz) > 2.6) this.play('slide', p.x, p.z, { delay: wait + 0.12, gain: -1 });
      } else if (p.act === Act.ShotDive) this.play('slide', p.x, p.z, { delay: 0.75 });
      else if (p.act === Act.Save && p.actVar >= 3 && p.actVar <= 6) this.play('slide', p.x, p.z, { delay: 0.3, gain: -4 });
    }
  }

  /** called every image, also when there is no event */
  follow(f: FrameState): void { this.bodies(f); }
}
