/**
 * Scripted match for the dev page of the HUD: a tiny playable imitation of the engine (runs, passes, shots, goals) with a method for every
 * event the HUD must show. Nothing of the game imports this file.
 */
import { Act } from '../src/shared/actions';
import { ATTACK_SPOTS, POSITIONS, worldX, worldZ } from '../src/shared/court';
import { createFrame } from '../src/shared/frame';
import { clamp, damp } from '../src/shared/math';
import { Rng } from '../src/shared/rng';
import { Btn, Phase, Stance } from '../src/shared/types';
import type { NetInfo, Session } from '../src/shared/contracts';
import type {
  FrameState, GoalInfo, MatchConfig, MatchEvent, MatchResult, MatchStats, PlayerInput, PlayerStats, ShotZone, Side, Tactics, TeamStats,
} from '../src/shared/types';

const ZONES: ShotZone[] = ['aile', 'six', 'neuf', 'sept', 'contre', 'loin'];
const DEF_SPOTS: [number, number][] = [[2.4, 0], [4, -6.3], [6.3, -3.9], [7, -1.3], [7, 1.3], [6.3, 3.9], [4, 6.3]];

const teamStats = (): TeamStats => ({
  goals: 0, shots: 0, onTarget: 0, saves: 0, sevenGoals: 0, sevenShots: 0, fastBreakGoals: 0, turnovers: 0, steals: 0, blocks: 0, twoMin: 0, possession: 0, attacks: 0,
  byZone: Object.fromEntries(ZONES.map((z) => [z, { goals: 0, shots: 0 }])) as TeamStats['byZone'],
});

export class ScriptSession implements Session {
  readonly kind: Session['kind'];
  readonly localControllers: readonly number[];
  readonly frame: FrameState = createFrame();
  readonly canPause: boolean;
  paused = false;
  result: MatchResult | null = null;
  readonly stats: MatchStats = { teams: [teamStats(), teamStats()], players: {}, timeline: [] };
  net?: NetInfo;
  /** the ball goes round by itself when nobody plays */
  auto = true;

  private events: MatchEvent[] = [];
  private readonly rng = new Rng(11);
  private time = 0;
  private nextPass = 1.4;
  private flight: { from: [number, number, number]; to: [number, number, number]; t: number; dur: number; shot: boolean; receiver: number; goal: boolean } | null = null;
  private charging: number[] = [];
  private lastBtn: number[] = [];
  private halfScore: [number, number] = [0, 0];

  constructor(readonly config: MatchConfig, online = false) {
    this.kind = online ? 'client' : 'local';
    this.canPause = !online;
    this.localControllers = config.controllers.map((c) => c.id);
    if (online) this.net = { ping: 42, quality: 'good', notice: '', cut: false, people: config.controllers.map((c) => ({ name: c.name, side: c.side, here: true, ping: 42 })) };
    const f = this.frame;
    config.teams.forEach((t, side) => {
      f.teams[side].tactics = { ...t.tactics };
      t.squad.forEach((p) => {
        this.stats.players[p.pid] = {
          pid: p.pid, side: side as Side, time: 0, goals: 0, shots: 0, sevenGoals: 0, sevenShots: 0, assists: 0, steals: 0, blocks: 0, turnovers: 0, saves: 0, faced: 0, yellow: 0, twoMin: 0, red: 0, note: 6,
        } satisfies PlayerStats;
      });
      POSITIONS.forEach((pos, i) => {
        const p = f.players[side * 7 + i];
        const s = t.squad.find((q) => q.pid === t.lineup[pos])!;
        Object.assign(p, { pid: s.pid, num: s.num, on: true, hand: s.data.hand, stamina: 0.65 + this.rng.next() * 0.35 });
      });
    });
    f.phase = Phase.Play;
    f.clock.running = true;
    f.clock.seconds = 14 * 60 + 12;
    f.possession = 0;
    f.controlled = config.controllers.map((c) => c.side * 7 + 3);
    f.charge = config.controllers.map(() => 0);
    f.aim = config.controllers.map(() => null);
    this.places(true);
    this.give(3);
  }

