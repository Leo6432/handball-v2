/**
 * The match on the device of the host: he is the only one who runs the engine. The guests send their sticks, he sends them
 * pictures, events and statistics. The match goes on when his tab is hidden, and with the computer in place of anybody
 * whose connection is lost.
 */
import { DT } from '../shared/constants';
import type { NetInfo, Session } from '../shared/contracts';
import { copyFrame, createFrame, lerpFrame } from '../shared/frame';
import { clamp } from '../shared/math';
import { NO_INPUT } from '../shared/types';
import type { FrameState, IMatch, MatchConfig, MatchEvent, MatchResult, MatchStats, PlayerInput, Side, Tactics } from '../shared/types';
import type { Env } from './env';
import { SAY } from './errors';
import { stillMatters } from './events';
import { InputBuffer } from './inputs';
import { writeMessage } from './messages';
import type { Order } from './messages';
import { TICK_MS } from './playout';
import { HELD_MAX, MatchCodec, decodeInput, encodeSnapshot, quantiseInput, since16 } from './protocol';
import { cleanTactics } from './setup';
import { StatsCodec } from './stats';
import type { StatsBase } from './stats';

export interface HostSeat {
  /** 1, 2, 3: number of the guest in the packets */
  seat: number;
  name: string;
  /** index in config.controllers, -1 = watches */
  controller: number;
}

export interface HostOptions {
  /** number of the match in this room */
  id: number;
  /** with the complete list of people, whoever is here */
  config: MatchConfig;
  match: IMatch;
  seats: readonly HostSeat[];
  /** controller of the host himself, -1 = watches */
  you: number;
  /** pictures per second and bytes per picture that the transport can carry */
  rate: number;
  limit: number;
  env: Env;
  /** to one guest, or to all (null) */
  send(seat: number | null, data: Uint8Array, reliable: boolean): void;
  /** once: the match has its result, or the host has left it */
  onOver(): void;
}

interface Guest extends HostSeat {
  linked: boolean;
  /** his 3D view is ready */
  loaded: boolean;
  /** left the match by himself */
  quit: boolean;
  /** his page is hidden */
  away: boolean;
  /** he drives his athletes; otherwise the computer does */
  here: boolean;
  /** present without interruption since */
  since: number;
  inputs: InputBuffer;
  /** next event that he expects */
  ack: number;
  /** last packet: time of arrival, and his clock */
  heard: number;
  sent: number;
  ping: number;
  skip: boolean;
  orderAt: number;
}

/** longest wait for the devices that are still loading, ms after the host is ready */
const PATIENCE = 25000;
/** without any news of a guest, the computer takes his place; and he gets it back after this time of good connection, ms */
const SILENT = 1500, BACK_AFTER = 400;
/** the page of the host is hidden or frozen: the heartbeat takes over */
const NO_IMAGE = 100, HOST_AWAY = 1200;
/** most real time caught up at once, s */
const CATCH_UP = 0.25;
const KEEP_EVENTS = 400;
const PEOPLE_EVERY = 2500, HOLD_EVERY = 200;

const newGuest = (s: HostSeat, now: number, ack: number): Guest => ({
  ...s, linked: true, loaded: false, quit: false, away: false, here: true, since: now, inputs: new InputBuffer(), ack, heard: now, sent: 0, ping: 0, skip: false, orderAt: -Infinity,
});
const isLoading = (g: Guest) => g.controller >= 0 && g.linked && !g.quit && !g.loaded;

export class HostSession implements Session {
  readonly kind = 'host' as const;
  readonly canPause = false;
  paused = false;
  readonly config: MatchConfig;
  readonly localControllers: readonly number[];
  readonly frame: FrameState = createFrame();
  readonly net: NetInfo;
  private readonly match: IMatch;
  private readonly o: HostOptions;
  private readonly codec: MatchCodec;
  private readonly statsCodec: StatsCodec;
  private readonly guests: Guest[];
  private readonly stop: () => void;
  /** pictures of the last two ticks, with the complete list of people */
  private before = createFrame();
  private now = createFrame();
  /** controllers given to the engine: index in config.controllers */
  private active: number[];
  private late = 0;
  /** real time up to which the match was run, ms */
  private clock: number;
  private lastUpdate = -Infinity;
  /** first image of the match drawn here */
  private loadedAt: number | null = null;
  private running = false;
  private closed = false;
  private over = false;
  private hostHere = true;
  /** toy cannon wanted by each controller: the engine forgets it when the people change */
  private readonly cannons: boolean[] = [];
  private local: PlayerInput = NO_INPUT;
  private readonly history: PlayerInput[] = [NO_INPUT, NO_INPUT, NO_INPUT, NO_INPUT];
  /** ticks added to the stick of the host, so that he has no advantage over the others */
  private handicap = 0;
  private handicapAt = 0;
  private out: MatchEvent[] = [];
  private readonly log: MatchEvent[] = [];
  /** number of log[0] */
  private logFirst = 0;
  private ticksSent = 0;
  private pictures = 0;
  private holdAt = -Infinity;
  private statsSent: StatsBase;
  private statsAt = 0;
  private statsSoon = false;
  private peopleAt = -Infinity;
  private skipAt = 0;
  private hostSkip = false;
  private say = { text: '', until: 0 };

