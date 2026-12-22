/**
 * Arms: what the hands must touch. The clips give the gesture; here each hand gets at most one goal in the world (ball, opponent,
 * release point), the trunk helps when the arm is too short, then the arms are solved.
 *
 * The correction of a hand is kept in the frame of the player. When a goal appears, changes or disappears, the correction goes from the old
 * one to the new one on a minimum-jerk curve: a hand never jumps.
 */
import { Act, SaveVar, isPass, isShot } from '../../shared/actions';
import { BALL, GRAVITY } from '../../shared/constants';
import { HAND_AT_KEY } from '../../shared/handpoints';
import { Stance } from '../../shared/types';
import type { PlayerFrame } from '../../shared/types';
import type { AnimContext } from '../types';
import { ARM, B, Body, HAND, NB } from './pose';
import type { Pose, RigData } from './pose';
import type { Clip, ClipLibrary } from './clips';
import type { ActionLayer } from './actions';
import { layUpper } from './actions';
import type { Locomotion } from './locomotion';
import { solveLimb } from './ik';
import { Passage } from './inertia';
import { copy4, ease, identity, qAxis, qBetween, qInvMul, qMul, qPow, qRotate, qTwist, qUnrotate, qMulInv, ramp, softClamp, softPlus, spring, vec } from './quat';
import type { Root } from './root';

/** what a hand is doing: a change of number starts a transition */
const enum Task { None = 0, Hold, Catch, Throw, Bounce, Save, Contact, Steal, Point }

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);

class Arm {
  task: Task = Task.None;
  /** share of the way to the goal, 0..1 */
  w = 0;
  /** progress of the whole limb towards a save, 0..1 */
  reach = 0;
  /** goal of the palm in the world */
  readonly goal = vec(3);
  /** direction of the palm: wanted (world), weight */
  readonly face = vec(3);
  turn = 0;
  /** correction in the frame of the player: 3 numbers for the place of the wrist, 3 for the orientation of the hand (rotation vector) */
  readonly wanted = vec(6);
  readonly used = new Passage(6, 14);
  last: Task = Task.None;

  reset() { this.task = this.last = Task.None; this.w = this.turn = 0; this.wanted.fill(0); this.used.reset(); }
}

const a = vec(3), b = vec(3), b3 = vec(3), c = vec(3), q = identity(1), r = identity(1), local = identity(1), twist = identity(1), swing = identity(1);

export class Hands {
  readonly arms = [new Arm(), new Arm()] as const;
  /** ball in the hands: centre in the world, true while he holds it */
  readonly ball = vec(3);
  holds = false;
  /** gap between the ball of the simulation and the hand when the ball was taken, frame of the player */
  private readonly gap = vec(3);
  private gapT = 1;
  /** both hands on the ball, ball in the hand while running, ball dribbled, held away from an opponent: [value, rate] */
  readonly two = vec(2);
  readonly carry = vec(2);
  readonly bounce = vec(2);
  private readonly guard = vec(4);
  /** hands on the opponent */
  private readonly touch = vec(2);
  private touchFor = 0;
  /** seconds with the ball */
  private since = 0;
  private bouncePhase = 0;
  private dribbling = false;
  /** help of the trunk, frame of the player: shift of the pelvis (x, z), bend towards the goal; twist of the chest towards the target */
  readonly shift = vec(6);
  readonly bend = vec(6);
  readonly twist = vec(2);
  /** the leg that goes to a low ball: side (-1 = none), place of the ball in the frame of the player (left, up, ahead) */
  foot = -1;
  readonly footGoal = vec(3);
  /** way that the clip still gives to the hands before the key (frame of the player): only what will be missing then is corrected */
  private lead: Float64Array | null = null;
  /** difference between the ball and what the goalkeeper has read, x y z: [value, rate] */
  private readonly read = vec(6);
  /** direction of the shot that he goes to meet; 1 when it is known */
  private readonly line = vec(4);
  private readonly carryClip: Clip;
  private readonly carryTwo: Clip;
  private readonly bounceClip: Clip;
  private readonly rootQ = identity(1);

  constructor(lib: ClipLibrary, private readonly rig: RigData) {
    this.carryClip = lib.get('carry')!;
    this.carryTwo = lib.get('carry_two')!;
    this.bounceClip = lib.get('dribble')!;
  }

  reset() {
    this.arms[0].reset(); this.arms[1].reset();
    for (const s of [this.two, this.carry, this.bounce, this.guard, this.touch, this.shift, this.bend, this.twist, this.gap]) s.fill(0);
    this.gapT = 1; this.holds = false; this.since = 0; this.touchFor = 0; this.dribbling = false; this.foot = -1;
    this.fresh = true;
  }
  private fresh = true;