  /** believable numbers for the summary panels */
  fill(minutes: number): void {
    const rng = new Rng(5);
    const f = this.frame;
    const { teams, players, timeline } = this.stats;
    timeline.length = 0;
    teams.forEach((_, i) => { Object.assign(teams[i], teamStats()); });
    Object.values(players).forEach((p) => Object.assign(p, { goals: 0, shots: 0, assists: 0, saves: 0, faced: 0, steals: 0, blocks: 0, turnovers: 0, twoMin: 0, sevenGoals: 0, sevenShots: 0, note: 6 }));
    const score: [number, number] = [0, 0];
    for (let t = 40; t < minutes * 60; t += 36 + rng.next() * 40) {
      const side = (rng.chance(0.5 + (t > 1500 ? 0.06 : -0.04)) ? 0 : 1) as Side;
      const zone = ZONES[rng.weighted([3, 5, 6, 1.4, 2.6, 0.3])];
      const squad = this.config.teams[side].squad.filter((p) => p.data.pos !== 'GK').slice(0, 11);
      const who = squad[rng.weighted(squad.map((_, i) => 8 - i * 0.6))];
      const ps = players[who.pid], ts = teams[side], foe = teams[1 - side];
      const keeper = players[this.config.teams[1 - side].lineup.GK];
      ts.shots++; ps.shots++; ts.byZone[zone].shots++; ts.attacks++;
      if (zone === 'sept') { ts.sevenShots++; ps.sevenShots++; }
      if (rng.chance(0.6)) {
        ts.goals++; ps.goals++; ts.byZone[zone].goals++; ts.onTarget++; keeper.faced++;
        if (zone === 'sept') { ts.sevenGoals++; ps.sevenGoals++; }
        if (zone === 'contre') ts.fastBreakGoals++;
        score[side]++;
        timeline.push({ t, score: [score[0], score[1]], pid: who.pid });
        const mate = squad[rng.int(7)];
        if (mate !== who && rng.chance(0.6)) players[mate.pid].assists++;
        if (t < 1800) this.halfScore = [score[0], score[1]];
      } else if (rng.chance(0.72)) { ts.onTarget++; foe.saves++; keeper.saves++; keeper.faced++; }
      if (rng.chance(0.2)) { foe.turnovers++; }
      if (rng.chance(0.07)) { foe.twoMin++; const d = this.config.teams[1 - side].squad[3 + rng.int(6)]; players[d.pid].twoMin++; }
      if (rng.chance(0.1)) { ts.steals++; ps.steals++; }
      if (rng.chance(0.08)) { ts.blocks++; players[squad[rng.int(8)].pid].blocks++; }
    }
    teams[0].possession = 0.52 * minutes * 60; teams[1].possession = 0.48 * minutes * 60;
    for (const p of Object.values(players)) {
      p.time = Math.min(minutes * 60, (p.goals * 260 + p.saves * 200 + 300) * (0.8 + rng.next() * 0.5));
      p.note = clamp(5.4 + p.goals * 0.42 + p.assists * 0.18 + p.saves * 0.24 + p.steals * 0.3 - (p.shots - p.goals) * 0.18 - p.twoMin * 0.4 + rng.gauss() * 0.3, 3, 10);
    }
    f.teams[0].score = score[0]; f.teams[1].score = score[1];
  }

  /* ---------------- movement ---------------- */

