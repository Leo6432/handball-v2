/**
 * Puppet match for the dev page of the 3D view and for its tests: a repeatable sequence (line-up, throw-off, set attack, shot,
 * goal or save, way back) with plausible places, speeds and actions, without any rule of the game. The page uses the real engine by
 * default; this one is chosen with ?engine=script.
 */
import { Act, ACTIONS, SaveVar } from '../src/shared/actions';
import { ATTACK_SPOTS, POSITIONS, arcPoint, worldX, worldZ } from '../src/shared/court';
import { DT, GOAL } from '../src/shared/constants';
import { createFrame } from '../src/shared/frame';
import { clamp, damp, dampAngle, lerp } from '../src/shared/math';
import { Rng } from '../src/shared/rng';
import { Phase, Stance } from '../src/shared/types';
import type { FrameState, MatchConfig, MatchEvent, PlayerFrame, Side } from '../src/shared/types';

interface Goal { x: number; z: number; run: number; face: number | null; }

export class PuppetMatch {
  readonly frame: FrameState = createFrame();
  private events: MatchEvent[] = [];
  private readonly rng: Rng;
  private readonly goals: Goal[] = Array.from({ length: 14 }, () => ({ x: 0, z: 0, run: 5, face: null }));
  private side: Side = 0;
  private t = 0;
  private step_ = 'intro';
  private stepT = 0;
  private passes = 0;
  private flight: { from: [number, number, number]; to: [number, number, number]; t: number; dur: number; arc: number; next: number; shot: boolean } | null = null;
  private shooter = 0;
  private result: 'goal' | 'save' | 'miss' = 'goal';
  private attacks = 0;
  private readonly counts: Record<string, number> = {};

  constructor(readonly config: MatchConfig) {
    this.rng = new Rng(config.seed);
    const f = this.frame;
    for (let i = 0; i < 14; i++) {
      const p = f.players[i], team = config.teams[p.side];
      p.pid = team.lineup[POSITIONS[i % 7]];
      const s = team.squad.find((q) => q.pid === p.pid)!;
      p.num = s.num; p.hand = s.data.hand; p.pos = POSITIONS[i % 7]; p.on = true;
      // the two teams side by side in front of the main stand
      p.x = (p.side ? 1 : -1) * (1.6 + (i % 7) * 0.95); p.z = -1.2; p.yaw = Math.PI / 2;
      const g = this.goals[i];
      g.x = p.x; g.z = p.z; g.face = Math.PI / 2;
    }
    f.referees[0].x = -0.4; f.referees[1].x = 0.4;
    for (const r of f.referees) { r.z = -1.2; r.yaw = Math.PI / 2; }
    f.controlled = config.controllers.map((c) => c.side * 7 + 3);
    f.charge = config.controllers.map(() => 0);
    f.aim = config.controllers.map(() => null);
    f.phase = Phase.Intro;
  }

  drainEvents(): MatchEvent[] { const l = this.events; this.events = []; return l; }
  skipIntro(): void { if (this.step_ === 'intro') this.go('throwOff', Phase.ThrowOff); }

  private emit(type: MatchEvent['type'], more: Partial<MatchEvent> = {}): void { this.events.push({ tick: this.frame.tick, type, ...more }); }
  private go(step: string, phase?: Phase): void {
    this.step_ = step; this.stepT = 0;
    if (phase !== undefined && phase !== this.frame.phase) { this.frame.phase = phase; this.frame.phaseT = 0; this.emit('phase', { data: phase }); }
  }

  private act(p: PlayerFrame, act: Act, actVar = 0): void {
    p.act = act; p.actT = 0; p.actKey = ACTIONS[act].key; p.actDur = ACTIONS[act].dur; p.actVar = actVar;
  }

  private give(slot: number): void {
    const b = this.frame.ball;
    b.owner = slot; b.state = 'held'; b.shot = false;
    for (const p of this.frame.players) p.ball = p.slot === slot;
  }

  private throwTo(from: PlayerFrame, to: [number, number, number], speed: number, next: number, shot = false): void {
    const b = this.frame.ball;
    const a: [number, number, number] = [b.x, b.y, b.z];
    const d = Math.hypot(to[0] - a[0], to[1] - a[1], to[2] - a[2]);
    this.flight = { from: a, to, t: 0, dur: d / speed, arc: shot ? 0.05 : 0.25 + d * 0.02, next, shot };
    b.owner = -1; b.state = 'air'; b.shot = shot;
    from.ball = false;
    b.sx = this.rng.range(-20, 20); b.sy = this.rng.range(-20, 20); b.sz = -25;
  }

