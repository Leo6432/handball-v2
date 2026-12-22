/**
 * A small fake match for the tests of src/net: runs in microseconds, deterministic, obeys the inputs, and goes through every
 * phase, action, kind of event and sanction, much more often than a real match. It is not handball.
 */
import { ACTIONS, Act } from '../../src/shared/actions';
import { DT, GRAVITY } from '../../src/shared/constants';
import { createFrame } from '../../src/shared/frame';
import { clamp, wrapAngle } from '../../src/shared/math';
import { Rng } from '../../src/shared/rng';
import { Btn, NO_INPUT, Phase, Stance } from '../../src/shared/types';
import type {
  Controller, EventType, FrameState, IMatch, MatchConfig, MatchEvent, MatchResult, MatchStats, PlayerFrame, PlayerInput, PlayerStats, ShotZone, Side, Tactics, TeamStats,
} from '../../src/shared/types';

const ACTS = Object.keys(ACTIONS).map(Number).filter((a) => a < Act.RefWhistle) as Act[];
const REF_ACTS = Object.keys(ACTIONS).map(Number).filter((a) => a >= Act.RefWhistle) as Act[];
const ZONES: ShotZone[] = ['aile', 'six', 'neuf', 'sept', 'contre', 'loin'];
const TURNOVERS = ['steps', 'time', 'dribble', 'area', 'charge', 'passive', 'out', 'pass'];

const team = (): TeamStats => ({
  goals: 0, shots: 0, onTarget: 0, saves: 0, sevenGoals: 0, sevenShots: 0, fastBreakGoals: 0, turnovers: 0, steals: 0, blocks: 0, twoMin: 0, possession: 0, attacks: 0,
  byZone: Object.fromEntries(ZONES.map((z) => [z, { goals: 0, shots: 0 }])) as TeamStats['byZone'],
});

export class StandInMatch implements IMatch {
  readonly config: MatchConfig;
  readonly frame: FrameState = createFrame();
  readonly stats: MatchStats;
  result: MatchResult | null = null;
  /** commands received, for the tests */
  readonly calls: string[] = [];
  controllers: Controller[];
  private readonly rng: Rng;
  private events: MatchEvent[] = [];
  private goals: { x: number; z: number; until: number }[] = [];
  private flight: { to: number; t: number; dur: number; shot: boolean } | null = null;
  private holdT = 0;
  private half: [number, number] = [0, 0];

  constructor(config: MatchConfig) {
    this.config = config;
    this.controllers = config.controllers.slice();
    this.rng = new Rng(config.seed);
    const players: Record<string, PlayerStats> = {};
    config.teams.forEach((t, side) => t.squad.forEach((s) => {
      players[s.pid] = {
        pid: s.pid, side: side as Side, time: 0, goals: 0, shots: 0, sevenGoals: 0, sevenShots: 0, assists: 0, steals: 0, blocks: 0, turnovers: 0, saves: 0, faced: 0,
        yellow: 0, twoMin: 0, red: 0, note: 6,
      };
    }));
    this.stats = { teams: [team(), team()], players, timeline: [] };
    const f = this.frame;
    f.players.forEach((p, i) => {
      const t = config.teams[p.side], pid = t.lineup[p.pos], s = t.squad.find((q) => q.pid === pid)!;
      Object.assign(p, { pid, num: s.num, hand: s.data.hand, on: true, x: (p.side ? 1 : -1) * (2 + (i % 7) * 2.5), z: ((i % 7) - 3) * 2.4, yaw: p.side ? Math.PI : 0 });
      this.goals.push({ x: p.x, z: p.z, until: 0 });
    });
    f.teams.forEach((t, i) => Object.assign(t.tactics, config.teams[i].tactics));
    this.exportControllers();
  }

  private emit(type: EventType, e: Partial<MatchEvent> = {}): void { this.events.push({ tick: this.frame.tick, type, ...e }); }