  /* ---------------------------------------------------------------- ball in the pose */

  /** arms of a player who carries or bounces the ball, over the pose of the locomotion */
  dress(pose: Pose, tmp: Pose, p: PlayerFrame, ctx: AnimContext, root: Root, loco: Locomotion, left: boolean, dt: number) {
    const has = p.ball && p.dribble < 0, bounces = p.dribble >= 0;
    this.since = p.ball ? this.since + dt : 0;
    const near = p.ball ? this.nearest(p, ctx) : 9;
    // both hands on the ball: just caught, slow, or an opponent is close; one hand when he runs
    const both = this.since < 0.3 || near < 1.7 || root.speed < 2.6 ? 1 : 0;
    if (this.fresh) { this.carry[0] = has ? 1 : 0; this.bounce[0] = bounces ? 1 : 0; this.two[0] = both; this.fresh = false; }
    spring(this.carry, 0, has ? 1 : 0, has ? 13 : 10, dt);
    spring(this.bounce, 0, bounces ? 1 : 0, 15, dt);
    spring(this.two, 0, has ? both : 0, 9, dt);
    if (bounces) this.bouncePhase = p.dribble;
    else if (this.bounce[0] > 0.003) this.bouncePhase = Math.min(1, this.bouncePhase + dt * 1.2); // the arm ends its movement
    this.dribbling = bounces;

    const k = clamp01(this.carry[0]), both01 = clamp01(this.two[0]);
    const run = loco.amount;
    if (k > 0.002) {
      const one = this.carryClip, pair = this.carryTwo;
      // the arms swing with the legs; standing still, they rest near the middle of the swing
      if (both01 < 0.999) { one.sample(tmp, loco.phase * one.duration, left); tmp.toRig(this.rig); layUpper(pose, tmp, k * (1 - both01), 0.35 + 0.4 * run, 0); }
      if (both01 > 0.001) { pair.sample(tmp, pair.loop ? loco.phase * pair.duration : 0, left); tmp.toRig(this.rig); layUpper(pose, tmp, k * both01, 0.3 + 0.3 * run, 0); }
    }
    const d = clamp01(this.bounce[0]);
    if (d > 0.002) {
      const clip = this.bounceClip;
      clip.sample(tmp, this.bouncePhase * clip.duration, left);
      tmp.toRig(this.rig);
      layUpper(pose, tmp, d, 0.55, 0);
    }
  }

  /** distance to the closest opponent, and direction away from him (smoothed): the body goes between him and the ball */
  private nearest(p: PlayerFrame, ctx: AnimContext) {
    let best = 9;
    for (const o of ctx.players) {
      if (!o.on || o.side === p.side) continue;
      const d = Math.hypot(o.x - p.x, o.z - p.z);
      if (d < best) { best = d; c[0] = o.x - p.x; c[2] = o.z - p.z; }
    }
    return best;
  }

  /* ---------------------------------------------------------------- goals */