  step(): void {
    const f = this.frame;
    f.tick++; f.phaseT += DT; this.t += DT; this.stepT += DT;
    if (f.phase === Phase.Play) f.clock.seconds += DT * 6;
    this.script();
    this.move();
    this.fly();
  }

  private place(slot: number, x: number, z: number, run: number, face: number | null = null): void {
    const g = this.goals[slot];
    g.x = x; g.z = z; g.run = run; g.face = face;
  }

  private script(): void {
    const f = this.frame, s = this.side, o = (1 - s) as Side;
    const dir = f.teams[s].dir;
    const at = (pos: number, side: Side = s) => side * 7 + pos;
    f.possession = this.step_ === 'intro' ? -1 : s;
    const wave = (k: number, a: number) => Math.sin(this.t * 0.9 + k * 1.9) * a;
    const attackShape = (run: number) => {
      for (let i = 1; i < 7; i++) {
        const [d, w] = ATTACK_SPOTS[POSITIONS[i]];
        const back = i >= 2 && i <= 4;
        this.place(at(i), worldX(d + (back ? wave(i, 0.9) : wave(i, 0.25)), dir), worldZ(w + wave(i + 3, 0.5), dir), run, dir > 0 ? 0 : Math.PI);
      }
      this.place(at(0), -dir * 15, 0, 3, dir > 0 ? 0 : Math.PI);
      const order = [1, 2, 3, 6, 4, 5];
      order.forEach((i, k) => {
        const slide = f.ball.z * 0.06;
        const q = arcPoint(dir, 6.45 + (k > 0 && k < 5 ? 0.4 + wave(k, 0.3) : 0), clamp((k - 2.5) / 3.3 + slide * 0.1, -1, 1));
        this.place(at(i, o), q.x, q.z, run, Math.atan2(f.ball.z - q.z, f.ball.x - q.x));
      });
      this.place(at(0, o), dir * 18.4, f.ball.z * 0.13, 3, Math.atan2(f.ball.z, f.ball.x - dir * 18.4));
    };
    const holder = f.players[f.ball.owner];
    switch (this.step_) {
      case 'intro':
        f.ball.x = 0; f.ball.z = -0.8; f.ball.y = 0.095;
        if (this.stepT > 9) this.go('throwOff', Phase.ThrowOff);
        break;
      case 'throwOff':
        for (let i = 1; i < 7; i++) {
          const w = ATTACK_SPOTS[POSITIONS[i]][1];
          this.place(at(i), i === 3 ? 0 : -dir * (1 + Math.abs(w) * 0.05), worldZ(w * 0.95, dir), 5, dir > 0 ? 0 : Math.PI);
          this.place(at(i, o), dir * 9, worldZ(-w * 0.7, dir), 5, dir > 0 ? Math.PI : 0);
        }
        this.place(at(0), -dir * 17, 0, 4); this.place(at(0, o), dir * 18, 0, 4);
        this.give(at(3));
        if (this.stepT > 2.4) { this.emit('whistle', { data: 'start' }); this.emit('throwOff', { side: s }); this.passes = 0; this.go('attack', Phase.Play); }
        break;
      case 'attack': {
        attackShape(5.6);
        const settled = this.stepT > 4;
        if (holder && !this.flight && holder.act === Act.None && this.stepT > (settled ? 0 : 1.4)) {
          this.passWait += DT;
          if (this.passWait > (settled ? 0.75 : 1.2)) {
            this.passWait = 0;
            this.passes++;
            if (this.passes > 9 && holder.pos !== 'CB') { this.shooter = holder.slot; this.act(holder, Act.ShotJump); this.go('shot'); break; }
            const i = holder.slot % 7;
            const next = i === 3 ? (this.rng.chance(0.5) ? 2 : 4) : i === 2 ? (this.rng.chance(0.25) ? 1 : 3) : i === 4 ? (this.rng.chance(0.25) ? 5 : 3) : i === 1 ? 2 : i === 5 ? 4 : 3;
            const to = f.players[at(next)];
            this.act(holder, Act.PassRun); holder.tx = to.x; holder.ty = 1.3; holder.tz = to.z;
            this.pendingPass = { slot: holder.slot, to: to.slot };
          }
        }
        break;
      }
      case 'shot': {
        const p = f.players[this.shooter];
        attackShape(4);
        const g = this.goals[p.slot];
        g.x = p.x + dir * 2.2; g.z = p.z * 0.92; g.run = 6.5;
        if (this.stepT >= ACTIONS[Act.ShotJump].key && !this.flight && f.ball.owner === p.slot) {
          this.attacks++;
          this.result = this.attacks % 3 === 0 ? 'save' : 'goal';
          const corner = this.rng.chance(0.5) ? 1 : -1;
          const target: [number, number, number] = [dir * (this.result === 'goal' ? 20.7 : 18.7), this.rng.range(0.3, 1.8), corner * this.rng.range(0.7, 1.3)];
          p.tx = dir * 20; p.ty = target[1]; p.tz = target[2];
          this.emit('shot', { side: s, pid: p.pid, x: p.x, y: 2.3, z: p.z, value: 112, data: { zone: 'neuf', act: Act.ShotJump, xg: 0.34 } });
          this.throwTo(p, target, 30, -1, true);
          const k = f.players[at(0, o)];
          const right = target[2] * -dir * -1 > 0;
          this.act(k, Act.Save, target[1] < 0.75 ? (right ? SaveVar.LowRight : SaveVar.LowLeft) : target[1] < 1.45 ? (right ? SaveVar.MidRight : SaveVar.MidLeft) : right ? SaveVar.HighRight : SaveVar.HighLeft);
          k.tx = target[0]; k.ty = target[1]; k.tz = target[2];
        }
        if (this.stepT > ACTIONS[Act.ShotJump].key + 0.05 && !this.flight) {
          const count = (this.counts[p.pid] = (this.counts[p.pid] ?? 0) + (this.result === 'goal' ? 1 : 0));
          if (this.result === 'goal') {
            f.teams[s].score++;
            this.emit('goal', { side: s, pid: p.pid, x: f.ball.x, y: f.ball.y, z: f.ball.z, value: 112, data: { zone: 'neuf', act: Act.ShotJump, xg: 0.34, count, score: [f.teams[0].score, f.teams[1].score] } });
            this.emit('net', { x: f.ball.x, y: f.ball.y, z: f.ball.z, value: 28 });
            this.act(p, Act.Celebrate, this.rng.int(8));
            this.act(f.players[at(0, o)], Act.Dejected, 1);
            f.ball.state = 'dead'; f.ball.vx = dir * 0.5; f.ball.vz = 0;
            this.go('goal', Phase.Goal);
          } else {
            this.emit('save', { side: o, pid: f.players[at(0, o)].pid, other: p.pid, x: f.ball.x, y: f.ball.y, z: f.ball.z, value: 112, data: { hold: false } });
            this.give(at(0, o));
            this.swap();
            this.go('keeperBall', Phase.GoalThrow);
          }
        }
        break;
      }
      case 'goal':
        if (f.ball.y > 0.1) f.ball.y = Math.max(0.095, f.ball.y - DT * 2.4);
        for (let i = 1; i < 7; i++) {
          const w = ATTACK_SPOTS[POSITIONS[i]][1];
          if (this.stepT > 1.2) { this.place(at(i), -dir * 7, worldZ(w * 0.7, dir), 4.2, null); this.place(at(i, o), dir * (i === 3 ? 0.3 : 2 + i * 0.5), worldZ(-w * 0.9, dir), 4, null); }
        }
        if (this.stepT > 5) { this.swap(); this.go('throwOff', Phase.ThrowOff); }
        break;
      case 'keeperBall':
        if (this.stepT > 1.2) {
          const mate = at(3);
          this.act(f.players[at(0)], Act.PassLong);
          this.pendingPass = { slot: at(0), to: mate };
          this.passes = 3;
          this.go('attack', Phase.Play);
        }
        break;
    }
    // referees: one near the goal line, the other behind the attack
    const r0 = f.referees[0], r1 = f.referees[1];
    const follow = (r: typeof r0, x: number, z: number) => {
      const nx = damp(r.x, x, 0.9, DT), nz = damp(r.z, z, 0.9, DT);
      r.vx = (nx - r.x) / DT; r.vz = (nz - r.z) / DT; r.x = nx; r.z = nz;
      r.yaw = dampAngle(r.yaw, Math.atan2(f.ball.z - r.z, f.ball.x - r.x), 4, DT);
    };
    if (this.step_ !== 'intro') { follow(r0, dir * 19.4, -6); follow(r1, clamp(f.ball.x - dir * 5, -16, 16), 5.5); }
  }

