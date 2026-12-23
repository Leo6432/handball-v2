/** The walk in the town: the player with his ball, the passers-by, the golden balls, the two challenges. Same shape as the session of a match. */
import { ACTIONS, Act } from '../shared/actions';
import { BALL, COURT, GOAL, GRAVITY } from '../shared/constants';
import type { Session } from '../shared/contracts';
import { createFrame } from '../shared/frame';
import { clamp, clamp01, dampAngle, lerp, wrapAngle } from '../shared/math';
import { Btn, Phase, Stance } from '../shared/types';
import type { FrameState, MatchConfig, MatchEvent, MatchStats, PlayerFrame, PlayerInput } from '../shared/types';
import { makeRng } from './chance';
import { COURT_AT, GATES, NEIGHBOURS, NODES, PLACES, RACE, clearWay, coinPlaces, doorstep, freePlace } from './plan';
import type { Place } from './plan';
import { memory, show } from './show';

/** slot of the player */
export const ME = 1;
const WALK = 4.3, RUN = 7.5, R = BALL.radius;
/** hand that dribbles: front, height, right */
const HAND = { front: 0.42, height: 0.9, side: 0.34 } as const, FALL = 0.17, RISE = 0.37;
const TARGETS = { time: 40, size: 0.4, line: 6 } as const;

export type TownNote =
  | { t: 'coin'; left: number } | { t: 'goal'; speed: number } | { t: 'hit'; score: number } | { t: 'close' }
  | { t: 'gate'; index: number } | { t: 'race'; time: number; medal: 0 | 1 | 2 | -1 } | { t: 'targets'; score: number };
export type Near = { place: Place } | { slot: number };
export interface Challenge { kind: 'race' | 'targets'; /** seconds: gone for the race, left for the targets; negative during the countdown */ time: number; score: number; }

interface Walker { slot: number; from: number; to: number; pace: number; side: number; rest: number; look: number; jog: boolean; }

export class TownSession implements Session {
  readonly kind = 'local' as const;
  readonly localControllers: readonly number[] = [0];
  readonly frame: FrameState = createFrame();
  readonly stats = null as unknown as MatchStats;
  readonly result = null;
  readonly canPause = true;
  paused = false;
  /** what the action button would do now */
  near: Near | null = null;
  challenge: Challenge | null = null;
  /** the player is suddenly somewhere else: the camera must not fly there. Read and cleared by the loop */
  jumped = false;
  /** somebody we talk with: he waits */
  talking = -1;
  onNote: (n: TownNote) => void = () => {};
  /** the action button was pressed */
  onAction: () => void = () => {};

  private readonly walkers: Walker[] = [];
  private readonly rng: () => number;
  private readonly events: MatchEvent[] = [];
  private last = 0;
  private charge = 0;
  private aim: [number, number] | null = null;
  private vy = 0;
  private keyed = true;
  private speed = 20;
  private bounce = 0;
  /** ball in the air: time since the throw, and whether it already crossed the line of the goal */
  private flight = 0;
  private crossed = false;
  private gate = 0;
  private time = 0;

  constructor(readonly config: MatchConfig, readonly day: number, taken: readonly number[]) {
    this.rng = makeRng(config.seed);
    const f = this.frame;
    f.phase = Phase.Play; f.possession = 0; f.controlled = [ME]; f.charge = [0]; f.aim = [null];
    f.clock = { period: 1, seconds: 0, running: true };
    config.teams.forEach((t, side) => t.squad.forEach((s, i) => {
      const p = f.players[side * 7 + i];
      if (!p) return;
      p.on = true; p.pid = s.pid; p.num = s.num; p.hand = s.data.hand; p.stance = Stance.Leaving;
    }));
    const me = this.me;
    me.x = memory.x; me.z = memory.z; me.yaw = memory.yaw; me.human = 0; me.ball = true; me.stance = Stance.Relaxed;
    for (const p of f.players) if (p.on && p.slot !== ME) this.meet(p.slot);
    show.coins = coinPlaces(day).map(([x, z], i) => ({ x, z, on: !taken.includes(i) }));
    show.gate = -1; show.target = null; show.aim = null; show.near = -1;
    this.take();
  }

  get me(): PlayerFrame { return this.frame.players[ME]; }
  drainEvents(): MatchEvent[] { return this.events.splice(0); }
  skipIntro(): void {}
  setTactics(): void {}
  requestTimeout(): void {}
  substitute(): void {}
  dispose(): void { const { x, z, yaw } = this.me; Object.assign(memory, { x, z, yaw }); show.target = null; show.gate = -1; }

