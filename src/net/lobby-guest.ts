/** The room seen by a guest: a copy of what the host says, wishes sent to the host, and the way back after a lost connection. */
import type { LobbyMember, OnlineSetup } from '../shared/contracts';
import type { Side } from '../shared/types';
import { cleanName, isToken } from './codes';
import { NetError, SAY, TEXTS } from './errors';
import type { NetErrorCode } from './errors';
import { ClientSession } from './client';
import { BaseLobby } from './lobby';
import type { LobbyContext } from './lobby';
import { controllersOf } from './lobby-host';
import { readHostMessage, writeMessage } from './messages';
import type { GuestMessage, HostMessage, StartMessage, WireState } from './messages';
import { KIND, PROTOCOL } from './protocol';
import { buildConfig, cleanTeam, configKey, fingerprint, packTeam, safeSetup, unpackSetup } from './setup';

/** the host has not answered to the hello: said again, then given up, ms */
const HELLO_EVERY = 4000, HELLO_WAIT = 15000;
/** connection lost for good, ms */
const GIVE_UP = 40000;
/** a wish of this guest is shown at once; the host confirms it within this time, ms */
const CONFIRM = 1500;

/** keys of the seats, so that a reloaded page finds its place again; forgotten when the browser refuses to keep them */
const KEY = 'sept-metres.seat.';
const seats = {
  get(code: string): string {
    try { const t = sessionStorage.getItem(KEY + code); return isToken(t) ? t : ''; } catch { return ''; }
  },
  set(code: string, token: string) {
    try { sessionStorage.setItem(KEY + code, token); } catch { /* not allowed here */ }
  },
};

export class GuestLobby extends BaseLobby {
  /** ends when the host has let this guest in; fails with a NetError otherwise */
  readonly entered: Promise<void>;
  private settle: { resolve(): void; reject(e: NetError): void } | null = null;
  private readonly stop: () => void;
  private readonly name: string;
  private token: string;
  private host: string;
  private welcomed = false;
  private helloAt = 0;
  private readonly bornAt: number;
  private lostAt = 0;
  private session: ClientSession | null = null;
  /** last sample number of the previous sessions in this room */
  private seq = 0;
  private wish: { side?: Side | null; ready?: boolean; until: number } = { until: 0 };
  /** what the host said last: his match ends a moment before the drawn one */
  private hostPhase: WireState['phase'] = 'lobby';

  constructor(c: LobbyContext) {
    super(c, safeSetup(c.db));
    this.name = c.name;
    this.token = seats.get(c.code);
    this.host = c.transport.peers()[0] ?? '';
    this.bornAt = c.env.now();
    this.entered = new Promise((resolve, reject) => { this.settle = { resolve, reject }; });
    this.entered.catch(() => undefined);
    c.transport.handler = {
      up: (peer) => { this.host = peer; this.lostAt = 0; this.session?.link(true); this.hello(); },
      down: () => this.lost(),
      message: (peer, data) => { if (peer === this.host) this.message(data); },
      failed: (e) => this.close(e.code),
    };
    this.stop = c.env.every(() => this.tick());
    this.hello();
  }

  /* ---- what the menus ask ---- */

  setSide(side: Side | null): void {
    if (this.state.phase === 'closed') return;
    this.say({ k: 'side', side: side ?? -1 });
    this.hope({ side, ready: false });
  }

  setReady(ready: boolean): void {
    if (this.state.phase === 'closed') return;
    this.say({ k: 'ready', on: ready });
    this.hope({ ready });
  }

  /** only the team of his own side */
  setSetup(patch: Partial<OnlineSetup>): void {
    const side = this.me()?.side ?? null, wanted = side !== null ? cleanTeam(this.c.db, patch.teams?.[side]) : null;
    if (side === null || !wanted || this.state.phase === 'closed') return;
    this.say({ k: 'team', team: packTeam(this.c.db, wanted) });
    const teams = [...this.state.setup.teams] as OnlineSetup['teams'];
    teams[side] = wanted;
    this.publish({ setup: { ...this.state.setup, teams } });
  }

  /** the host starts */
  start(): void { /* nothing: see the interface */ }

  resume(): void { if (this.state.phase === 'match' && !this.open()) this.say({ k: 'resume' }); }

  leave(): void {
    if (this.state.phase === 'closed') return;
    this.session?.dispose();
    this.say({ k: 'bye' });
    this.close(null);
  }

  /** no farewell: a page loaded again finds its seat with its key */
  protected override vanish(): void { this.close('lost'); }

  /* ---- inside ---- */

  private me(): LobbyMember | undefined { return this.state.members.find((m) => m.id === this.state.you); }
  /** the session of the current match is still used */
  private open(): boolean { return this.session !== null && !this.session.ended; }
  private say(m: GuestMessage): void { this.c.transport.send(this.host, writeMessage(m), true); }

  private hello(): void {
    this.helloAt = this.c.env.now();
    this.welcomed = false;
    this.say({ k: 'hello', v: PROTOCOL, db: fingerprint(this.c.db), name: this.name, token: this.token, assist: this.c.assist });
  }

