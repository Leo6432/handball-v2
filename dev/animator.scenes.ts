/**
 * Scripted players for the animator: a small stage with the same kinematics as the engine (limited acceleration and turn, ballistic
 * jumps and ball, bounce of the dribble) and short scenes that show every movement. Used by the dev page, the contact sheets and the tests.
 */
import { ACTIONS, Act, isPass, isShot, saveVariant } from '../src/shared/actions';
import { BALL, DT, GRAVITY } from '../src/shared/constants';
import { createFrame } from '../src/shared/frame';
import { HAND_AT_KEY, HAND_CARRY, HAND_COCKED, HAND_DRIBBLE } from '../src/shared/handpoints';
import { Stance } from '../src/shared/types';
import type { FrameState, Hand, PlayerFrame, RefereeFrame } from '../src/shared/types';

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const smooth = (t: number) => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };

export interface Vec3 { x: number; y: number; z: number; }

/** one player of the stage */
export class Actor {
  /** wanted velocity (m/s), wanted direction of the chest */
  wx = 0; wz = 0; face: number | null = null;
  height: number;
  accel = 8; brake = 9; turn = 8.5;
  private spin = 0;
  up = 0; down = 0; air = false; airT = 0;
  /** the ball leaves at the key towards this point, or stays in the hand when null */
  throwTo: Vec3 | null = null;
  throwSpeed = 20;
  bouncing = 0;
  phase = 0.84;

  constructor(readonly stage: Stage, readonly p: PlayerFrame, height = 1.9) { this.height = height; }

  run(vx: number, vz: number, face: number | null = null) { this.wx = vx; this.wz = vz; this.face = face; return this; }

  /** starts an action; key and dur can be other than the nominal ones */
  act(act: Act, o: { v?: number; key?: number; scale?: number; at?: Vec3; throwTo?: Vec3; speed?: number } = {}) {
    const d = ACTIONS[act], p = this.p, s = o.scale ?? 1;
    p.act = act; p.actT = 0; p.actVar = o.v ?? 0;
    p.actKey = o.key ?? d.key * s;
    p.actDur = p.actKey + (d.dur - d.key) * s;
    this.up = (d.up ?? 0) * s; this.down = (d.down ?? 0) * s;
    if (o.at) { p.tx = o.at.x; p.ty = o.at.y; p.tz = o.at.z; }
    this.throwTo = o.throwTo ?? null;
    if (o.throwTo) { p.tx = o.throwTo.x; p.ty = o.throwTo.y; p.tz = o.throwTo.z; }
    this.throwSpeed = o.speed ?? 20;
    return this;
  }

  /** point of the body [ahead, up, right] in the world, right mirrored for a left hander */
  point(h: readonly [number, number, number]): Vec3 {
    const p = this.p, k = this.height / 1.9, r = h[2] * k * (p.hand === 'L' ? -1 : 1), f = h[0] * k;
    return { x: p.x + Math.cos(p.yaw) * f - Math.sin(p.yaw) * r, y: p.y + h[1] * k, z: p.z + Math.sin(p.yaw) * f + Math.cos(p.yaw) * r };
  }