  /** chooses the goal of each hand for this image. `left` = left handed (or mirrored) */
  plan(p: PlayerFrame, ctx: AnimContext, root: Root, layer: ActionLayer, left: boolean, dt: number) {
    const main = left ? 0 : 1, [l0, l1] = this.arms, arm = this.arms[main], other = this.arms[1 - main];
    const { act } = p, toKey = p.actKey - p.actT, cy = Math.cos(root.yaw), sy = Math.sin(root.yaw), k = this.rig.scale;
    for (const s of this.arms) { s.task = Task.None; s.w = 0; s.turn = 0; }
    this.foot = -1;
    this.lead = layer.active && !layer.keyed ? layer.palmLead : null;
    qAxis(this.rootQ, 0, 0, 1, 0, Math.PI / 2 - root.yaw);
    let wantTwist = 0, throwing = false;

    const ball = ctx.ball;
    const point = (s: Arm, task: Task, x: number, y: number, z: number, w: number) => { s.task = task; s.goal[0] = x; s.goal[1] = y; s.goal[2] = z; s.w = w; };

    /* the two hands on the opponent: the one on the side of his throwing arm goes to the shoulder, the other one to the hip */
    const tackles = act === Act.Tackle && toKey > -0.25;
    const rival = this.rival(p, ctx, tackles);
    this.touchFor = rival && (p.contact >= 0 || tackles) ? 0.18 : Math.max(0, this.touchFor - dt);
    const free = !p.ball && (act === Act.None || act === Act.Tackle) && p.stance !== Stance.Keeper;
    spring(this.touch, 0, this.touchFor > 0 && free ? 1 : 0, tackles ? 17 : 11, dt);
    const touch = clamp01(this.touch[0]);
    if (touch > 0.003 && rival && free) {
      const dx = p.x - rival.x, dz = p.z - rival.z, d = Math.max(0.05, Math.hypot(dx, dz));
      const ux = dx / d, uz = dz / d;
      const armSide = rival.hand === 'L' ? -1 : 1;
      // left of the defender against the throwing side of the attacker: 1 = his left hand meets the throwing arm
      const lx = sy, lz = -cy, facing = clamp((lx * -Math.sin(rival.yaw) + lz * Math.cos(rival.yaw)) * armSide * 1.6, -1, 1);
      const w = touch * (1 - ramp(d, 1.15, 1.6));
      for (let s = 0; s < 2; s++) {
        const side = s === 0 ? 1 : -1, up = side * facing; // 1 = shoulder and arm, -1 = hip
        const out = 0.2 - 0.02 * up;
        point(this.arms[s], Task.Contact,
          rival.x + ux * (0.13 - 0.02 * up) + lx * side * out, rival.y + (1.17 + 0.15 * up) * k, rival.z + uz * (0.13 - 0.02 * up) + lz * side * out, w);
        const f = this.arms[s];
        f.face[0] = -ux * 0.9 - lx * side * 0.45; f.face[1] = 0; f.face[2] = -uz * 0.9 - lz * side * 0.45; f.turn = w * 0.75;
      }
    }

    /* ball held: the hand or the hands stay on it, away from the opponent */
    const holding = p.ball && p.dribble < 0;
    const rel = (x: number, z: number) => { a[0] = x * sy - z * cy; a[2] = x * cy + z * sy; }; // world to player: +X left, +Z forward
    let gx = 0, gz = 0;
    if (holding && act !== Act.Held) {
      const d = this.nearest(p, ctx);
      if (d < 1.9) { rel(c[0] / Math.max(0.2, d), c[2] / Math.max(0.2, d)); const f = 1 - ramp(d, 0.7, 1.9); gx = -a[0] * 0.15 * f; gz = -a[2] * 0.09 * f; }
    }
    spring(this.guard, 0, gx, 7, dt);
    spring(this.guard, 2, gz, 7, dt);

    /* catch and pick-up: the hands go to the real point of the ball */
    if ((act === Act.Catch || act === Act.Pickup) && toKey > 0 && !p.ball) {
      let x = p.tx, y = p.ty, z = p.tz;
      const far = Math.hypot(x - p.x, z - p.z);
      const flying = ball.owner < 0;
      if (far > 2 || !(y > 0)) { // no point given: the ball where it will be at the key
        x = ball.x + ball.vx * toKey; z = ball.z + ball.vz * toKey; y = Math.max(BALL.radius, ball.y + ball.vy * toKey - 0.5 * GRAVITY * toKey * toKey);
      }
      if (flying && Math.hypot(x - p.x, z - p.z) < 1.7) {
        const w = ease(1 - toKey / Math.min(0.26, Math.max(0.12, p.actKey)));
        rel(x - p.x, z - p.z);
        // far to one side only the arm of this side goes there
        const wide = ramp(Math.abs(a[0]), 0.55, 0.85), sideIsLeft = a[0] > 0;
        for (let s = 0; s < 2; s++) {
          const near = (s === 0) === sideIsLeft;
          point(this.arms[s], Task.Catch, x, y, z, w * (near ? 1 : 1 - 0.75 * wide));
        }
      }
    }

    /* throw: the ball leaves the hand exactly where the simulation lets it go */
    if ((isPass(act) || isShot(act)) && toKey > 0) {
      throwing = true;
      const h = HAND_AT_KEY[act], w = ease(1 - toKey / Math.min(0.24, Math.max(0.08, p.actKey * 0.9)));
      if (h && p.ball) {
        const side = left ? -1 : 1, f = h[0] * k, s = h[2] * k * side;
        // where the body will be at the key: the point moves with it
        point(arm, Task.Throw, p.x + cy * f - sy * s, p.y + h[1] * k, p.z + sy * f + cy * s, w);
      }
    }
    if (isPass(act) && act !== Act.PassWrist && act !== Act.PassBehind) {
      const d = Math.hypot(p.tx - p.x, p.tz - p.z);
      if (d > 0.8) {
        rel((p.tx - p.x) / d, (p.tz - p.z) / d);
        const off = clamp(Math.atan2(a[0], a[2]), -1.1, 1.1);
        wantTwist = off * 0.55 * (toKey > 0 ? ease(1 - toKey / 0.2) : 1 - ease(-toKey / 0.3));
      }
    }

    /* dribble: the palm goes with the ball at the top, leaves it when it falls, comes back to it when it rises */
    if (this.dribbling) {
      const f = p.dribble, w = f < 0.5 ? 1 - ease((f - 0.06) / 0.2) : ease((f - 0.66) / 0.15);
      if (w > 0) point(arm, Task.Bounce, ball.x, ball.y, ball.z, w * clamp01(this.bounce[0] * 1.15));
      else arm.task = Task.Bounce;
    }

    /* goalkeeper: the limb on the side of the ball touches it at the key */
    if (act === Act.Save && toKey > 0 && layer.active) this.save(p, ctx, layer, point, cy, sy, k, toKey, dt);

    /* one hand goes to the ball of the opponent, or to a pass */
    if (act === Act.Steal && toKey > 0) {
      const s = layer.mirror ? 0 : 1, near = Math.hypot(ball.x - p.x, ball.z - p.z) < 1.3;
      const x = near ? ball.x : p.tx, y = near ? ball.y : p.ty, z = near ? ball.z : p.tz;
      if (Math.hypot(x - p.x, z - p.z) < 1.5) point(this.arms[s], Task.Steal, x, y, z, 0.92 * ease(1 - toKey / Math.min(0.2, Math.max(0.1, p.actKey))));
    }
    /* block: the wall of the arms leans towards the ball */
    if (act === Act.Block && toKey > -0.3) {
      const d = Math.max(0.6, Math.hypot(ball.x - p.x, ball.z - p.z));
      rel((ball.x - p.x) / d, (ball.z - p.z) / d);
      wantTwist = clamp(Math.atan2(a[0], Math.max(0.2, a[2])), -0.5, 0.5) * 0.6;
    }

    /* referee who points at a goal */
    if (act === Act.RefDirection && toKey < 0.3) {
      const s = layer.mirror ? 0 : 1, dir = Math.sign(p.tx - p.x) || 1;
      const w = ease(1 - toKey / 0.3) * (1 - ease((p.actT - p.actDur + 0.45) / 0.4));
      if (w > 0) point(this.arms[s], Task.Point, p.x + dir * 2, p.y + 1.5 * k, p.z, w);
    }

    if (holding && !throwing && arm.task === Task.None) arm.task = other.task = Task.Hold;
    spring(this.twist, 0, wantTwist, 16, dt);
    void l0; void l1;
  }