  private pendingPass: { slot: number; to: number } | null = null;
  private passWait = 0;

  private swap(): void {
    this.side = (1 - this.side) as Side;
    this.passWait = 0;
  }

  private move(): void {
    const f = this.frame;
    for (const p of f.players) {
      const g = this.goals[p.slot];
      const dx = g.x - p.x, dz = g.z - p.z, d = Math.hypot(dx, dz);
      const v = Math.min(g.run, d * 2.2);
      const wx = d > 0.02 ? (dx / d) * v : 0, wz = d > 0.02 ? (dz / d) * v : 0;
      p.wx = wx; p.wz = wz;
      p.vx = damp(p.vx, wx, 5, DT); p.vz = damp(p.vz, wz, 5, DT);
      p.x += p.vx * DT; p.z += p.vz * DT;
      const speed = Math.hypot(p.vx, p.vz);
      const run = Math.atan2(p.vz, p.vx);
      const b = f.ball;
      const face = g.face !== null && speed < 3.6 ? g.face : speed > 0.8 ? run : Math.atan2(b.z - p.z, b.x - p.x);
      p.yaw = dampAngle(p.yaw, face, 7, DT);
      p.lx = b.x; p.ly = b.y; p.lz = b.z;
      if (f.phase === Phase.Intro) { p.lx = p.x; p.ly = 1.8; p.lz = p.z + 10; }
      p.stance = f.phase === Phase.Intro ? Stance.Wait : p.slot % 7 === 0 ? Stance.Keeper : f.teams[p.side].dir * b.x < 4 && p.side !== this.side ? Stance.Defence : p.side === this.side ? Stance.Attack : Stance.Defence;
      p.stamina = clamp(1 - this.t / 260, 0.3, 1);
      if (p.act !== Act.None) {
        p.actT += DT;
        const def = ACTIONS[p.act];
        if (def.up !== undefined && p.actT > def.up && p.actT < def.down!) {
          const u = (p.actT - def.up) / (def.down! - def.up);
          p.y = 4 * u * (1 - u) * 0.62;
        } else p.y = 0;
        if (p.actT >= p.actDur) { p.act = Act.None; p.actT = 0; p.y = 0; }
      }
      if (this.pendingPass?.slot === p.slot && p.actT >= p.actKey) {
        const to = f.players[this.pendingPass.to];
        this.emit('pass', { side: p.side, pid: p.pid, other: to.pid });
        const time = Math.hypot(to.x - p.x, to.z - p.z) / 17;
        this.throwTo(p, [to.x + to.vx * time, 1.35, to.z + to.vz * time], 17, to.slot);
        this.pendingPass = null;
      }
    }
  }

