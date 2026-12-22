/**
 * Legs and posture of a body that stands, walks, runs or slides: blend of the cycles by velocity and by stance.
 *
 * - All the cycles share one phase (0 = the left foot lands, 0.5 = the right foot lands), driven by the distance really travelled.
 * - The hips turn towards the run while the chest keeps the direction of the simulation; the cycles are chosen in the frame of the hips.
 * - Below the speed of the slowest cycle the steps get shorter and rarer together, as people do, down to the standing pose.
 */
import { Stance } from '../../shared/types';
import type { PlayerFrame } from '../../shared/types';
import { B, LEG, NB, Pose } from './pose';
import type { RigData } from './pose';
import { begin, finish } from './clips';
import type { Clip, ClipLibrary } from './clips';
import { copy4, identity, qAxis, qMul, qNlerp, qRotate, qUnrotate, ramp, softClamp, softPlus, spring, springWith, vec } from './quat';
import { Root, wrap } from './root';

const DEG = Math.PI / 180;

/** one clip of the blend space, with its timing brought back to the common phase */
class Cycle {
  /** clip phase at which the left foot lands */
  private readonly start: number;
  /** part of the cycle between the landing of the left foot and the one of the right foot: 0.5 for a run, 0.75 for a side gallop */
  readonly second: number;
  /** duration of the contact of each foot, part of the cycle */
  readonly stance: [number, number];
  /** metres travelled in one cycle by the reference athlete, forward and to the left */
  readonly forward: number;
  readonly left: number;
  readonly length: number;
  readonly speed: number;

  constructor(readonly clip: Clip, readonly mirror: boolean) {
    const a = mirror ? 1 : 0, b = 1 - a, second = (((clip.land[b] - clip.land[a]) % 1) + 1) % 1;
    this.start = clip.land[a];
    this.second = second > 0.2 && second < 0.8 ? second : 0.5; // otherwise: contacts that are not a gait
    this.stance = [clip.stance[a], clip.stance[b]];
    this.forward = clip.forward * clip.duration;
    this.left = clip.left * clip.duration * (mirror ? -1 : 1);
    this.length = Math.hypot(this.forward, this.left);
    this.speed = Math.max(0.3, this.length / clip.duration);
  }

  /** time in the clip; `second` = landing of the right foot in the common phase */
  time(phase: number, second: number) {
    const s = phase < second ? phase / second : (1 - phase) / (1 - second);
    return (this.start + phase + (this.second - second) * s * s * (3 - 2 * s)) * this.clip.duration;
  }
}

/** cycles of one direction, from the slowest to the fastest */
class Chain {
  readonly items: Cycle[];
  /** weights of the last call of at() */
  readonly w: Float64Array;
  readonly slowest: number;

  constructor(lib: ClipLibrary, names: string[], mirror = false) {
    const found = names.filter((n) => lib.has(n));
    this.items = (found.length ? found : names.slice(0, 1)).map((n) => new Cycle(lib.get(n)!, mirror)).sort((a, b) => a.speed - b.speed);
    this.w = new Float64Array(this.items.length);
    this.slowest = this.items[0].speed;
  }

  /** shares of the cycles for this speed; returns the metres travelled in one cycle */
  at(speed: number): number {
    const { items, w } = this, n = items.length;
    w.fill(0);
    let i = 0;
    while (i < n - 2 && speed > items[i + 1].speed) i++;
    if (n === 1 || speed <= items[0].speed) w[0] = 1;
    else {
      const k = Math.min(1, (speed - items[i].speed) / Math.max(0.05, items[i + 1].speed - items[i].speed));
      // rounded steps: the shares change smoothly when the speed goes through the speed of a cycle
      const e = k * k * (3 - 2 * k) * 0.5 + k * 0.5;
      w[i] = 1 - e; w[i + 1] = e;
    }
    let d = 0;
    for (let k = 0; k < n; k++) d += w[k] * items[k].speed * items[k].clip.duration;
    return d;
  }
}

