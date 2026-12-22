/**
 * Animator of one athlete: PlayerFrame -> 58 skin matrices.
 *
 *   root (where he is) -> locomotion (legs, posture) -> ball in the hands -> action (time warp, layers) -> inertial transition
 *   -> lean, breath -> skeleton in the world -> feet on the floor -> gaze -> hands -> fingers -> matrices
 */
import { loadBinary } from '../../shared/binary';
import type * as THREE from 'three';
import { Act, isDown } from '../../shared/actions';
import { createPlayerFrame } from '../../shared/frame';
import { Stance } from '../../shared/types';
import type { Hand, PlayerFrame, RefereeFrame } from '../../shared/types';
import type { AnimContext, Animator, AnimatorFactory, Rig } from '../types';
import { ActionLayer, BLEND_OUT, blendIn, compose } from './actions';
import { ClipLibrary, parseLibrary } from './clips';
import type { Clip, ClipIndex } from './clips';
import { Feet } from './feet';
import { Hands } from './hands';
import { Inertia, Passage } from './inertia';
import { solveLimb } from './ik';
import { Locomotion, twistHips } from './locomotion';
import { Look } from './look';
import { B, Body, FINGERS, FOOT, HAND, LEG, NB, Pose, RigData, flexion } from './pose';
import { copy4, identity, qAxis, qMul, qNormalize, qRotate, ramp, softPlus, spring, vec } from './quat';
import type { Vec } from './quat';
import { Root } from './root';
import { syntheticLibrary } from './synthetic';

const v = vec(3), q = identity(1), tmpPose = new Pose(), target = new Pose();

let created = 0;

export class AthleteAnimator implements Animator {
  readonly footStrikes: { x: number; z: number; strength: number }[] = [];
  private readonly strikes = [{ x: 0, z: 0, strength: 0 }, { x: 0, z: 0, strength: 0 }];
  readonly body: Body;
  private readonly rig: RigData;
  private readonly root = new Root();
  readonly loco: Locomotion;
  private readonly layer: ActionLayer;
  private readonly inertia = new Inertia();
  private readonly feet: Feet;
  readonly hands: Hands;
  private readonly look: Look;
  /** legs, and arms with the ball, before the actions */
  private readonly base = new Pose();
  private readonly pose = new Pose();
  private readonly rootQ = identity(1);
  private readonly leanQ = identity(1);
  /** lean of the body: rotation vector x, z; height given by the knees: [value, rate] */
  private readonly lean = vec(4);
  private readonly drop = vec(2);
  private readonly toes = [vec(2), vec(2)] as const;
  private readonly bump = vec(2);
  /** share of the lean, small during the actions of the whole body: [value, rate] */
  private readonly free = vec(2);
  private readonly contact: [boolean, boolean] = [true, true];
  private readonly landIn: [number, number] = [0, 0];
  private readonly swing: [number, number] = [0, 0];
  /** finger poses: weights [value, rate] of each grip, for each hand */
  private readonly grips: [Vec, Vec];
  private readonly fingers = identity(30);
  private readonly left: boolean;
  private fresh = true;
  /** personal posture: bow of the back, opening of the arms */
  private readonly habit: [number, number];
  private frame: PlayerFrame | null = null;
  private clip: Clip | null = null;
  private clipName = '';
  private clipTime = 0;

  /** `person` makes two athletes of the same size different: rhythm, stride, posture */
  constructor(private readonly lib: ClipLibrary, rig: Rig, hand: Hand, person = ++created) {
    const seed = (Math.imul(Math.round(rig.height * 1000), 0x9e3779b1) ^ Math.imul(Math.round(rig.rest[B.upperarmL * 3] * 1e5) + person, 0x85ebca6b)) >>> 0;
    this.rig = new RigData(rig);
    this.body = new Body(this.rig);
    this.left = hand === 'L';
    this.loco = new Locomotion(lib, this.rig, seed);
    this.layer = new ActionLayer(lib, this.rig);
    this.feet = new Feet(this.rig);
    this.hands = new Hands(lib, this.rig);
    const r = (k: number) => (Math.imul(seed ^ (k * 0x9e3779b9), 0xc2b2ae35) >>> 0) / 4294967296;
    this.look = new Look(0.88 + 0.24 * r(5));
    this.habit = [(r(6) - 0.5) * 0.07, (r(7) - 0.5) * 0.1];
    this.grips = [vec(lib.grips.length * 2), vec(lib.grips.length * 2)];
  }