  constructor(o: HostOptions) {
    this.o = o;
    this.config = o.config;
    this.match = o.match;
    this.codec = new MatchCodec(o.config);
    this.statsCodec = new StatsCodec(o.config, this.codec);
    this.statsSent = this.statsCodec.nothing();
    this.localControllers = o.you >= 0 ? [o.config.controllers[o.you].id] : [];
    this.active = o.config.controllers.map((_, i) => i);
    this.clock = o.env.now();
    this.guests = o.seats.map((s) => newGuest(s, this.clock, 0));
    this.net = {
      ping: 0, quality: 'good', notice: '', cut: false, people: o.config.controllers.map((c) => ({ name: c.name, side: c.side, here: true, ping: 0 })),
    };
    this.publish();
    copyFrame(this.now, this.before);
    copyFrame(this.now, this.frame);
    this.stop = o.env.every(() => this.beat());
  }

  get stats(): MatchStats { return this.match.stats; }
  get result(): MatchResult | null { return this.match.result; }

  /* ---- time ---- */

  update(dt: number, inputs: readonly PlayerInput[]): void {
    if (this.closed) return;
    const now = this.o.env.now();
    this.lastUpdate = now;
    if (this.loadedAt === null) { this.loadedAt = now; this.clock = now; }
    if (inputs[0]) this.local = quantiseInput(inputs[0]);
    this.check(now);
    if (this.running) {
      // the images give a smooth time, the clock corrects it when some were missing
      this.late += dt;
      this.clock += dt * 1000;
      const gap = now - this.clock;
      if (Math.abs(gap) > NO_IMAGE) { this.late += clamp(gap / 1000, 0, CATCH_UP); this.clock = now; }
      this.run();
    }
    lerpFrame(this.before, this.now, this.running ? this.late / DT : 1, this.frame);
    this.net.notice = this.notice(now);
  }

  /** from the timer that never sleeps: runs the match when the page draws nothing */
  private beat(): void {
    if (this.closed) return;
    const now = this.o.env.now();
    if (now - this.lastUpdate < NO_IMAGE) return;
    // a slow device keeps its stick between two images, a hidden page lets go of it
    if (now - this.lastUpdate > 3 * NO_IMAGE) this.local = NO_INPUT;
    this.check(now);
    if (!this.running) return;
    this.late += clamp((now - this.clock) / 1000, 0, CATCH_UP);
    this.clock = now;
    this.run();
    if (this.out.length > 60) this.out = this.out.filter((e) => stillMatters(e, this.now.tick)).slice(-60);
  }

  private run(): void {
    let sent = false;
    while (this.late >= DT) {
      this.step();
      this.late -= DT;
      sent = this.now.tick - this.ticksSent >= Math.round(60 / this.o.rate) || sent;
    }
    if (!sent) return;
    this.ticksSent = this.now.tick;
    this.sendPicture();
  }

  private step(): void {
    this.history.shift();
    this.history.push(this.local);
    const inputs = this.active.map((c) => (c === this.o.you ? this.history[3 - this.handicap] : this.guestOf(c)?.inputs.take() ?? NO_INPUT));
    this.match.step(inputs);
    [this.before, this.now] = [this.now, this.before];
    this.publish();
    for (const e of this.match.drainEvents()) {
      this.out.push(e);
      if (!this.codec.knows(e)) continue;
      this.log.push(e);
      if (e.type === 'goal') this.statsSoon = true;
    }
    while (this.log.length > KEEP_EVENTS) { this.log.shift(); this.logFirst++; }
    if (this.match.result && !this.over) this.finish(this.match.result);
  }

