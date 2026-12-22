/** Virtual time, and a network between virtual devices that loses, delays, doubles and reorders packets. */
import type { Lobby, NetService, OnlineSetup, Session, TransportKind } from '../../src/shared/contracts';
import { Rng } from '../../src/shared/rng';
import { NO_INPUT } from '../../src/shared/types';
import type { Database, MatchConfig, MatchEvent, PlayerInput } from '../../src/shared/types';
import type { Env } from '../../src/net/env';
import { NetError } from '../../src/net/errors';
import { createNet } from '../../src/net/index';
import type { MakeMatch } from '../../src/net/lobby';
import { KIND } from '../../src/net/protocol';
import { CodeTaken, NO_HANDLER } from '../../src/net/transport/types';
import type { Transport, TransportHandler, TransportOpener } from '../../src/net/transport/types';
import { sampleDatabase } from '../fixtures/sample';
import { StandInMatch } from './standin';

/* ------------------------------------------------------------------ */
/* Time                                                                */
/* ------------------------------------------------------------------ */

export class World {
  time = 0;
  private jobs: { at: number; n: number; cb: () => void }[] = [];
  private count = 0;

  constructor(readonly rng = new Rng(1)) {
    // seeds and numbers of the matches come from there: the same test always plays the same matches
    Math.random = () => rng.next();
  }

  at(time: number, cb: () => void): void {
    this.jobs.push({ at: time, n: this.count++, cb });
  }

  /** each device has its own clock, its own rhythm */
  env(offset = 0): Env {
    return {
      now: () => this.time + offset,
      every: (cb) => {
        let on = true;
        const loop = () => { if (!on) return; cb(); this.at(this.time + 16 + this.rng.next(), loop); };
        this.at(this.time + this.rng.next() * 16, loop);
        return () => { on = false; };
      },
    };
  }

  /** lets `ms` pass; promises settle between the jobs */
  async run(ms: number): Promise<void> {
    const end = this.time + ms;
    for (;;) {
      let best = -1;
      for (let i = 0; i < this.jobs.length; i++) {
        const a = this.jobs[i], b = this.jobs[best];
        if (a.at <= end && (!b || a.at < b.at || (a.at === b.at && a.n < b.n))) best = i;
      }
      if (best < 0) break;
      const [job] = this.jobs.splice(best, 1);
      this.time = Math.max(this.time, job.at);
      job.cb();
      await Promise.resolve();
      await Promise.resolve();
    }
    this.time = end;
  }

  /** runs until the promise is settled */
  async wait<T>(p: Promise<T>, most = 60000): Promise<T> {
    let done = false;
    p.then(() => { done = true; }, () => { done = true; });
    for (let t = 0; t < most && !done; t += 50) { await this.run(50); for (let i = 0; i < 6; i++) await Promise.resolve(); }
    if (!done) throw new Error('nothing happened');
    return p;
  }
}

/* ------------------------------------------------------------------ */
/* Network                                                             */
/* ------------------------------------------------------------------ */

export interface Quality {
  /** one way, ms, and random part */
  delay: number;
  jitter: number;
  /** shares of the packets */
  loss: number;
  double: number;
}

export const GOOD: Quality = { delay: 20, jitter: 8, loss: 0.002, double: 0 };
export const MOBILE: Quality = { delay: 45, jitter: 35, loss: 0.03, double: 0.01 };
export const AWFUL: Quality = { delay: 90, jitter: 90, loss: 0.12, double: 0.03 };

class FakeTransport implements Transport {
  readonly kind = 'peer' as const;
  handler: TransportHandler = NO_HANDLER;
  readonly links = new Map<string, FakeTransport>();
  closed = false;
  readonly limit: number;
  /** bytes sent by kind of packet, for the measures */
  readonly sent = new Map<number, { packets: number; bytes: number }>();
  /** time before which a reliable packet cannot arrive, per link: keeps the order */
  private readonly queues = new Map<string, number>();