  reset() {
    this.root.reset(); this.loco.reset(); this.layer.stop(); this.inertia.reset(); this.feet.reset(); this.hands.reset(); this.look.reset();
    this.fresh = true; this.clip = null; this.clipName = '';
  }

  update(p: PlayerFrame, ctx: AnimContext, dt: number, bones: Float32Array) {
    dt = dt > 0 ? Math.min(dt, 0.1) : 0;
    const { root, loco, layer, body, hands, rootQ, pose, rig } = this;
    if (this.clip) { this.clip = null; this.reset(); }
    if (root.update(p, dt, layer.active && !layer.upper ? 1 - layer.legs : 1)) { this.reset(); root.update(p, 0); }
    const fresh = this.fresh, left = p.hand === 'L' || this.left;
    this.frame = p;
    qAxis(rootQ, 0, 0, 1, 0, Math.PI / 2 - root.yaw);

    /* legs and posture */
    const whole = layer.active && !layer.upper ? layer.legs : 0;
    loco.update(p, root, dt, 1 - whole);
    const base = this.base;
    base.copy(loco.pose);
    hands.dress(base, tmpPose, p, ctx, root, loco, left, dt);

    /* action over it, then the passage from what was drawn before */
    if (layer.differs(p)) {
      const act = p.act;
      layer.begin(p, act === Act.Steal || act === Act.Tackle || act === Act.RefDirection ? this.toLeft(p) : left, this.onBack(), root);
      this.inertia.start(layer.active ? blendIn(act, p.actKey - p.actT) : BLEND_OUT);
    } else {
      layer.advance(p, root, dt);
      if (loco.restarted && !(layer.active && !layer.upper)) this.inertia.start(0.2);
    }
    if (layer.active) { layer.sample(); layer.leads(); }
    compose(target, base, layer.active ? layer : null);
    this.inertia.apply(pose, target, dt);

    /* breath, personal posture */
    const tired = Math.max(0, Math.min(1, loco.tired[0]));
    this.look.breathe(pose, tired * (1 - ramp(root.speed, 3, 6) * 0.5), dt);
    this.posture(pose, tired);

    /* skeleton in the world: lean of the whole body, height of the pelvis */
    hands.plan(p, ctx, root, layer, left, dt);
    const inAction = layer.active && !layer.upper ? layer.legs : 0;
    this.place(p, dt, inAction, fresh);
    if (p.act === Act.Save || p.act === Act.Catch || p.act === Act.Pickup || p.act === Act.Steal || Math.abs(hands.shift[0]) + Math.abs(hands.shift[4]) + Math.abs(hands.shift[2]) + Math.abs(hands.bend[0]) + Math.abs(hands.bend[2]) > 1e-4) {
      hands.lean(body, dt, p.act === Act.Save ? 0.5 : 0.16, p.act === Act.Save ? 0.45 : 0.3);
      this.help(pose);
    }
    const twist = hands.twist[0];
    if (Math.abs(twist) > 1e-4) this.turnChest(pose, twist);

    /* feet and legs */
    this.contacts(p);
    const steps = !loco.gait && inAction < 0.5;
    this.reachFoot(pose, dt);
    this.feet.takesOff = layer.active && layer.takesOff;
    this.feet.update(pose, root, rootQ, this.contact, this.landIn, this.swing, steps, v[0], v[2], dt, ctx.detail);
    this.legs(pose, dt, steps);

    /* gaze, hands, fingers */
    if (ctx.detail) this.look.update(body, pose, p.lx, p.ly, p.lz, this.gaze(p), layer.active ? 0 : 1, dt);
    hands.solve(body, p, ctx, left, dt);
    this.elbows();
    this.grip(p, left, dt, ctx.detail);

    body.write(bones);
    this.fresh = false;
    this.steps();
  }