  step(dt: number) {
    const p = this.p, before = p.actT;
    /* action */
    if (p.act !== Act.None) {
      p.actT += dt;
      if (this.down > 0 && !this.air && before < this.up && p.actT >= this.up) { this.air = true; this.airT = 0; }
      if (before < p.actKey && p.actT >= p.actKey) this.stage.key(this);
      if (p.actT >= p.actDur && !ACTIONS[p.act].hold) { p.act = Act.None; p.actT = p.actKey = p.actDur = 0; this.up = this.down = 0; }
    }
    /* body */
    const low = p.act === Act.FallForward || p.act === Act.FallBack || p.act === Act.GetUp || p.act === Act.Shot7m;
    let wx = low ? 0 : this.wx, wz = low ? 0 : this.wz;
    if (p.act === Act.Save || p.act === Act.SaveStar || p.act === Act.Held) { wx *= 0.25; wz *= 0.25; }
    p.wx = wx; p.wz = wz;
    if (!this.air) {
      const dx = wx - p.vx, dz = wz - p.vz, d = Math.hypot(dx, dz);
      const braking = p.vx * dx + p.vz * dz < 0;
      const m = Math.min(1, ((low ? 5 : braking ? this.brake : this.accel) * dt) / Math.max(1e-9, d));
      p.vx += dx * m; p.vz += dz * m;
    }
    p.x += p.vx * dt; p.z += p.vz * dt;
    if (this.air) {
      const total = this.down - this.up;
      this.airT += dt;
      p.y = Math.max(0, (GRAVITY / 2) * this.airT * (total - this.airT));
      if (this.airT >= total) { this.air = false; p.y = 0; p.vx *= 0.8; p.vz *= 0.8; }
    }
    /* direction of the chest */
    const speed = Math.hypot(p.vx, p.vz);
    const want = this.face ?? (speed > 0.6 ? Math.atan2(p.vz, p.vx) : p.yaw);
    const err = wrap(want - p.yaw), top = this.turn * (speed > 6 ? 0.6 : 1);
    const target = clamp(err * 14, -top, top);
    this.spin += clamp(target - this.spin, -85 * dt, 85 * dt);
    p.yaw = wrap(p.yaw + this.spin * dt);
  }
}

export class Stage {
  readonly frame: FrameState = createFrame();
  readonly actors: Actor[] = [];
  t = 0;
  holder: Actor | null = null;
  /** receiver of the pass in flight and time of the catch */
  receiver: Actor | null = null;
  private catchAt = 0;
  private gravity = GRAVITY;

  constructor() { this.frame.ball.y = BALL.radius; this.frame.ball.x = 40; for (const p of this.frame.players) p.on = false; }

  add(slot: number, x: number, z: number, yaw: number, o: { hand?: Hand; stance?: Stance; height?: number; stamina?: number } = {}): Actor {
    const p = this.frame.players[slot];
    p.on = true; p.pid = `p${slot}`; p.x = x; p.z = z; p.yaw = yaw; p.hand = o.hand ?? 'R'; p.stance = o.stance ?? Stance.Relaxed; p.stamina = o.stamina ?? 0.9;
    p.lx = x + Math.cos(yaw) * 6; p.ly = 1.4; p.lz = z + Math.sin(yaw) * 6;
    const a = new Actor(this, p, o.height ?? 1.9);
    this.actors.push(a);
    return a;
  }

  give(a: Actor | null) {
    const b = this.frame.ball;
    this.holder = a; this.receiver = null;
    for (const o of this.actors) o.p.ball = o === a;
    b.owner = a ? a.p.slot : -1; b.state = a ? 'held' : 'air'; b.shot = false;
    if (a && this.t === 0) Object.assign(b, a.point(HAND_CARRY));
  }

  /** ball thrown from its place to a point with a flight time */
  launch(to: Vec3, time: number, shot = false) {
    const b = this.frame.ball;
    b.vx = (to.x - b.x) / time; b.vz = (to.z - b.z) / time; b.vy = (to.y - b.y) / time + (GRAVITY / 2) * time;
    this.give(null);
    b.shot = shot; b.state = 'air';
    this.gravity = GRAVITY;
  }

  /** pass to a player who will be at his predicted place; he starts his catch in time. Also from the outside: set the ball first */
  passTo(r: Actor, time: number, at?: [number, number, number]) {
    const q = r.p, h = at ?? [0.45, 1.35, 0];
    const k = r.height / 1.9, f = h[0] * k, s = h[2] * k, x = q.x + q.vx * time, z = q.z + q.vz * time;
    const to = { x: x + Math.cos(q.yaw) * f - Math.sin(q.yaw) * s, y: h[1] * k, z: z + Math.sin(q.yaw) * f + Math.cos(q.yaw) * s };
    this.launch(to, time);
    this.receiver = r; this.catchAt = this.t + time;
    this.meet = to;
  }
  private meet: Vec3 = { x: 0, y: 0, z: 0 };

