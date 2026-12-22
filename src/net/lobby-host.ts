/** The room of the host: who is here, on which side, with which teams; starts the matches and gives lost guests their seat back. */
import type { LobbyMember, OnlineSetup } from '../shared/contracts';
import { clamp } from '../shared/math';
import type { Controller, Side } from '../shared/types';
import { newSeed } from '../modes/config';
import { NAME_LENGTH, cleanName, newToken, uniqueName } from './codes';
import { NetError, SAY, asNetError } from './errors';
import type { NetErrorCode } from './errors';
import { HostSession } from './host';
import { BaseLobby, Bucket } from './lobby';
import type { LobbyContext, MakeMatch } from './lobby';
import { readGuestMessage, writeMessage } from './messages';
import type { GuestMessage, HostMessage, StartMessage, WirePerson, WireSide, WireState } from './messages';
import { KIND, MAX_PEOPLE, PROTOCOL, decodePing, encodePing } from './protocol';
import { buildConfig, cleanSetup, completeSetup, configKey, fingerprint, packSetup, unpackTeam } from './setup';

interface Guest {
  id: string;
  name: string;
  side: Side | null;
  ready: boolean;
  assist: 0 | 1 | 2;
  ping: number;
  away: boolean;
  /** label of his link, null = connection lost */
  peer: string | null;
  token: string;
  /** number in the packets of the match */
  seat: number;
  /** he takes part in the current match (or watches it) */
  playing: boolean;
  lostAt: number;
}

/** what is known of a link, member or not */
interface Link { since: number; heard: number; packets: Bucket; bytes: Bucket; orders: Bucket; refused: number; }

const COUNTDOWN = 3000;
/** time to say hello, ms */
const HELLO = 8000;
/** without a sign of life: shown as absent; out of the room when no match is running */
const AWAY = 5000, FORGET = 30000;
const PING_EVERY = 1000, STATE_EVERY = 100, PING_STATE_EVERY = 3000;
/** wrong or superfluous packets after which a link is closed */
const PATIENCE = 400;

export class HostLobby extends BaseLobby {
  private readonly guests: Guest[] = [];
  private readonly links = new Map<string, Link>();
  private readonly stop: () => void;
  private readonly db: string;
  private readonly name: string;
  private side: Side | null = 0;
  private ready = false;
  private count = 0;
  private match = Math.floor(Math.random() * 1000);
  private session: HostSession | null = null;
  /** the current match and what its guests need to come back into it */
  private playing: { setup: OnlineSetup; people: WirePerson[]; key: string; controllers: Map<string, number> } | null = null;
  private countEnd = 0;
  private dirty = false;
  private stateAt = -Infinity;
  private pingAt = -Infinity;
  private pingCount = 0;
  private readonly pings = new Map<number, number>();

  constructor(c: LobbyContext, setup: OnlineSetup, private readonly engine: Promise<MakeMatch>) {
    super(c, cleanSetup(c.db, setup, setup));
    this.db = fingerprint(c.db);
    this.name = c.name;
    this.state.you = 'h';
    this.state.phase = 'lobby';
    this.state.members = this.members();
    c.transport.handler = {
      up: (peer) => this.up(peer), down: (peer) => this.down(peer), message: (peer, data) => this.message(peer, data),
      failed: (e) => this.close(e),
    };
    for (const p of c.transport.peers()) this.up(p);
    this.stop = c.env.every(() => this.tick());
    // a missing engine is told when the match should start
    engine.catch(() => undefined);
  }

  /* ---- what the menus ask ---- */

  setSide(side: Side | null): void {
    if (this.state.phase === 'closed' || side === this.side) return;
    this.side = side;
    this.cancel();
    this.changed();
  }

  setReady(ready: boolean): void {
    this.ready = ready;
    if (!ready) this.cancel();
    this.changed();
  }

  setSetup(patch: Partial<OnlineSetup>): void {
    if (this.state.phase === 'closed') return;
    const old = this.state.setup, setup = cleanSetup(this.c.db, { ...old, ...patch }, old);
    const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
    const rules = setup.halfSeconds !== old.halfSeconds || setup.difficulty !== old.difficulty || setup.knockout !== old.knockout;
    // whoever was ready agreed to something else
    for (const g of this.guests) if (rules || (g.side !== null && !same(setup.teams[g.side], old.teams[g.side]))) g.ready = false;
    this.cancel();
    this.changed({ setup });
  }

  start(): void {
    if (this.state.phase !== 'lobby' || this.countEnd) return;
    const problem = this.problem();
    if (problem) { this.publish({ error: problem }); return; }
    this.ready = true;
    this.countEnd = this.c.env.now() + COUNTDOWN;
    this.changed({ countdown: Math.ceil(COUNTDOWN / 1000) });
  }

