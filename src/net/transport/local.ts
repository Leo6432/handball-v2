/** Two tabs or windows of the same browser, through a BroadcastChannel. Nothing is ever lost here, except a closed tab. */
import { NetError } from '../errors';
import type { Env } from '../env';
import { CodeTaken, NO_HANDLER, PREFIX, asBytes } from './types';
import type { Transport, TransportHandler, TransportOpener } from './types';

interface Note {
  /** who: is there a host? hi: a guest wants to come in, ho: the host opened a link, beat: still here, bye, no: refused, msg: packet */
  k: 'who' | 'me' | 'hi' | 'ho' | 'beat' | 'bye' | 'no' | 'msg';
  from: string;
  /** '' = everybody */
  to: string;
  data?: unknown;
}

const KINDS: readonly string[] = ['who', 'me', 'hi', 'ho', 'beat', 'bye', 'no', 'msg'];
const BEAT = 1000, LOST = 6000, CALL = 300, HOST_WAIT = 250, JOIN_WAIT = 2500;

const randomId = () => Math.floor(Math.random() * 2 ** 48).toString(36);

class LocalTransport implements Transport {
  readonly kind = 'local' as const;
  readonly rate = 30 as const;
  readonly limit = 1150;
  handler: TransportHandler = NO_HANDLER;
  /** peer -> last sign of life */
  private readonly links = new Map<string, number>();
  private readonly dropped = new Set<string>();
  private readonly id = randomId();
  private readonly stop: () => void;
  private lastBeat = -Infinity;
  private closed = false;
  /** guest: the host found with this code */
  private hostId = '';
  /** during the opening */
  onAnswer: (() => void) | null = null;

  constructor(private readonly channel: BroadcastChannel, private readonly env: Env, private readonly host: boolean) {
    channel.onmessage = (e: MessageEvent<Note>) => this.read(e.data);
    this.stop = env.every(() => this.tick());
  }

  peers(): readonly string[] { return [...this.links.keys()]; }

  send(to: string | null, data: Uint8Array): void {
    if (to === null ? this.links.size : this.links.has(to)) this.post('msg', to ?? '', data);
  }

  drop(peer: string): void {
    this.dropped.add(peer);
    this.post('no', peer);
    if (this.links.delete(peer)) this.handler.down(peer);
  }

  close(): void {
    if (this.closed) return;
    this.post('bye', '');
    this.closed = true;
    this.stop();
    this.channel.close();
  }

  post(k: Note['k'], to: string, data?: Uint8Array): void {
    if (this.closed) return;
    this.channel.postMessage({ k, from: this.id, to, data } satisfies Note);
  }

  private read(n: Note): void {
    if (this.closed || typeof n !== 'object' || n === null || !KINDS.includes(n.k) || typeof n.from !== 'string' || typeof n.to !== 'string') return;
    if (n.to !== '' && n.to !== this.id) return;
    const known = this.links.has(n.from);
    if (known) this.links.set(n.from, this.env.now());
    if (this.host) {
      if (n.k === 'who') this.post('me', n.from);
      else if (n.k === 'hi' && !this.dropped.has(n.from)) {
        this.post('ho', n.from);
        // a guest who knocks again has lost his link: he starts from zero
        if (known) this.lose(n.from);
        this.links.set(n.from, this.env.now());
        this.handler.up(n.from);
      } else if (n.k === 'beat' && !known && n.to === this.id && !this.dropped.has(n.from)) this.post('bye', n.from); // link that I believed lost
    } else {
      if (n.k === 'ho' && !known && (!this.hostId || this.hostId === n.from)) {
        this.hostId = n.from;
        this.links.set(n.from, this.env.now());
        this.onAnswer?.();
        this.handler.up(n.from);
      } else if (n.k === 'no' && known) {
        this.close();
        this.handler.failed(new NetError('refused'));
        return;
      }
    }
    if (n.k === 'me') this.onAnswer?.();
    if (!known) return;
    if (n.k === 'bye') this.lose(n.from);
    else if (n.k === 'msg') {
      const data = asBytes(n.data);
      if (data) this.handler.message(n.from, data);
    }
  }

  private lose(peer: string): void { if (this.links.delete(peer)) this.handler.down(peer); }

  private tick(): void {
    const now = this.env.now();
    if (now - this.lastBeat < (this.host || this.links.size ? BEAT : CALL)) return;
    this.lastBeat = now;
    for (const [peer, seen] of [...this.links]) if (now - seen > LOST) this.lose(peer);
    if (this.host) this.post('beat', '');
    else if (this.links.size) this.post('beat', this.hostId);
    else this.post('hi', this.hostId);
  }
}

/** calls back after `ms` of the clock of `env` */
export function after(env: Env, ms: number, cb: () => void): () => void {
  const end = env.now() + ms;
  const stop = env.every(() => {
    if (env.now() < end) return;
    stop();
    cb();
  });
  return stop;
}

export function localOpener(env: Env, open: (name: string) => BroadcastChannel = (name) => new BroadcastChannel(name)): TransportOpener {
  const start = (code: string, host: boolean) => new LocalTransport(open(PREFIX + code.toLowerCase()), env, host);
  return {
    host: (code) => new Promise((resolve, reject) => {
      const t = start(code, true);
      const stop = after(env, HOST_WAIT, () => { t.onAnswer = null; resolve(t); });
      t.onAnswer = () => { stop(); t.close(); reject(new CodeTaken()); };
      t.post('who', '');
    }),
    join: (code) => new Promise((resolve, reject) => {
      const t = start(code, false);
      const stop = after(env, JOIN_WAIT, () => { t.close(); reject(new NetError('unknownCode')); });
      t.onAnswer = () => { stop(); t.onAnswer = null; resolve(t); };
    }),
  };
}
