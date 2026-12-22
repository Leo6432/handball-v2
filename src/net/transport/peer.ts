/**
 * WebRTC, straight from browser to browser. PeerJS and its public broker only introduce the devices to each other: the
 * peer id of the host is made from the code of the room. Two channels: the reliable one of PeerJS, and a second one without
 * order nor repetition for the pictures and the inputs.
 */
import type { DataConnection, Peer, PeerOptions } from 'peerjs';
import { NetError } from '../errors';
import type { Env } from '../env';
import { CodeTaken, NO_HANDLER, PREFIX, asBytes } from './types';
import type { Transport, TransportHandler, TransportOpener } from './types';
import { after } from './local';

/** public servers that tell a device its address on the internet; the last one relays the traffic when nothing else works */
const ICE: RTCConfiguration = {
  iceServers: [
    { urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] },
    { urls: ['turn:eu-0.turn.peerjs.com:3478', 'turn:us-0.turn.peerjs.com:3478'], username: 'peerjs', credential: 'peerjsp' },
  ],
};

const OPEN_WAIT = 12000, LINK_WAIT = 14000, BEAT = 1000, SILENT = 5000, RETRY = 1500;
/** more than this waiting in the fast channel: the network is full, this picture would arrive too late */
const FULL = 24000;
const MAX_LINKS = 12;
/** first byte of the packets of the transport itself: 0 = still here */
const ALIVE = Uint8Array.of(0);
const HOST = 'host';

interface Link { conn: DataConnection; fast: RTCDataChannel | null; seen: number; open: boolean; born: number; }

const online = () => typeof navigator === 'undefined' || navigator.onLine !== false;

/** meaning of the errors of PeerJS */
function translate(type: string): NetError {
  if (type === 'browser-incompatible') return new NetError('unsupported');
  if (type === 'peer-unavailable') return new NetError('unknownCode');
  if (type === 'webrtc' || type === 'negotiation-failed') return new NetError('blocked');
  return new NetError(online() ? 'broker' : 'offline');
}

class PeerTransport implements Transport {
  readonly kind = 'peer' as const;
  readonly rate = 30 as const;
  readonly limit = 1150;
  handler: TransportHandler = NO_HANDLER;
  private readonly links = new Map<string, Link>();
  private readonly stop: () => void;
  private count = 0;
  private closed = false;
  private lastBeat = 0;
  private lastCall = 0;
  private brokerDown = 0;
  private brokerTries = 0;
  /** guest: first link not made yet */
  private first: { resolve(): void; reject(e: NetError): void } | null = null;

  constructor(private readonly peer: Peer, private readonly env: Env, private readonly hostId: string | null) {
    if (hostId === null) peer.on('connection', (conn) => this.welcome(conn));
    peer.on('open', () => { this.brokerDown = 0; this.brokerTries = 0; });
    peer.on('disconnected', () => { if (!this.closed) this.brokerDown = this.env.now(); });
    peer.on('error', (e) => this.trouble(e.type));
    this.stop = env.every(() => this.tick());
  }

  peers(): readonly string[] { return [...this.links].filter(([, l]) => l.open).map(([id]) => id); }

  send(to: string | null, data: Uint8Array, reliable: boolean): void {
    if (this.closed) return;
    if (to !== null) { const l = this.links.get(to); if (l) this.write(l, data, reliable); return; }
    for (const l of this.links.values()) this.write(l, data, reliable);
  }

  private write(l: Link, data: Uint8Array, reliable: boolean): void {
    if (!l.open) return;
    try {
      if (reliable) l.conn.send(data);
      else if (l.fast?.readyState === 'open') { if (l.fast.bufferedAmount < FULL) l.fast.send(data as Uint8Array<ArrayBuffer>); }
      else if ((l.conn.dataChannel?.bufferedAmount ?? FULL) < FULL) l.conn.send(data);
    } catch {
      // channel closed at this very moment: its own event follows
    }
  }

  drop(peer: string): void {
    const l = this.links.get(peer);
    if (l) this.lose(peer, l);
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.stop();
    // the last words (goodbye, result) are still on their way
    setTimeout(() => this.peer.destroy(), 400);
  }

  /** guest: opens the first link */
  start(): Promise<void> {
    return new Promise((resolve, reject) => {
      const cancel = after(this.env, LINK_WAIT, () => this.first?.reject(new NetError(online() ? 'blocked' : 'offline')));
      const end = () => { cancel(); this.first = null; };
      this.first = { resolve: () => { end(); resolve(); }, reject: (e) => { end(); reject(e); } };
      this.call();
    });
  }

  private welcome(conn: DataConnection): void {
    if (this.closed || this.links.size >= MAX_LINKS) { conn.close(); return; }
    this.wire(`g${++this.count}`, conn);
  }

  private call(): void {
    this.lastCall = this.env.now();
    if (this.peer.disconnected || this.hostId === null) return;
    const old = this.links.get(HOST);
    if (old) { this.links.delete(HOST); old.conn.close(); }
    const conn = this.peer.connect(this.hostId, { reliable: true, serialization: 'raw' });
    if (conn) this.wire(HOST, conn);
  }