  /** opponent in contact, or target of a tackle */
  private rival(p: PlayerFrame, ctx: AnimContext, tackles: boolean): PlayerFrame | null {
    if (p.contact >= 0) {
      const o = ctx.players[p.contact]?.slot === p.contact ? ctx.players[p.contact] : ctx.players.find((e) => e.slot === p.contact);
      if (o && o.on && o.side !== p.side) return (this.partner = o);
    }
    if (tackles) {
      let best = 1.6;
      for (const o of ctx.players) {
        if (!o.on || o.side === p.side) continue;
        const d = Math.hypot(o.x - p.x, o.z - p.z);
        if (d < best) { best = d; this.partner = o; }
      }
      if (best < 1.6) return this.partner;
    }
    return this.touchFor > 0 ? this.partner : null;
  }
  private partner: PlayerFrame | null = null;

  private save(p: PlayerFrame, ctx: AnimContext, layer: ActionLayer, point: (s: Arm, t: Task, x: number, y: number, z: number, w: number) => void, cy: number, sy: number, k: number, toKey: number, dt: number) {
    const v = p.actVar, w = ease(1 - toKey / Math.max(0.1, p.actKey));
    let x = p.tx, y = p.ty, z = p.tz;
    if (Math.hypot(x - p.x, z - p.z) > 2.2) return;
    // the simulation gives what the goalkeeper has read; the last instants belong to the real ball when he is right
    const b = ctx.ball, r = this.read, line = this.line, speed = Math.hypot(b.vx, b.vy, b.vz);
    if (p.actT < 0.03) { r.fill(0); line[0] = -cy; line[1] = 0; line[2] = -sy; line[3] = 0; }
    // once touched, the ball goes elsewhere: the hands stay where they have met it
    if (b.shot && speed > 4 && (p.x - b.x) * b.vx + (p.z - b.z) * b.vz > 0) {
      const vx = b.vx / speed, vy = b.vy / speed, vz = b.vz / speed, far = (x - b.x) * vx + (y - b.y) * vy + (z - b.z) * vz;
      const ex = b.x + vx * far - x, ey = b.y + vy * far - y, ez = b.z + vz * far - z, trust = 1 - ramp(Math.hypot(ex, ey, ez), 0.1, 0.35);
      spring(r, 0, ex * trust, 40, dt); spring(r, 2, ey * trust, 40, dt); spring(r, 4, ez * trust, 40, dt);
      const f = line[3] ? 1 - Math.exp(-40 * dt) : 1;
      line[0] += (vx - line[0]) * f; line[1] += (vy - line[1]) * f; line[2] += (vz - line[2]) * f; line[3] = 1;
    }
    const ux = line[0], uy = line[1], uz = line[2];
    x += r[0]; y += r[2]; z += r[4];
    const dx = x - p.x, dz = z - p.z, side = dx * sy - dz * cy; // + = to his left
    const reachLeft = v === SaveVar.HighLeft || v === SaveVar.MidLeft || v === SaveVar.LowLeft ? 1 : v === SaveVar.HighRight || v === SaveVar.MidRight || v === SaveVar.LowRight ? 0 : -1;
    const both = v === SaveVar.Body || v === SaveVar.LowCentre, s = reachLeft >= 0 ? (reachLeft === 1 ? 0 : 1) : side > 0 ? 0 : 1;
    // the ball comes along its line and can be met anywhere on it: nearest point to the palm of the clip at its key (middle of both palms for
    // the body), so the hands stay where the gesture has them, in front of him
    const key = layer.palmKey;
    if (both) for (let i = 0; i < 3; i++) b3[i] = (key[i] + key[i + 3]) / 2; else for (let i = 0; i < 3; i++) b3[i] = key[s * 3 + i];
    qRotate(a, 0, this.rootQ, 0, b3[0], b3[1], b3[2]);
    const early = clamp(-((p.x + a[0] - x) * ux + (p.y + a[1] - y) * uy + (p.z + a[2] - z) * uz), -0.1, 0.6);
    x -= ux * early; y -= uy * early; z -= uz * early;
    if (both) {
      for (const arm of this.arms) point(arm, Task.Save, x, Math.max(y, 0.2), z, w);
      return;
    }
    const low = v === SaveVar.LowLeft || v === SaveVar.LowRight;
    if (!low) { point(this.arms[s], Task.Save, x, y, z, w); return; }
    // on the floor the foot closes the corner and the hand is above it
    const above = Math.max(y, 0.3 * k);
    point(this.arms[s], Task.Save, x, above, z, w * (0.35 + 0.65 * ramp(y, 0.12, 0.4)));
    this.foot = s;
    this.arms[s].reach = w;
    this.footGoal[0] = (x - p.x) * sy - (z - p.z) * cy; this.footGoal[1] = y; this.footGoal[2] = (x - p.x) * cy + (z - p.z) * sy;
  }