  key(a: Actor) {
    const { act } = a.p, b = this.frame.ball;
    if ((isPass(act) || isShot(act)) && this.holder === a && a.throwTo) {
      Object.assign(b, a.point(HAND_AT_KEY[act]));
      const d = Math.hypot(a.throwTo.x - b.x, a.throwTo.y - b.y, a.throwTo.z - b.z);
      this.launch(a.throwTo, d / a.throwSpeed, isShot(act));
    } else if ((act === Act.Catch || act === Act.Pickup) && this.holder === null) {
      this.give(a); a.bouncing = 0;
    }
  }

  look(a: Actor, x: number, y: number, z: number) { a.p.lx = x; a.p.ly = y; a.p.lz = z; }
  watchBall(a: Actor) { const b = this.frame.ball; this.look(a, b.x, b.y, b.z); }

  step(dt = DT) {
    const b = this.frame.ball;
    this.t += dt; this.frame.tick++;
    const r = this.receiver;
    if (r && r.p.act !== Act.Catch && this.catchAt - this.t <= 0.22 && this.catchAt - this.t > 0) {
      const y = this.meet.y / r.height;
      r.act(Act.Catch, { key: this.catchAt - this.t, v: y > 0.92 ? 1 : y < 0.5 ? 2 : 0, at: this.meet });
    }
    for (const a of this.actors) a.step(dt);
    const h = this.holder;
    if (h) this.hold(h, dt);
    else {
      b.vy -= this.gravity * dt;
      b.x += b.vx * dt; b.y += b.vy * dt; b.z += b.vz * dt;
      if (b.y < BALL.radius) { b.y = BALL.radius; b.vy = Math.abs(b.vy) * BALL.restitution; b.vx *= 0.8; b.vz *= 0.8; if (b.vy < 0.6) b.vy = 0; }
    }
  }

  private hold(a: Actor, dt: number) {
    const b = this.frame.ball, p = a.p;
    const follow = (to: Vec3, time: number) => {
      const k = 1 - Math.exp(-dt / time), x = b.x + p.vx * dt, z = b.z + p.vz * dt;
      const nx = x + (to.x - x) * k, ny = b.y + (to.y - b.y) * k, nz = z + (to.z - z) * k;
      b.vx = (nx - b.x) / dt; b.vy = (ny - b.y) / dt; b.vz = (nz - b.z) / dt; b.x = nx; b.y = ny; b.z = nz;
    };
    if (a.bouncing) {
      const k = a.height / 1.9, top = p.y + HAND_DRIBBLE[1] * k, drop = top - BALL.radius, fall = 0.17, rise = 0.25, push = 0.12;
      a.phase = (a.phase + (dt * 0.5) / (a.phase < 0.5 ? fall : rise + push)) % 1;
      const to = a.point(HAND_DRIBBLE), v = Math.hypot(p.vx, p.vz);
      to.x += Math.cos(p.yaw) * v * 0.035; to.z += Math.sin(p.yaw) * v * 0.035;
      follow(to, 0.05);
      const f = drop / fall - (GRAVITY * fall) / 2, q = a.phase;
      if (q < 0.5) { const t = (q / 0.5) * fall; b.y = top - f * t - (GRAVITY / 2) * t * t; b.vy = -f - GRAVITY * t; } else {
        const t = ((q - 0.5) / 0.5) * (rise + push), up = drop / rise + (GRAVITY * rise) / 2;
        if (t < rise) { b.y = BALL.radius + up * t - (GRAVITY / 2) * t * t; b.vy = up - GRAVITY * t; } else { b.y = top + 0.04 * Math.sin((Math.PI * (t - rise)) / push); b.vy = 0; }
      }
      p.dribble = a.phase; b.state = 'dribble';
      return;
    }
    p.dribble = -1; b.state = 'held'; a.phase = 0.84;
    const throwing = (isPass(p.act) || isShot(p.act)) && p.actT < p.actKey;
    let to = a.point(HAND_CARRY);
    if (throwing) {
      const from = a.point(HAND_COCKED), end = a.point(HAND_AT_KEY[p.act]), k = smooth((p.actT / p.actKey - 0.6) / 0.4);
      to = { x: from.x + (end.x - from.x) * k, y: from.y + (end.y - from.y) * k, z: from.z + (end.z - from.z) * k };
    }
    follow(to, 0.09);
  }
}