  kick(id: string): void {
    const g = this.guests.find((x) => x.id === id);
    if (g) this.expel(g, 'removed');
  }

  leave(): void {
    if (this.state.phase === 'closed') return;
    this.session?.dispose();
    this.say(null, { k: 'bye' });
    this.close(null);
  }

  /* ---- people ---- */

  private members(): LobbyMember[] {
    return [
      { id: 'h', name: this.name, side: this.side, ready: this.ready, host: true, ping: 0 },
      ...this.guests.map((g) => ({ id: g.id, name: g.name, side: g.side, ready: g.ready, host: false, ping: Math.round(g.ping), ...(g.away ? { away: true } : {}) })),
    ];
  }

  /** what prevents the match from starting, in French; '' = nothing */
  private problem(): string {
    const here = this.guests.filter((g) => g.peer !== null && !g.away);
    if (!here.length) return SAY.alone;
    if (this.side === null && here.every((g) => g.side === null)) return SAY.nobodyPlays;
    return this.guests.some((g) => g.side !== null && (!g.ready || !here.includes(g))) ? SAY.notReady : '';
  }

  private changed(patch: Partial<OnlineLobbyPatch> = {}): void {
    this.dirty = true;
    this.publish({ ...patch, members: this.members() });
  }

  private cancel(): void {
    if (!this.countEnd) return;
    this.countEnd = 0;
    this.state = { ...this.state, countdown: undefined };
  }

  private expel(g: Guest, why: NetErrorCode): void {
    this.guests.splice(this.guests.indexOf(g), 1);
    this.session?.quit(g.seat);
    if (g.peer) this.refuse(g.peer, why);
    this.cancel();
    this.changed();
  }

  /* ---- links ---- */

  private up(peer: string): void {
    const now = this.c.env.now();
    this.links.set(peer, { since: now, heard: now, packets: new Bucket(240, 110), bytes: new Bucket(120000, 60000), orders: new Bucket(40, 12), refused: 0 });
  }

  private down(peer: string): void {
    this.links.delete(peer);
    const g = this.guests.find((x) => x.peer === peer);
    if (!g) return;
    g.peer = null;
    g.away = true;
    g.lostAt = this.c.env.now();
    this.session?.gone(g.seat);
    if (this.countEnd && g.side !== null) this.cancel();
    this.changed();
  }

  private refuse(peer: string, why: NetErrorCode): void {
    this.say(peer, { k: 'refuse', why });
    this.links.delete(peer);
    // the message leaves first
    const end = this.c.env.now() + 600;
    const stop = this.c.env.every(() => { if (this.c.env.now() > end) { stop(); this.c.transport.drop(peer); } });
  }

  private say(to: string | null, m: HostMessage): void { this.c.transport.send(to, writeMessage(m), true); }

  private message(peer: string, data: Uint8Array): void {
    const link = this.links.get(peer), now = this.c.env.now();
    if (!link || this.state.phase === 'closed') return;
    let fine = link.packets.take(1, now) && link.bytes.take(data.length, now);
    if (fine) {
      link.heard = now;
      const g = this.guests.find((x) => x.peer === peer);
      if (data[0] === KIND.input) {
        try { if (g?.playing) this.session?.input(g.seat, data); } catch { fine = false; }
      } else if (data[0] === KIND.pong) {
        const sent = this.pings.get(decodePing(data));
        if (g && sent !== undefined) g.ping += (now - sent - g.ping) * (g.ping ? 0.3 : 1);
      } else {
        const m = link.orders.take(1, now) ? readGuestMessage(data) : null;
        if (!m) fine = false;
        else if (m.k === 'hello') this.hello(peer, m);
        else if (g) this.order(g, m);
      }
    }
    if (!fine && ++link.refused > PATIENCE) {
      const g = this.guests.find((x) => x.peer === peer);
      if (g) this.expel(g, 'refused'); else this.refuse(peer, 'refused');
    }
  }