  /** a = where the palm must be now to be on its goal at the key instant, if the clip does the rest */
  private aim(s: number) {
    const u = this.arms[s], l = this.lead;
    if (l && (u.task === Task.Throw || u.task === Task.Catch || u.task === Task.Save || u.task === Task.Steal)) qRotate(a, 0, this.rootQ, 0, l[s * 3], l[s * 3 + 1], l[s * 3 + 2]);
    else a.fill(0);
    for (let k = 0; k < 3; k++) a[k] = u.goal[k] - a[k];
  }

  /* ---------------------------------------------------------------- help of the trunk */

  /** moves the pelvis and bends the back towards the goals that the arms alone cannot reach; `most` = longest shift of the pelvis */
  lean(body: Body, dt: number, most: number, bendMost: number) {
    const { p, w } = body, rig = this.rig;
    let sum = 0, tx = 0, ty = 0, tz = 0;
    for (let s = 0; s < 2; s++) {
      const arm = this.arms[s];
      if (arm.w <= 0 || arm.task === Task.Hold || arm.task === Task.Throw || arm.task === Task.Point || arm.task === Task.Bounce) continue;
      const hand = HAND[s] * 4, i = s * 3, sh = (ARM[s] + 1) * 3;
      qRotate(b, 0, w, hand, rig.palm[i], rig.palm[i + 1], rig.palm[i + 2]);
      this.aim(s);
      const x = a[0] - b[0] - p[sh], y = a[1] - b[1] - p[sh + 1], z = a[2] - b[2] - p[sh + 2];
      const d = Math.sqrt(x * x + y * y + z * z) || 1, over = softPlus(d - rig.armLength[2] * 0.9, 0.05) * arm.w;
      // too close is a problem as well: the body gives way
      const under = softPlus(rig.armLength[2] * 0.42 - d, 0.05) * arm.w;
      const m = (over - under) / d;
      tx += x * m; ty += y * m; tz += z * m; sum++;
    }
    if (sum > 1) { tx /= sum; ty /= sum; tz /= sum; }
    // in the frame of the player, smoothed: the goal is reached because the arm does the rest
    qUnrotate(b, 0, this.rootQ, 0, tx, ty, tz);
    const flat = Math.hypot(b[0], b[2]);
    const k = flat > 1e-6 ? Math.min(flat * 0.5, most) / flat : 0;
    const active = sum > 0 ? 24 : 8;
    spring(this.shift, 0, b[0] * k, active, dt);
    spring(this.shift, 2, clamp(b[1] * 0.35, -0.16, 0.05), active, dt);
    spring(this.shift, 4, b[2] * k, active, dt);
    const h = Math.max(0.3, p[B.neck * 3 + 1] - p[1]);
    // bend of the back: towards the goal on the sides and in front, forwards for a low ball
    spring(this.bend, 0, clamp((b[0] * 0.62) / h, -bendMost, bendMost), active, dt);
    spring(this.bend, 2, clamp((b[2] * 0.62 + Math.max(0, -b[1]) * 0.8) / h, -bendMost * 0.5, bendMost * 1.3), active, dt);
  }