  private wire(id: string, conn: DataConnection): void {
    const link: Link = { conn, fast: null, seen: this.env.now(), open: false, born: this.env.now() };
    this.links.set(id, link);
    const read = (raw: unknown) => {
      const data = asBytes(raw);
      if (!data || this.links.get(id) !== link || this.closed) return;
      link.seen = this.env.now();
      if (data[0] !== 0) this.handler.message(id, data);
    };
    try {
      // both sides open it with the same number, nothing has to be negotiated
      const fast = conn.peerConnection.createDataChannel('fast', { negotiated: true, id: 100, ordered: false, maxRetransmits: 0 });
      fast.binaryType = 'arraybuffer';
      fast.onmessage = (e: MessageEvent) => { if (link.open) read(e.data); };
      link.fast = fast;
    } catch {
      // the reliable channel then carries everything
    }
    conn.on('open', () => {
      if (this.links.get(id) !== link || this.closed) return;
      link.open = true;
      link.seen = this.env.now();
      this.first?.resolve();
      this.handler.up(id);
    });
    conn.on('data', read);
    conn.on('close', () => this.lose(id, link));
    conn.on('error', (e) => {
      if (this.first && this.links.get(id) === link) this.first.reject(translate(e.type));
      else this.lose(id, link);
    });
  }

  private lose(id: string, link: Link): void {
    if (this.links.get(id) !== link) return;
    this.links.delete(id);
    link.conn.close();
    if (link.open && !this.closed) this.handler.down(id);
  }

  private trouble(type: string): void {
    if (this.closed) return;
    if (this.first) this.first.reject(translate(type));
    // a guest who tries again: the host may need a moment to come back to the broker
    else if (type === 'peer-unavailable') { const l = this.links.get(HOST); if (l && !l.open) this.lose(HOST, l); }
  }

  private tick(): void {
    const now = this.env.now();
    if (this.brokerDown && now - this.brokerDown > Math.min(10000, 1000 * 2 ** this.brokerTries)) {
      this.brokerDown = now;
      this.brokerTries++;
      try { if (this.peer.disconnected && !this.peer.destroyed) this.peer.reconnect(); } catch { /* next time */ }
    }
    if (now - this.lastBeat < BEAT) return;
    this.lastBeat = now;
    for (const [id, l] of [...this.links]) {
      if (l.open) {
        if (now - l.seen > SILENT) this.lose(id, l);
        else this.write(l, ALIVE, true);
      } else if (now - l.born > LINK_WAIT && !this.first) this.lose(id, l);
    }
    if (this.hostId !== null && !this.first && !this.links.has(HOST) && now - this.lastCall > RETRY) this.call();
  }
}

export interface PeerSettings {
  /** other broker than the public one of PeerJS, for the tests */
  broker?: Pick<PeerOptions, 'host' | 'port' | 'path' | 'secure' | 'key'>;
  ice?: RTCConfiguration;
}

const randomPeerId = () => `${PREFIX}g-${Array.from(crypto.getRandomValues(new Uint8Array(9)), (b) => (b % 36).toString(36)).join('')}x`;

/** connects this device to the broker */
async function register(env: Env, id: string, settings: PeerSettings): Promise<Peer> {
  if (!online()) throw new NetError('offline');
  let PeerClass: typeof Peer;
  try { PeerClass = (await import('peerjs')).Peer; } catch { throw new NetError('broker'); }
  return new Promise((resolve, reject) => {
    const peer = new PeerClass(id, { debug: 0, config: settings.ice ?? ICE, ...settings.broker });
    const fail = (e: Error) => {
      stop();
      peer.off('open', ready); peer.off('error', refused);
      // an error of a peer that is thrown away must not reach the page
      peer.on('error', () => undefined);
      peer.destroy();
      reject(e);
    };
    const ready = () => { stop(); peer.off('error', refused); resolve(peer); };
    const refused = (e: { type: string }) => fail(e.type === 'unavailable-id' ? new CodeTaken() : translate(e.type));
    const stop = after(env, OPEN_WAIT, () => fail(new NetError(online() ? 'broker' : 'offline')));
    peer.on('open', ready);
    peer.on('error', refused);
  });
}

export const peerSupported = () => typeof RTCPeerConnection !== 'undefined' && 'createDataChannel' in RTCPeerConnection.prototype;

export function peerOpener(env: Env, settings: PeerSettings = {}): TransportOpener {
  return {
    async host(code) {
      if (!peerSupported()) throw new NetError('unsupported');
      return new PeerTransport(await register(env, PREFIX + code, settings), env, null);
    },
    async join(code) {
      if (!peerSupported()) throw new NetError('unsupported');
      const t = new PeerTransport(await register(env, randomPeerId(), settings), env, PREFIX + code);
      try { await t.start(); } catch (e) { t.close(); throw e; }
      return t;
    },
  };
}