/* ------------------------------------------------------------------ scenes */

export interface Scene {
  name: string;
  /** French title for the page */
  title: string;
  duration: number;
  /** who the camera follows */
  slot?: number;
  build(s: Stage): (t: number) => void;
}

/** runs `fn` once when the time passes `at` */
const once = () => { const done = new Set<number>(); return (t: number, at: number, fn: () => void) => { if (t >= at && !done.has(at)) { done.add(at); fn(); } }; };

const GOAL: Vec3 = { x: 9, y: 1.6, z: 0.8 };

const circle = (speed: number): Scene => ({
  name: `circle${speed}`, title: `Cercle à ${speed} m/s`, duration: 5,
  build(s) {
    const r = Math.max(2.2, speed * speed / 6), a = s.add(1, r, 0, Math.PI / 2, { stance: Stance.Attack });
    return (t) => { const w = Math.min(1, t * 2); const k = Math.atan2(a.p.z, a.p.x) + Math.PI / 2; a.run(Math.cos(k + 0.06) * speed * w, Math.sin(k + 0.06) * speed * w); };
  },
});

/** action in the middle of a run, then the player goes on */
const gesture = (name: string, title: string, act: Act, o: { run?: number; v?: number; hand?: Hand; ball?: boolean; stance?: Stance; at?: number; duration?: number; speed?: number } = {}): Scene => ({
  name, title, duration: o.duration ?? 2.6,
  build(s) {
    const v = o.run ?? 0, a = s.add(1, 0, 0, 0, { hand: o.hand, stance: o.stance ?? Stance.Attack }), step = once(), at = o.at ?? 0.7;
    if (o.ball !== false) s.give(a);
    s.look(a, 9, 1.4, 0);
    return (t) => {
      a.run(t < at + 0.05 || v < 1 ? v : v * 0.45, 0, 0);
      step(t, at, () => a.act(act, { v: o.v, throwTo: o.ball === false ? undefined : GOAL, at: GOAL, speed: o.speed ?? (isShot(act) ? 26 : 17) }));
    };
  },
});