  /** the target of the action is on his left */
  private toLeft(p: PlayerFrame) {
    const side = (p.tx - p.x) * Math.sin(p.yaw) - (p.tz - p.z) * Math.cos(p.yaw);
    return side > 0;
  }

  /** the chest of the last pose looks at the ceiling */
  private onBack() {
    qRotate(v, 0, this.body.w, B.chest * 4, 0, 0, 1);
    return v[1] > 0;
  }

  /** habits of this athlete, tiredness: back a little more bent */
  private posture(pose: Pose, tired: number) {
    const bow = (this.habit[0] + 0.07 * tired) * 0.5;
    qAxis(q, 0, 1, 0, 0, bow);
    qMul(pose.q, B.spine1 * 4, pose.q, B.spine1 * 4, q, 0);
    qMul(pose.q, B.spine2 * 4, pose.q, B.spine2 * 4, q, 0);
    qAxis(q, 0, 1, 0, 0, -bow * 1.4);
    qMul(pose.q, B.neck * 4, pose.q, B.neck * 4, q, 0);
  }

  /** world place of the pelvis and first positions of all the joints above it */
  private place(p: PlayerFrame, dt: number, inAction: number, fresh: boolean) {
    const { root, body, pose, rootQ, leanQ, lean, rig } = this;
    // lean into the acceleration: the feet go away on the other side, the hips come forward
    if (fresh) { this.free[0] = 1 - 0.75 * inAction; this.free[1] = 0; lean.fill(0); this.drop.fill(0); this.bump.fill(0); }
    spring(this.free, 0, root.air ? 0 : 1 - 0.75 * inAction, root.air ? 18 : 10, dt);
    const keep = Math.max(0, this.free[0]), gain = 0.062 * keep;
    let lx = root.ax[0] * gain, lz = root.az[0] * gain;
    const l = Math.hypot(lx, lz), most = 0.34;
    if (l > 1e-6) { const m = (most * (1 - Math.exp(-l / most))) / l; lx *= m; lz *= m; }
    spring(lean, 0, lx, 22, dt);
    spring(lean, 2, lz, 22, dt);
    const ax = lean[2], az = -lean[0], angle = Math.hypot(ax, az);
    if (angle > 1e-6) qAxis(leanQ, 0, ax / angle, 0, az / angle, angle); else leanQ.set([0, 0, 0, 1]);

    // braking and turning lower the centre of gravity; a landing bends the knees
    const against = root.speed > 0.3 ? -(root.ax[0] * root.vx[0] + root.az[0] * root.vz[0]) / root.speed : 0;
    const across = root.speed > 0.3 ? Math.abs(root.ax[0] * root.vz[0] - root.az[0] * root.vx[0]) / root.speed : 0;
    spring(this.drop, 0, (0.085 * ramp(against, 1.5, 8) + 0.05 * ramp(across, 2, 9)) * keep * rig.scale, 11, dt);
    if (root.impact > 0) this.bump[1] += root.impact * 0.42 * (1 - 0.7 * inAction);
    spring(this.bump, 0, 0, 11, dt);

    const height = pose.p[1], pivot = 0.42 * height;
    const s = Math.sin(angle) / Math.max(1e-6, angle);
    qRotate(v, 0, rootQ, 0, pose.p[0], pose.p[1], pose.p[2]);
    body.p[0] = root.x + v[0] + lean[0] * s * (height - pivot);
    body.p[1] = root.y + v[1] - this.drop[0] - this.bump[0] - (1 - Math.cos(angle)) * (height - pivot);
    body.p[2] = root.z + v[2] + lean[2] * s * (height - pivot);
    qMul(body.w, 0, rootQ, 0, pose.q, 0);
    qMul(body.w, 0, leanQ, 0, body.w, 0);
    qNormalize(body.w, 0);
    body.forward(pose.q, 1, B.handR);
    // displacement of the feet, used by feet.update
    v[0] = -lean[0] * s * pivot; v[2] = -lean[2] * s * pivot;
  }