  step(inputs: readonly PlayerInput[]): void {
    const f = this.frame, { rng } = this;
    f.tick++;
    f.phaseT += DT;
    if (f.phase === Phase.Intro && f.phaseT > 3) this.phase(Phase.ThrowOff);
    if (f.phase === Phase.ThrowOff && f.phaseT > 1) { this.emit('throwOff', { side: 0 }); this.phase(Phase.Play); }
    if (f.phase === Phase.Goal && f.phaseT > 1.2) this.phase(Phase.ThrowOff);
    if (f.phase === Phase.HalfTime && f.phaseT > 2) {
      f.clock.period = 2; f.clock.seconds = 0;
      f.teams.forEach((t) => { t.dir = (-t.dir) as 1 | -1; });
      this.phase(Phase.ThrowOff);
    }
    f.clock.running = f.phase === Phase.Play;
    if (f.clock.running) this.play(inputs);
    this.move(inputs);
    this.collide();
    this.ball();
    f.referees.forEach((r, i) => {
      r.vx = Math.sin(f.tick / 90 + i) * 3; r.vz = 0; r.x += r.vx * DT; r.z = i ? -9 : 9; r.yaw = wrapAngle(f.tick / 200);
      if (r.act !== Act.None) { r.actT += DT; if (r.actT > r.actDur) r.act = Act.None; } else if (rng.chance(0.002)) {
        const act = rng.pick(REF_ACTS), d = ACTIONS[act];
        Object.assign(r, { act, actT: 0, actKey: d.key, actDur: d.dur, arg: rng.chance(0.5) ? 1 : -1 });
      }
    });
    this.exportControllers();
  }

  private phase(p: Phase): void { this.frame.phase = p; this.frame.phaseT = 0; this.emit('phase', { data: p }); if (p === Phase.Play) this.emit('whistle', { data: 'start' }); }

  private play(inputs: readonly PlayerInput[]): void {
    const f = this.frame, { rng } = this, rate = 1800 / this.config.halfSeconds;
    f.clock.seconds += DT * rate;
    for (const p of f.players) if (p.on) this.stats.players[p.pid].time += DT * rate;
    if (f.possession !== -1) this.stats.teams[f.possession].possession += DT * rate;
    for (const t of f.teams) {
      for (const s of t.suspensions) s.left -= DT * rate;
      const back = t.suspensions.filter((s) => s.left <= 0);
      for (const s of back) {
        const p = f.players.find((q) => q.pid === s.pid);
        if (p) p.on = true;
        this.emit('back', { side: f.teams.indexOf(t) as Side, pid: s.pid });
      }
      if (back.length) t.suspensions = t.suspensions.filter((s) => s.left > 0);
    }
    if (rng.chance(0.02)) this.incident();
    f.passive = rng.chance(0.001) ? 5 : f.passive && rng.chance(0.01) ? f.passive - 1 : f.passive;
    if (f.clock.seconds >= 1800) {
      this.emit('buzzer');
      if (f.clock.period === 1) { this.half = [f.teams[0].score, f.teams[1].score]; this.phase(Phase.HalfTime); } else this.finish();
    }
  }

  private incident(): void {
    const f = this.frame, { rng } = this;
    const p = rng.pick(f.players), q = f.players[(p.slot + 7) % 14], side = p.side, st = this.stats.players[p.pid], ts = this.stats.teams[side];
    const at = { x: p.x, z: p.z, side, pid: p.pid };
    switch (rng.int(9)) {
      case 0: if (p.on && f.teams[side].suspensions.length < 2 && p.slot % 7) {
        p.on = false; st.twoMin++; ts.twoMin++;
        f.teams[side].suspensions.push({ pid: p.pid, num: p.num, left: 120 });
        this.emit('foul', { ...at, other: q.pid }); this.emit('twoMin', at);
      } break;
      case 1: st.yellow = 1; f.teams[side].yellows = Math.min(3, f.teams[side].yellows + 1); this.emit('yellow', at); break;
      case 2: ts.turnovers++; st.turnovers++; this.emit('turnover', { ...at, data: rng.pick(TURNOVERS) }); break;
      case 3: st.steals++; ts.steals++; this.emit('steal', { ...at, other: q.pid }); break;
      case 4: st.blocks++; ts.blocks++; this.emit('block', { ...at, other: q.pid }); break;
      case 5: this.emit('contact', { ...at, value: rng.next() }); this.emit('freeThrow', at); f.spot = { x: p.x, z: p.z }; break;
      case 6: this.emit('step', { ...at, y: 0, value: rng.next() }); this.emit('passiveOn', { side }); f.spot = null; break;
      case 7: { // substitution
        const bench = this.config.teams[side].squad.filter((s) => !f.players.some((x) => x.pid === s.pid) && s.data.pos !== 'GK');
        if (p.on && p.slot % 7 && bench.length) this.change(p, rng.pick(bench).pid);
        break;
      }
      default: this.emit('sevenMetre', { ...at, other: q.pid }); this.emit('frame', { ...at, y: 1.9, data: rng.chance(0.5) ? 'post' : 'bar' }); this.emit('miss', at);
    }
    st.note = clamp(st.note + rng.gauss() * 0.1, 1, 10);
  }

