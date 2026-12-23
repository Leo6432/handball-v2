/**
 * The match on the device of a guest: sends his stick, draws what the host tells. Everything is drawn a little in the past
 * (playout.ts), except his own athlete who answers at once (predict.ts). Nothing decided here ever goes back to the host.
 */
import { BALL, DT, GRAVITY } from '../shared/constants';
import type { NetInfo, Session } from '../shared/contracts';
import { copyFrame, createFrame, lerpFrame } from '../shared/frame';
import { smooth } from '../shared/math';
import { NO_INPUT } from '../shared/types';
import type { FrameState, MatchConfig, MatchEvent, MatchResult, MatchStats, PlayerData, PlayerFrame, PlayerInput, Side, Tactics } from '../shared/types';
import type { Env } from './env';
import { SAY } from './errors';
import { stillMatters } from './events';
import { writeMessage } from './messages';
import type { HostMessage, Order } from './messages';
import { Playout, TICK_MS } from './playout';
import { Predictor } from './predict';
import { HELD_MAX, KIND, MAX_SAMPLES, MatchCodec, decodeSnapshot, encodeInput, quantiseInput, since16 } from './protocol';
import { StatsCodec, emptyStats, resultSoFar } from './stats';
import type { StatsBase } from './stats';

export interface ClientOptions {
  id: number;
  config: MatchConfig;
  /** index in config.controllers, -1 = watches */
  you: number;
  /** number of this guest in the echoes */
  seat: number;
  /** number of the first event to come */
  event: number;
  /** pictures per second sent by the host */
  rate: number;
  /** last number used for the samples of this guest: the count goes on */
  seq: number;
  env: Env;
  send(data: Uint8Array, reliable: boolean): void;
  /** once: the match has its result, or it was cut */
  onOver(): void;
}

interface Snap { tick: number; frame: FrameState; }
interface Shift { x: number; y: number; z: number; }

/** no picture for this time: the player is told, ms */
const SILENT = 2000;
/** and for this time: the match is over for him */
const GIVE_UP = 30000;
const NO_IMAGE = 400, AWAY_EVERY = 500;
/** corrections after a guess fade out with this time constant, s: an athlete who jumps must not seem to brake */
const SETTLE = 0.18;
/** two bodies are never drawn closer than this, m */
const BODIES = 0.56;
/** highest speed drawn for the guessed athlete, m/s */
const HURRY = 12;
const MAX_SNAPS = 90;

export class ClientSession implements Session {
  readonly kind = 'client' as const;
  readonly canPause = false;
  paused = false;
  readonly config: MatchConfig;
  readonly localControllers: readonly number[];
  readonly frame: FrameState;
  readonly stats: MatchStats;
  readonly net: NetInfo;
  result: MatchResult | null = null;
  /** number of the newest sample of the stick */
  seq: number;
  /** state of the network, for the tests and the development page */
  readonly playout: Playout;
  readonly predictor = new Predictor();
  private readonly o: ClientOptions;
  private readonly codec: MatchCodec;
  private readonly statsCodec: StatsCodec;
  private readonly people: Map<string, PlayerData>;
  private readonly stop: () => void;
  private closed = false;
  private finished = false;

  /** pictures, oldest first */
  private snaps: Snap[] = [];
  private readonly spare: FrameState[] = [];
  private readonly guessA = createFrame();
  private readonly guessB = createFrame();
  /** distance between the drawn place and the picture, for each athlete and the ball: fades out */
  private readonly shifts: Shift[] = Array.from({ length: 15 }, () => ({ x: 0, y: 0, z: 0 }));
  /** the same for the guessed athlete, and where he was drawn last */
  private readonly held: Shift = { x: 0, y: 0, z: 0 };
  private readonly place = { x: 0, z: 0 };
  private predicted = -1;

  private expected: number;
  /** pictures in a row whose events begin too late */
  private gaps = 0;
  private queue: MatchEvent[] = [];
  private out: MatchEvent[] = [];
  /** first tick ever drawn here: older events were seen by the others only */
  private born = -1;
  private base: StatsBase;
  private pendingStats: { tick: number; numbers: number[]; from: number; goals: MatchStats['timeline'] }[] = [];
  private final: { tick: number; at: number; result: MatchResult } | null = null;