/** the four directions of one way of moving */
class Family {
  readonly chains: [Chain, Chain, Chain, Chain];
  /** share of forward, backward, left, right for the present direction; they change in the time of a step, not faster */
  readonly share = new Float64Array(4);
  private readonly state = vec(8);
  private readonly travel = new Float64Array(4);
  slowest = 1;

  constructor(lib: ClipLibrary, forward: string[], back: string[], side: string[]) {
    this.chains = [new Chain(lib, forward), new Chain(lib, back), new Chain(lib, side), new Chain(lib, side, true)];
  }

  /** `angle` = direction of the travel in the frame of the hips, 0 = forward, positive to the left; `now` = no transition */
  set(angle: number, speed: number, dt: number, now: boolean) {
    const c = Math.cos(angle), s = Math.sin(angle), r = 0.1, { share, travel, chains, state } = this;
    share[0] = softPlus(c, r); share[1] = softPlus(-c, r); share[2] = softPlus(s, r); share[3] = softPlus(-s, r);
    let sum = 0;
    for (let i = 0; i < 4; i++) { travel[i] = chains[i].at(speed); share[i] /= travel[i]; sum += share[i]; }
    let total = 0;
    for (let i = 0; i < 4; i++) {
      if (now) { state[i * 2] = share[i] / sum; state[i * 2 + 1] = 0; } else spring(state, i * 2, share[i] / sum, 17, dt);
      share[i] = Math.max(0, state[i * 2]); total += share[i];
    }
    this.slowest = 0;
    for (let i = 0; i < 4; i++) { share[i] /= total; this.slowest += share[i] * chains[i].slowest; }
  }
}

/** standing loops */
class Standing {
  constructor(readonly clip: Clip, public w = 0) {}
}

const spin = identity(1), world = identity(1), axis = vec(3), tmpQ = identity(1);

/** turns the hips of a pose by `angle` (to the left) without turning the chest: the spine takes the twist */
export function twistHips(pose: Pose, angle: number, keep = 1) {
  const { p, q, foot, footQ } = pose, c = Math.cos(angle), s = Math.sin(angle);
  const x = p[0]; p[0] = x * c + p[2] * s; p[2] = p[2] * c - x * s;
  for (let f = 0; f < 2; f++) { const a = foot[f * 3], b = foot[f * 3 + 2]; foot[f * 3] = a * c + b * s; foot[f * 3 + 2] = b * c - a * s; }
  copy4(world, 0, q, 0); // rotation of the parent before the twist
  for (let i = B.spine1; i <= B.chest; i++) {
    const part = i === B.spine1 ? 0.28 : i === B.spine2 ? 0.34 : 0.38;
    qUnrotate(axis, 0, world, 0, 0, 1, 0);
    qAxis(spin, 0, axis[0], axis[1], axis[2], -angle * part * keep);
    qMul(tmpQ, 0, world, 0, q, i * 4);
    qMul(q, i * 4, spin, 0, q, i * 4);
    copy4(world, 0, tmpQ, 0);
  }
  qAxis(spin, 0, 0, 1, 0, angle);
  qMul(q, 0, spin, 0, q, 0);
  qMul(footQ, 0, spin, 0, footQ, 0);
  qMul(footQ, 4, spin, 0, footQ, 4);
}

/** turns the stroke of both legs about their hips, without the pelvis: the last degrees between the hips and the travel */
function turnLegs(pose: Pose, rig: RigData, angle: number) {
  const { p, q, foot, footQ } = pose, c = Math.cos(angle), s = Math.sin(angle);
  qUnrotate(axis, 0, q, 0, 0, 1, 0);
  qAxis(spin, 0, axis[0], axis[1], axis[2], angle);
  qAxis(world, 0, 0, 1, 0, angle * 0.6);
  for (let f = 0; f < 2; f++) {
    const h = LEG[f], i = f * 3;
    qMul(q, h * 4, spin, 0, q, h * 4);
    qRotate(axis, 0, q, 0, rig.offset[h * 3], rig.offset[h * 3 + 1], rig.offset[h * 3 + 2]);
    const hx = p[0] + axis[0], hz = p[2] + axis[2], x = foot[i] - hx, z = foot[i + 2] - hz;
    foot[i] = hx + x * c + z * s; foot[i + 2] = hz + z * c - x * s;
    qMul(footQ, f * 4, world, 0, footQ, f * 4);
  }
}