  private places(now = false, dt = 0): void {
    const f = this.frame;
    const attack = f.possession === -1 ? 0 : f.possession;
    const dir = f.teams[attack].dir;
    f.players.forEach((p, slot) => {
      const i = slot % 7;
      const human = f.controlled.indexOf(slot);
      p.human = human;
      if (human >= 0 && this.moved[human]) return;
      const sway = Math.sin(this.time * (0.6 + i * 0.13) + slot * 1.7), sway2 = Math.cos(this.time * (0.5 + i * 0.09) + slot);
      let x: number, z: number;
      if (p.side === attack) {
        const [d, w] = ATTACK_SPOTS[POSITIONS[i]];
        x = worldX(d - (i > 1 && i < 5 ? Math.max(0, sway) * 1.8 : 0), dir); z = worldZ(w * 0.96 + sway2 * 0.5, dir);
      } else {
        const [d, w] = DEF_SPOTS[i];
        x = worldX(d + (i ? Math.max(0, sway) * 0.9 : 0), dir); z = worldZ(w + sway2 * 0.35, dir);
      }
      if (now) { p.x = x; p.z = z; } else {
        const nx = damp(p.x, x, 2.2, dt), nz = damp(p.z, z, 2.2, dt);
        p.vx = (nx - p.x) / Math.max(dt, 1e-3); p.vz = (nz - p.z) / Math.max(dt, 1e-3);
        p.x = nx; p.z = nz;
      }
      p.yaw = Math.atan2(f.ball.z - p.z, f.ball.x - p.x);
      p.stance = p.side === attack ? Stance.Attack : i ? Stance.Defence : Stance.Keeper;
    });
  }

  private moved: boolean[] = [];

  private give(slot: number): void {
    const f = this.frame;
    f.players.forEach((p) => { p.ball = p.slot === slot; });
    f.ball.owner = slot;
    f.ball.state = 'held';
    f.ball.shot = false;
    const side = f.players[slot].side;
    f.possession = side;
    // the person who follows the ball receives the new owner
    f.controlled.forEach((c, i) => { if (this.config.controllers[i].side === side && f.players[c]?.side === side) { f.controlled[i] = slot; this.moved[i] = false; } });
  }

  private throwBall(to: [number, number, number], speed: number, shot: boolean, receiver: number, goal: boolean): void {
    const b = this.frame.ball;
    const from: [number, number, number] = [b.x, b.y, b.z];
    const d = Math.hypot(to[0] - from[0], to[2] - from[2]);
    this.flight = { from, to, t: 0, dur: d / speed, shot, receiver, goal };
    this.frame.players.forEach((p) => { p.ball = false; });
    b.owner = -1; b.state = 'air'; b.shot = shot;
  }