  /* ---------------------------------------------------------------- arms */

  /** solves the arms; `root` rotation = frame of the player */
  solve(body: Body, p: PlayerFrame, ctx: AnimContext, left: boolean, dt: number) {
    const main = left ? 0 : 1, { rootQ, rig } = this, { w, p: pos } = body;
    const arm = this.arms[main], other = this.arms[1 - main];

    // ball between the hands: from the palms of the pose, moved away from the opponent
    const holding = p.ball && p.dribble < 0, both = clamp01(this.two[0]);
    if (arm.task === Task.Hold) {
      const m = main * 3, o = (1 - main) * 3;
      body.point(a, 0, HAND[main], rig.palm, m);
      body.point(b, 0, HAND[1 - main], rig.palm, o);
      qRotate(c, 0, rootQ, 0, this.guard[0], 0, this.guard[2]);
      const h = both * 0.5;
      for (let i = 0; i < 3; i++) arm.goal[i] = other.goal[i] = a[i] + (b[i] - a[i]) * h + c[i];
      arm.w = 1; other.w = both;
    }

    for (let s = 0; s < 2; s++) this.correct(body, s, dt);

    // hands out of the trunk and of each other, then the arms
    for (let s = 0; s < 2; s++) {
      const u = this.arms[s], h = HAND[s];
      const v = u.used.value, turned = Math.abs(v[3]) + Math.abs(v[4]) + Math.abs(v[5]);
      qRotate(a, 0, rootQ, 0, v[0], v[1], v[2]);
      let x = pos[h * 3] + a[0], y = pos[h * 3 + 1] + a[1], z = pos[h * 3 + 2] + a[2];
      if (turned > 1e-5) {
        qRotate(b, 0, rootQ, 0, v[3], v[4], v[5]);
        const l = Math.sqrt(b[0] * b[0] + b[1] * b[1] + b[2] * b[2]);
        qAxis(q, 0, b[0] / l, b[1] / l, b[2] / l, l);
        qMul(w, h * 4, q, 0, w, h * 4);
      }
      this.keepOut(body, s, x, y, z);
      x += c[0]; y += c[1]; z += c[2];
      // never through the shoulder: a goal too close is pushed away in the direction of the arm of the pose
      const sh = (ARM[s] + 1) * 3, near = rig.armLength[2] * 0.42;
      const gx = x - pos[sh], gy = y - pos[sh + 1], gz = z - pos[sh + 2], close = near - Math.sqrt(gx * gx + gy * gy + gz * gz);
      if (close > -0.06) {
        const ox = pos[h * 3] - pos[sh], oy = pos[h * 3 + 1] - pos[sh + 1], oz = pos[h * 3 + 2] - pos[sh + 2], d = Math.sqrt(ox * ox + oy * oy + oz * oz);
        const m = Math.max(0, softPlus(close, 0.06) - softPlus(near - d, 0.06)) / Math.max(0.05, d);
        x += ox * m; y += oy * m; z += oz * m;
      }
      const move = Math.abs(x - pos[h * 3]) + Math.abs(y - pos[h * 3 + 1]) + Math.abs(z - pos[h * 3 + 2]);
      if (move > 1e-5 || turned > 1e-5) {
        // the bend that the wrist already has in the pose is always allowed
        qInvMul(local, 0, w, (h - 1) * 4, w, h * 4);
        qTwist(twist, 0, local, 0, rig.axis[(h - 1) * 3], rig.axis[(h - 1) * 3 + 1], rig.axis[(h - 1) * 3 + 2]);
        qMulInv(swing, 0, local, 0, twist, 0);
        const bent = turned > 1e-5 ? 0 : 2 * Math.acos(Math.min(1, Math.abs(swing[3])));
        this.shoulder(body, s, x, y, z);
        solveLimb(body, ARM[s] + 1, x, y, z);
        this.wrist(body, s, x, y, z, bent);
      }
    }

    // ball drawn in the hand
    if (holding) {
      const m = main * 3, o = (1 - main) * 3;
      body.point(a, 0, HAND[main], rig.palm, m);
      body.point(b, 0, HAND[1 - main], rig.palm, o);
      const share = arm.task === Task.Hold ? both * 0.5 * both : 0;
      for (let i = 0; i < 3; i++) this.ball[i] = a[i] + (b[i] - a[i]) * share;
      if (!this.holds) {
        // taken now: starts exactly where the simulation had it
        const g = ctx.ball;
        qUnrotate(this.gap, 0, rootQ, 0, g.x - this.ball[0], g.y - this.ball[1], g.z - this.ball[2]);
        this.gapT = Math.hypot(this.gap[0], this.gap[1], this.gap[2]) > 0.9 ? 1 : 0;
      } else this.gapT = Math.min(1, this.gapT + dt / 0.16);
      if (this.gapT < 1) {
        const f = 1 - ease(this.gapT);
        qRotate(a, 0, rootQ, 0, this.gap[0] * f, this.gap[1] * f, this.gap[2] * f);
        for (let i = 0; i < 3; i++) this.ball[i] += a[i];
      }
    }
    this.holds = holding;
  }

