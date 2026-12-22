/** What both lobbies have in common: the state shown by the menus, the listeners, the limits against floods. */
import type { Lobby, LobbyState, OnlineSetup, Session } from '../shared/contracts';
import type { Controller, Database, IMatch, MatchConfig, Side } from '../shared/types';
import type { Env } from './env';
import type { Transport } from './transport/types';

export type MakeMatch = (config: MatchConfig) => IMatch;

export interface LobbyContext {
  db: Database;
  env: Env;
  transport: Transport;
  code: string;
  /** cleaned */
  name: string;
  /** help for aiming and passing on this device */
  assist: Controller['assist'];
}

export abstract class BaseLobby implements Lobby {
  state: LobbyState;
  private readonly listeners = new Set<(s: LobbyState) => void>();
  private readonly starters = new Set<(s: Session) => void>();
  /** begun before anybody listened: a page that comes back into a match gets it together with its welcome */
  private unheard: Session | null = null;
  private readonly onHide = () => this.vanish();

  constructor(protected readonly c: LobbyContext, setup: OnlineSetup) {
    this.state = { code: c.code, you: '', phase: 'connecting', members: [], setup, kind: c.transport.kind };
    // the page is closed or left: the others must know at once
    if (typeof window !== 'undefined') window.addEventListener('pagehide', this.onHide);
  }

  onChange(cb: (s: LobbyState) => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  onStart(cb: (session: Session) => void): () => void {
    this.starters.add(cb);
    if (this.unheard) {
      const session = this.unheard;
      this.unheard = null;
      queueMicrotask(() => { if (this.starters.has(cb)) cb(session); });
    }
    return () => this.starters.delete(cb);
  }

  /** a new object each time, so that the menus can compare; `error` disappears unless it is given again */
  protected publish(patch: Partial<LobbyState>): void {
    const { error: _old, ...rest } = this.state;
    this.state = { ...rest, ...patch };
    for (const k of ['error', 'countdown'] as const) if (this.state[k] === undefined) delete this.state[k];
    for (const cb of [...this.listeners]) cb(this.state);
  }

  /** the page is being closed or loaded again */
  protected vanish(): void { this.leave(); }

  protected begin(session: Session): void {
    this.unheard = this.starters.size ? null : session;
    for (const cb of [...this.starters]) cb(session);
  }

  protected end(): void { if (typeof window !== 'undefined') window.removeEventListener('pagehide', this.onHide); }

  abstract setSide(side: Side | null): void;
  abstract setReady(ready: boolean): void;
  abstract setSetup(patch: Partial<OnlineSetup>): void;
  abstract start(): void;
  abstract leave(): void;
}

/** Bucket that fills at a constant rate and is emptied by the packets of one guest. */
export class Bucket {
  private level: number;
  private at = 0;

  constructor(private readonly size: number, private readonly perSecond: number) { this.level = size; }

  /** false = too much, throw the packet away */
  take(amount: number, now: number): boolean {
    this.level = Math.min(this.size, this.level + ((now - this.at) / 1000) * this.perSecond);
    this.at = now;
    if (this.level < amount) return false;
    this.level -= amount;
    return true;
  }
}