  constructor(private readonly net: FakeNet, readonly id: string, readonly rate: 30 | 20) { this.limit = rate === 20 ? 880 : 1150; }

  peers(): readonly string[] { return [...this.links.keys()]; }

  send(to: string | null, data: Uint8Array, reliable: boolean): void {
    if (this.closed) return;
    const s = this.sent.get(data[0]) ?? { packets: 0, bytes: 0 };
    this.sent.set(data[0], { packets: s.packets + 1, bytes: s.bytes + data.length });
    for (const [id, other] of this.links) if (to === null || to === id) this.one(id, other, data.slice(), reliable);
  }

  private one(id: string, other: FakeTransport, data: Uint8Array, reliable: boolean): void {
    const { world } = this.net, { rng } = world, q = this.net.qualityOf(this.id, id);
    if (!q) return;
    const trip = () => q.delay + rng.next() * q.jitter;
    const arrive = () => { if (!other.closed && other.links.get(this.id) === this) other.handler.message(this.id, data); };
    if (reliable) {
      // a lost packet is sent again after a while, and the next ones wait for it
      const again = rng.chance(q.loss) ? 200 + q.delay * 2 : 0;
      const at = Math.max((this.queues.get(id) ?? 0) + 0.01, world.time + trip() + again);
      this.queues.set(id, at);
      world.at(at, arrive);
      return;
    }
    if (rng.chance(q.loss)) return;
    world.at(world.time + trip(), arrive);
    if (rng.chance(q.double)) world.at(world.time + trip(), arrive);
  }

  drop(peer: string): void {
    const other = this.links.get(peer);
    if (!other) return;
    this.links.delete(peer);
    this.handler.down(peer);
    this.net.world.at(this.net.world.time + 30, () => { if (other.links.delete(this.id) && !other.closed) other.handler.failed(new NetError('refused')); });
  }

  close(): void {
    if (this.closed) return;
    const links = [...this.links.values()];
    // like the real ones: the last words arrive before the link closes
    this.net.world.at(this.net.world.time + 400, () => { for (const o of links) if (o.links.delete(this.id) && !o.closed) o.handler.down(this.id); });
    this.closed = true;
    this.net.forget(this);
  }
}

export class FakeNet {
  private readonly hosts = new Map<string, FakeTransport>();
  private readonly quality = new Map<string, Quality | null>();
  private count = 0;
  usual: Quality = GOOD;
  rate: 30 | 20 = 30;
  readonly transports: FakeTransport[] = [];

  constructor(readonly world: World) {}

  /** null = nothing passes */
  qualityOf(a: string, b: string): Quality | null { const q = this.quality.get([a, b].sort().join('|')); return q === undefined ? this.usual : q; }
  set(a: string, b: string, q: Quality | null): void { this.quality.set([a, b].sort().join('|'), q); }

  forget(t: FakeTransport): void { for (const [code, h] of this.hosts) if (h === t) this.hosts.delete(code); }

  opener(): TransportOpener {
    return {
      host: async (code) => {
        if (this.hosts.has(code)) throw new CodeTaken();
        const t = new FakeTransport(this, `H${++this.count}`, this.rate);
        this.hosts.set(code, t);
        this.transports.push(t);
        return t;
      },
      join: async (code) => {
        await new Promise<void>((r) => { this.world.at(this.world.time + 60, r); });
        const host = this.hosts.get(code);
        if (!host) throw new NetError('unknownCode');
        const t = new FakeTransport(this, `G${++this.count}`, this.rate);
        this.transports.push(t);
        t.links.set(host.id, host);
        host.links.set(t.id, t);
        host.handler.up(t.id);
        return t;
      },
    };
  }