  private change(p: PlayerFrame, pid: string): void {
    const s = this.config.teams[p.side].squad.find((q) => q.pid === pid)!;
    this.emit('sub', { side: p.side, pid, other: p.pid });
    p.pid = pid; p.num = s.num; p.hand = s.data.hand;
    p.x = 0; p.z = 9.5;
  }

  private move(inputs: readonly PlayerInput[]): void {
    const f = this.frame, { rng } = this;
    for (const p of f.players) {
      if (!p.on) continue;
      const i = this.controllers.findIndex((_, k) => f.controlled[k] === p.slot);
      const g = this.goals[p.slot];
      if (f.tick > g.until) { g.x = rng.range(-19, 19); g.z = rng.range(-9, 9); g.until = f.tick + 60 + rng.int(200); }
      if (i >= 0) {
        const input = inputs[i] ?? NO_INPUT, top = input.btn & Btn.Sprint ? 7.5 : 4.8;
        p.wx = input.mx * top; p.wz = input.mz * top;
      } else {
        const d = Math.hypot(g.x - p.x, g.z - p.z), v = Math.min(5, d * 2);
        p.wx = d > 0.1 ? ((g.x - p.x) / d) * v : 0; p.wz = d > 0.1 ? ((g.z - p.z) / d) * v : 0;
      }
      let ax = (p.wx - p.vx) / 0.14, az = (p.wz - p.vz) / 0.14;
      const a = Math.hypot(ax, az);
      if (a > 8) { ax *= 8 / a; az *= 8 / a; }
      p.vx += ax * DT; p.vz += az * DT;
      p.x = clamp(p.x + p.vx * DT, -22, 22); p.z = clamp(p.z + p.vz * DT, -11, 11);
      if (Math.hypot(p.vx, p.vz) > 0.4) p.yaw = wrapAngle(p.yaw + clamp(wrapAngle(Math.atan2(p.vz, p.vx) - p.yaw), -0.15, 0.15));
      p.stance = i >= 0 ? Stance.Attack : ((p.slot + (f.tick >> 9)) % 7) as Stance;
      p.stamina = clamp(p.stamina - 0.00001, 0, 1);
      if (p.act !== Act.None) {
        p.actT += DT;
        const d = ACTIONS[p.act];
        p.y = d.up !== undefined && p.actT > d.up && p.actT < d.down! ? 4 * 0.6 * ((p.actT - d.up) / (d.down! - d.up)) * (1 - (p.actT - d.up) / (d.down! - d.up)) : 0;
        if (p.actT >= p.actDur) { p.act = Act.None; p.y = 0; }
      } else if (rng.chance(0.004)) this.act(p, rng.pick(ACTS));
      p.contact = rng.chance(0.002) ? rng.int(14) : rng.chance(0.05) ? -1 : p.contact;
      if (rng.chance(0.7)) { p.lx = f.ball.x; p.ly = f.ball.y; p.lz = f.ball.z; } else { p.lx = p.x + 3; p.ly = 1.6; p.lz = p.z + 1; }
    }
  }

  /** two bodies never overlap, as in the engine */
  private collide(): void {
    const { players } = this.frame;
    for (let i = 0; i < 14; i++) for (let j = i + 1; j < 14; j++) {
      const p = players[i], q = players[j], dx = p.x - q.x, dz = p.z - q.z, d = Math.hypot(dx, dz);
      if (!p.on || !q.on || d > 0.6 || d < 1e-6) continue;
      const k = Math.min(0.6 - d, 0.06) / d / 2;
      p.x += dx * k; p.z += dz * k; q.x -= dx * k; q.z -= dz * k;
    }
  }

  private act(p: PlayerFrame, act: Act): void {
    const d = ACTIONS[act];
    Object.assign(p, { act, actT: 0, actKey: d.key, actDur: d.dur, actVar: d.variants ? this.rng.int(d.variants) : 0, tx: p.side ? -20 : 20, ty: this.rng.range(0, 2), tz: this.rng.range(-1.5, 1.5) });
  }