  private fly(): void {
    const b = this.frame.ball, fl = this.flight;
    const px = b.x, py = b.y, pz = b.z;
    if (fl) {
      fl.t += DT;
      const u = Math.min(1, fl.t / fl.dur);
      b.x = lerp(fl.from[0], fl.to[0], u); b.z = lerp(fl.from[2], fl.to[2], u);
      b.y = lerp(fl.from[1], fl.to[1], u) + fl.arc * 4 * u * (1 - u);
      if (u >= 1) {
        this.flight = null;
        if (fl.next >= 0) {
          const p = this.frame.players[fl.next];
          this.give(fl.next); this.emit('catch', { side: p.side, pid: p.pid });
          if (p.act === Act.None) { this.act(p, Act.Catch); p.actT = 0.2; }
        }
      }
    } else if (b.owner >= 0) {
      const p = this.frame.players[b.owner];
      const c = Math.cos(p.yaw), n = Math.sin(p.yaw), h = p.hand === 'R' ? 1 : -1;
      const up = p.act === Act.ShotJump ? 1.95 : 1.2, front = p.act === Act.ShotJump ? 0.1 : 0.36;
      b.x = p.x + c * front - n * 0.22 * h; b.z = p.z + n * front + c * 0.22 * h; b.y = p.y + up;
    }
    b.vx = (b.x - px) / DT; b.vy = (b.y - py) / DT; b.vz = (b.z - pz) / DT;
    if (b.y < 0.0945) b.y = 0.0945;
    void GOAL;
  }
}