  private samples: PlayerInput[] = [];
  private stick: PlayerInput = NO_INPUT;
  /** buttons touched since the last sample, even for a very short time */
  private touched = 0;
  private time = 0;
  private packetSeq: number;
  private lastPacket = -Infinity;
  private lastUpdate = -Infinity;
  private loaded = false;

  private heard: number;
  private hostTime = -1;
  private hostAt = 0;
  private hostTick = -1;
  /** pictures received and expected, for the losses */
  private lastCount = -1;
  private got = 0;
  private due = 0;
  private losses = 0;
  private waiting: number[] = [];
  private linked = true;
  private say = { text: '', until: 0 };

  constructor(o: ClientOptions) {
    this.o = o;
    this.config = o.config;
    this.codec = new MatchCodec(o.config);
    this.statsCodec = new StatsCodec(o.config, this.codec);
    this.base = this.statsCodec.nothing();
    this.stats = emptyStats(o.config);
    this.frame = firstFrame(o.config);
    this.localControllers = o.you >= 0 ? [o.config.controllers[o.you].id] : [];
    this.people = new Map(o.config.teams.flatMap((t) => t.squad.map((s) => [s.pid, s.data] as const)));
    this.expected = o.event;
    this.seq = this.packetSeq = o.seq;
    this.playout = new Playout(1000 / o.rate);
    this.heard = o.env.now();
    this.net = { ping: 0, quality: 'good', notice: '', cut: false, people: o.config.controllers.map((c) => ({ name: c.name, side: c.side, here: true, ping: 0 })) };
    this.stop = o.env.every(() => this.beat());
  }

  /** number of the match */
  get id(): number { return this.o.id; }
  /** the page has closed this session */
  get ended(): boolean { return this.closed; }

  /* ---- each image ---- */

  update(dt: number, inputs: readonly PlayerInput[]): void {
    if (this.closed) return;
    const now = this.o.env.now();
    this.lastUpdate = now;
    if (!this.loaded) { this.loaded = true; this.o.send(writeMessage({ k: 'loaded', match: this.o.id }), true); }
    this.sample(dt, inputs[0]);
    if (!this.net.cut) {
      this.playout.advance(dt, now);
      this.draw(dt);
      this.deliver(now);
    }
    this.watch(now);
  }

  /** from the timer that never sleeps: a hidden page still tells that it is there */
  private beat(): void {
    if (this.closed || this.net.cut) return;
    const now = this.o.env.now();
    if (now - this.lastUpdate < NO_IMAGE) return;
    if (now - this.lastPacket >= AWAY_EVERY) this.sendPacket(now, true);
    while (this.snaps.length > MAX_SNAPS) this.recycle(this.snaps.shift()!);
    if (this.queue.length > 200) this.queue = this.queue.filter((e) => stillMatters(e, this.playout.newest));
    this.watch(now);
  }

  /** the stick is read 60 times per second whatever the speed of the images */
  private sample(dt: number, input: PlayerInput | undefined): void {
    if (this.o.you >= 0 && input) {
      this.stick = quantiseInput(input);
      this.touched |= this.stick.btn;
    }
    this.time += dt;
    while (this.time >= DT) {
      this.time -= DT;
      if (this.o.you < 0) continue;
      const s = this.touched === this.stick.btn ? this.stick : { ...this.stick, btn: this.touched };
      this.touched = this.stick.btn;
      this.seq++;
      this.samples.push(s);
      if (this.samples.length > MAX_SAMPLES) this.samples.shift();
      this.predictor.add(this.seq, s);
    }
    const now = this.o.env.now(), every = Math.round(60 / this.o.rate);
    if (this.o.you >= 0 ? this.seq - this.packetSeq >= every : now - this.lastPacket >= 100) this.sendPacket(now, false);
  }

  private sendPacket(now: number, away: boolean): void {
    if (!this.linked) return;
    this.lastPacket = now;
    this.packetSeq = this.seq;
    this.o.send(encodeInput(this.o.id, {
      sent: now, echo: this.hostTime, held: now - this.hostAt, events: this.expected, away, seq: this.seq, samples: away ? [] : this.samples,
    }), false);
  }

  /* ---- packets ---- */