  update(dt: number, inputs: readonly PlayerInput[]): void {
    if (this.paused) return;
    const f = this.frame;
    this.time += dt;
    f.phaseT += dt;
    f.tick += Math.round(dt * 60);
    if (f.clock.running) {
      const scale = 1800 / this.config.halfSeconds;
      f.clock.seconds = Math.min(1800, f.clock.seconds + dt * scale);
      for (const t of f.teams) {
        for (const s of t.suspensions) s.left = Math.max(0, s.left - dt * scale);
        t.suspensions = t.suspensions.filter((s) => s.left > 0);
      }
    }
    if (f.phase === Phase.Timeout && f.phaseT > 20) this.phase(Phase.Play);
    if (f.phase === Phase.Goal && f.phaseT > 3.5) { this.phase(Phase.Play); this.give((f.possession === 0 ? 1 : 0) * 7 + 3); }
    if (f.phase === Phase.SevenMetre && f.phaseT > 14) this.phase(Phase.Play);
    if (f.phase === Phase.Intro && f.phaseT > 14) this.phase(Phase.Play);

    this.config.controllers.forEach((c, i) => {
      const input = inputs[i];
      if (!input) return;
      const p = f.players[f.controlled[i]];
      const before = this.lastBtn[i] ?? 0;
      const down = (b: Btn) => (input.btn & b) !== 0 && (before & b) === 0;
      const up = (b: Btn) => (input.btn & b) === 0 && (before & b) !== 0;
      this.lastBtn[i] = input.btn;
      const push = Math.hypot(input.mx, input.mz);
      if (push > 0.05) this.moved[i] = true;
      if (this.moved[i]) {
        const fast = input.btn & Btn.Sprint && push > 0.3 ? 8 : 5;
        p.vx = damp(p.vx, input.mx * fast, 8, dt); p.vz = damp(p.vz, input.mz * fast, 8, dt);
        p.x = clamp(p.x + p.vx * dt, -20, 20); p.z = clamp(p.z + p.vz * dt, -10, 10);
        p.stamina = clamp(p.stamina + (fast > 5 ? -0.06 : 0.02) * dt, 0.1, 1);
        if (push > 0.1) p.yaw = Math.atan2(input.mz, input.mx);
      }
      const throwing = f.phase === Phase.SevenMetre || f.phase === Phase.Shootout;
      if (p.ball) {
        if (down(Btn.Pass) && !throwing) this.pass(p.slot, input.mx, input.mz);
        else if (down(Btn.Feint)) { p.act = Act.FeintLeft; p.actT = 0; p.actDur = 0.6; }
        if (input.btn & Btn.Shoot) this.charging[i] = Math.min(1, (this.charging[i] ?? 0) + dt / 0.9);
        const aims = input.aimSide || input.aimHigh;
        f.aim[i] = this.charging[i] || throwing ? (aims ? [input.aimSide * 1.5, 1 + input.aimHigh] : this.charging[i] ? [Math.sin(this.time) * 0.3, 1.2] : null) : null;
        if (up(Btn.Shoot) && this.charging[i]) {
          const a = f.aim[i] ?? [0, 1];
          const goal = this.rng.chance(0.62);
          this.shoot(p.slot, a[0], a[1], 80 + this.charging[i] * 38, goal);
          this.charging[i] = 0;
        }
      } else {
        this.charging[i] = 0;
        f.aim[i] = null;
        if (f.possession !== c.side) {
          if (down(Btn.Pass)) { f.controlled[i] = c.side * 7 + 1 + ((f.controlled[i] % 7) % 6); this.moved[i] = false; }
          if (down(Btn.Shoot)) { p.act = Act.Tackle; p.actT = 0; p.actDur = 0.6; }
          if (down(Btn.Feint)) { p.act = Act.Block; p.actT = 0; p.actDur = 0.95; }
          if (down(Btn.Special)) { p.act = Act.Steal; p.actT = 0; p.actDur = 0.5; }
        }
      }
      if (down(Btn.Tactic)) this.nextTactic(c.side);
      if (down(Btn.Timeout)) this.requestTimeout(c.side);
      f.charge[i] = this.charging[i] ?? 0;
    });
    for (const p of f.players) if (p.act) { p.actT += dt; if (p.actT > p.actDur) { p.act = Act.None; p.actT = 0; } }

    this.places(false, dt);
    this.moveBall(dt);
    if (this.auto && f.phase === Phase.Play && !this.flight && (this.nextPass -= dt) < 0) {
      this.nextPass = 1 + this.rng.next();
      const owner = f.ball.owner;
      if (owner >= 0 && !this.charging.some((c) => c > 0)) {
        const mates = f.players.filter((p) => p.side === f.players[owner].side && p.slot !== owner && p.slot % 7 > 0 && Math.hypot(p.x - f.ball.x, p.z - f.ball.z) < 8);
        const m = this.rng.pick(mates);
        if (m) this.throwBall([m.x, 1.5, m.z], 15, false, m.slot, false);
      }
    }
  }

  private pass(slot: number, mx: number, mz: number): void {
    const f = this.frame, me = f.players[slot];
    let best = -1, score = Infinity;
    for (const p of f.players) {
      if (p.side !== me.side || p.slot === slot || p.slot % 7 === 0) continue;
      const dx = p.x - me.x, dz = p.z - me.z, d = Math.hypot(dx, dz);
      const s = d * 0.3 - (Math.hypot(mx, mz) > 0.2 ? ((dx * mx + dz * mz) / d) * 6 : 0);
      if (s < score) { score = s; best = p.slot; }
    }
    const p = f.players[best];
    me.act = Act.PassStand; me.actT = 0; me.actDur = 0.45;
    this.push({ type: 'pass', side: me.side, pid: me.pid, other: p.pid });
    this.throwBall([p.x, 1.5, p.z], 16, false, best, false);
    this.nextPass = 2.5;
  }

