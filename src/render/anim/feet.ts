/**
 * Feet on the floor. A foot in contact does not move any more: the pose goes on above it and the difference is kept as an offset,
 * which is given back during the next swing. A standing player whose feet are too far from his pose makes small steps.
 *
 * The part of the shoe that touches the floor changes during a contact (heel, whole sole, ball of the foot): the offset follows
 * the real point of contact, so the foot can roll without sliding.
 */
import { Passage } from './inertia';
import { copy4, ease, identity, qAxis, qMul, qRotate, softClamp, softPlus, spring, vec } from './quat';
import type { Vec } from './quat';
import type { Pose, RigData } from './pose';
import { Root, wrap } from './root';

/** a correction that goes back to its goal in `time` seconds with a continuous speed: x = x0 * back(s) + v0 * time * glide(s) */
const back = (s: number) => 1 - ease(s);
const glide = (s: number) => (s >= 1 ? 0 : s * (1 - s * s * (6 - s * (8 - 3 * s))));
/** derivative of both, for the speed */
const backRate = (s: number) => (s >= 1 ? 0 : -30 * s * s * (1 - s) * (1 - s));
const glideRate = (s: number) => (s >= 1 ? 0 : 1 - s * s * (18 - s * (32 - 15 * s)));

/** a small step: seconds, height of the foot */
const STEP_TIME = 0.29, STEP_LIFT = 0.055;
/** distance (m) and angle (rad) between a foot and its place in the pose that make a standing player move his feet */
const FAR = 0.115, TURNED = 0.42;
/** largest angle between a foot in contact and the pose, rad */
const PIVOT = 0.6;
/** longest offset of a foot in contact before it lets go, m; the foot of a take-off waits for the flight */
const LONGEST = 0.3, TAKE_OFF = 0.65;
/** seconds for the height of a foot to go back to the pose at a take-off */
const TAKE_OFF_RISE = 0.14;
/** height of the sole during a swing, at least, m */
const CLEAR = 0.022;
/** a foot slows down to the speed of the floor during the last moments of its swing, s */
const SOFT = 0.05;

class Foot {
  /** the sole is on the floor and must not move */
  planted = false;
  /** offset of the foot against the pose: x, z, heading */
  readonly o = vec(3);
  readonly speed = vec(3);
  /** way back of the offset: start, start speed, goal */
  readonly x0 = vec(3);
  readonly v0 = vec(3);
  readonly goal = vec(3);
  t = 1;
  time = 1;
  lift = 0;
  /** seconds since the landing */
  age = 0;
  /** correction of the height */
  readonly height = new Passage(1, 1.2);
  /** 1 = carries the body: [value, rate] */
  readonly ground = vec(2);
  /** last drawn place of the heel and of the ball of the foot, last heading of the pose */
  readonly heel = vec(3);
  readonly ball = vec(3);
  heading = 0;
  /** place of the ball of the foot in the pose and height of the sole, one image ago */
  readonly was = vec(3);
  /** it has slowed down for a landing that has not come yet */
  braked = false;
  /** the way back is a real step, that nothing shortens */
  step = false;

  /** the offset goes to (gx, gz, gyaw) in `time` seconds */
  free(time: number, lift: number, gx = 0, gz = 0, gyaw = 0, rise = this.planted ? 0.035 : 0.12) {
    this.height.start(rise);
    this.planted = this.braked = false;
    this.t = 0; this.time = time; this.lift = lift; this.step = lift > 0;
    this.goal[0] = gx; this.goal[1] = gz; this.goal[2] = gyaw;
    for (let k = 0; k < 3; k++) { this.x0[k] = this.o[k] - this.goal[k]; this.v0[k] = this.speed[k]; }
  }

  land() { this.planted = true; this.braked = false; this.age = 0; this.t = this.time; this.height.start(0.05); }

  /** true while a small step or a swing brings the foot back */
  get moving() { return !this.planted && this.t < this.time; }