export class Locomotion {
  /** result, in the frame of the player, with the proportions of the athlete */
  readonly pose = new Pose();
  /** 0..1, 0 = the left foot lands */
  phase = 0;
  /** phase at which the right foot lands */
  second = 0.5;
  /** cycles per second */
  cadence = 0;
  /** false while he stands: the feet then stay where they are until they are too far from the pose (feet.ts) */
  gait = false;
  /** the cycle has just been set to another phase: the pose jumps, a transition is needed */
  restarted = false;
  /** foot supposed to be on the floor in the cycle; seconds before it lands otherwise */
  readonly contact: [boolean, boolean] = [true, true];
  readonly landIn: [number, number] = [0, 0];
  /** progress of the swing of each foot, 0..1; 0 on the floor */
  readonly swing: [number, number] = [0, 0];
  /** phase of each foot when it left the floor, -1 = on the floor; phase in the last image */
  private readonly off = vec(2);
  private readonly before = vec(2);
  /** share of the cycles in the pose, 0 = standing pose */
  amount = 0;
  /** hips against the chest, radians, to the left */
  hips = 0;
  /** direction of the run in the world */
  private run = 0;
  /** weight of the ways of moving: [value, rate] */
  readonly low = vec(2);
  readonly keeper = vec(2);
  readonly high = vec(2);
  readonly ready = vec(2);
  readonly tired = vec(2);

  private readonly upright: Family;
  private readonly defence: Family;
  private readonly goal: Family;
  private readonly families: Family[];
  private readonly familyWeight = new Float64Array(3);
  private readonly familyAmount = new Float64Array(3);
  private readonly idle: Standing;
  private readonly idle2: Standing;
  private readonly idleTired: Standing;
  private readonly idleAttack: Standing;
  private readonly idleDefence: Standing;
  private readonly idleKeeper: Standing;
  private readonly standing: Standing[];
  private readonly armsHigh: Clip;
  private readonly arms = new Pose();
  /** world direction of the hips, [value, rate] */
  private readonly hipYaw = vec(2);
  private hipGoal = 0;
  /** direction of the stroke of the legs against the hips: [value, rate] */
  private readonly legs = vec(2);
  /** speed that chooses the cycles, a little behind the real one: short quick steps at the start, long ones when he brakes */
  private readonly pace = vec(2);
  private time: number;
  /** personal rhythm: shorter or longer steps */
  private readonly stride: number;
  private readonly rhythm: number;
  private started = false;
  /** the shares of the cycles have been chosen at least once since the last start */
  private set = false;

  constructor(lib: ClipLibrary, private readonly rig: RigData, seed: number) {
    this.upright = new Family(lib, ['walk_f', 'jog_f', 'run_f', 'sprint_f'], ['walk_b', 'run_b'], ['strafe_l']);
    this.defence = new Family(lib, ['def_f'], ['def_b'], ['shuffle_l']);
    this.goal = new Family(lib, ['def_f'], ['def_b'], ['gk_l', 'shuffle_l']);
    this.families = [this.upright, this.defence, this.goal];
    const stand = (name: string) => new Standing(lib.get(name)!);
    this.idle = stand('idle'); this.idle2 = stand('idle_2'); this.idleTired = stand('idle_tired'); this.idleAttack = stand('idle_att');
    this.idleDefence = stand('idle_def'); this.idleKeeper = stand('idle_gk');
    this.standing = [this.idle, this.idle2, this.idleTired, this.idleAttack, this.idleDefence, this.idleKeeper];
    this.armsHigh = lib.get('idle_def_high')!;
    const r = (k: number) => ((Math.imul(seed ^ (k * 0x9e3779b9), 0x85ebca6b) >>> 0) / 4294967296);
    this.time = r(1) * 60;
    this.stride = 0.97 + 0.07 * r(2);
    this.rhythm = 0.92 + 0.16 * r(3);
    this.phase = r(4);
  }