  /** copies the frame of the engine, where the people are numbered among those present, into the one with everybody */
  private publish(): void {
    const f = copyFrame(this.match.frame, this.now), { controlled, charge, aim } = f, n = this.config.controllers.length;
    f.controlled = new Array<number>(n).fill(-1);
    f.charge = new Array<number>(n).fill(0);
    f.aim = new Array<[number, number] | null>(n).fill(null);
    this.active.forEach((c, i) => {
      f.controlled[c] = controlled[i] ?? -1;
      f.charge[c] = charge[i] ?? 0;
      f.aim[c] = aim[i] ?? null;
    });
    for (const p of f.players) p.human = p.human < 0 ? -1 : this.active[p.human] ?? -1;
  }

  private finish(result: MatchResult): void {
    this.over = true;
    this.sendStats();
    this.o.send(null, this.statsCodec.encodeResult(this.o.id, this.now.tick, result), true);
    this.o.onOver();
  }

  /* ---- people ---- */

  private guestOf(controller: number): Guest | undefined { return this.guests.find((g) => g.controller === controller); }

  /** who is here, who is not; statistics and news for the guests */
  private check(now: number): void {
    let changed = false;
    if (!this.running) this.maybeStart(now);
    for (const g of this.guests) {
      const alive = g.linked && !g.quit && (!this.running || (g.loaded && !g.away && now - g.heard < SILENT));
      if (!alive) g.since = now;
      const here = alive && (g.here || now - g.since > BACK_AFTER);
      if (here === g.here) continue;
      g.here = here;
      if (!here) g.inputs.clear();
      if (g.controller < 0) continue;
      changed = true;
      if (this.running && !this.over) this.tell(here ? SAY.playerBack(g.name) : SAY.playerGone(g.name), here ? 2500 : 5000);
    }
    const hostHere = !this.running || now - this.lastUpdate < HOST_AWAY;
    if (hostHere !== this.hostHere) { this.hostHere = hostHere; changed ||= this.o.you >= 0; }
    if (changed) this.seat();
    if (this.skipAt && now >= this.skipAt) { this.skipAt = 0; this.match.skipIntro(); }
    if (now - this.handicapAt > 1000) { this.handicapAt = now; this.balance(); }
    if (changed || now - this.peopleAt > PEOPLE_EVERY) this.sendPeople(now);
    if (!this.running && now - this.holdAt > HOLD_EVERY) { this.holdAt = now; this.sendPicture(); }
    if (this.running && !this.over && (now - this.statsAt > (this.o.rate < 30 ? 4000 : 1800) || (this.statsSoon && now - this.statsAt > 400))) this.sendStats();
    this.measure();
  }

  private maybeStart(now: number): void {
    if (this.loadedAt === null || (now - this.loadedAt < PATIENCE && this.guests.some(isLoading))) return;
    this.running = true;
    this.clock = now;
    this.statsAt = now;
    this.peopleAt = -Infinity;
    for (const g of this.guests) g.heard = Math.max(g.heard, now - SILENT + 600);
  }

  /** tells the engine who drives: the athletes of the others go to the computer */
  private seat(): void {
    const present = this.config.controllers.map((_, i) => i).filter((c) => (c === this.o.you ? this.hostHere : this.guestOf(c)?.here === true));
    if (present.length === this.active.length && present.every((c, i) => c === this.active[i])) return;
    this.active = present;
    this.match.setControllers(present.map((c) => this.config.controllers[c]));
    this.arm();
  }

  /** gives to the engine the cannons that are out */
  private arm(): void {
    this.active.forEach((c, i) => {
      const on = this.match.toggleCannon?.(i);
      if (on !== undefined && on !== (this.cannons[c] === true)) this.match.toggleCannon!(i); // it was already right
    });
  }

  private carry(controller: number, on: boolean): void {
    if ((this.cannons[controller] === true) === on) return;
    this.cannons[controller] = on;
    this.arm();
  }

  private fire(controller: number): boolean {
    const i = this.active.indexOf(controller);
    return i >= 0 && !this.over && this.match.fireCannon?.(i) === true;
  }