  private hello(peer: string, m: GuestMessage & { k: 'hello' }): void {
    if (m.v !== PROTOCOL || m.db !== this.db) { this.refuse(peer, 'version'); return; }
    const known = this.guests.find((x) => x.peer === peer);
    if (known) { this.say(peer, { k: 'welcome', you: known.id, token: known.token, state: this.wire() }); return; }
    const name = cleanName(m.name);
    // his seat is given back to whoever knows its key; without it (private window), to the same name when the link is lost
    let g = this.guests.find((x) => m.token !== '' && x.token === m.token) ?? this.guests.find((x) => x.peer === null && x.name.toLowerCase() === name.toLowerCase());
    if (g) {
      const old = g.peer;
      g.peer = peer;
      g.away = false;
      if (old) { this.session?.gone(g.seat); this.refuse(old, 'replaced'); }
    } else {
      if (this.guests.length >= MAX_PEOPLE - 1) {
        const lost = this.guests.find((x) => x.peer === null && !(this.session && x.playing));
        if (!lost) { this.refuse(peer, 'full'); return; }
        this.guests.splice(this.guests.indexOf(lost), 1);
      }
      g = {
        id: `g${++this.count}`, name: uniqueName(name, [this.name, ...this.guests.map((x) => x.name)]), side: this.freeSide(), ready: false, assist: m.assist, ping: 0, away: false,
        peer, token: newToken(), seat: this.freeSeat(), playing: false, lostAt: 0,
      };
      this.guests.push(g);
      this.cancel();
    }
    this.changed();
    this.say(peer, { k: 'welcome', you: g.id, token: g.token, state: this.wire() });
    if (g.playing) this.comeBack(g);
  }

  private freeSide(): Side {
    const on = (s: Side) => (this.side === s ? 1 : 0) + this.guests.filter((g) => g.side === s).length;
    return on(1) <= on(0) ? 1 : 0;
  }

  private freeSeat(): number {
    let n = 1;
    while (this.guests.some((g) => g.seat === n)) n++;
    return n;
  }

  private order(g: Guest, m: GuestMessage): void {
    switch (m.k) {
      case 'side':
        g.side = m.side === -1 ? null : m.side;
        g.ready = false;
        this.cancel();
        break;
      case 'ready':
        g.ready = m.on;
        if (!m.on) this.cancel();
        break;
      case 'team': {
        const team = unpackTeam(this.c.db, m.team);
        if (!team || g.side === null) return;
        const teams = [...this.state.setup.teams] as OnlineSetup['teams'];
        teams[g.side] = team;
        for (const o of this.guests) if (o !== g && o.side === g.side) o.ready = false;
        this.cancel();
        this.changed({ setup: { ...this.state.setup, teams } });
        return;
      }
      case 'loaded': if (g.playing && m.match === this.match) this.session?.loaded(g.seat); return;
      case 'order': if (g.playing && m.match === this.match) this.session?.order(g.seat, m.order); return;
      case 'quit': if (g.playing && m.match === this.match) this.session?.quit(g.seat); return;
      case 'resume': this.comeBack(g); return;
      case 'bye': {
        this.guests.splice(this.guests.indexOf(g), 1);
        this.session?.quit(g.seat);
        this.cancel();
        break;
      }
      default: return;
    }
    this.changed();
  }

  /* ---- match ---- */

  private async launch(): Promise<void> {
    this.countEnd = 0;
    const { transport, env, db } = this.c;
    let make: MakeMatch;
    try { make = await this.engine; } catch { this.publish({ countdown: undefined, error: new NetError('engine').message }); this.dirty = true; return; }
    if (this.state.phase !== 'lobby') return;
    const problem = this.problem();
    if (problem) { this.dirty = true; this.publish({ countdown: undefined, error: problem }); return; }

    const here = this.guests.filter((g) => g.peer !== null && !g.away), players = here.filter((g) => g.side !== null);
    const people: WirePerson[] = players.map((g) => ({ n: g.name, s: g.side!, a: g.assist }));
    if (this.side !== null) people.unshift({ n: this.name, s: this.side, a: this.c.assist });
    const you = this.side === null ? -1 : 0, controllers = controllersOf(people);
    const wish = { ...this.state.setup, seed: newSeed() }, config = buildConfig(db, wish, controllers), setup = completeSetup(wish, config);
    this.session?.dispose();
    this.match++;
    this.playing = { setup, people, key: configKey(config), controllers: new Map(players.map((g, i) => [g.id, i + (you < 0 ? 0 : 1)])) };
    for (const g of this.guests) g.playing = here.includes(g);
    let session: HostSession;
    try {
      session = new HostSession({
        id: this.match, config, match: make({ ...config, controllers: [...config.controllers] }), you, rate: transport.rate, limit: transport.limit, env,
        seats: here.map((g) => ({ seat: g.seat, name: g.name, controller: this.playing!.controllers.get(g.id) ?? -1 })),
        send: (seat, data, reliable) => {
          const peer = seat === null ? null : this.guests.find((g) => g.playing && g.seat === seat)?.peer;
          if (peer !== undefined && (seat === null || peer !== null)) transport.send(peer, data, reliable);
        },
        onOver: () => this.over(session),
      });
    } catch (e) {
      this.playing = null;
      console.error(e);
      this.publish({ countdown: undefined, error: new NetError('engine').message });
      this.dirty = true;
      return;
    }
    this.session = session;
    for (const g of here) this.say(g.peer!, this.startMessage(g, 0));
    this.changed({ phase: 'match', countdown: undefined });
    this.begin(session);
  }