  reset() { this.started = false; }

  /** `free` = 1 when nothing else than the locomotion moves the hips, 0 during an action of the whole body */
  update(p: PlayerFrame, root: Root, dt: number, free: number) {
    const st = p.stance;
    const low = st === Stance.Defence || st === Stance.DefenceHigh ? 1 : 0, keeper = st === Stance.Keeper ? 1 : 0;
    const high = st === Stance.DefenceHigh ? 1 : 0, ready = st === Stance.Attack ? 1 : 0;
    const tired = ramp(0.45 - p.stamina, 0, 0.35);
    if (!this.started) {
      this.started = true;
      this.low[0] = low; this.keeper[0] = keeper; this.high[0] = high; this.ready[0] = ready; this.tired[0] = tired;
      this.low[1] = this.keeper[1] = this.high[1] = this.ready[1] = this.tired[1] = 0;
      this.hipYaw[0] = this.hipGoal = p.yaw; this.hipYaw[1] = 0;
      this.pace[0] = root.speed; this.pace[1] = 0;
      this.legs.fill(0);
      this.set = false;
    }
    spring(this.low, 0, low, 9, dt);
    spring(this.keeper, 0, keeper, 9, dt);
    spring(this.high, 0, high, 11, dt);
    spring(this.ready, 0, ready, 7, dt);
    spring(this.tired, 0, tired, 2, dt);
    this.time += dt * this.rhythm;

    spring(this.pace, 0, root.speed, 13, dt);
    // at the first step and in a change of direction, the legs already know where they are going
    const speed = Math.max(0, this.pace[0]), run = root.speed + Math.hypot(root.wx, root.wz) > 0.05 ? Math.atan2(root.vz[0] + 0.06 * root.wz, root.vx[0] + 0.06 * root.wx) : this.run;
    this.run = run;
    this.turnHips(p, dt, speed, run, free);

    // direction of the travel seen by the hips; positive = to the left (yaw grows to the right of the player)
    let angle = -wrap(run - (p.yaw - this.hips));
    // near one of the four directions the cycle stays pure and its legs turn a little; the cycles are only mixed in between
    const off = angle - Math.round(angle / (Math.PI / 2)) * (Math.PI / 2);
    spring(this.legs, 0, off * (1 - ramp(Math.abs(off), 20 * DEG, 45 * DEG)), 16, dt);
    if (!this.set) this.legs.fill(0);
    angle -= this.legs[0];
    const kWeight = this.keeper[0] * (1 - ramp(speed, 2.6, 4));
    const dWeight = Math.max(0, this.low[0]) * (1 - ramp(speed, 3.4, 5)) + this.keeper[0] * ramp(speed, 2.6, 4) * (1 - ramp(speed, 3.6, 5));
    const fw = this.familyWeight, fa = this.familyAmount, scale = this.rig.scale * this.stride;
    fw[2] = clamp01(kWeight); fw[1] = clamp01(Math.min(dWeight, 1 - fw[2])); fw[0] = 1 - fw[1] - fw[2];

    // travel and contacts of one cycle of the blend
    let forward = 0, left = 0, moving = 0, stanceL = 0, stanceR = 0, second = 0, length = 0;
    for (let f = 0; f < 3; f++) {
      if (fw[f] < 1e-4) { fa[f] = 0; continue; }
      const family = this.families[f];
      family.set(angle, speed / scale, dt, !this.set);
      const r = speed / scale / family.slowest;
      const amount = r >= 1 ? 1 : (r / Math.sqrt(r + 0.07)) * 1.0344; // steps shorter and rarer when slow
      fa[f] = amount;
      for (let d = 0; d < 4; d++) {
        const c = family.chains[d], k = fw[f] * amount * family.share[d];
        for (let i = 0; i < c.items.length; i++) {
          const w = k * c.w[i], it = c.items[i];
          forward += w * it.forward; left += w * it.left; length += w * it.length; moving += w; stanceL += w * it.stance[0]; stanceR += w * it.stance[1]; second += w * it.second;
        }
      }
    }
    this.set = this.gait || moving > 0.05;
    this.amount = moving;
    if (moving > 1e-4) { stanceL /= moving; stanceR /= moving; this.second = second / moving; } else { stanceL = stanceR = 0.6; this.second = 0.5; }

    // two opposite cycles cancel each other in a half turn: the steps never get shorter than half of the real ones
    this.advance(root, dt, Math.max(Math.hypot(forward, left), length * 0.5) * scale, stanceL, stanceR);
    this.sample(p, fw, fa);
  }