  relax(dt: number) {
    this.t += dt;
    const s = Math.min(1, this.t / this.time), b = back(s), g = glide(s) * this.time, br = backRate(s) / this.time, gr = glideRate(s);
    for (let k = 0; k < 3; k++) {
      this.o[k] = this.goal[k] + this.x0[k] * b + this.v0[k] * g;
      this.speed[k] = this.x0[k] * br + this.v0[k] * gr;
    }
  }

  /** the drawn foot takes the share `w` of the speed of the floor while the pose moves by (dx, dz) */
  brake(dx: number, dz: number, w: number, dt: number) {
    if (w <= 0) { if (this.braked) this.free(0.16, 0); return; }
    // the way back of the offset stops too
    const { o, goal, speed } = this, x = (dx + speed[0] * dt) * w, z = (dz + speed[1] * dt) * w;
    this.braked = true;
    goal[0] -= x; goal[1] -= z;
    o[0] -= x; o[1] -= z;
    speed[0] -= x / dt; speed[1] -= z / dt;
  }
}

const h = vec(3), b = vec(3), a = vec(3), l = vec(3), rot = identity(1), turn = identity(1), up = vec(1);

export class Feet {
  readonly feet = [new Foot(), new Foot()] as const;
  /** result: ankles [left, right] and rotations of the feet, in the world */
  readonly ankle = vec(6);
  readonly q = identity(2);
  /** place of the pelvis moved with the feet: x, z */
  readonly shift = vec(4);
  /** impacts of this update: x, z, strength (0 = none), for [left, right] */
  readonly strike = vec(6);
  private fresh = true;
  private stood = true;
  private flying = false;
  /** he is about to jump */
  takesOff = false;

  constructor(private readonly rig: RigData) {}

  reset() { this.fresh = true; }