  private startMessage(g: Guest, event: number): StartMessage {
    const p = this.playing!;
    return {
      k: 'start', match: this.match, setup: packSetup(this.c.db, p.setup), people: p.people, you: p.controllers.get(g.id) ?? -1, seat: g.seat, event,
      rate: this.c.transport.rate, key: p.key, done: this.state.phase !== 'match' && this.session?.result !== null,
    };
  }

  /** a guest comes back into the running match (new page, connection found again), or comes to watch it */
  private comeBack(g: Guest): void {
    if (!this.session || g.peer === null || (!g.playing && this.state.phase !== 'match')) return;
    const event = g.playing ? this.session.rejoin(g.seat) : this.session.watch(g.seat, g.name);
    if (event === null) return;
    g.playing = true;
    this.say(g.peer, this.startMessage(g, event));
    this.session.refresh(g.seat);
  }

  /** the match has its result, or the host left it: everybody is back in the room, for another one */
  private over(session: HostSession): void {
    if (session !== this.session || this.state.phase !== 'match') return;
    this.ready = false;
    for (const g of this.guests) g.ready = false;
    this.changed({ phase: 'lobby' });
  }

  /* ---- time ---- */

  private tick(): void {
    const now = this.c.env.now(), { transport } = this.c;
    if (now - this.pingAt >= PING_EVERY) {
      this.pingAt = now;
      this.pings.set(++this.pingCount & 0xffff, now);
      this.pings.delete((this.pingCount - 8) & 0xffff);
      transport.send(null, encodePing(KIND.ping, this.pingCount), false);
      this.look(now);
    }
    if (this.countEnd) {
      const left = this.countEnd - now;
      if (left <= 0) void this.launch();
      else if (Math.ceil(left / 1000) !== this.state.countdown) this.changed({ countdown: Math.ceil(left / 1000) });
    }
    if ((this.dirty && now - this.stateAt >= STATE_EVERY) || (this.guests.length && now - this.stateAt >= PING_STATE_EVERY)) {
      this.dirty = false;
      this.stateAt = now;
      this.say(null, { k: 'state', state: this.wire() });
    }
  }

  private look(now: number): void {
    let changed = false;
    for (const [peer, l] of [...this.links]) {
      const g = this.guests.find((x) => x.peer === peer);
      if (!g) { if (now - l.since > HELLO) { this.links.delete(peer); this.c.transport.drop(peer); } continue; }
      const away = now - l.heard > AWAY;
      if (away === g.away) continue;
      g.away = away;
      if (away && g.side !== null) this.cancel();
      changed = true;
    }
    for (const g of [...this.guests]) {
      if (g.peer !== null || now - g.lostAt < FORGET || (g.playing && this.state.phase === 'match')) continue;
      this.guests.splice(this.guests.indexOf(g), 1);
      changed = true;
    }
    // the pings move all the time: shown again now and then
    if (changed || (this.guests.length && this.pingCount % 3 === 0)) this.publish({ ...(this.state.error ? { error: this.state.error } : {}), members: this.members() });
    if (changed) this.dirty = true;
  }

  private wire(): WireState {
    const { phase, countdown, setup } = this.state;
    return {
      phase: phase === 'match' ? 'match' : 'lobby', setup: packSetup(this.c.db, setup),
      members: this.members().map((m) => ({
        i: m.id, n: m.name, s: (m.side ?? -1) as WireSide, r: m.ready, h: m.host, p: clamp(m.ping, 0, 99999), a: m.away ?? false,
      })),
      ...(countdown !== undefined ? { count: countdown } : {}),
    };
  }

  private close(e: unknown): void {
    if (this.state.phase === 'closed') return;
    this.stop();
    this.end();
    this.session?.dispose();
    this.publish({ phase: 'closed', countdown: undefined, ...(e ? { error: asNetError(e, 'lost').message } : {}) });
    this.c.transport.close();
  }
}

type OnlineLobbyPatch = Pick<HostLobby['state'], 'phase' | 'setup' | 'countdown' | 'error'>;

/** the same list on every device, from the same people */
export const controllersOf = (people: readonly WirePerson[]): Controller[] => people.map((p, id) => ({
  id, side: p.s, name: cleanName(p.n.slice(0, NAME_LENGTH * 4)), locked: null, assist: p.a, manualKeeper: false,
}));