  /** shows a wish before the host has confirmed it */
  private hope(wish: { side?: Side | null; ready?: boolean }): void {
    this.wish = { ...(this.c.env.now() < this.wish.until ? this.wish : {}), ...wish, until: this.c.env.now() + CONFIRM };
    this.publish({ members: this.state.members.map((m) => (m.id === this.state.you ? { ...m, ...wish } : m)) });
  }

  private lost(): void {
    if (this.state.phase === 'closed') return;
    this.lostAt = this.c.env.now();
    this.welcomed = false;
    this.session?.link(false);
    this.publish({ error: SAY.retrying, members: this.state.members.map((m) => (m.id === this.state.you ? { ...m, away: true } : m)) });
  }

  private message(data: Uint8Array): void {
    if (this.state.phase === 'closed') return;
    if (data[0] === KIND.ping) {
      const pong = data.slice(0, 3);
      pong[0] = KIND.pong;
      this.c.transport.send(this.host, pong, false);
    } else if (data[0] === KIND.json) {
      const m = readHostMessage(data);
      if (m) this.read(m);
    } else {
      // a damaged picture is forgotten, the next one is complete
      try { this.session?.packet(data); } catch (e) { if (!(e instanceof RangeError)) throw e; }
    }
  }

  private read(m: HostMessage): void {
    switch (m.k) {
      case 'welcome':
        this.token = m.token;
        seats.set(this.c.code, m.token);
        this.welcomed = true;
        this.state.you = m.you;
        this.show(m.state);
        this.settle?.resolve();
        this.settle = null;
        break;
      case 'refuse': this.close(m.why); break;
      case 'state': if (this.welcomed) this.show(m.state); break;
      case 'start': this.play(m); break;
      case 'bye': this.session?.cut(SAY.hostGone); this.close('hostLeft'); break;
      default: this.session?.message(m);
    }
  }

  private show(s: WireState): void {
    const me = s.members.find((m) => m.i === this.state.you), w = this.wish;
    // confirmed: from now on the host is right, whatever he says
    if (me && (w.side === undefined || (w.side ?? -1) === me.s) && (w.ready === undefined || w.ready === me.r)) this.wish = { until: 0 };
    const mine = this.c.env.now() < this.wish.until ? this.wish : null;
    const members = s.members.map((m): LobbyMember => {
      const out: LobbyMember = {
        id: m.i, name: cleanName(m.n), side: m.s === -1 ? null : m.s, ready: m.r, host: m.h, ping: m.p, ...(m.a ? { away: true } : {}),
      };
      if (!mine || out.id !== this.state.you) return out;
      return { ...out, ...(mine.side !== undefined ? { side: mine.side } : {}), ...(mine.ready !== undefined ? { ready: mine.ready } : {}) };
    });
    this.hostPhase = s.phase;
    const watching = this.session !== null && !this.session.ended && !this.session.result;
    this.publish({ phase: watching ? 'match' : s.phase, members, setup: unpackSetup(this.c.db, s.setup, this.state.setup), countdown: s.count });
  }

  private play(m: StartMessage): void {
    if (this.session?.id === m.match && this.open()) { this.session.again(); return; }
    if (m.done) return; // nothing left to play for a page that was not there
    const setup = unpackSetup(this.c.db, m.setup, this.state.setup), config = buildConfig(this.c.db, setup, controllersOf(m.people));
    if (configKey(config) !== m.key) { this.close('version'); return; }
    this.leaveSession();
    const { transport, env } = this.c;
    const session: ClientSession = new ClientSession({
      id: m.match, config, you: m.you, seat: m.seat, event: m.event, rate: m.rate, seq: this.seq, env,
      send: (data, reliable) => transport.send(this.host, data, reliable),
      onOver: () => { if (this.session === session && this.state.phase === 'match') this.publish({ phase: this.hostPhase }); },
    });
    this.session = session;
    this.wish.until = 0;
    this.publish({ phase: 'match', countdown: undefined });
    this.begin(session);
  }

  private leaveSession(): void {
    if (!this.session) return;
    this.seq = this.session.seq;
    this.session.dispose();
    this.session = null;
  }

  private tick(): void {
    const now = this.c.env.now();
    if (this.session?.ended) this.leaveSession();
    if (this.lostAt) {
      if (now - this.lostAt > GIVE_UP) { this.session?.cut(SAY.connectionGone); this.close('lost'); }
    } else if (!this.welcomed) {
      if (this.settle && now - this.bornAt > HELLO_WAIT) this.close('noAnswer');
      else if (now - this.helloAt > HELLO_EVERY) this.hello();
    }
  }

  private close(why: NetErrorCode | null): void {
    if (this.state.phase === 'closed') return;
    this.stop();
    this.end();
    this.session?.cut(why === 'hostLeft' ? SAY.hostGone : SAY.connectionGone);
    this.publish({ phase: 'closed', countdown: undefined, ...(why ? { error: TEXTS[why] } : {}) });
    this.settle?.reject(new NetError(why ?? 'refused'));
    this.settle = null;
    this.c.transport.close();
  }
}