  /** pelvis and back moved towards a goal of the hands */
  private help(pose: Pose) {
    const { body, hands, rootQ } = this, { shift, bend } = hands;
    const kx = v[0], kz = v[2];
    qRotate(v, 0, rootQ, 0, shift[0], shift[2], shift[4]);
    body.p[0] += v[0]; body.p[1] += v[1]; body.p[2] += v[2];
    // sideways about the axis of the gaze, forwards about the axis of the hips
    const l = Math.hypot(bend[0], bend[2]);
    copy4(q, 0, body.w, 0);
    if (l > 1e-5) {
      qRotate(v, 0, rootQ, 0, bend[2] / l, 0, -bend[0] / l);
      for (let i = B.spine1; i <= B.chest; i++) {
        qMul(body.w, i * 4, body.w, (i - 1) * 4, pose.q, i * 4);
        qAxis(q, 0, v[0], v[1], v[2], l * (i === B.spine1 ? 0.3 : 0.35));
        qMul(body.w, i * 4, q, 0, body.w, i * 4);
        body.place(i);
      }
      body.forward(pose.q, B.neck, B.handR);
    } else body.forward(pose.q, 1, B.handR);
    v[0] = kx; v[2] = kz;
  }

  /** turns the chest towards the target of a pass: positive = to the left */
  private turnChest(pose: Pose, angle: number) {
    const { body } = this, kx = v[0], kz = v[2];
    const w = body.w;
    for (let i = B.spine2; i <= B.chest; i++) {
      qAxis(q, 0, 0, 1, 0, i === B.spine2 ? angle * 0.45 : angle);
      qMul(w, i * 4, q, 0, w, i * 4);
      body.place(i);
    }
    body.forward(pose.q, B.neck, B.handR);
    v[0] = kx; v[2] = kz;
  }

  /** which foot the movement puts on the floor */
  private contacts(p: PlayerFrame) {
    const { layer, loco, contact, landIn, swing, root } = this;
    const clip = layer.clip;
    if (clip && !layer.upper && layer.legs > 0.5 && (clip.contacts[0].length || clip.contacts[1].length)) {
      const rate = Math.max(0.2, layer.rate), t = layer.time, lying = isDown(p.act);
      for (let f = 0; f < 2; f++) {
        // a jump that the simulation does not make: he stays on his toes
        contact[f] = !root.air && !lying && (layer.grounded || clip.contact(f, t, layer.mirror));
        landIn[f] = swing[f] = 0;
        if (contact[f]) continue;
        const c = clip.contacts[layer.mirror ? 1 - f : f];
        let last = 0, next = clip.end;
        for (let i = 0; i < c.length; i += 2) { if (c[i] > t) { next = c[i]; break; } last = c[i + 1]; }
        landIn[f] = Math.max(0, next - t) / rate;
        swing[f] = Math.max(0.02, Math.min(0.98, (t - last) / Math.max(0.05, next - last)));
      }
    } else for (let f = 0; f < 2; f++) { contact[f] = loco.contact[f]; landIn[f] = loco.landIn[f]; swing[f] = loco.swing[f]; }
  }

  /** foot of a goalkeeper towards a low ball: changes the pose, the rest follows */
  private reachFoot(pose: Pose, dt: number) {
    const { hands, kick, kickGoal } = this, f = hands.foot;
    kickGoal[0] = kickGoal[1] = 0;
    if (f >= 0) {
      const i = f * 3, t = hands.footGoal, lead = this.layer.footLead, w = hands.arms[f].reach * (1 - ramp(t[1], 0.35, 0.7));
      kickGoal[0] = Math.max(-0.45, Math.min(0.45, t[0] - pose.foot[i] - lead[i])) * w;
      kickGoal[1] = Math.max(-0.25, Math.min(0.25, t[2] - pose.foot[i + 2] - lead[i + 2] - 0.05)) * w;
      if (this.kickFoot !== f) { this.kickFoot = f; kick.reset(); }
    }
    if ((f >= 0) !== this.kicking) { this.kicking = f >= 0; kick.start(0.24); }
    if (this.kickFoot < 0) return;
    kick.follow(kickGoal, dt);
    pose.foot[this.kickFoot * 3] += kick.value[0];
    pose.foot[this.kickFoot * 3 + 2] += kick.value[1];
  }
  private readonly kick = new Passage(2, 8);
  private readonly kickGoal = vec(2);
  private kickFoot = -1;
  private kicking = false;