  /** correction of one hand towards its goal, with a smooth passage from the last goal */
  private correct(body: Body, s: number, dt: number) {
    const u = this.arms[s];
    if (u.task !== u.last) {
      // a hand that has met the ball stays with it a little longer
      u.used.start(u.last === Task.Catch ? 0.24 : u.last === Task.Save ? 0.26 : u.last === Task.Throw ? 0.2 : 0.22);
      u.last = u.task;
    }
    if (u.w > 0) this.pull(body, s); else u.wanted.fill(0);
    u.used.follow(u.wanted, dt);
  }

  /** wanted correction: the palm on the goal, turned towards `face` */
  private pull(body: Body, s: number) {
    const u = this.arms[s], h = HAND[s], i = s * 3, { rootQ, rig } = this, { w, p } = body;
    copy4(q, 0, w, h * 4);
    if (u.turn > 0) {
      const n = rig.palmNormal;
      qRotate(a, 0, w, h * 4, n[i], n[i + 1], n[i + 2]);
      qBetween(r, 0, a[0], a[1], a[2], u.face[0], u.face[1], u.face[2]);
      qPow(r, 0, r, 0, u.turn);
      qMul(q, 0, r, 0, q, 0);
      const sgn = r[3] < 0 ? -1 : 1, l = Math.sqrt(r[0] * r[0] + r[1] * r[1] + r[2] * r[2]);
      const m = l > 1e-9 ? (2 * Math.atan2(l, r[3] * sgn) * sgn) / l : 0;
      qUnrotate(u.wanted, 3, rootQ, 0, r[0] * m, r[1] * m, r[2] * m);
    } else u.wanted[3] = u.wanted[4] = u.wanted[5] = 0;
    const v = u.task === Task.Contact ? rig.palmCentre : rig.palm;
    qRotate(b, 0, q, 0, v[i], v[i + 1], v[i + 2]);
    this.aim(s);
    let x = a[0] - b[0] - p[h * 3], y = a[1] - b[1] - p[h * 3 + 1], z = a[2] - b[2] - p[h * 3 + 2];
    if (u.task === Task.Throw) {
      // the gesture comes first: beyond this the ball itself makes the last centimetres
      const d = Math.sqrt(x * x + y * y + z * z), m = d > 1e-6 ? softClamp(d, 0.24 * rig.scale) / d : 0;
      x *= m; y *= m; z *= m;
    }
    qUnrotate(u.wanted, 0, rootQ, 0, x * u.w, y * u.w, z * u.w);
  }