  /** throws a RangeError when the packet is damaged */
  packet(data: Uint8Array): void {
    if (this.closed || this.net.cut) return;
    if (data[0] === KIND.snapshot) this.picture(data);
    else if (data[0] === KIND.stats) {
      const s = this.statsCodec.decode(data, this.o.id, this.base);
      if (s) this.pendingStats.push(s);
    } else if (data[0] === KIND.result && !this.final) {
      const r = this.statsCodec.decodeResult(data, this.o.id);
      if (r) this.final = { ...r, at: this.o.env.now() };
    }
  }

  private picture(data: Uint8Array): void {
    const frame = this.spare.pop() ?? createFrame(), now = this.o.env.now();
    let s;
    try { s = decodeSnapshot(this.codec, data, this.o.id, frame); } catch (e) { this.spare.push(frame); throw e; }
    // from another match, or from a time that cannot have been reached yet
    if (!s || (this.hostTick >= 0 && frame.tick > this.hostTick + ((now - this.hostAt) / TICK_MS) * 1.5 + 120)) { this.spare.push(frame); return; }
    this.count(s.count, now - this.heard > 1000);
    this.heard = now;
    this.takeEvents(s.firstEvent, s.events);
    const { tick } = frame;
    if (tick > this.hostTick) {
      const echo = s.echoes.find((e) => e.guest === this.o.seat);
      this.hostTime = s.time;
      this.hostAt = now;
      this.hostTick = tick;
      if (echo?.sent && echo.held < HELD_MAX) {
        const trip = since16(now, echo.sent) - echo.held;
        if (trip >= 0 && trip < 5000) this.net.ping += (trip - this.net.ping) * (this.net.ping ? 0.1 : 1);
      }
      const slot = this.o.you >= 0 ? frame.controlled[this.o.you] ?? -1 : -1;
      this.predictor.correct(frame, slot, echo?.seq ?? 0, slot >= 0 ? this.people.get(frame.players[slot].pid) : undefined);
    }
    this.insert({ tick, frame }, now);
  }

  /** share of the pictures that never came, over about three seconds */
  private count(n: number, cut: boolean): void {
    if (cut || this.lastCount < 0) { this.lastCount = n; this.got = this.due = this.losses = 0; return; } // the past tells nothing any more
    const step = (n - this.lastCount) & 255;
    this.got++;
    if (step > 128) return; // late, already counted as due
    this.lastCount = n;
    this.due += step;
    if (this.due < 90) return;
    this.losses = Math.max(0, 1 - this.got / this.due);
    this.got = this.due = 0;
  }

  private insert(snap: Snap, now: number): void {
    const at = this.playout.position, last = this.snaps[this.snaps.length - 1];
    // too late, or received twice; the newest one is always welcome
    if (last && snap.tick < last.tick && (snap.tick < at - 2 || this.snaps.some((s) => s.tick === snap.tick))) { this.recycle(snap); return; }
    // pictures were missing and the drawing went on by itself: from the guessed place, everybody glides to the right one
    const guessed = last !== undefined && at > last.tick && snap.tick > last.tick;
    if (guessed) this.evaluate(at, this.guessA);
    if (last?.tick === snap.tick) this.recycle(this.snaps.pop()!); // the match has not begun: the newest one is right
    this.snaps.push(snap);
    this.snaps.sort((a, b) => a.tick - b.tick);
    this.playout.add(snap.tick, now);
    if (this.born < 0) this.born = snap.tick;
    if (!guessed) return;
    this.evaluate(at, this.guessB);
    for (let i = 0; i < 15; i++) {
      const a = i < 14 ? this.guessA.players[i] : this.guessA.ball, b = i < 14 ? this.guessB.players[i] : this.guessB.ball, s = this.shifts[i];
      const dx = a.x - b.x, dy = a.y - b.y, dz = a.z - b.z;
      if (Math.hypot(dx, dy, dz) < 2) { s.x += dx; s.y += dy; s.z += dz; }
    }
  }

  private recycle(s: Snap): void { if (this.spare.length < 40) this.spare.push(s.frame); }