  /** goal in front of the player when he is on the court: x of its line in the axes of the court */
  get goal(): 1 | -1 | 0 {
    if (this.challenge?.kind === 'targets') return 1;
    const x = this.me.x - COURT_AT.x, z = this.me.z - COURT_AT.z;
    if (Math.abs(x) > 19.5 || Math.abs(z) > COURT.halfWidth + 1) return 0;
    return Math.cos(this.me.yaw) > 0 ? 1 : -1;
  }

  update(dt: number, inputs: readonly PlayerInput[]): void {
    if (this.paused || dt <= 0) return;
    const steps = Math.max(1, Math.ceil(dt * 60 - 0.01)), h = dt / steps, input = inputs[0];
    for (let i = 0; i < steps; i++) this.step(h, input);
    this.frame.tick += steps;
  }

  private step(dt: number, input: PlayerInput | undefined): void {
    this.time += dt;
    this.move(dt, input ?? { mx: 0, mz: 0, aimSide: 0, aimHigh: 0, btn: 0 });
    this.moveBall(dt);
    for (const w of this.walkers) this.walk(w, dt);
    this.last = input?.btn ?? 0;
    this.collect();
    this.look();
    this.run(dt);
  }

  /* ---------------- the player ---------------- */

  private move(dt: number, input: PlayerInput): void {
    const me = this.me, f = this.frame, pressed = (b: Btn) => (input.btn & b) !== 0 && (this.last & b) === 0;
    const waits = this.challenge !== null && this.challenge.time < 0 && this.challenge.kind === 'race';
    let mx = waits ? 0 : input.mx, mz = waits ? 0 : input.mz;
    const l = Math.hypot(mx, mz);
    if (l > 1) { mx /= l; mz /= l; }
    if (pressed(Btn.Pass) && me.act === Act.None) this.onAction();

    /* throw: the button loads, the release throws */
    const loads = (input.btn & Btn.Shoot) !== 0 && me.ball && me.act === Act.None && !waits, goal = this.goal;
    if (loads) {
      this.charge = Math.min(1, Math.max(0.05, this.charge + dt / 0.75));
      if (goal) this.aim = [clamp(input.aimSide, -1, 1) * (GOAL.halfWidth - 0.14), lerp(0.2, GOAL.height - 0.14, (clamp(input.aimHigh, -1, 1) + 1) / 2)];
      else this.aim = null;
      f.teams[0].dir = goal || (Math.cos(me.yaw) > 0 ? 1 : -1);
    } else if (this.charge > 0) {
      if (me.ball && me.act === Act.None) this.shoot(goal);
      this.charge = 0;
    } else { this.aim = null; f.teams[0].dir = goal || (Math.cos(me.yaw) > 0 ? 1 : -1); }
    f.charge[0] = this.charge;
    f.aim[0] = loads ? this.aim : null;
    show.aim = loads && this.aim ? { x: goal * COURT.halfLength, z: this.aim[0], y: this.aim[1] } : null;

    /* legs */
    const acting = me.act !== Act.None, top = ((input.btn & Btn.Sprint) !== 0 ? RUN : WALK) * (loads ? 0.55 : acting ? 0.35 : 1);
    const ax = mx * top - me.vx, az = mz * top - me.vz, a = Math.hypot(ax, az), most = (l > 0.1 ? 15 : 19) * dt, k = a > most ? most / a : 1;
    if (me.y <= 0) { me.vx += ax * k; me.vz += az * k; }
    const [x, z] = freePlace(me.x + me.vx * dt, me.z + me.vz * dt);
    if (dt > 0) { me.vx = lerp(me.vx, (x - me.x) / dt, 0.5); me.vz = lerp(me.vz, (z - me.z) / dt, 0.5); }
    me.x = x; me.z = z; me.wx = mx * top; me.wz = mz * top;
    const speed = Math.hypot(me.vx, me.vz);
    if (loads && this.aim) me.yaw = dampAngle(me.yaw, Math.atan2(COURT_AT.z + this.aim[0] - me.z, COURT_AT.x + goal * COURT.halfLength - me.x), 10, dt);
    else if (acting) me.yaw = dampAngle(me.yaw, Math.atan2(me.tz - me.z, me.tx - me.x), 12, dt);
    else if (this.talking >= 0) { const o = f.players[this.talking]; me.yaw = dampAngle(me.yaw, Math.atan2(o.z - me.z, o.x - me.x), 7, dt); }
    else if (l > 0.1 && speed > 0.3) me.yaw = dampAngle(me.yaw, Math.atan2(mz, mx), 9, dt);

    /* jumps and gestures */
    if (acting) {
      const def = ACTIONS[me.act];
      me.actT += dt;
      if (def.up !== undefined && def.down !== undefined) { const u = clamp01((me.actT - def.up) / (def.down - def.up)); me.y = 4 * 0.52 * u * (1 - u); }
      if (!this.keyed && me.actT >= me.actKey) { this.keyed = true; this.release(); }
      if (me.actT >= me.actDur) { me.act = Act.None; me.y = 0; }
    } else {
      if (pressed(Btn.Jump) && me.y <= 0 && !waits) this.vy = 4.1;
      if (this.vy !== 0 || me.y > 0) { me.y += this.vy * dt; this.vy -= GRAVITY * dt; if (me.y <= 0) { me.y = 0; this.vy = 0; } }
    }
    const o = this.near && 'slot' in this.near ? f.players[this.near.slot] : null;
    me.lx = o ? o.x : me.x + Math.cos(me.yaw) * 8; me.lz = o ? o.z : me.z + Math.sin(me.yaw) * 8; me.ly = 1.55;
  }