  /** hips between the feet, never higher than the legs allow, then both legs */
  private legs(pose: Pose, dt: number, steps: boolean) {
    const { body, feet, rig } = this, { ankle } = feet, { p, w } = body;
    let dy = 0;
    const longest = rig.legLength * 0.992;
    const sx = feet.shift[0], sz = feet.shift[2];
    for (let s = 0; s < 2; s++) {
      const h = LEG[s];
      qRotate(v, 0, w, 0, rig.offset[h * 3], rig.offset[h * 3 + 1], rig.offset[h * 3 + 2]);
      const hx = p[0] + sx + v[0], hy = p[1] + v[1], hz = p[2] + sz + v[2];
      const x = ankle[s * 3] - hx, z = ankle[s * 3 + 2] - hz, flat = x * x + z * z;
      const g = Math.max(0, Math.min(1, feet.feet[s].ground[0]));
      if (g <= 0) continue;
      const high = Math.sqrt(Math.max(0.02, longest * longest - flat));
      dy = Math.max(dy, softPlus(hy - ankle[s * 3 + 1] - high, 0.012) * g);
      if (dy > 0.22) feet.release(s, steps);
    }
    dy = Math.min(dy, 0.24);
    if (sx !== 0 || sz !== 0 || dy > 0) for (let i = 0; i <= B.handR; i++) { p[i * 3] += sx; p[i * 3 + 1] -= dy; p[i * 3 + 2] += sz; }

    for (let s = 0; s < 2; s++) {
      const first = LEG[s], foot = FOOT[s], toes = foot + 1;
      body.forward(pose.q, first, first + 1);
      body.place(foot);
      copy4(w, foot * 4, feet.q, s * 4);
      // the knee goes with the heading of the foot
      solveLimb(body, first, ankle[s * 3], ankle[s * 3 + 1], ankle[s * 3 + 2], feet.feet[s].o[2] * 0.6);
      qMul(w, toes * 4, w, foot * 4, pose.q, toes * 4);
      body.place(toes);
      // toes bend at the floor when the heel is up: angle of the tip in the plane of the foot, about its left axis
      const t = s * 3;
      qRotate(v, 0, w, foot * 4, 1, 0, 0);
      const ax = v[0], ay = v[1], az = v[2], flat = Math.max(0.2, Math.hypot(ax, az)), fx = -az / flat, fz = ax / flat;
      qRotate(v, 0, w, toes * 4, rig.tip[t], rig.tip[t + 1], rig.tip[t + 2]);
      const length = Math.hypot(rig.tip[t + 1], rig.tip[t + 2]), room = this.root.y - p[toes * 3 + 1];
      const angle = Math.atan2(v[1], v[0] * fx + v[2] * fz), least = Math.asin(Math.max(-1, Math.min(0.9, room / length)));
      // only near the floor: a foot in the air keeps the toes of the clip
      const toe = this.toes[s];
      const bend = Math.min(1.3, softPlus(least - angle, 0.09)) * ramp(room / length, -0.98, -0.6);
      if (this.fresh) { toe[0] = bend; toe[1] = 0; } else spring(toe, 0, bend, bend > toe[0] ? 60 : 28, dt); // pushed by the floor, then given back slowly
      const lift = toe[0];
      if (lift > 1e-5) { qAxis(q, 0, ax, ay, az, -lift); qMul(w, toes * 4, q, 0, w, toes * 4); }
    }
  }