  private shoot(slot: number, z: number, y: number, kmh: number, goal: boolean): void {
    const f = this.frame, p = f.players[slot];
    p.act = Act.ShotJump; p.actT = 0.3; p.actDur = 1.1;
    this.shooter = slot; this.speed = kmh;
    this.push({ type: 'shot', side: p.side, pid: p.pid, value: kmh, data: { zone: 'neuf', act: Act.ShotJump, xg: 0.5 } });
    this.throwBall([20 * f.teams[p.side].dir, y, z], kmh / 3.6, true, -1, goal);
  }
  private shooter = 3;
  private speed = 100;

  private moveBall(dt: number): void {
    const f = this.frame, b = f.ball;
    if (this.flight) {
      const k = this.flight;
      k.t += dt;
      const u = Math.min(1, k.t / k.dur);
      b.x = k.from[0] + (k.to[0] - k.from[0]) * u; b.z = k.from[2] + (k.to[2] - k.from[2]) * u;
      b.y = k.from[1] + (k.to[1] - k.from[1]) * u + (k.shot ? 0.1 : 0.5) * 4 * u * (1 - u);
      if (u < 1) return;
      this.flight = null;
      if (!k.shot) { this.give(k.receiver); this.push({ type: 'catch', pid: f.players[k.receiver].pid }); return; }
      if (k.goal) this.goal(f.players[this.shooter].side, { pid: f.players[this.shooter].pid, speed: this.speed });
      else { this.save(f.players[this.shooter].side); this.give((1 - f.players[this.shooter].side) * 7 + 3); }
      return;
    }
    const o = f.players[b.owner];
    if (o) { b.x = o.x + Math.cos(o.yaw) * 0.4; b.z = o.z + Math.sin(o.yaw) * 0.4; b.y = 1.2; }
  }

  /* ---------------- events, also called by the buttons of the page ---------------- */

  push(e: Omit<MatchEvent, 'tick'>): void { this.events.push({ tick: this.frame.tick, ...e }); }
  drainEvents(): MatchEvent[] { const l = this.events; this.events = []; return l; }

  phase(p: Phase): void {
    this.frame.phase = p;
    this.frame.phaseT = 0;
    this.frame.clock.running = p === Phase.Play || p === Phase.Goal || p === Phase.ThrowOff;
    this.push({ type: 'phase', data: p });
  }

  goal(side: Side, o: { pid?: string; speed?: number; zone?: ShotZone; act?: Act; lob?: boolean; spin?: boolean } = {}): void {
    const f = this.frame, t = this.config.teams[side];
    const pid = o.pid ?? t.lineup.LB;
    const zone = o.zone ?? 'neuf';
    f.teams[side].score++;
    f.possession = side;
    const ps = this.stats.players[pid], ts = this.stats.teams[side];
    ps.goals++; ps.shots++; ps.note += 0.3; ts.goals++; ts.shots++; ts.byZone[zone].goals++; ts.byZone[zone].shots++;
    const score: [number, number] = [f.teams[0].score, f.teams[1].score];
    this.stats.timeline.push({ t: (f.clock.period - 1) * 1800 + f.clock.seconds, score, pid });
    const data: GoalInfo = { zone, act: o.act ?? Act.ShotJump, xg: 0.4, count: ps.goals, assist: t.lineup.CB === pid ? undefined : t.lineup.CB, score, lob: o.lob, spin: o.spin };
    this.push({ type: 'goal', side, pid, value: o.speed ?? 108, x: 20 * f.teams[side].dir, y: 1.7, z: -1.2, data });
    this.phase(Phase.Goal);
  }

  save(shooterSide: Side): void {
    const k = this.config.teams[1 - shooterSide].lineup.GK, s = this.config.teams[shooterSide].lineup.RB;
    this.stats.players[k].saves++; this.stats.players[k].faced++; this.stats.teams[1 - shooterSide].saves++;
    this.push({ type: 'save', side: (1 - shooterSide) as Side, pid: k, other: s, data: { hold: false } });
  }