  private shoot(goal: number): void {
    const me = this.me, jumps = Math.hypot(me.vx, me.vz) > 2, act = jumps ? Act.ShotJump : Act.ShotStand, def = ACTIONS[act];
    me.act = act; me.actT = 0; me.actKey = def.key; me.actDur = def.dur; me.actVar = 0;
    this.keyed = false; this.speed = 15 + 13 * this.charge;
    if (goal && this.aim) { me.tx = COURT_AT.x + goal * COURT.halfLength; me.ty = this.aim[1]; me.tz = COURT_AT.z + this.aim[0]; }
    else { const d = 9 + 9 * this.charge; me.tx = me.x + Math.cos(me.yaw) * d; me.tz = me.z + Math.sin(me.yaw) * d; me.ty = 1; }
    this.stopDribble();
  }

  /** the ball leaves the hand: straight to the target, with the arc that gravity asks for */
  private release(): void {
    const me = this.me, b = this.frame.ball, c = Math.cos(me.yaw), s = Math.sin(me.yaw);
    b.x = me.x + c * 0.4 - s * 0.24; b.y = me.y + 2; b.z = me.z + s * 0.4 + c * 0.24;
    const wrong = () => (this.rng() - 0.5) * 0.14, tx = me.tx, ty = me.ty + wrong(), tz = me.tz + wrong();
    const t = Math.max(0.12, Math.hypot(tx - b.x, tz - b.z) / this.speed);
    b.vx = (tx - b.x) / t; b.vz = (tz - b.z) / t; b.vy = (ty - b.y) / t + (GRAVITY * t) / 2;
    b.sx = s * 22; b.sz = -c * 22; b.sy = 0;
    b.owner = -1; b.state = 'air'; b.shot = true; me.ball = false;
    this.flight = 0; this.crossed = false;
    this.sound('shot', this.speed * 3.6);
  }

  /* ---------------- the ball ---------------- */

  private take(): void {
    const b = this.frame.ball, me = this.me;
    b.owner = ME; b.state = 'held'; b.shot = false; b.vx = b.vy = b.vz = b.sx = b.sy = b.sz = 0; me.ball = true; me.dribble = -1;
    this.flight = 0;
  }
  private stopDribble(): void { this.me.dribble = -1; if (this.me.ball) this.frame.ball.state = 'held'; }