  /** how much the head follows the point of the simulation */
  private gaze(p: PlayerFrame) {
    switch (p.act) {
      case Act.FallForward: case Act.FallBack: return 0.15;
      case Act.GetUp: case Act.Stumble: return 0.45;
      case Act.SpinLeft: case Act.SpinRight: return 0.4;
      case Act.Celebrate: return 0.2;
      case Act.Dejected: return 0.1;
      case Act.Protest: return 0.6;
      case Act.ShotDive: return 0.7;
      case Act.Pickup: return 0.75;
      default: return p.stance === Stance.Leaving ? 0.3 : 0.95;
    }
  }

  /** an elbow never bends the wrong way */
  private elbows() {
    const { body, rig } = this, { w } = body;
    for (let s = 0; s < 2; s++) {
      const fore = B.lowerarmL + s * (B.lowerarmR - B.lowerarmL), f = flexion(body, fore), low = 0.06;
      if (f >= low) continue;
      const i = fore * 3;
      qRotate(v, 0, w, (fore - 1) * 4, rig.hinge[i], rig.hinge[i + 1], rig.hinge[i + 2]);
      qAxis(q, 0, v[0], v[1], v[2], low - f);
      qMul(w, fore * 4, q, 0, w, fore * 4);
      qMul(w, HAND[s] * 4, q, 0, w, HAND[s] * 4);
      body.place(HAND[s]);
    }
  }

  /** finger pose of each hand: from the action, the ball or the locomotion */
  private grip(p: PlayerFrame, left: boolean, dt: number, detail: boolean) {
    const { lib, layer, hands, body, fingers } = this, n = lib.grips.length;
    const relaxed = 0, open = lib.gripId('open'), ball = lib.gripId('ball');
    for (let s = 0; s < 2; s++) {
      const main = (s === 0) === left, task = hands.arms[s].task;
      let g = p.stance === Stance.Defence || p.stance === Stance.DefenceHigh || p.stance === Stance.Keeper || p.stance === Stance.Attack ? open : relaxed;
      if (layer.active) g = layer.clip!.grip(s, layer.time, layer.mirror);
      if (hands.holds) { if (main || hands.two[0] > 0.6) g = ball; }
      else if (p.dribble >= 0 && main) g = p.dribble > 0.8 || p.dribble < 0.05 ? ball : open;
      void task;
      const k = this.grips[s];
      fingers.fill(0, s * 60, s * 60 + 60);
      let total = 0;
      for (let i = 0; i < n; i++) {
        if (this.fresh) { k[i * 2] = i === g ? 1 : 0; k[i * 2 + 1] = 0; } else spring(k, i * 2, i === g ? 1 : 0, 26, dt);
        const w = k[i * 2];
        if (w < 0.004) continue;
        total += w;
        const f = lib.grips[i];
        for (let j = s * 60; j < s * 60 + 60; j += 4) {
          const same = fingers[j] * f[j] + fingers[j + 1] * f[j + 1] + fingers[j + 2] * f[j + 2] + fingers[j + 3] * f[j + 3] < 0 ? -w : w;
          fingers[j] += f[j] * same; fingers[j + 1] += f[j + 1] * same; fingers[j + 2] += f[j + 2] * same; fingers[j + 3] += f[j + 3] * same;
        }
      }
      for (let j = s * 15; j < s * 15 + 15; j++) qNormalize(fingers, j * 4);
      body.fingers(s, fingers, s * 15);
      void total; void detail;
    }
  }

  private steps() {
    const out = this.footStrikes, s = this.feet.strike;
    out.length = 0;
    for (let f = 0; f < 2; f++) {
      if (s[f * 3 + 2] <= 0) continue;
      const e = this.strikes[f];
      e.x = s[f * 3]; e.z = s[f * 3 + 1]; e.strength = s[f * 3 + 2];
      out.push(e);
    }
  }

  /* ---------------------------------------------------------------- referee, bench */

  private referee: PlayerFrame | null = null;