  /** the connection of a guest is cut: both sides notice it after a while, and it comes back later */
  cut(guest: FakeTransport, host: FakeTransport, notice: number, back: number | null): void {
    this.set(guest.id, host.id, null);
    this.world.at(this.world.time + notice, () => {
      if (host.links.delete(guest.id)) host.handler.down(guest.id);
      if (guest.links.delete(host.id)) guest.handler.down(host.id);
    });
    if (back === null) return;
    this.world.at(this.world.time + back, () => {
      this.set(guest.id, host.id, this.usual);
      if (guest.closed || host.closed) return;
      host.links.set(guest.id, guest);
      guest.links.set(host.id, host);
      host.handler.up(guest.id);
      guest.handler.up(host.id);
    });
  }
}

/* ------------------------------------------------------------------ */
/* Devices                                                             */
/* ------------------------------------------------------------------ */

export type Hands = (tick: number) => PlayerInput;

/** a stick that turns now and then, and buttons pressed for a short time */
export function randomHands(seed: number): Hands {
  const rng = new Rng(seed);
  let input = NO_INPUT, until = 0;
  return (tick) => {
    if (tick >= until) {
      until = tick + 10 + rng.int(60);
      const a = rng.range(-Math.PI, Math.PI), l = rng.chance(0.15) ? 0 : 1;
      input = { mx: Math.cos(a) * l, mz: Math.sin(a) * l, aimSide: 0, aimHigh: 0, btn: (rng.chance(0.5) ? 1 : 0) | (rng.chance(0.2) ? 1 << (1 + rng.int(5)) : 0) };
    }
    return input;
  };
}

/** one device with its game loop: images at 60 per second, or none when the page is hidden */
export class Device {
  readonly net: NetService;
  lobby: Lobby | null = null;
  session: Session | null = null;
  readonly sessions: Session[] = [];
  events: MatchEvent[] = [];
  hands: Hands = () => NO_INPUT;
  hidden = false;
  /** images per second */
  fps = 60;
  /** called after each image */
  onImage: ((s: Session) => void) | null = null;
  /** time to load the 3D view, ms */
  loading = 300;
  private images = 0;
  readonly env: Env;
  readonly db: Database;

  constructor(readonly world: World, fake: FakeNet, readonly name: string, o: { db?: Database; engine?: MakeMatch } = {}) {
    this.env = world.env(Math.floor(world.rng.next() * 1e6));
    this.db = o.db ?? sampleDatabase(1);
    const engine = o.engine ?? ((c: MatchConfig) => new StandInMatch(c));
    this.net = createNet(this.db, { env: this.env, openers: { peer: fake.opener() } as Partial<Record<TransportKind, TransportOpener>>, engine: async () => engine });
  }

  private watch(lobby: Lobby): Lobby {
    this.lobby = lobby;
    lobby.onStart((s) => {
      this.session = s;
      this.sessions.push(s);
      this.events = [];
      this.world.at(this.world.time + this.loading, () => this.loop(s, this.world.time));
    });
    return lobby;
  }

  async host(setup: OnlineSetup): Promise<Lobby> { return this.watch(await this.world.wait(this.net.host(this.name, setup))); }
  async join(code: string): Promise<Lobby> { return this.watch(await this.world.wait(this.net.join(code, this.name))); }

  private loop(s: Session, last: number): void {
    if (this.session !== s) return;
    const dt = Math.min(0.1, (this.world.time - last) / 1000);
    if (!this.hidden) {
      s.update(dt, s.localControllers.length ? [this.hands(this.images++)] : []);
      this.events.push(...s.drainEvents());
      this.onImage?.(s);
    }
    const now = this.world.time;
    this.world.at(now + 1000 / this.fps + (this.world.rng.next() - 0.5) * 2, () => this.loop(s, now));
  }

  close(): void { this.session?.dispose(); this.session = null; }
}

export const onlineSetup = (db: Database, halfSeconds = 60): OnlineSetup => ({
  seed: 3, teams: [{ id: db.teams[0].id, kit: 'home' }, { id: db.teams[1].id, kit: 'away' }], halfSeconds, difficulty: 2, knockout: false,
});

export const inputKind = KIND.input;