  private ball(): void {
    const f = this.frame, b = f.ball, { rng } = this;
    if (f.phase !== Phase.Play) { b.shot = false; return; }
    if (b.owner >= 0) {
      const p = f.players[b.owner];
      this.holdT += DT;
      const running = Math.hypot(p.vx, p.vz) > 2;
      b.state = running ? 'dribble' : 'held';
      p.dribble = running ? (this.holdT / 0.55) % 1 : -1;
      const h = running ? 0.1 + Math.abs(Math.cos(p.dribble * Math.PI)) * 0.9 : 1.2;
      const x = p.x + Math.cos(p.yaw) * 0.4, z = p.z + Math.sin(p.yaw) * 0.4;
      b.vx = p.vx; b.vz = p.vz; b.vy = 0; b.x = x; b.y = h; b.z = z;
      if (running && p.dribble < DT / 0.55) this.emit('dribble', { side: p.side, pid: p.pid, x, z, y: 0 });
      const i = this.controllers.findIndex((_, k) => f.controlled[k] === p.slot);
      if (this.holdT > (i >= 0 ? 1.5 : 0.5) && rng.chance(0.08)) this.release(p, rng.chance(0.2));
      return;
    }
    if (!this.flight) { // somebody picks it up
      b.owner = rng.int(14);
      while (!f.players[b.owner].on) b.owner = (b.owner + 1) % 14;
      this.holdT = 0; f.possession = f.players[b.owner].side;
      this.stats.teams[f.possession].attacks++;
      this.emit('catch', { side: f.possession, pid: f.players[b.owner].pid });
      return;
    }
    const fl = this.flight;
    fl.t += DT;
    b.vy -= GRAVITY * DT;
    b.x += b.vx * DT; b.y = Math.max(0.0945, b.y + b.vy * DT); b.z += b.vz * DT;
    if (fl.t < fl.dur) return;
    this.flight = null;
    b.shot = false;
    if (fl.shot) this.shotEnds(); else {
      b.owner = f.players[fl.to].on ? fl.to : -1;
      this.holdT = 0;
      if (b.owner >= 0) this.emit('catch', { side: f.players[b.owner].side, pid: f.players[b.owner].pid, x: b.x, y: b.y, z: b.z }); else this.emit('bounce', { x: b.x, z: b.z, y: 0, value: 3 });
    }
  }

  private shooter = 0;
  private release(p: PlayerFrame, shot: boolean): void {
    const f = this.frame, b = f.ball, { rng } = this;
    p.dribble = -1;
    b.owner = -1; b.state = 'air'; b.shot = shot;
    const mate = f.players[p.side * 7 + ((p.slot % 7) + 1 + rng.int(6)) % 7];
    const tx = shot ? 20 * f.teams[p.side].dir : mate.x, tz = shot ? rng.range(-1.6, 1.6) : mate.z, ty = shot ? rng.range(0.2, 1.9) : 1.3;
    const dur = Math.max(0.15, Math.hypot(tx - b.x, tz - b.z) / (shot ? 26 : 15));
    b.vx = (tx - b.x) / dur; b.vz = (tz - b.z) / dur; b.vy = (ty - b.y) / dur + (GRAVITY * dur) / 2;
    b.sx = rng.range(-40, 40); b.sy = 3; b.sz = rng.range(-120, 120);
    this.flight = { to: mate.slot, t: 0, dur, shot };
    this.shooter = p.slot;
    this.act(p, shot ? Act.ShotJump : Act.PassStand);
    if (!shot) { this.emit('pass', { side: p.side, pid: p.pid, other: mate.pid }); return; }
    const zone = rng.pick(ZONES);
    this.zone = zone;
    this.stats.players[p.pid].shots++; this.stats.teams[p.side].shots++; this.stats.teams[p.side].byZone[zone].shots++;
    this.emit('shot', { side: p.side, pid: p.pid, value: Math.hypot(b.vx, b.vz) * 3.6, data: { zone, act: Act.ShotJump, xg: rng.next(), lob: rng.chance(0.1) } });
  }