  private takeEvents(first: number, list: readonly MatchEvent[]): void {
    if (first > this.expected) {
      // the host has not heard yet what is missing here; when he keeps saying so, he has forgotten it (very long absence)
      if (++this.gaps < 45) return;
      this.expected = first;
    }
    this.gaps = 0;
    for (let i = Math.max(0, this.expected - first); i < list.length; i++) {
      this.queue.push(list[i]);
      this.expected++;
    }
  }

  message(m: HostMessage): void {
    if (m.k === 'over' && m.match === this.o.id) this.cut(SAY.matchStopped);
    if (m.k !== 'people' || this.closed) return;
    this.waiting = m.wait;
    this.net.people.forEach((p, i) => {
      const here = m.here[i] ?? false;
      if (here !== p.here && i !== this.o.you && !m.wait.length && !this.result) this.tell(here ? SAY.playerBack(p.name) : SAY.playerGone(p.name), here ? 2500 : 5000);
      p.here = here;
      p.ping = m.ping[i] ?? 0;
    });
  }

  /** the transport has lost or found the host */
  link(on: boolean): void {
    this.linked = on;
    if (on) this.heard = Math.max(this.heard, this.o.env.now() - SILENT);
  }

  /** the host has given back the seat of this guest: the statistics start again from zero, everything else goes on */
  again(): void {
    this.base = this.statsCodec.nothing();
    this.pendingStats = [];
    if (this.loaded) this.o.send(writeMessage({ k: 'loaded', match: this.o.id }), true);
  }

  /** the host is gone for good: the score and the statistics of this instant remain */
  cut(notice: string): void {
    // the match was stopped, then the room closed: the second reason says more
    if (this.net.cut && notice === SAY.hostGone) this.net.notice = notice;
    if (this.closed || this.net.cut || this.result || this.final) return;
    for (const s of this.pendingStats) this.statsCodec.apply(s.numbers, s.from, s.goals, this.stats);
    const f = this.snaps[this.snaps.length - 1]?.frame ?? this.frame, score: [number, number] = [f.teams[0].score, f.teams[1].score];
    const before = this.stats.timeline.filter((g) => g.t <= 1800).pop()?.score ?? [0, 0];
    this.net.cut = true;
    this.net.quality = 'lost';
    this.net.notice = notice;
    this.result = resultSoFar(this.stats, score, f.clock.period < 2 ? score : [before[0], before[1]]);
    this.finish();
  }

  private finish(): void {
    if (this.finished) return;
    this.finished = true;
    this.o.onOver();
  }

  /* ---- drawing ---- */

  /** picture of the instant `at`, between two pictures or a little after the last one */
  private evaluate(at: number, out: FrameState): void {
    const list = this.snaps;
    let i = list.length - 1;
    while (i > 0 && list[i].tick > at) i--;
    const a = list[i], b = list[i + 1];
    if (a.tick > at || (!b && at <= a.tick)) { copyFrame(a.frame, out); return; }
    if (!b) { copyFrame(a.frame, out); goOn(out, (at - a.tick) * DT, this.config.halfSeconds); return; }
    const t = (at - a.tick) / (b.tick - a.tick);
    lerpFrame(a.frame, b.frame, t, out);
    const p = a.frame.ball, q = b.frame.ball;
    if (p.vy < -1 && q.vy > 0.3 && p.owner === q.owner) {
      // a bounce between the two pictures: a straight line would turn back above the floor
      const before = (at - a.tick) * DT, after = (b.tick - at) * DT;
      out.ball.y = Math.max(BALL.radius, p.y + p.vy * before - (GRAVITY * before * before) / 2, q.y - q.vy * after - (GRAVITY * after * after) / 2);
    }
  }