  sanction(type: 'yellow' | 'twoMin' | 'red', side: Side, reason?: string): void {
    const t = this.config.teams[side];
    const p = t.squad.find((q) => q.pid === (type === 'red' ? t.lineup.LB : t.lineup.PV))!;
    this.push({ type: 'foul', side, pid: p.pid, other: this.config.teams[1 - side].lineup.CB, value: 0.8 });
    this.push({ type, side, pid: p.pid, other: this.config.teams[1 - side].lineup.CB, data: reason });
    if (type === 'yellow') this.frame.teams[side].yellows++;
    else this.frame.teams[side].suspensions.push({ pid: p.pid, num: p.num, left: 120 });
    this.stats.players[p.pid][type]++;
  }

  sevenMetre(side: Side): void {
    this.push({ type: 'sevenMetre', side, pid: this.config.teams[side].lineup.PV, other: this.config.teams[1 - side].lineup.LB });
    this.frame.possession = side;
    this.give(side * 7 + 2);
    this.phase(Phase.SevenMetre);
  }

  turnover(side: Side, reason: string): void { this.push({ type: 'turnover', side, pid: this.config.teams[side].lineup.CB, data: reason }); }

  sub(side: Side): void {
    const t = this.config.teams[side];
    const on = new Set(this.frame.players.map((p) => p.pid));
    const inn = t.squad.find((p) => !on.has(p.pid) && p.data.pos !== 'GK')!, out = this.frame.players[side * 7 + 4];
    this.substitute(side, out.pid, inn.pid);
  }

  passive(left: number): void {
    this.frame.passive = left < 0 ? 0 : left + 1;
    this.push({ type: left < 0 ? 'passiveOff' : 'passiveOn' });
  }

  nextTactic(side: Side): void {
    const t = this.frame.teams[side].tactics;
    if (this.frame.possession === side) {
      const list: Tactics['play'][] = ['auto', 'circulation', 'croise', 'ecran', 'rentree', 'isolation', 'kempa'];
      t.play = list[(list.indexOf(t.play) + 1) % list.length];
    } else {
      const list: Tactics['defence'][] = ['6-0', '5-1', '3-2-1', '4-2', 'man'];
      t.defence = list[(list.indexOf(t.defence) + 1) % list.length];
    }
  }

  end(): void {
    const s = this.frame.teams.map((t) => t.score) as [number, number];
    const best = Object.values(this.stats.players).reduce((a, b) => (b.note > a.note ? b : a));
    this.result = { score: s, halfScore: this.halfScore, winner: s[0] === s[1] ? -1 : s[0] > s[1] ? 0 : 1, stats: this.stats, mvp: best.pid };
    this.push({ type: 'buzzer' });
    this.push({ type: 'end' });
    this.phase(Phase.FullTime);
  }

  /* ---------------- Session ---------------- */

  skipIntro(): void { if (this.frame.phase === Phase.Intro || this.frame.phase === Phase.HalfTime) this.phase(Phase.Play); }
  setTactics(side: Side, tactics: Partial<Tactics>): void { Object.assign(this.frame.teams[side].tactics, tactics); }
  requestTimeout(side: Side): void {
    const t = this.frame.teams[side];
    if (!t.timeoutsLeft) return;
    t.timeoutsLeft--;
    this.push({ type: 'timeout', side });
    this.phase(Phase.Timeout);
  }
  substitute(side: Side, outPid: string, inPid: string): void {
    const slot = this.frame.players.find((p) => p.pid === outPid && p.side === side);
    const s = this.config.teams[side].squad.find((p) => p.pid === inPid);
    if (!slot || !s) return;
    slot.pid = inPid; slot.num = s.num; slot.stamina = 1;
    this.push({ type: 'sub', side, pid: inPid, other: outPid });
  }
  dispose(): void { this.events = []; }
}