  private sendPeople(now: number): void {
    this.peopleAt = now;
    this.config.controllers.forEach((_, i) => {
      const g = this.guestOf(i), p = this.net.people[i];
      p.here = i === this.o.you ? this.hostHere : g?.here ?? false;
      p.ping = Math.round(g?.ping ?? 0);
    });
    const { people } = this.net;
    this.o.send(null, writeMessage({ k: 'people', here: people.map((p) => p.here), ping: people.map((p) => p.ping), wait: this.loading() }), true);
  }

  /** people whose view is not ready before the match */
  private loading(): number[] {
    if (this.running) return [];
    return this.config.controllers.map((_, i) => i).filter((c) => (c === this.o.you ? this.loadedAt === null : this.guests.some((g) => g.controller === c && isLoading(g))));
  }

  private tell(text: string, ms: number): void { this.say = { text, until: this.o.env.now() + ms }; }

  private notice(now: number): string {
    const names = this.loading().filter((c) => c !== this.o.you).map((c) => this.config.controllers[c].name);
    return names.length ? SAY.waitingFor(names) : now < this.say.until ? this.say.text : '';
  }

  private measure(): void {
    const playing = this.guests.filter((g) => g.linked && !g.quit);
    const ping = Math.max(0, ...playing.map((g) => g.ping));
    this.net.ping = Math.round(ping);
    this.net.quality = playing.some((g) => g.controller >= 0 && !g.here) ? 'lost' : ping < 90 ? 'good' : ping < 180 ? 'fair' : 'poor';
  }

  /** the host sees and acts without any delay: against people, his stick waits a little too (50 ms at most) */
  private balance(): void {
    const side = this.o.you >= 0 ? this.config.controllers[this.o.you].side : -1;
    const waits = this.guests.filter((g) => g.here && g.controller >= 0 && this.config.controllers[g.controller].side !== side).map((g) => g.ping / 2 / TICK_MS + g.inputs.waiting);
    const goal = side === -1 || !waits.length ? 0 : clamp(Math.round(Math.max(...waits) / 2), 0, 3);
    this.handicap += Math.sign(goal - this.handicap);
  }

  /* ---- network ---- */

  private sendPicture(): void {
    const now = this.o.env.now(), end = this.logFirst + this.log.length;
    let from = end;
    const echoes = [];
    for (const g of this.guests) {
      if (!g.linked) continue;
      if (now - g.heard < 4000) from = Math.min(from, g.ack);
      echoes.push({ guest: g.seat, seq: g.inputs.used, waiting: g.inputs.waiting, sent: g.sent, held: now - g.heard });
    }
    from = Math.max(from, this.logFirst);
    this.o.send(null, encodeSnapshot(this.codec, this.o.id, this.pictures++, now, echoes, this.now, from, this.log.slice(from - this.logFirst), this.o.limit), false);
  }

  private sendStats(): void {
    this.statsAt = this.o.env.now();
    this.statsSoon = false;
    const { stats } = this.match, next = this.statsCodec.flatten(stats);
    const data = this.statsCodec.encode(this.o.id, this.now.tick, this.statsSent, next, stats.timeline);
    this.statsSent = next;
    if (data) this.o.send(null, data, true);
  }

  /** a packet of inputs. Throws a RangeError when it is damaged. */
  input(seat: number, data: Uint8Array): void {
    const g = this.guests.find((x) => x.seat === seat), p = this.closed ? null : decodeInput(data, this.o.id);
    if (!g || !p) return;
    const now = this.o.env.now();
    // a packet that was overtaken by another one only brings its samples
    if (!g.sent || ((p.sent - g.sent) & 0xffff) < 0x8000) {
      g.heard = now;
      g.sent = p.sent;
      g.away = p.away;
      if (p.echo >= 0 && p.held < HELD_MAX) {
        const trip = since16(now, p.echo) - p.held;
        if (trip >= 0 && trip < 5000) g.ping += (trip - g.ping) * (g.ping ? 0.08 : 1);
      }
    }
    if (p.events > g.ack && p.events <= this.logFirst + this.log.length) g.ack = p.events;
    if (g.controller >= 0 && !p.away && this.running) g.inputs.add(p.seq, p.samples);
  }

  loaded(seat: number): void {
    const g = this.guests.find((x) => x.seat === seat);
    if (g) { g.loaded = true; g.heard = this.o.env.now(); }
  }

