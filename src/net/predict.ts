/**
 * The athlete driven on this device answers at once, before the host has seen the stick. Only his run is guessed, with a
 * short copy of the legs of the engine (src/sim/move.ts, TUNING in src/sim/world.ts: same numbers, a difference only makes the
 * corrections a little larger). What he does with the ball always comes from the host.
 */
import { Act, ACTIONS } from '../shared/actions';
import { angleDiff, clamp, clamp01, lerp, smooth } from '../shared/math';
import { DT } from '../shared/constants';
import { createPlayerFrame } from '../shared/frame';
import { Btn, Phase, Stance } from '../shared/types';
import type { FieldAttrs, FrameState, KeeperAttrs, PlayerData, PlayerFrame, PlayerInput } from '../shared/types';

export interface Runner { x: number; z: number; vx: number; vz: number; }

interface Legs { sprint: number; accel: number; brake: number; grip: number; shuffle: number; }

const RESPONSE = 0.14, FADE = 0.12, WITH_BALL = 0.94, RUN = 0.64, SIDE = 0.5, BACK = 0.46;

export function legsOf(d: PlayerData, stamina: number): Legs {
  const a = d.a as FieldAttrs | KeeperAttrs, fresh = 1 - 0.13 * (1 - clamp01(stamina));
  const q = (v: number) => clamp((v - 50) / 45, -0.35, 1.1);
  const vit = q(a.vit), acc = q(a.acc);
  return {
    sprint: lerp(6.15, 8.55, vit) * fresh, accel: lerp(6.2, 9.4, acc) * fresh, brake: lerp(7.6, 10.4, acc) * fresh, grip: lerp(6.6, 9.4, acc) * fresh,
    shuffle: lerp(2.75, 3.65, acc) * fresh,
  };
}

/** speed asked by this stick, m/s */
export function wantedSpeed(legs: Legs, i: PlayerInput, yaw: number, stance: Stance, ball: boolean): number {
  const stick = Math.min(1, Math.hypot(i.mx, i.mz));
  if (stick < 0.02) return 0;
  const sprint = (i.btn & Btn.Sprint) !== 0 && stick > 0.3, run = legs.sprint * RUN;
  const low = !sprint && (stance === Stance.Defence || stance === Stance.DefenceHigh || stance === Stance.Keeper);
  const front = sprint ? legs.sprint : low ? Math.min(run, 4.4) : run;
  const side = low ? legs.shuffle : Math.min(front, legs.sprint * SIDE), back = low ? legs.shuffle * 0.92 : Math.min(front, legs.sprint * BACK);
  const c = (Math.cos(yaw) * i.mx + Math.sin(yaw) * i.mz) / stick;
  const v = c >= 0 ? lerp(side, front, smooth(clamp01(c * 1.15))) : lerp(side, back, smooth(-c));
  return v * stick * (ball ? WITH_BALL : 1);
}

/** one tick of run towards the velocity (wx, wz) */
export function stepRunner(r: Runner, legs: Legs, wx: number, wz: number): void {
  const ax = (wx - r.vx) / RESPONSE, az = (wz - r.vz) / RESPONSE, v = Math.hypot(r.vx, r.vz);
  let ux = 1, uz = 0;
  if (v > 0.25) { ux = r.vx / v; uz = r.vz / v; } else {
    const l = Math.hypot(ax, az);
    if (l > 1e-6) { ux = ax / l; uz = az / l; }
  }
  let along = ax * ux + az * uz, across = az * ux - ax * uz;
  const front = along > 0 ? legs.accel * (1 - (1 - FADE) * Math.min(1, v / legs.sprint)) : legs.brake;
  const load = Math.hypot(along / front, across / legs.grip);
  if (load > 1) { along /= load; across /= load; }
  r.vx += (along * ux - across * uz) * DT;
  r.vz += (along * uz + across * ux) * DT;
  r.x += r.vx * DT;
  r.z += r.vz * DT;
}

/** the legs are free: no gesture of the whole body, no contact */
const freeLegs = (p: PlayerFrame) => p.on && p.stance !== Stance.Leaving && p.y < 0.02 && p.contact < 0 && (p.act === Act.None || ACTIONS[p.act]?.upper === true);

/** the person really drives this athlete: nobody else runs for him (receiver of a pass, dead ball) */
function driven(f: FrameState, p: PlayerFrame): boolean {
  if (f.phase !== Phase.Play && f.phase !== Phase.ThrowOff) return false;
  return !(f.ball.state === 'air' && !f.ball.shot && f.possession === p.side);
}

/** farthest that the drawn athlete can be from the picture of the host, m: beyond, duels would look wrong */
const REACH = 1;
/** s: time constant of the corrections, and time to go from the picture of the host to the guess: shorter, he seems to be pushed */
const SETTLE = 0.12, BLEND = 0.3;
/** inputs kept for the replay, ticks */
const KEEP = 90;