  private draw(dt: number): void {
    if (!this.snaps.length) return;
    const at = this.playout.position, f = this.frame;
    while (this.snaps.length > 2 && this.snaps[1].tick <= at) this.recycle(this.snaps.shift()!);
    this.evaluate(at, f);
    const fade = this.playout.jumped ? 0 : Math.exp(-dt / SETTLE);
    for (const s of this.shifts) { s.x *= fade; s.y *= fade; s.z *= fade; }

    const mine = this.o.you >= 0 ? f.controlled[this.o.you] ?? -1 : -1, pr = this.predictor;
    const me = mine >= 0 ? f.players[mine] : null;
    let mx = 0, mz = 0;
    const on = me !== null && pr.apply(me, dt, this.time);
    if (on) {
      const s = this.shifts[mine], w = smooth(pr.weight);
      mx = pr.dx * w + s.x * (1 - w);
      mz = pr.dz * w + s.z * (1 - w);
    }
    if (this.predicted >= 0 && (!on || this.predicted !== mine)) Object.assign(this.shifts[this.predicted], this.held); // he glides back
    if (!on || this.playout.jumped) this.predicted = -1;

    for (let i = 0; i < 14; i++) {
      if (on && i === mine) continue;
      const p = f.players[i], s = this.shifts[i];
      p.x += s.x; p.y = Math.max(0, p.y + s.y); p.z += s.z;
    }
    if (on) {
      const p = me!, x = p.x, z = p.z;
      slide(f, p, mx, mz);
      if (this.predicted === mine) { // a sudden change (a body that no longer stops him) takes a few images, except when the host moves him elsewhere
        const gx = p.x - this.place.x, gz = p.z - this.place.z, d = Math.hypot(gx, gz), most = HURRY * dt;
        if (d > most && d < 2.5) { p.x = this.place.x + (gx / d) * most; p.z = this.place.z + (gz / d) * most; }
      }
      this.place.x = p.x; this.place.z = p.z;
      this.held.x = p.x - x; this.held.z = p.z - z;
      this.predicted = mine;
    }

    // the ball stays in the hands of its carrier, and comes back to its own path when it leaves them
    const s = this.shifts[14], b = f.ball;
    if (b.owner >= 0) {
      const c = b.owner === this.predicted ? this.held : this.shifts[b.owner];
      s.x = c.x; s.z = c.z;
    }
    b.x += s.x; b.y = Math.max(BALL.radius, b.y + s.y); b.z += s.z;
  }

  private deliver(now: number): void {
    const at = this.playout.position;
    if (this.queue.length) {
      let n = 0;
      while (n < this.queue.length && this.queue[n].tick <= at) n++;
      for (const e of this.queue.splice(0, n)) if (e.tick >= this.born - 30 && stillMatters(e, at)) this.out.push(e);
    }
    while (this.pendingStats.length && this.pendingStats[0].tick <= at) {
      const s = this.pendingStats.shift()!;
      this.statsCodec.apply(s.numbers, s.from, s.goals, this.stats);
    }
    if (this.final && !this.result && (at >= this.final.tick || now - this.final.at > 2000)) {
      Object.assign(this.stats, this.final.result.stats);
      this.result = { ...this.final.result, stats: this.stats };
      this.finish();
    }
  }

  /* ---- connection ---- */

  private watch(now: number): void {
    const { net } = this, silence = now - this.heard;
    if (net.cut) return;
    if (!this.result && !this.final && silence > GIVE_UP) { this.cut(SAY.connectionGone); return; }
    const late = this.playout.jitter;
    if (silence > SILENT || !this.linked) net.quality = 'lost';
    else if (net.ping < 90 && late < 45 && this.losses < 0.04) net.quality = 'good';
    else if (net.ping < 180 && late < 100 && this.losses < 0.12) net.quality = 'fair';
    else net.quality = 'poor';
    if (this.o.you >= 0) net.people[this.o.you].ping = Math.round(net.ping);
    if (this.result) net.notice = '';
    else if (net.quality === 'lost') net.notice = this.linked ? SAY.hostSilent : SAY.retrying;
    else {
      const names = this.waiting.filter((i) => i !== this.o.you).map((i) => net.people[i]?.name ?? '').filter(Boolean);
      net.notice = names.length ? SAY.waitingFor(names) : now < this.say.until ? this.say.text : '';
    }
  }

  private tell(text: string, ms: number): void { this.say = { text, until: this.o.env.now() + ms }; }

  /* ---- Session ---- */

  drainEvents(): MatchEvent[] {
    const list = this.out;
    this.out = [];
    return list;
  }

  private firedAt = -Infinity;
  private order(order: Order): void {
    if (!this.closed && !this.result && this.o.you >= 0) this.o.send(writeMessage({ k: 'order', match: this.o.id, order }), true);
  }
  private get side(): Side | -1 { return this.o.you >= 0 ? this.config.controllers[this.o.you].side : -1; }