  updateReferee(r: RefereeFrame, ctx: AnimContext, dt: number, bones: Float32Array) {
    const p = (this.referee ??= createPlayerFrame(0));
    p.on = true; p.x = r.x; p.y = 0; p.z = r.z; p.vx = r.vx; p.vz = r.vz; p.wx = r.vx; p.wz = r.vz; p.yaw = r.yaw;
    p.stance = Stance.Relaxed; p.act = r.act; p.actT = r.actT; p.actKey = r.actKey; p.actDur = r.actDur; p.actVar = 0;
    p.ball = false; p.dribble = -1; p.contact = -1; p.stamina = 0.9; p.hand = 'R'; p.side = 0; p.slot = -1;
    p.tx = r.x + (r.arg >= 0 ? 4 : -4); p.ty = 1.5; p.tz = r.z;
    p.lx = ctx.ball.x; p.ly = ctx.ball.y; p.lz = ctx.ball.z;
    this.update(p, ctx, dt, bones);
  }

  playClip(name: string, x: number, y: number, z: number, yaw: number, dt: number, bones: Float32Array) {
    const { body, rootQ, pose, rig } = this;
    dt = dt > 0 ? Math.min(dt, 0.25) : 0;
    const clip = this.lib.get(name);
    if (!clip) return;
    const first = !this.clip;
    if (first || this.clipName !== name) {
      // people sitting next to each other do not move together
      const start = clip.loop ? (this.habit[1] * 10 + 0.5) * clip.duration : 0;
      if (first) this.inertia.reset(); else this.inertia.start(0.45);
      this.clip = clip; this.clipName = name; this.clipTime = start;
    } else this.clipTime += dt;
    if (clip.loop) this.clipTime %= clip.duration; else this.clipTime = Math.min(this.clipTime, clip.duration);
    clip.sample(target, this.clipTime);
    target.toRig(rig);
    this.inertia.apply(pose, target, dt);
    qAxis(rootQ, 0, 0, 1, 0, Math.PI / 2 - yaw);
    qRotate(v, 0, rootQ, 0, pose.p[0], pose.p[1], pose.p[2]);
    body.p[0] = x + v[0]; body.p[1] = y + v[1]; body.p[2] = z + v[2];
    qMul(body.w, 0, rootQ, 0, pose.q, 0);
    body.forward(pose.q, 1, NB - 1);
    for (let s = 0; s < 2; s++) body.fingers(s, this.lib.grips[clip.grip(s, this.clipTime, false)], s * 15);
    body.write(bones);
    this.hands.holds = false;
    this.footStrikes.length = 0;
    this.fresh = true;
  }

  /* ---------------------------------------------------------------- for the view */

  heldBall(out: THREE.Vector3): boolean {
    const { ball, holds } = this.hands;
    if (!holds) return false;
    out.set(ball[0], ball[1], ball[2]);
    return true;
  }

  bonePosition(index: number, out: THREE.Vector3): THREE.Vector3 {
    const p = this.body.p, i = index * 3;
    return out.set(p[i], p[i + 1], p[i + 2]);
  }
}

/** factory from a library already in memory (tests, tools) */
export const animatorsFrom = (lib: ClipLibrary): AnimatorFactory => (rig, hand) => new AthleteAnimator(lib, rig, hand);

/** loads the clips; whatever is missing is replaced by procedural movements, the game always runs */
export async function loadAnimations(base = 'assets/anim/'): Promise<AnimatorFactory> {
  const backup = syntheticLibrary();
  try {
    const url = (name: string) => new URL(base + name, document.baseURI).href;
    const [index, bin] = await Promise.all([fetch(url('clips.json')), loadBinary(url('clips.bin'))]);
    if (!index.ok) throw new Error(`clips: HTTP ${index.status}`);
    const lib = parseLibrary((await index.json()) as ClipIndex, bin);
    lib.setBackup(backup);
    return animatorsFrom(lib);
  } catch (e) {
    console.warn('[anim] clips not available, procedural movements are used instead', e);
    return animatorsFrom(backup);
  }
}
void twistHips; void FINGERS;