  /**
   * `contact`: feet that the movement puts on the floor; `landIn`: seconds before the others land; `swing`: 0..1, progress of their swing;
   * `standing`: small steps allowed. (lx, lz) = displacement of the feet due to the lean of the body; `lock` = false for the athletes seen
   * from far away.
   */
  update(pose: Pose, root: Root, rootQ: Vec, contact: readonly boolean[], landIn: readonly number[], swing: readonly number[], standing: boolean, lx: number, lz: number, dt: number, lock: boolean) {
    const { rig, ankle, q } = this;
    this.strike.fill(0);
    for (let f = 0; f < 2; f++) {
      const s = this.feet[f], i = f * 3;
      // the foot of the pose in the world
      qRotate(a, 0, rootQ, 0, pose.foot[i], pose.foot[i + 1], pose.foot[i + 2]);
      const ax = a[0] + root.x + lx, ay = a[1] + root.y, az = a[2] + root.z + lz;
      qMul(rot, 0, rootQ, 0, pose.footQ, f * 4);
      qRotate(h, 0, rot, 0, rig.heel[i], rig.heel[i + 1], rig.heel[i + 2]);
      qRotate(b, 0, rot, 0, rig.ball[i], rig.ball[i + 1], rig.ball[i + 2]);
      const low = Math.min(a[1] + h[1], a[1] + b[1]); // lowest point of the sole above the feet line of the player
      // heading from the left axis of the foot: still known when the foot stands on its toes
      qRotate(l, 0, rot, 0, 1, 0, 0);
      const heading = Math.atan2(-l[2], l[0]);

      const down = contact[f] && !root.air && low < 0.07;
      if (this.fresh || !lock) {
        s.o.fill(0); s.speed.fill(0); s.t = s.time = 1; s.lift = 0; s.height.reset();
        s.planted = lock && down; s.age = 1; s.ground[0] = down ? 1 : 0; s.ground[1] = 0;
      } else if (dt > 0) {
        const other = this.feet[1 - f];
        // he stops with a foot in the air: it ends as a small step
        if (standing && !this.stood && !s.planted && !s.step && !root.air) s.free(0.26, 0.03);
        // both feet have left the floor: they go back to the pose
        if (root.air && !this.flying && !s.planted) s.free(0.2, 0, 0, 0, 0, TAKE_OFF_RISE);
        if (s.planted) {
          s.age += dt;
          if (!down) {
            // at a take-off the pose may already be high above the foot: it does not jump there
            if (root.air || this.takesOff) s.free(0.22, 0, 0, 0, 0, TAKE_OFF_RISE);
            else s.free(Math.min(0.4, Math.max(0.12, landIn[f] * 0.92)), 0);
            s.relax(dt);
          }
        } else {
          s.relax(dt);
          if (!standing) {
            // a foot that should already be on the floor (an action has just started) lands when it gets there
            const fall = (s.was[2] - low) / dt, soon = root.air ? 1 : contact[f] ? Math.max(s.step ? s.time - s.t : 0, (low - 0.02) / Math.max(0.35, fall)) : landIn[f];
            s.brake(ax + b[0] - s.was[0], az + b[2] - s.was[1], ease(1 - Math.min(1, Math.max(0, soon) / SOFT)), dt);
          }
          const arrived = standing || s.step ? s.t >= s.time : s.t >= Math.min(s.time, 0.08);
          if (down && arrived) {
            s.land();
            this.strike[i] = ax + b[0] + s.o[0]; this.strike[i + 1] = az + b[2] + s.o[1];
            this.strike[i + 2] = Math.min(1, 0.12 + root.speed * 0.09 + root.impact * 0.16);
          }
        }
        if (s.planted) {
          // stops the point of contact, softly during the first images of the contact
          const k = Math.min(1, 0.45 + s.age / 0.035);
          const d = wrap(heading - s.heading) * k;
          const oldYaw = s.o[2], oldX = s.o[0], oldZ = s.o[1];
          // a foot twisted too far under the body turns on its ball
          s.o[2] = softClamp(wrap(oldYaw - d), PIVOT, 0.6);
          const c = Math.cos(s.o[2]), n = Math.sin(s.o[2]);
          const hx = h[0] - b[0], hz = h[2] - b[2];
          const heelX = ax + b[0] + oldX + hx * c + hz * n, heelZ = az + b[2] + oldZ + hz * c - hx * n;
          const ballX = ax + b[0] + oldX, ballZ = az + b[2] + oldZ;
          const onHeel = clamp01(0.5 + (b[1] - h[1]) / 0.03);
          s.o[0] -= ((heelX - s.heel[0]) * onHeel + (ballX - s.ball[0]) * (1 - onHeel)) * k;
          s.o[1] -= ((heelZ - s.heel[2]) * onHeel + (ballZ - s.ball[2]) * (1 - onHeel)) * k;
          s.speed[0] = (s.o[0] - oldX) / dt; s.speed[1] = (s.o[1] - oldZ) / dt; s.speed[2] = wrap(s.o[2] - oldYaw) / dt;

          const e = Math.hypot(s.o[0], s.o[1]), t = Math.abs(s.o[2]);
          if (standing) {
            // one foot after the other; the second one follows as soon as the first one has moved
            const need = Math.max(e / FAR, t / TURNED), theirs = Math.max(Math.hypot(other.o[0], other.o[1]) / FAR, Math.abs(other.o[2]) / TURNED);
            const follows = other.age < 0.12 && other.planted;
            if (!other.moving && s.age > 0.05 && (need > 1 || (follows && need > 0.45)) && need >= theirs * (follows ? 0 : 1)) {
              const hurry = Math.min(1, Math.max(0, need - 1) * 0.35 + root.speed * 0.6 + Math.abs(root.turn[0]) * 0.09);
              const time = STEP_TIME * (1 - 0.32 * hurry);
              // lands a little ahead of the pose when the body is moving or turning
              s.free(time, STEP_LIFT * (0.6 + 0.4 * Math.min(1, need)), root.vx[0] * 0.13, root.vz[0] * 0.13, -softTurn(root.turn[0] * 0.1));
            }
          } else if (e > (this.takesOff ? TAKE_OFF : LONGEST)) {
            // the body moves more than the gesture: one more step, a little ahead of the pose
            const mx = (ax + b[0] - s.was[0]) / dt, mz = (az + b[2] - s.was[1]) / dt, m = 0.16 / Math.max(0.8, Math.hypot(mx, mz));
            s.free(0.19, 0.045, mx * m, mz * m);
          }
        }
        spring(s.ground, 0, s.planted ? 1 : 0, 34, dt);
      }
      // height: on the floor during a contact, never through it, a little above it in the middle of a swing
      // (it goes up at once, even when the cycle stands still in a change of direction)
      const m = swing[f] > 0 ? (swing[f] < 0.5 ? Math.max(swing[f], Math.min(0.5, s.t / 0.16)) : swing[f]) : 0;
      const u = (2 * m - 1) ** 2, bell = m > 0 ? 1 - u * u * u : 0;
      const rise = s.moving && s.lift > 0 ? s.lift * 16 * ((s.t / s.time) * (1 - s.t / s.time)) ** 2 : 0;
      up[0] = s.planted ? -low : root.air ? softPlus(-low, 0.012) : softPlus(CLEAR * bell - low, 0.008) + rise;
      s.height.follow(up, dt);

      // drawn foot: turned about its ball, moved, put on the floor
      const c = Math.cos(s.o[2]), n = Math.sin(s.o[2]);
      const rx = -b[0], rz = -b[2]; // from the ball of the foot to the ankle
      ankle[i] = ax + b[0] + s.o[0] + rx * c + rz * n;
      ankle[i + 1] = ay + Math.max(-low, s.height.value[0]);
      ankle[i + 2] = az + b[2] + s.o[1] + rz * c - rx * n;
      qAxis(turn, 0, 0, 1, 0, s.o[2]);
      qMul(rot, 0, turn, 0, rot, 0);
      copy4(q, f * 4, rot, 0);
      s.heading = heading;
      s.was[0] = ax + b[0]; s.was[1] = az + b[2]; s.was[2] = low;
      s.ball[0] = ax + b[0] + s.o[0]; s.ball[2] = az + b[2] + s.o[1];
      const hx = h[0] - b[0], hz = h[2] - b[2];
      s.heel[0] = s.ball[0] + hx * c + hz * n; s.heel[2] = s.ball[2] + hz * c - hx * n;
    }

    // the hips stay between the feet: they follow a part of the offsets, and the foot that carries the body during a small step
    const [fl, fr] = this.feet;
    let tx = (fl.o[0] + fr.o[0]) * 0.17, tz = (fl.o[1] + fr.o[1]) * 0.17;
    if (standing && fl.moving !== fr.moving && lock) {
      const carry = fl.moving ? 1 : 0, k = 0.13 * Math.min(1, (fl.moving ? fl.lift : fr.lift) / STEP_LIFT);
      tx += (ankle[carry * 3] - root.x) * k; tz += (ankle[carry * 3 + 2] - root.z) * k;
    }
    if (this.fresh || !lock) { this.shift[0] = tx; this.shift[2] = tz; this.shift[1] = this.shift[3] = 0; }
    else { spring(this.shift, 0, tx, 14, dt); spring(this.shift, 2, tz, 14, dt); }
    this.fresh = !lock;
    this.stood = standing;
    this.flying = root.air;
  }

  /** a leg cannot reach its foot any more: the foot lets go */
  release(f: number, standing: boolean) {
    const s = this.feet[f];
    if (s.planted) s.free(standing ? 0.2 : 0.16, standing ? 0.04 : 0.02);
  }
}

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const softTurn = (v: number) => Math.max(-0.5, Math.min(0.5, v));