  skipIntro(): void { this.order({ o: 'skip' }); }
  setTactics(side: Side, tactics: Partial<Tactics>): void { if (side === this.side) this.order({ o: 'tactics', t: tactics as Record<string, unknown> }); }
  requestTimeout(side: Side): void { if (side === this.side) this.order({ o: 'timeout' }); }
  substitute(side: Side, outPid: string, inPid: string): void { if (side === this.side) this.order({ o: 'sub', out: outPid, in: inPid }); }
  /** the host decides everything: the cannon and the bomb appear in his pictures */
  fireCannon(): boolean {
    if (this.closed || this.result || this.o.you < 0) return false;
    const now = this.o.env.now();
    if (now - this.firedAt < 70) return true;
    this.firedAt = now;
    this.order({ o: 'fire' });
    return true;
  }
  dropBomb(): boolean {
    if (this.closed || this.result || this.o.you < 0) return false;
    this.order({ o: 'bomb' });
    return true;
  }
  payReferee(): boolean {
    if (this.closed || this.result || this.o.you < 0) return false;
    this.order({ o: 'bribe' });
    return true;
  }

  dispose(): void {
    if (this.closed) return;
    if (!this.finished) this.o.send(writeMessage({ k: 'quit', match: this.o.id }), true);
    this.closed = true;
    this.finished = true;
    this.stop();
    this.queue = [];
    this.out = [];
  }
}

/** moves an athlete by (mx, mz) in small steps: he slides along the others, as the host will make him do, instead of going through them */
function slide(f: FrameState, p: PlayerFrame, mx: number, mz: number): void {
  const steps = Math.ceil(Math.hypot(mx, mz) / 0.15), others = f.players.filter((q) => q !== p && q.on);
  // already closer than that for the host: a duel
  const rooms = others.map((q) => Math.min(BODIES, Math.hypot(p.x - q.x, p.z - q.z)));
  for (let k = 0; k < steps; k++) {
    p.x += mx / steps; p.z += mz / steps;
    others.forEach((q, i) => {
      const dx = p.x - q.x, dz = p.z - q.z, d = Math.hypot(dx, dz);
      if (d >= rooms[i] || d < 1e-3) return;
      p.x += (dx / d) * (rooms[i] - d); p.z += (dz / d) * (rooms[i] - d);
    });
  }
}

/** goes on for a fraction of a second when no picture came: everybody keeps his speed, the ball falls */
function goOn(f: FrameState, t: number, halfSeconds: number): void {
  f.phaseT += t;
  if (f.clock.running) f.clock.seconds = Math.min(1800, f.clock.seconds + (t * 1800) / halfSeconds);
  for (const p of f.players) {
    if (!p.on) continue;
    p.x += p.vx * t; p.z += p.vz * t;
    if (p.act) p.actT = Math.min(p.actDur, p.actT + t);
  }
  for (const r of f.referees) { r.x += r.vx * t; r.z += r.vz * t; if (r.act) r.actT = Math.min(r.actDur, r.actT + t); }
  const b = f.ball;
  if (b.state === 'dead') return;
  b.x += b.vx * t; b.z += b.vz * t;
  if (b.owner < 0) {
    b.y += b.vy * t - (GRAVITY * t * t) / 2;
    if (b.y < BALL.radius) b.y = 2 * BALL.radius - b.y;
  }
}

/** what is drawn before the first picture: both teams in their half */
function firstFrame(config: MatchConfig): FrameState {
  const f = createFrame();
  f.players.forEach((p) => {
    const t = config.teams[p.side], pid = t.lineup[p.pos], s = t.squad.find((x) => x.pid === pid);
    const end = p.side ? 1 : -1, i = p.slot % 7;
    Object.assign(p, { pid, num: s?.num ?? 0, hand: s?.data.hand ?? 'R', on: true, x: end * (i ? 3 : 18), z: i ? (i - 3.5) * 2 : 0, yaw: p.side ? Math.PI : 0 });
  });
  f.teams.forEach((t, i) => { Object.assign(t.tactics, config.teams[i].tactics); });
  f.controlled = config.controllers.map(() => -1);
  f.charge = config.controllers.map(() => 0);
  f.aim = config.controllers.map(() => null);
  return f;
}