  private moveBall(dt: number): void {
    const b = this.frame.ball, me = this.me;
    if (me.ball) {
      const speed = Math.hypot(me.vx, me.vz), c = Math.cos(me.yaw), s = Math.sin(me.yaw), right = me.hand === 'L' ? -1 : 1;
      const reach = HAND.front + speed * 0.035, top = me.y + HAND.height;
      const x = me.x + c * reach - s * HAND.side * right, z = me.z + s * reach + c * HAND.side * right;
      const free = me.act === Act.None && this.charge === 0 && me.y <= 0;
      if (me.dribble < 0 && free && speed > 1.2) { me.dribble = this.bounce = 0.84; b.state = 'dribble'; }
      if (me.dribble >= 0) {
        const before = this.bounce, next = before + (dt * 0.5) / (before < 0.5 ? FALL : RISE);
        this.bounce = next % 1; me.dribble = this.bounce;
        if (before < 0.5 && next >= 0.5) this.sound('dribble', 5.4);
        const q = this.bounce, drop = top - R;
        b.vx = me.vx; b.vz = me.vz; b.x = x; b.z = z;
        if (q < 0.5) { const t = q * 2 * FALL, push = drop / FALL - (GRAVITY * FALL) / 2; b.y = top - push * t - (GRAVITY / 2) * t * t; b.vy = -push - GRAVITY * t; }
        else { const t = (q - 0.5) * 2 * RISE, up = drop / 0.25 + (GRAVITY * 0.25) / 2; b.y = t < 0.25 ? R + up * t - (GRAVITY / 2) * t * t : top; b.vy = t < 0.25 ? up - GRAVITY * t : 0; }
        if (q > 0.84 && (!free || speed < 0.7)) this.stopDribble();
      } else { b.x = x; b.y = me.y + 1.1; b.z = z; b.vx = me.vx; b.vy = 0; b.vz = me.vz; }
      return;
    }
    /* free ball: air, ground, walls, goals of the court */
    this.flight += dt;
    const px = b.x, pz = b.z;
    b.vy -= GRAVITY * dt;
    b.x += b.vx * dt; b.y += b.vy * dt; b.z += b.vz * dt;
    if (b.y < R && b.vy < 0) {
      b.y = R; const hard = -b.vy; b.vy = hard > 0.6 ? hard * 0.66 : 0; b.vx *= 0.82; b.vz *= 0.82; b.shot = false; b.state = b.vy ? 'air' : 'loose';
      if (hard > 0.8) this.sound('bounce', hard);
      b.sx = b.vz / R; b.sz = -b.vx / R;
    }
    if (b.y <= R + 0.01) { const slow = Math.exp(-0.9 * dt); b.vx *= slow; b.vz *= slow; }
    const lx = b.x - COURT_AT.x, lz = b.z - COURT_AT.z, ox = px - COURT_AT.x, L = COURT.halfLength;
    if (!this.crossed && Math.abs(ox) <= L && Math.abs(lx) > L && Math.abs(lz) < 6) {
      this.crossed = true;
      const u = clamp01((L - Math.abs(ox)) / Math.max(1e-6, Math.abs(lx) - Math.abs(ox))), y = b.y - b.vy * dt * (1 - u);
      if (Math.abs(lz) < GOAL.halfWidth && y < GOAL.height) this.scored(lz, y);
    }
    if (this.crossed && Math.abs(lz) < GOAL.halfWidth + 0.1 && b.y < GOAL.height + 0.1 && Math.abs(lx) > L && Math.abs(lx) < L + 1.4) {
      const stop = Math.exp(-14 * dt); b.vx *= stop; b.vz *= stop; // the net
      b.x = COURT_AT.x + Math.sign(lx) * Math.min(Math.abs(lx), L + 0.95);
    }
    const way = clearWay(px, pz, b.x, b.z, R);
    if (way < 1) { // a wall gives the ball back
      const [fx, fz] = freePlace(b.x, b.z, R);
      if (Math.abs(fx - b.x) > Math.abs(fz - b.z)) b.vx *= -0.55; else b.vz *= -0.55;
      b.x = px + (b.x - px) * way * 0.98; b.z = pz + (b.z - pz) * way * 0.98;
      b.shot = false; this.sound('bounce', 7);
    }
    const near = Math.hypot(b.x - me.x, b.z - me.z) < 0.85 && b.y < 2.1 + me.y, quick = this.challenge?.kind === 'targets';
    if (me.act === Act.None && ((near && this.flight > 0.35) || this.flight > (quick ? 1.05 : 3.4))) this.take();
  }

  private sound(type: 'shot' | 'dribble' | 'bounce' | 'net', value: number): void {
    const b = this.frame.ball;
    this.events.push({ type, x: b.x, y: b.y, z: b.z, value, side: 0, pid: this.me.pid } as MatchEvent);
  }

  private scored(z: number, y: number): void {
    const b = this.frame.ball, t = show.target;
    this.sound('net', Math.hypot(b.vx, b.vz));
    if (t && this.challenge?.kind === 'targets') {
      const start = Math.hypot(COURT.halfLength - (this.me.x - COURT_AT.x), Math.max(0, Math.abs(this.me.z - COURT_AT.z) - GOAL.halfWidth));
      if (t.hit === 0 && Math.hypot(t.z - z, t.y - y) < TARGETS.size + R) {
        if (start < TARGETS.line - 0.5) { this.onNote({ t: 'close' }); return; }
        t.hit = 0.01; this.challenge.score++;
        this.onNote({ t: 'hit', score: this.challenge.score });
      }
      return;
    }
    this.onNote({ t: 'goal', speed: Math.hypot(b.vx, b.vy, b.vz) * 3.6 });
  }