export const SCENES: Scene[] = [
  circle(2), circle(4), circle(6), circle(8),
  {
    name: 'speeds', title: 'Départ, accélération, arrêt', duration: 6.5,
    build(s) {
      const a = s.add(1, -10, 0, 0, { stance: Stance.Attack });
      return (t) => a.run(t < 0.6 ? 0 : t < 1.8 ? 1.4 : t < 2.8 ? 3.2 : t < 4.4 ? 7.8 : 0, 0);
    },
  },
  {
    name: 'stops', title: 'Sprint, arrêt, demi-tour', duration: 5,
    build(s) {
      const a = s.add(1, -5, 0, 0);
      return (t) => (t < 0.5 ? a.run(0, 0) : t < 1.7 ? a.run(7, 0) : t < 3.2 ? a.run(-6.5, 0) : a.run(0, 0));
    },
  },
  {
    name: 'cuts', title: "Changements d'appui", duration: 5,
    build(s) {
      const a = s.add(1, -6, 0, 0, { stance: Stance.Attack });
      return (t) => { const k = Math.floor(t / 0.8) % 2 ? 1 : -1; a.run(4.2, t < 0.6 ? 0 : 4 * k, t < 0.6 ? null : 0.3 * k); };
    },
  },
  {
    name: 'defence', title: 'Déplacements en défense', duration: 7,
    build(s) {
      const a = s.add(1, 0, 0, 0, { stance: Stance.Defence });
      s.look(a, 6, 1.3, 0);
      const plan: [number, number, number][] = [[0.7, 0, 0], [1.9, 0, -2.8], [3.1, 0, 2.8], [3.9, 2.4, 0], [4.8, -2.2, 0], [5.8, 1.6, 1.8], [9, 0, 0]];
      return (t) => { const [, x, z] = plan.find((e) => t < e[0])!; a.run(x, z, 0); s.look(a, 6, 1.3, a.p.z * 0.4); };
    },
  },
  {
    name: 'turns', title: 'Rotation sur place', duration: 5,
    build(s) {
      const a = s.add(1, 0, 0, 0);
      return (t) => { a.face = t < 0.6 ? 0 : t < 1.8 ? 1.5 : t < 3 ? -0.9 : t < 4 ? 2.2 : 0; a.turn = 5; s.look(a, a.p.x + Math.cos(a.face) * 5, 1.5, a.p.z + Math.sin(a.face) * 5); };
    },
  },
  {
    name: 'strafe', title: 'Course latérale, buste vers le but', duration: 5,
    build(s) {
      const a = s.add(1, 0, -5, 0, { stance: Stance.Attack });
      s.look(a, 12, 1.4, 0);
      return (t) => (t < 0.4 ? a.run(0, 0, 0) : t < 2.2 ? a.run(0.6, 4.6, 0) : t < 4 ? a.run(-0.8, -4.6, 0) : a.run(0, 0, 0));
    },
  },
  {
    name: 'dribble', title: 'Dribble en course', duration: 5,
    build(s) {
      const a = s.add(1, -8, 0, 0, { stance: Stance.Attack });
      s.give(a);
      return (t) => { a.bouncing = t > 0.8 && t < 4 ? 1 : 0; a.run(t < 0.5 ? 0 : t < 1.6 ? 2.5 : t < 4 ? 6 : 1.5, t < 2.8 ? 0 : 1.2); s.look(a, a.p.x + 6, 1.3, 0); };
    },
  },
  {
    name: 'passes', title: 'Passes entre deux joueurs', duration: 7, slot: 1,
    build(s) {
      const a = s.add(1, 0, -3, Math.PI / 2, { stance: Stance.Attack }), b = s.add(2, 0, 3, -Math.PI / 2, { stance: Stance.Attack, height: 1.98, hand: 'L' });
      s.give(a);
      let next = 0.8, from = a, to = b, n = 0;
      const points: [number, number, number][] = [[0.42, 1.35, 0], [0.4, 1.95, 0.1], [0.45, 1.3, -0.5], [0.45, 0.8, 0.05]];
      return (t) => {
        for (const p of [a, b]) { s.watchBall(p); p.face = Math.atan2((p === a ? b : a).p.z - p.p.z, (p === a ? b : a).p.x - p.p.x); }
        a.run(Math.sin(t * 1.3) * 1.2, 0, a.face); b.run(Math.sin(t * 1.3 + 1) * 1.2, 0, b.face);
        if (t > next && s.holder === from && from.p.act === Act.None) from.act(Act.PassStand, { at: { x: to.p.x, y: 1.4, z: to.p.z } });
        if (from.p.act === Act.PassStand && s.holder === from && from.p.actT + DT >= from.p.actKey) {
          Object.assign(s.frame.ball, from.point(HAND_AT_KEY[Act.PassStand]));
          s.passTo(to, 0.42, points[n++ % 4]); [from, to] = [to, from]; next = t + 1.1;
        }
      };
    },
  },
  gesture('pass_run', 'Passe en course', Act.PassRun, { run: 5 }),
  gesture('pass_jump', 'Passe en suspension', Act.PassJump, { run: 4 }),
  gesture('pass_bounce', 'Passe à terre', Act.PassBounce),
  gesture('pass_wrist', 'Passe du poignet', Act.PassWrist, { run: 2 }),
  gesture('pass_behind', 'Passe dans le dos', Act.PassBehind, { run: 2 }),
  gesture('pass_long', 'Longue passe', Act.PassLong, { run: 0.5 }),
  gesture('shot_stand', 'Tir en appui', Act.ShotStand, { run: 3 }),
  gesture('shot_jump', 'Tir en suspension', Act.ShotJump, { run: 5 }),
  gesture('shot_jump_2', 'Tir en suspension, variante', Act.ShotJump, { run: 5, v: 1 }),
  gesture('shot_jump_left', 'Tir en suspension, gaucher', Act.ShotJump, { run: 5, hand: 'L' }),
  gesture('shot_wing', "Tir d'aile", Act.ShotWing, { run: 5.5 }),
  gesture('shot_hip', 'Tir à la hanche', Act.ShotHip, { run: 2 }),
  gesture('shot_dive', 'Tir plongé', Act.ShotDive, { run: 3 }),
  gesture('shot_7m', 'Jet de sept mètres', Act.Shot7m),
  gesture('shot_kempa', 'Kempa', Act.ShotKempa, { run: 4 }),
  gesture('feint_l', 'Feinte à gauche', Act.FeintLeft, { run: 2.5 }),
  gesture('feint_r', 'Feinte à droite', Act.FeintRight, { run: 2.5 }),
  gesture('feint_shot', 'Feinte de tir', Act.FeintShot, { run: 1.5 }),
  gesture('spin_l', 'Roucoulette à gauche', Act.SpinLeft, { run: 2.5 }),
  gesture('spin_r', 'Roucoulette à droite', Act.SpinRight, { run: 2.5 }),
  gesture('block', 'Contre', Act.Block, { ball: false, stance: Stance.DefenceHigh }),
  gesture('steal', 'Interception', Act.Steal, { ball: false, stance: Stance.Defence, run: 1.5 }),
  gesture('celebrate', 'Joie', Act.Celebrate, { ball: false, run: 3, duration: 4.5 }),
  gesture('dejected', 'Déception', Act.Dejected, { ball: false, duration: 4 }),
  {
    name: 'fall', title: 'Chute avant, relevé, chute arrière, relevé', duration: 9,
    build(s) {
      const a = s.add(1, 0, 0, 0), step = once();
      return (t) => {
        a.run(t < 0.8 ? 4 : t > 4 && t < 4.6 ? -2 : 0, 0, 0);
        step(t, 0.7, () => a.act(Act.FallForward)); step(t, 2.6, () => a.act(Act.GetUp));
        step(t, 4.5, () => a.act(Act.FallBack)); step(t, 6.6, () => a.act(Act.GetUp));
      };
    },
  },
  {
    name: 'duel', title: 'Duel attaquant et défenseur', duration: 5, slot: 1,
    build(s) {
      const a = s.add(1, -2.4, 0, 0, { stance: Stance.Attack, height: 1.93 }), d = s.add(8, 1.4, 0.1, Math.PI, { stance: Stance.Defence, height: 1.96 }), step = once();
      s.give(a);
      return (t) => {
        const dx = a.p.x - d.p.x, dz = a.p.z - d.p.z, gap = Math.hypot(dx, dz);
        a.run(t < 0.5 ? 0 : t < 1.3 ? 3 : 0.5, t > 1.6 && t < 2.8 ? 0.5 : 0, 0);
        const k = gap > 0.72 ? 1.6 : 0;
        d.run((dx / gap) * k, (dz / gap) * k + a.p.vz * 0.8, Math.atan2(dz, dx));
        // bodies do not go through each other
        if (gap < 0.62) { const push = (0.62 - gap) / 2 / gap; a.p.x += dx * push; a.p.z += dz * push; d.p.x -= dx * push; d.p.z -= dz * push; a.p.vx *= 0.7; }
        a.p.contact = gap < 0.7 ? 8 : -1; d.p.contact = gap < 0.7 ? 1 : -1;
        if (gap < 0.95) step(t, 1.0, () => d.act(Act.Tackle, { at: { x: a.p.x, y: 1.2, z: a.p.z } }));
        step(t, 1.9, () => a.act(Act.Held, { at: { x: d.p.x, y: 1.2, z: d.p.z } }));
        step(t, 3.6, () => { a.p.act = Act.None; });
        s.look(a, d.p.x, 1.6, d.p.z); s.look(d, s.frame.ball.x, s.frame.ball.y, s.frame.ball.z);
      };
    },
  },
  ...([[1.35, 1.8], [1.35, 1.1], [1.3, 0.2], [-1.35, 1.8], [-1.35, 1.1], [-1.3, 0.2], [0.6, 1.75], [-0.6, 1.75], [0.1, 1.3], [0.05, 0.3], [0.7, 0.35], [-0.65, 1.2]] as [number, number][]).map(([side, y], i): Scene => ({
    name: `save${i + 1}`, title: `Arrêt ${i + 1} : ${side > 0 ? 'droite' : 'gauche'} ${Math.abs(side)} m, hauteur ${y} m`, duration: 2.4,
    build(s) {
      const g = s.add(0, 0, 0, 0, { stance: Stance.Keeper, height: 1.95 }), step = once(), b = s.frame.ball;
      b.x = 8; b.y = 1.9; b.z = 0;
      s.look(g, 8, 1.9, 0);
      return (t) => {
        s.watchBall(g);
        g.run(0, t < 0.45 ? 0.8 : 0, 0);
        const reach = Math.max(0, Math.abs(side) - 0.75) * Math.sign(side);
        if (t < 0.6) { b.x = 8; b.y = 1.9; b.z = 0; b.vx = b.vy = b.vz = 0; }
        step(t, 0.6, () => s.launch({ x: g.p.x + 0.35, y, z: g.p.z + side }, 0.36, true));
        step(t, 0.72, () => { g.act(Act.Save, { key: 0.24, v: saveVariant(side, y), at: { x: g.p.x + 0.35, y, z: g.p.z + side } }); });
        if (t > 0.72 && t < 0.98) { g.p.vz += (reach * 4.4 - g.p.vz) * 0.2; }
        step(t, 0.965, () => { b.vx = -b.vx * 0.12; b.vz = side * 3; b.vy = 2; b.shot = false; });
      };
    },
  })),
  {
    name: 'star', title: 'Gardien en étoile', duration: 2.2, slot: 0,
    build(s) { const g = s.add(0, 0, 0, 0, { stance: Stance.Keeper, height: 1.95 }), step = once(); s.look(g, 4, 1.8, 0); return (t) => step(t, 0.6, () => g.act(Act.SaveStar, { at: { x: 3, y: 1.2, z: 0 } })); },
  },
  {
    name: 'keeper', title: 'Pas du gardien', duration: 5, slot: 0,
    build(s) { const g = s.add(0, 0, 0, 0, { stance: Stance.Keeper, height: 1.95 }); return (t) => { g.run(Math.sin(t * 1.1) * 0.7, Math.sin(t * 2) * 1.5, 0); s.look(g, 8, 1.5, g.p.z * 3); }; },
  },
  {
    name: 'referee', title: 'Arbitre', duration: 6, slot: -1,
    build(s) {
      const r: RefereeFrame = s.frame.referees[0], step = once();
      r.x = 0; r.z = 0; r.yaw = 0;
      const start = (act: Act, arg = 1) => { r.act = act; r.actT = 0; r.actKey = ACTIONS[act].key; r.actDur = ACTIONS[act].dur; r.arg = arg; };
      return (t) => {
        if (r.act !== Act.None) { r.actT += DT; if (r.actT >= r.actDur) { r.act = Act.None; r.actT = 0; } }
        const v = t < 1.2 ? 2.6 : 0;
        r.vx += (v - r.vx) * 0.12; r.x += r.vx * DT;
        step(t, 1.6, () => start(Act.RefWhistle)); step(t, 2.7, () => start(Act.RefDirection, -1)); step(t, 4.4, () => start(Act.RefGoal));
      };
    },
  },
];

export const sceneByName = (name: string) => SCENES.find((s) => s.name === name);

/** runs a scene and calls `each` after every tick of 1/60 s */
export function playScene(scene: Scene, each: (s: Stage, t: number) => void) {
  const s = new Stage(), think = scene.build(s);
  each(s, 0);
  while (s.t < scene.duration) { think(s.t); s.step(); each(s, s.t); }
}