  /** c = way out of the trunk for a hand at (x, y, z) */
  private keepOut(body: Body, s: number, x: number, y: number, z: number) {
    const { p, w } = body, k = this.rig.scale;
    c.fill(0);
    // middle of the hand
    const i = s * 3, m = this.rig.palmCentre;
    qRotate(b, 0, w, HAND[s] * 4, m[i], m[i + 1], m[i + 2]);
    const hx = x + b[0], hy = y + b[1], hz = z + b[2];
    const low = p[1] - 0.12 * k, top = p[B.neck * 3 + 1] - 0.02;
    const t = (hy - low) / Math.max(0.2, top - low);
    if (t < -0.15 || t > 1.15) return;
    // section of the trunk at this height: between the pelvis and the chest
    const f = clamp01(t), bone = f > 0.5 ? B.chest : B.pelvis;
    const cx = p[0] + (p[B.neck * 3] - p[0]) * f, cz = p[2] + (p[B.neck * 3 + 2] - p[2]) * f;
    qUnrotate(a, 0, w, bone * 4, hx - cx, 0, hz - cz);
    const wide = (0.165 + 0.03 * f) * k + 0.03, deep = (a[2] > 0 ? 0.125 : 0.11) * k + 0.03;
    const e = Math.sqrt((a[0] / wide) ** 2 + (a[2] / deep) ** 2);
    if (e >= 1.25) return;
    const edge = Math.min(1, Math.min(t + 0.15, 1.15 - t) / 0.15);
    const push = softPlus(1 - e, 0.25) * edge;
    const l = Math.max(0.05, e);
    qRotate(c, 0, w, bone * 4, (a[0] / l) * push, 0, (Math.max(a[2], 0.02) / l) * push);
    c[1] = 0;
  }

  /** the shoulder goes with an arm that must reach further than in the pose */
  private shoulder(body: Body, s: number, x: number, y: number, z: number) {
    const { p, w } = body, cl = ARM[s], sh = cl + 1, rig = this.rig, e = HAND[s] * 3, most = rig.armLength[2] * 0.9;
    const dx = x - p[sh * 3], dy = y - p[sh * 3 + 1], dz = z - p[sh * 3 + 2];
    const d = Math.sqrt(dx * dx + dy * dy + dz * dz), pose = Math.hypot(p[e] - p[sh * 3], p[e + 1] - p[sh * 3 + 1], p[e + 2] - p[sh * 3 + 2]);
    const far = softPlus(d - most, 0.05) - softPlus(pose - most, 0.05);
    if (far <= 1e-5) return;
    const ox = p[sh * 3] - p[cl * 3], oy = p[sh * 3 + 1] - p[cl * 3 + 1], oz = p[sh * 3 + 2] - p[cl * 3 + 2];
    const g = Math.min(0.06 * rig.scale, far * 0.7) / d;
    qBetween(q, 0, ox, oy, oz, ox + dx * g, oy + dy * g, oz + dz * g);
    // the whole arm turns with the clavicle; the hand keeps its orientation in the world
    copy4(r, 0, w, HAND[s] * 4);
    for (let i = cl; i <= cl + 2; i++) qMul(w, i * 4, q, 0, w, i * 4);
    for (let i = cl + 1; i <= cl + 3; i++) body.place(i);
    copy4(w, HAND[s] * 4, r, 0);
  }

  /** limits of the wrist: beyond, the hand follows the forearm and the arm is solved again */
  private wrist(body: Body, s: number, x: number, y: number, z: number, bent: number) {
    const { w } = body, fore = ARM[s] + 2, h = HAND[s], ax = this.rig.axis, f = fore * 3;
    qInvMul(local, 0, w, fore * 4, w, h * 4);
    qTwist(twist, 0, local, 0, ax[f], ax[f + 1], ax[f + 2]);
    qMulInv(swing, 0, local, 0, twist, 0);
    const angle = 2 * Math.acos(Math.min(1, Math.abs(swing[3]))), free = Math.max(0.92, bent), soft = 0.23;
    if (angle <= free) return;
    const allowed = free + soft * (1 - Math.exp(-(angle - free) / soft));
    // the palm stays on its point: the wrist moves instead
    const i = s * 3, m = this.rig.palm;
    qRotate(a, 0, w, h * 4, m[i], m[i + 1], m[i + 2]);
    qPow(swing, 0, swing, 0, allowed / angle);
    qMul(local, 0, swing, 0, twist, 0);
    qMul(w, h * 4, w, fore * 4, local, 0);
    qRotate(b, 0, w, h * 4, m[i], m[i + 1], m[i + 2]);
    solveLimb(body, ARM[s] + 1, x + a[0] - b[0], y + a[1] - b[1], z + a[2] - b[2]);
  }
}

export const ARMS_END = NB;