  /** orders of the bench: a guest only commands his own team */
  order(seat: number, order: Order): void {
    const g = this.guests.find((x) => x.seat === seat), now = this.o.env.now();
    if (!g || g.controller < 0 || g.quit || this.closed) return;
    if (order.o === 'cannon') { this.carry(g.controller, order.on); return; } // never lost: his device shows it at once
    if (now - g.orderAt < 80) return;
    g.orderAt = now;
    if (order.o === 'fire') { this.fire(g.controller); return; }
    this.obey(this.config.controllers[g.controller].side, order);
    if (order.o === 'skip') { g.skip = true; this.skip(now); }
  }

  private obey(side: Side, order: Order): void {
    if (this.over) return;
    if (order.o === 'timeout') this.match.requestTimeout(side);
    else if (order.o === 'tactics') this.match.setTactics(side, cleanTactics(order.t));
    else if (order.o === 'sub') {
      const squad = this.config.teams[side].squad;
      if (order.out !== order.in && squad.some((s) => s.pid === order.out) && squad.some((s) => s.pid === order.in)) this.match.substitute(side, order.out, order.in);
    }
  }

  /** the presentation ends at once when everybody wants it, a moment later when one person does */
  private skip(now: number): void {
    const all = (this.hostSkip || this.o.you < 0) && this.guests.every((g) => g.skip || !g.here || g.controller < 0);
    this.skipAt = all ? now : this.skipAt || now + 2000;
  }

  gone(seat: number): void {
    const g = this.guests.find((x) => x.seat === seat);
    if (g) { g.linked = false; g.loaded = false; }
  }

  quit(seat: number): void {
    const g = this.guests.find((x) => x.seat === seat);
    if (g) { g.quit = true; g.loaded = false; }
  }

  /** a guest comes back: number of the next event for him, or null when he has no place in this match */
  rejoin(seat: number): number | null {
    const g = this.guests.find((x) => x.seat === seat);
    if (!g || this.closed) return null;
    this.carry(g.controller, false); // his device tells it again when it is still out there
    Object.assign(g, { linked: true, quit: false, loaded: false, away: false, inputs: new InputBuffer(), heard: this.o.env.now(), sent: 0, since: this.o.env.now() });
    return Math.max(g.ack, this.logFirst);
  }

  /** somebody who came into the room after the start: he watches. Same answer as rejoin(). */
  watch(seat: number, name: string): number | null {
    if (this.closed) return null;
    // whoever had this number before has left the room for good
    const old = this.guests.findIndex((g) => g.seat === seat);
    if (old >= 0) this.guests.splice(old, 1);
    this.guests.push(newGuest({ seat, name, controller: -1 }, this.o.env.now(), this.logFirst + this.log.length));
    this.seat();
    return this.logFirst + this.log.length;
  }

  /** after rejoin() or watch(), and the message of the start: everything that he missed */
  refresh(seat: number): void {
    const { stats, result } = this.match;
    const data = this.statsCodec.encode(this.o.id, this.now.tick, this.statsCodec.nothing(), this.statsSent, stats.timeline);
    if (data) this.o.send(seat, data, true);
    if (result && this.over) this.o.send(seat, this.statsCodec.encodeResult(this.o.id, this.now.tick, result), true);
    this.peopleAt = -Infinity;
  }

  /* ---- Session ---- */

  drainEvents(): MatchEvent[] {
    const list = this.out;
    this.out = [];
    return list;
  }

  skipIntro(): void { this.hostSkip = true; this.skip(this.o.env.now()); }
  setTactics(side: Side, tactics: Partial<Tactics>): void { this.own(side, { o: 'tactics', t: tactics as Record<string, unknown> }); }
  requestTimeout(side: Side): void { this.own(side, { o: 'timeout' }); }
  substitute(side: Side, outPid: string, inPid: string): void { this.own(side, { o: 'sub', out: outPid, in: inPid }); }
  toggleCannon(): boolean {
    const { you } = this.o;
    if (you < 0 || this.closed || this.over) return false;
    this.carry(you, !this.cannons[you]);
    return this.cannons[you];
  }
  fireCannon(): boolean { return !this.closed && this.fire(this.o.you); }
  private own(side: Side, order: Order): void { if (this.o.you >= 0 && this.config.controllers[this.o.you].side === side && !this.closed) this.obey(side, order); }

  dispose(): void {
    if (this.closed) return;
    this.closed = true;
    this.stop();
    this.out = [];
    if (this.over) return;
    this.over = true;
    this.sendStats();
    this.o.send(null, writeMessage({ k: 'over', match: this.o.id }), true);
    this.o.onOver();
  }
}