  /** the hips look between the chest and the run; they follow a turn of the chest with a small delay */
  private turnHips(p: PlayerFrame, dt: number, speed: number, run: number, free: number) {
    const a = -wrap(run - p.yaw); // direction of the run, positive to the left of the chest
    const side = Math.sign(a) || 1, m = Math.abs(a);
    // up to about 90 degrees he runs with turned hips, beyond he goes backwards: later when fast, much later at full speed
    const fast = ramp(speed, 3.2, 5), middle = (92 + 38 * fast) * DEG, half = (38 - 8 * fast) * DEG;
    const wave = side * (m - Math.PI * ramp(m, middle - half, middle + half));
    const calm = Math.max(this.low[0], this.keeper[0]) * (1 - fast);
    const amount = ramp(speed, 0.5, 1.8) * (1 - 0.8 * calm);
    const wanted = p.yaw - softClamp(wave * amount, 1.15, 0.75) * free;
    // in a curve the hips keep up with the run; after a sudden change they need the time of a step
    const rate = dt > 0 ? Math.max(-9, Math.min(9, wrap(wanted - this.hipGoal) / dt)) : 0, goal = this.hipYaw[0] + wrap(wanted - this.hipYaw[0]);
    this.hipGoal = wanted;
    springWith(this.hipYaw, 0, goal, rate, 11 + 5 * (1 - free), dt);
    // never more twist than a back can give
    let h = -wrap(this.hipYaw[0] - p.yaw);
    const limit = 1.5;
    if (Math.abs(h) > limit) { h = Math.sign(h) * limit; this.hipYaw[0] = p.yaw - h; }
    this.hips = h;
  }

  private advance(root: Root, dt: number, travel: number, stanceL: number, stanceR: number) {
    const speed = root.speed, wanted = Math.hypot(root.wx, root.wz);
    const was = this.gait;
    this.gait = was ? speed > 0.28 || wanted > 0.75 : speed > 0.5 || (wanted > 0.8 && speed > 0.2);
    this.restarted = this.gait && !was;
    if (this.restarted) this.start(root, stanceL, stanceR);
    const step = Math.hypot(root.dx, root.dz);
    if (this.gait && dt > 0) {
      // the phase follows the floor; the limits only matter during the first image of a start or in a push
      const cycles = travel > 0.05 ? step / travel : 0;
      const c = Math.min(cycles / dt, 3.4);
      this.cadence = c;
      this.phase = (this.phase + c * dt) % 1;
    } else this.cadence = 0;
    const cadence = Math.max(0.6, this.cadence);
    for (let f = 0; f < 2; f++) {
      let u = (this.phase + (f === 0 ? 0 : 1 - this.second)) % 1;
      const stance = f === 0 ? stanceL : stanceR;
      // the landing of the right foot moves in the cycle when the direction changes: a foot waits, it never goes back in its own cycle
      if (this.gait && !this.restarted) { const d = u - this.before[f]; if (d - Math.round(d) < 0) u = this.before[f]; }
      // a foot that has left the floor only comes back at the next landing, even if the cycle becomes one with longer contacts
      if (!this.gait || this.restarted) this.off[f] = this.gait && u >= stance ? stance : -1;
      else if (this.off[f] >= 0) { if (u < this.before[f] - 0.3) this.off[f] = -1; }
      else if (u >= stance) this.off[f] = Math.min(u, 0.97);
      this.before[f] = u;
      const off = this.off[f];
      this.contact[f] = off < 0;
      this.landIn[f] = off < 0 ? 0 : (1 - u) / cadence;
      this.swing[f] = off < 0 ? 0 : clamp01((u - off) / Math.max(0.05, 1 - off));
    }
  }