  /* ---------------- the passers-by ---------------- */

  /** puts somebody on a way of the town, out of sight when the town already runs */
  private meet(slot: number, hidden = false): void {
    const p = this.frame.players[slot], me = this.me;
    let from = 0, to = 0, u = 0, x = 0, z = 0;
    for (let i = 0; i < 40; i++) {
      from = Math.floor(this.rng() * NODES.length); to = this.next(from, -1); u = this.rng();
      x = lerp(NODES[from][0], NODES[to][0], u); z = lerp(NODES[from][1], NODES[to][1], u);
      const d = Math.hypot(x - me.x, z - me.z), ahead = (x - me.x) * Math.cos(me.yaw) + (z - me.z) * Math.sin(me.yaw);
      if (d > (hidden ? 24 : 5) && d < 44 && (!hidden || ahead < 4 || clearWay(me.x, me.z, x, z) < 1)) break;
    }
    const w = this.walkers.find((v) => v.slot === slot) ?? { slot } as Walker;
    if (!this.walkers.includes(w)) this.walkers.push(w);
    Object.assign(w, { from, to, side: (this.rng() - 0.5) * 2.2, rest: 0, look: 0, jog: this.rng() < 0.16 });
    w.pace = w.jog ? 3 + this.rng() * 0.6 : 1.25 + this.rng() * 0.35;
    const free = freePlace(x, z);
    p.x = free[0]; p.z = free[1]; p.y = 0; p.vx = p.vz = 0;
    p.yaw = Math.atan2(NODES[to][1] - NODES[from][1], NODES[to][0] - NODES[from][0]);
  }
  private next(node: number, not: number): number {
    const ways = NEIGHBOURS[node], other = ways.filter((n) => n !== not), list = other.length ? other : ways;
    return list[Math.floor(this.rng() * list.length)];
  }

  private walk(w: Walker, dt: number): void {
    const p = this.frame.players[w.slot], me = this.me, d = Math.hypot(me.x - p.x, me.z - p.z);
    if (d > 56) { this.meet(w.slot, true); return; }
    const [tx0, tz0] = NODES[w.to], [fx, fz] = NODES[w.from], len = Math.hypot(tx0 - fx, tz0 - fz) || 1;
    // each one keeps his side of the way
    const tx = tx0 - ((tz0 - fz) / len) * w.side, tz = tz0 + ((tx0 - fx) / len) * w.side;
    const dx = tx - p.x, dz = tz - p.z, left = Math.hypot(dx, dz);
    const here = w.slot === this.talking || (d < 2.6 && !w.jog && (this.near !== null && 'slot' in this.near && this.near.slot === w.slot));
    if (left < 0.7) { const at = w.to; w.to = this.next(at, w.from); w.from = at; if (!w.jog && this.rng() < 0.22) w.rest = 2 + this.rng() * 5; }
    if (w.rest > 0) w.rest -= dt;
    // somebody in front: slows down, goes round him
    let room = 1, turn = 0;
    for (const q of this.frame.players) {
      if (!q.on || q.slot === w.slot) continue;
      const qx = q.x - p.x, qz = q.z - p.z, qd = Math.hypot(qx, qz), ahead = qx * Math.cos(p.yaw) + qz * Math.sin(p.yaw);
      if (qd < 1.5 && ahead > 0.2) { room = Math.min(room, clamp01((qd - 0.65) / 0.8)); turn = qx * Math.sin(p.yaw) - qz * Math.cos(p.yaw) > 0 ? 0.7 : -0.7; }
    }
    const want = here || w.rest > 0 ? 0 : w.pace * room, dir = left > 0.01 ? Math.atan2(dz, dx) + turn : p.yaw, k = 1 - Math.exp(-6 * dt);
    p.vx += (Math.cos(dir) * want - p.vx) * k; p.vz += (Math.sin(dir) * want - p.vz) * k;
    if (want === 0 && Math.hypot(p.vx, p.vz) < 0.06) p.vx = p.vz = 0;
    const free = freePlace(p.x + p.vx * dt, p.z + p.vz * dt);
    p.x = free[0]; p.z = free[1]; p.wx = Math.cos(dir) * want; p.wz = Math.sin(dir) * want;
    p.stance = w.jog ? Stance.Relaxed : Stance.Leaving; p.stamina = w.jog ? 0.75 : 1;
    p.yaw = dampAngle(p.yaw, here ? Math.atan2(me.z - p.z, me.x - p.x) : want > 0 ? dir : p.yaw, here ? 5 : 4, dt);
    const sees = d < 5 && Math.abs(wrapAngle(Math.atan2(me.z - p.z, me.x - p.x) - p.yaw)) < 1.5;
    w.look += ((sees ? 1 : 0) - w.look) * Math.min(1, dt * 4);
    p.lx = lerp(p.x + Math.cos(p.yaw) * 6, me.x, w.look); p.lz = lerp(p.z + Math.sin(p.yaw) * 6, me.z, w.look); p.ly = 1.6;
  }