export class Predictor {
  /** place of the drawn athlete relative to the picture of the host, m */
  dx = 0;
  dz = 0;
  /** 0 = drawn where the host says, 1 = guessed: moves slowly towards `trust` */
  weight = 0;
  /** guessed state at the newest sample */
  readonly runner: Runner = { x: 0, z: 0, vx: 0, vz: 0 };
  slot = -1;
  private readonly inputs = new Map<number, PlayerInput>();
  private newest = 0;
  /** the athlete in the newest picture */
  private readonly state = createPlayerFrame(0);
  private free = false;
  private legs: Legs | null = null;
  /** real speed / expected speed, learned from the pictures: tiredness, duels, line of the goal area */
  private scale = 1;
  /** 0 to 1: the host does what is expected from this stick */
  private trust = 0;
  /** difference left by the last corrections, fades out */
  private ex = 0;
  private ez = 0;

  /** a sample was made on this device */
  add(seq: number, i: PlayerInput): void {
    this.newest = seq;
    this.inputs.set(seq, i);
    this.inputs.delete(seq - KEEP);
    if (this.free) this.run(i);
  }

  /** a new picture: starts again from it with the samples that the host has not used yet. `seq` = last sample used in it. */
  correct(frame: FrameState, slot: number, seq: number, data: PlayerData | undefined): void {
    const p = slot >= 0 ? frame.players[slot] : null;
    if (slot !== this.slot) { this.slot = slot; this.weight = 0; this.ex = this.ez = 0; this.scale = 1; this.trust = 0; }
    if (!p || !data || !p.on) { this.free = false; return; }
    const before = this.free ? { x: this.runner.x, z: this.runner.z } : null;
    this.legs = legsOf(data, p.stamina);
    Object.assign(this.state, p);
    this.learn(p, this.inputs.get(seq));
    this.free = freeLegs(p) && driven(frame, p);
    Object.assign(this.runner, { x: p.x, z: p.z, vx: p.vx, vz: p.vz });
    if (!this.free) return;
    for (let n = Math.max(seq + 1, this.newest - KEEP + 1); n <= this.newest; n++) {
      const i = this.inputs.get(n);
      if (i) this.run(i);
    }
    if (before) {
      const ex = before.x - this.runner.x, ez = before.z - this.runner.z;
      if (Math.hypot(ex, ez) < 1.5) { this.ex += ex; this.ez += ez; } else this.ex = this.ez = 0;
    }
  }

  /** compares what the host did with this stick to what is expected here */
  private learn(p: PlayerFrame, i: PlayerInput | undefined): void {
    if (!i || !this.legs) return;
    const l = Math.hypot(i.mx, i.mz), v = wantedSpeed(this.legs, i, p.yaw, p.stance, p.ball), real = Math.hypot(p.wx, p.wz);
    if (l < 0.02) { this.trust += ((real < 0.4 ? 1 : 0) - this.trust) * 0.3; return; }
    const same = real > 0.1 ? (p.wx * i.mx + p.wz * i.mz) / (real * l) : 0;
    this.trust += (clamp01((same - 0.6) / 0.3) - this.trust) * 0.3;
    if (v > 0.5 && same > 0.8) this.scale += (clamp(real / v, 0.4, 1.3) - this.scale) * 0.15;
  }

  private run(i: PlayerInput): void {
    const p = this.state, l = Math.hypot(i.mx, i.mz);
    const v = l < 0.02 ? 0 : wantedSpeed(this.legs!, i, p.yaw, p.stance, p.ball) * this.scale;
    stepRunner(this.runner, this.legs!, l < 0.02 ? 0 : (i.mx / l) * v, l < 0.02 ? 0 : (i.mz / l) * v);
  }

  /**
   * Each image: where the athlete is drawn, relative to the picture `p` of the host (dx, dz, weight). Also turns his speed and
   * his chest in `p` itself. `ahead` = time since the newest sample, s. False when the host alone decides.
   */
  apply(p: PlayerFrame, dt: number, ahead: number): boolean {
    if (!this.free || !p.on || p.slot !== this.slot || p.y > 0.02) { this.weight = 0; return false; }
    this.weight += clamp(this.trust - this.weight, -dt / BLEND, dt / BLEND);
    const fade = Math.exp(-dt / SETTLE), r = this.runner;
    this.ex *= fade; this.ez *= fade;
    const gx = r.x + r.vx * ahead + this.ex - p.x, gz = r.z + r.vz * ahead + this.ez - p.z;
    // the farther, the more it is held back
    const d = Math.hypot(gx, gz), k = d > 1e-4 ? (REACH * Math.tanh(d / REACH)) / d : 1;
    this.dx = gx * k; this.dz = gz * k;

    const share = smooth(this.weight), before = Math.hypot(p.vx, p.vz), after = Math.hypot(r.vx, r.vz);
    const last = this.inputs.get(this.newest);
    if (last && last.btn & Btn.Sprint && before > 0.8 && after > 0.8) { // at full speed the chest follows the run
      const turn = angleDiff(Math.atan2(p.vz, p.vx), Math.atan2(r.vz, r.vx));
      p.yaw += clamp(turn, -0.9, 0.9) * share * clamp01((Math.min(before, after) - 0.8) / 1.5);
    }
    p.vx = lerp(p.vx, r.vx, share);
    p.vz = lerp(p.vz, r.vz, share);
    return true;
  }
}