  /** a first step starts with the foot on the side of the run, the other one pushes */
  private start(root: Root, stanceL: number, stanceR: number) {
    const a = Math.sin(-wrap(Math.atan2(root.wz || root.vz[0], root.wx || root.vx[0]) - root.yaw));
    const left = Math.abs(a) > 0.25 ? a > 0 : this.phase >= 0.5;
    // phase where this foot has just left the floor
    this.phase = left ? Math.min(0.95, stanceL + 0.03) : (this.second + stanceR + 0.03) % 1;
  }

  private sample(p: PlayerFrame, fw: Float64Array, fa: Float64Array) {
    const { pose, rig } = this;
    // standing poses: what is left of each family
    const u = fw[0] * (1 - fa[0]), tired = clamp01(this.tired[0]), ready = clamp01(this.ready[0]) * (1 - 0.6 * tired);
    // the second idle comes and goes slowly, at its own moment for each player
    const second = ramp(Math.sin(this.time * 0.11 + this.rhythm * 40), 0.25, 0.75);
    this.idleAttack.w = u * ready;
    this.idleTired.w = u * (1 - ready) * tired;
    this.idle2.w = u * (1 - ready) * (1 - tired) * second;
    this.idle.w = u * (1 - ready) * (1 - tired) * (1 - second);
    this.idleDefence.w = fw[1] * (1 - fa[1]);
    this.idleKeeper.w = fw[2] * (1 - fa[2]);

    begin(pose);
    let total = 0;
    for (const s of this.standing) {
      if (s.w < 1e-4) continue;
      s.clip.add(pose, this.time, s.w, false);
      total += s.w;
    }
    for (let f = 0; f < 3; f++) {
      const family = this.families[f], k = fw[f] * fa[f];
      if (k < 1e-4) continue;
      for (let d = 0; d < 4; d++) {
        const c = family.chains[d], s = k * family.share[d];
        if (s < 1e-4) continue;
        for (let i = 0; i < c.items.length; i++) {
          const w = s * c.w[i], it = c.items[i];
          if (w < 1e-4) continue;
          it.clip.add(pose, it.time(this.phase, this.second), w, it.mirror);
          total += w;
        }
      }
    }
    finish(pose, total);

    // arms of the stance above the legs of another cycle: goalkeeper who runs with short steps, defender with raised arms
    const guard = clamp01(this.keeper[0]) * (1 - fw[2]) * (1 - fw[0]), up = clamp01(this.high[0]) * (1 - fw[0]) * (1 - clamp01(this.keeper[0]));
    if (guard > 0.002) this.dressArms(this.idleKeeper.clip, guard);
    if (up > 0.002) this.dressArms(this.armsHigh, up);
    pose.toRig(rig);
    turnLegs(pose, rig, this.legs[0] * clamp01(this.amount));
    twistHips(pose, this.hips, 1 - 0.3 * ramp(Math.abs(this.hips), 0.9, 1.5));
  }

  private dressArms(clip: Clip, w: number) {
    clip.sample(this.arms, this.time);
    const q = this.pose.q, a = this.arms.q;
    qNlerp(q, B.chest * 4, q, B.chest * 4, a, B.chest * 4, w * 0.5);
    for (let i = B.clavicleL; i <= B.handR; i++) qNlerp(q, i * 4, q, i * 4, a, i * 4, w);
  }
}

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
export const BODY_BONES_COUNT = NB;