  private zone: ShotZone = 'six';
  private shotEnds(): void {
    const f = this.frame, { rng } = this, p = f.players[this.shooter], side = p.side, keeper = f.players[(1 - side) * 7];
    this.stats.teams[side].onTarget++;
    this.stats.players[keeper.pid].faced++;
    if (rng.chance(0.6)) {
      f.teams[side].score++;
      const st = this.stats.players[p.pid];
      st.goals++; this.stats.teams[side].goals++; this.stats.teams[side].byZone[this.zone].goals++;
      const score: [number, number] = [f.teams[0].score, f.teams[1].score];
      this.stats.timeline.push({ t: (f.clock.period - 1) * 1800 + f.clock.seconds, score, pid: p.pid });
      this.emit('net', { x: 20.6 * f.teams[side].dir, y: 1.2, z: 0.4, value: 22 });
      this.emit('goal', { side, pid: p.pid, value: 101.5, data: { zone: this.zone, act: Act.ShotJump, xg: 0.52, count: st.goals, assist: f.players[side * 7 + 3].pid, score } });
      this.emit('whistle', { data: 'double' });
      this.phase(Phase.Goal);
    } else {
      this.stats.players[keeper.pid].saves++; this.stats.teams[1 - side].saves++;
      this.act(keeper, Act.Save);
      this.emit('save', { side: keeper.side, pid: keeper.pid, other: p.pid, data: { hold: rng.chance(0.3) } });
    }
  }

  private finish(): void {
    this.phase(Phase.FullTime);
    this.emit('end');
    const score: [number, number] = [this.frame.teams[0].score, this.frame.teams[1].score];
    const mvp = Object.values(this.stats.players).sort((a, b) => b.goals - a.goals)[0].pid;
    this.result = { score, halfScore: this.half, winner: score[0] === score[1] ? -1 : score[0] > score[1] ? 0 : 1, stats: this.stats, mvp };
  }

  /** one athlete per person: the nearest to the ball that nobody else has, changed with the pass button */
  private exportControllers(): void {
    const f = this.frame;
    const old = f.controlled;
    f.controlled = []; f.charge = []; f.aim = [];
    for (const p of f.players) p.human = -1;
    this.controllers.forEach((c, i) => {
      let slot = old[i] ?? -1;
      if (slot < 0 || f.players[slot].side !== c.side || !f.players[slot].on || f.controlled.includes(slot) || (f.tick + i * 100) % 600 === 0) {
        const free = f.players.filter((p) => p.side === c.side && p.on && p.slot % 7 && !f.controlled.includes(p.slot));
        slot = (free.sort((a, b) => Math.hypot(a.x - f.ball.x, a.z - f.ball.z) - Math.hypot(b.x - f.ball.x, b.z - f.ball.z))[0] ?? f.players[c.side * 7]).slot;
      }
      f.controlled.push(slot);
      f.players[slot].human = i;
      const loading = ((f.tick + i * 77) % 400) / 400;
      f.charge.push(loading > 0.8 ? (loading - 0.8) * 5 : 0);
      f.aim.push(loading > 0.8 ? [loading, 1.1] : null);
    });
    for (const p of f.players) p.ball = f.ball.owner === p.slot;
  }

  drainEvents(): MatchEvent[] { const list = this.events; this.events = []; return list; }
  skipIntro(): void { this.calls.push('skipIntro'); if (this.frame.phase === Phase.Intro) this.phase(Phase.ThrowOff); }
  setTactics(side: Side, t: Partial<Tactics>): void { this.calls.push(`tactics ${side} ${JSON.stringify(t)}`); Object.assign(this.frame.teams[side].tactics, t); }
  requestTimeout(side: Side): void {
    this.calls.push(`timeout ${side}`);
    const t = this.frame.teams[side];
    if (t.timeoutsLeft > 0) { t.timeoutsLeft--; this.emit('timeout', { side }); }
  }
  substitute(side: Side, outPid: string, inPid: string): void {
    this.calls.push(`sub ${side} ${outPid} ${inPid}`);
    const p = this.frame.players.find((q) => q.side === side && q.pid === outPid);
    if (p && !this.frame.players.some((q) => q.pid === inPid)) this.change(p, inPid);
  }
  setControllers(list: Controller[]): void {
    this.calls.push(`controllers ${list.map((c) => c.id).join(',')}`);
    // somebody who stays keeps his athlete
    const f = this.frame, before = new Map(this.controllers.map((c, i) => [c.id, f.controlled[i]]));
    this.controllers = list.slice();
    f.controlled = list.map((c) => before.get(c.id) ?? -1);
    this.exportControllers();
  }
}