  /* ---------------- places, golden balls, challenges ---------------- */

  private look(): void {
    const me = this.me;
    this.near = null; show.near = -1;
    if (this.challenge) return;
    let best = 1.9;
    PLACES.forEach((p, i) => { const [x, z] = doorstep(p), d = Math.hypot(x - me.x, z - me.z); if (d < best) { best = d; this.near = { place: p }; show.near = i; } });
    if (this.near) return;
    if (this.talking >= 0) { this.near = { slot: this.talking }; return; }
    best = 2.1;
    for (const p of this.frame.players) {
      if (!p.on || p.slot === ME) continue;
      const d = Math.hypot(p.x - me.x, p.z - me.z);
      if (d < best) { best = d; this.near = { slot: p.slot }; }
    }
  }

  private collect(): void {
    const me = this.me;
    for (const c of show.coins) if (c.on && Math.hypot(c.x - me.x, c.z - me.z) < 0.95) { c.on = false; this.onNote({ t: 'coin', left: show.coins.filter((k) => k.on).length }); }
  }

  /** the map takes the player somewhere at once */
  travel(x: number, z: number, yaw: number): void {
    const me = this.me;
    me.x = x; me.z = z; me.yaw = yaw; me.vx = me.vz = 0;
    this.take();
    for (const w of this.walkers) this.meet(w.slot);
    this.jumped = true;
  }

  startRace(): void {
    const me = this.me;
    this.challenge = { kind: 'race', time: -3, score: 0 };
    this.gate = 0; show.gate = 0;
    [me.x, me.z] = [0, 20]; me.yaw = Math.PI / 2; me.vx = me.vz = 0; this.jumped = true;
  }
  startTargets(): void {
    const me = this.me;
    this.challenge = { kind: 'targets', time: TARGETS.time, score: 0 };
    [me.x, me.z] = [COURT_AT.x + 10.5, COURT_AT.z]; me.yaw = 0; me.vx = me.vz = 0; this.jumped = true;
    this.newTarget();
  }
  stopChallenge(): void { this.challenge = null; show.gate = -1; show.target = null; }

  private newTarget(): void {
    const old = show.target;
    let z = 0, y = 1;
    do { z = [-1.08, 0, 1.08][Math.floor(this.rng() * 3)]; y = [0.42, 1.58][Math.floor(this.rng() * 2)]; } while (old && old.z === z && old.y === y);
    show.target = { x: COURT.halfLength, z, y, hit: 0 };
  }

  private run(dt: number): void {
    const c = this.challenge, me = this.me;
    if (!c) return;
    if (c.kind === 'targets') {
      c.time -= dt;
      const t = show.target;
      if (t && t.hit > 0) { t.hit += dt / 0.4; if (t.hit >= 1) this.newTarget(); }
      if (c.time <= 0 && (me.ball || this.flight > 1)) { this.stopChallenge(); this.onNote({ t: 'targets', score: c.score }); }
      return;
    }
    c.time += dt;
    if (c.time < 0) return;
    const [x, z] = GATES[this.gate];
    if (Math.hypot(x - me.x, z - me.z) < 3.4) {
      this.gate++;
      if (this.gate < GATES.length) { show.gate = this.gate; this.onNote({ t: 'gate', index: this.gate }); return; }
      this.stopChallenge();
      this.onNote({ t: 'race', time: c.time, medal: c.time <= RACE.gold ? 0 : c.time <= RACE.silver ? 1 : c.time <= RACE.bronze ? 2 : -1 });
    } else if (c.time > RACE.out) { this.stopChallenge(); this.onNote({ t: 'race', time: c.time, medal: -1 }); }
  }
}
