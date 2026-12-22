/**
 * Inside a page published as a Claude artifact no connection to another site is allowed, but the page can join a room where
 * everybody sees a small JSON object of everybody else ("presence", 4 KB each). There are no messages: an object may change
 * several times before the others look at it, and only its latest state counts. So each device shows, all the time:
 *
 *   a  what it has received    { peer: [epoch, next packet expected] }
 *   q  its queues              { peer: [epoch, number of the first piece, id, id...] }   only what is not confirmed yet
 *   c  the pieces              { id: text }        a piece for several guests is written once
 *   u  the latest picture...   { slot: [n, text] } one place per kind of packet, replaced without waiting
 *
 * Whoever looks at any later state misses nothing of the queues, and always sees the newest picture. "epoch" changes when a
 * side has forgotten the link (somebody vanished for a while): the other side then knows that packets may be missing.
 */
import { NetError } from '../errors';
import type { Env } from '../env';
import { fromBase64, toBase64 } from '../bits';
import { CodeTaken, MAX_MESSAGE, NO_HANDLER, PREFIX } from './types';
import type { Transport, TransportHandler, TransportOpener } from './types';
import { after } from './local';

/** the room as this file needs it: what I show, what the others show */
export interface Board {
  /** replaces everything that this device shows */
  write(value: Record<string, unknown>): void;
  /** the others. The same `value` object comes back as long as nothing changed. */
  read(): readonly { peer: string; value: unknown }[];
  /** name of this device for the others; null while the room is not joined */
  self(): string | null;
  leave(): void;
  /** the room will never work again */
  onClosed: (() => void) | null;
}

const GAME = 'sm1';
/** 4096 bytes are allowed; everything written here is ASCII */
export const ROOM_LIMIT = 3900;
const PIECE = 900;
/** the room gathers changes about 30 times per second: writing more often would only be thrown away */
const WRITE_EVERY = 45, CONFIRM_WITHIN = 90;
const GONE = 4000, SLOT_LIFE = 1200, HOST_WAIT = 700, JOIN_WAIT = 8000;
const MAX_QUEUE = 90, MAX_LINKS = 12;

interface Piece { id: string; text: string; }
interface Link {
  seen: number;
  /** object read the last time */
  value: unknown;
  epoch: number;
  /** number of queue[0] */
  first: number;
  queue: Piece[];
  /** the other side: epoch 0 = nothing read yet */
  from: number;
  next: number;
  parts: string[];
  slots: Map<string, number>;
  /** guest: the host has seen me and answered */
  up: boolean;
}

const record = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const whole = (v: unknown): number => (typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : -1);
const newEpoch = () => 1 + Math.floor(Math.random() * 1e6);

export class RoomTransport implements Transport {
  readonly kind = 'room' as const;
  readonly rate = 20 as const;
  readonly limit = 880;
  handler: TransportHandler = NO_HANDLER;
  private readonly links = new Map<string, Link>();
  private readonly dropped = new Set<string>();
  private readonly leaving = new Map<string, number>();
  private readonly slots = new Map<string, { n: number; text: string; at: number }>();
  /** links that were given up although the object is still there: opened again when it changes */
  private readonly stale = new Map<string, unknown>();
  private hostPeer: string | null = null;
  private count = 0;
  private lastWrite = -Infinity;
  /** something new to show; `confirm` = only confirmations, which can wait a little */
  private dirty = true;
  private confirm = 0;
  private closed = false;
  private readonly stop: () => void;
  onFirst: (() => void) | null = null;

  constructor(private readonly board: Board, private readonly env: Env, private readonly host: boolean, private readonly opened: number) {
    board.onClosed = () => {
      if (this.closed) return;
      this.end();
      this.handler.failed(new NetError('roomClosed'));
    };
    this.stop = env.every(() => this.tick());
    this.tick();
  }

  peers(): readonly string[] { return [...this.links].filter(([, l]) => l.up).map(([p]) => p); }

  /** other hosts of this room, to refuse a code that is already used */
  hostsHere(): number { return this.board.read().filter((p) => record(p.value).g === GAME && record(p.value).r === 'h').length; }

  send(to: string | null, data: Uint8Array, reliable: boolean): void {
    if (this.closed || (to !== null ? !this.links.get(to)?.up : !this.links.size)) return;
    const text = toBase64(data);
    if (!reliable) {
      // one place per kind of packet: a ping does not replace a picture
      this.slots.set(to === null ? `${data[0]}` : `${data[0]}:${to}`, { n: ++this.count, text, at: this.env.now() });
    } else {
      const queues = to === null ? [...this.links.values()].filter((l) => l.up) : [this.links.get(to)!];
      for (let i = 0; i < text.length; i += PIECE) {
        const piece = { id: (++this.count).toString(36), text: (i + PIECE < text.length ? '+' : '.') + text.slice(i, i + PIECE) };
        for (const l of queues) l.queue.push(piece);
      }
    }
    this.dirty = true;
    this.flush();
  }

  drop(peer: string): void {
    // the reason of the refusal is still in the queue: the link closes when it was read
    if (this.links.has(peer)) this.leaving.set(peer, this.env.now() + 1500);
    this.dropped.add(peer);
  }

  close(): void {
    if (this.closed) return;
    this.lastWrite = -Infinity;
    this.dirty = true;
    this.flush();
    this.end();
  }

  private end(): void {
    this.closed = true;
    this.stop();
    // last words first
    setTimeout(() => this.board.leave(), 500);
  }

  private lose(peer: string): void {
    const l = this.links.get(peer);
    if (!l) return;
    this.links.delete(peer);
    this.leaving.delete(peer);
    this.dirty = true;
    if (l.up) this.handler.down(peer);
  }

  private tick(): void {
    if (this.closed) return;
    const now = this.env.now();
    this.look(now);
    if (this.closed) return;
    for (const [peer, l] of [...this.links]) {
      if (now - l.seen > GONE) this.lose(peer);
      else if (l.queue.length > MAX_QUEUE) { this.stale.set(peer, l.value); this.lose(peer); } // page asleep
      const end = this.leaving.get(peer);
      if (end !== undefined && (now > end || !l.queue.length)) this.lose(peer);
    }
    for (const [k, s] of [...this.slots]) if (now - s.at > SLOT_LIFE) { this.slots.delete(k); this.dirty = true; }
    this.flush();
  }

  /* ---- reading ---- */

  private look(now: number): void {
    const me = this.board.self();
    if (me === null) return;
    for (const { peer, value } of this.board.read()) {
      const v = record(value);
      if (v.g !== GAME || v.r !== (this.host ? 'g' : 'h')) continue;
      if (this.host ? v.h !== me : this.hostPeer !== null && this.hostPeer !== peer) continue;
      let l = this.links.get(peer);
      if (!l) {
        if ((this.dropped.has(peer) || this.links.size >= MAX_LINKS) || this.stale.get(peer) === value) continue;
        this.stale.delete(peer);
        l = { seen: now, value: null, epoch: newEpoch(), first: 0, queue: [], from: 0, next: 0, parts: [], slots: new Map(), up: false };
        this.links.set(peer, l);
        this.hostPeer = this.host ? null : peer;
        this.dirty = true;
        if (this.host) { l.up = true; this.handler.up(peer); }
      }
      l.seen = now;
      if (l.value === value) continue;
      l.value = value;
      this.read(peer, l, v, me);
      if (this.closed) return;
    }
  }

  private read(peer: string, l: Link, v: Record<string, unknown>, me: string): void {
    const ack = record(v.a)[me];
    if (Array.isArray(ack) && ack[0] === l.epoch) {
      const next = whole(ack[1]);
      while (l.queue.length && l.first < next) { l.queue.shift(); l.first++; this.dirty = true; }
    }

    const q = record(v.q)[me];
    if (Array.isArray(q) && whole(q[0]) > 0 && whole(q[1]) >= 0 && q.length < 40) {
      if (l.from !== q[0]) {
        // the other side opened the link again: what I had for him belongs to the past
        if (l.from !== 0) { l.first += l.queue.length; l.queue = []; if (l.up) this.handler.down(peer); l.up = false; }
        l.from = q[0] as number;
        l.next = q[1] as number;
        l.parts = [];
        this.confirmSoon();
      }
      if (!l.up) {
        l.up = true;
        this.onFirst?.();
        this.handler.up(peer);
        if (this.links.get(peer) !== l) return;
      }
      let first = q[1] as number;
      if (first > l.next) { l.next = first; l.parts = []; }
      const pieces = record(v.c);
      for (let i = 2; i < q.length; i++, first++) {
        if (first !== l.next) continue;
        const text = typeof q[i] === 'string' ? pieces[q[i] as string] : undefined;
        if (typeof text !== 'string' || text.length < 1 || text.length > PIECE + 1) break;
        l.next++;
        this.confirmSoon();
        l.parts.push(text.slice(1));
        if (text[0] === '+' && l.parts.length * PIECE < MAX_MESSAGE * 1.4) continue;
        const data = text[0] === '.' ? fromBase64(l.parts.join('')) : null;
        l.parts = [];
        if (data?.length) this.handler.message(peer, data);
        if (this.closed || this.links.get(peer) !== l) return;
      }
    }

    if (!l.up) return;
    const slots = record(v.u);
    for (const k of Object.keys(slots).slice(0, 12)) {
      const s = slots[k], colon = k.indexOf(':');
      if (!Array.isArray(s) || typeof s[1] !== 'string' || s[1].length > 2000 || (colon >= 0 && k.slice(colon + 1) !== me)) continue;
      const n = whole(s[0]);
      if (n <= (l.slots.get(k) ?? 0)) continue;
      l.slots.set(k, n);
      const data = fromBase64(s[1]);
      if (data?.length) this.handler.message(peer, data);
      if (this.closed || this.links.get(peer) !== l) return;
    }
  }

  private confirmSoon(): void { if (!this.confirm) this.confirm = this.env.now(); }

  /* ---- writing ---- */

  private flush(): void {
    const now = this.env.now();
    if (now - this.lastWrite < WRITE_EVERY || (!this.dirty && !(this.confirm && now - this.confirm >= CONFIRM_WITHIN))) return;
    if (this.board.self() === null) return;
    this.lastWrite = now;
    this.dirty = false;
    this.confirm = 0;
    this.board.write(this.compose());
  }

  private compose(): Record<string, unknown> {
    const a: Record<string, [number, number]> = {}, q: Record<string, (number | string)[]> = {}, c: Record<string, string> = {}, u: Record<string, [number, string]> = {};
    for (const [peer, l] of this.links) {
      if (l.from) a[peer] = [l.from, l.next];
      q[peer] = [l.epoch, l.first];
    }
    for (const [k, s] of this.slots) u[k] = [s.n, s.text];
    const value = { g: GAME, r: this.host ? 'h' : 'g', ...(this.host ? { t: this.opened } : { h: this.hostPeer ?? '' }), a, q, c, u };
    let size = JSON.stringify(value).length;
    // oldest pieces first, one more for each guest in turn, as long as there is room
    const lists = [...this.links];
    for (let i = 0, more = true; more && i < 24; i++) {
      more = false;
      for (const [peer, l] of lists) {
        const p = l.queue[i];
        if (!p || q[peer].length !== i + 2) continue;
        const cost = p.id.length + 3 + (c[p.id] === undefined ? p.id.length + p.text.length + 6 : 0);
        if (size + cost > ROOM_LIMIT) continue;
        size += cost;
        q[peer].push(p.id);
        c[p.id] = p.text;
        more = true;
      }
    }
    return value;
  }
}

export function roomOpener(env: Env, enter: (name: string) => Promise<Board>): TransportOpener {
  const open = async (code: string, host: boolean) => {
    let board: Board;
    try { board = await enter(PREFIX + code.toLowerCase()); } catch (e) { throw e instanceof NetError ? e : new NetError('roomClosed'); }
    return new RoomTransport(board, env, host, Date.now());
  };
  return {
    async host(code) {
      const t = await open(code, true);
      await new Promise<void>((resolve) => { after(env, HOST_WAIT, resolve); });
      if (t.hostsHere()) { t.close(); throw new CodeTaken(); }
      return t;
    },
    async join(code) {
      const t = await open(code, false);
      return new Promise((resolve, reject) => {
        const stop = after(env, JOIN_WAIT, () => { t.close(); reject(new NetError(t.hostsHere() ? 'noAnswer' : 'unknownCode')); });
        t.onFirst = () => { t.onFirst = null; stop(); resolve(t); };
      });
    },
  };
}

/* ------------------------------------------------------------------ */
/* The real room of an artifact page                                    */
/* ------------------------------------------------------------------ */

interface ClaudePeer { peer: string; sameTab?: boolean; presence?: unknown; }
interface ClaudeRoom {
  presence(patch: Record<string, unknown>): Promise<unknown>;
  peers(): readonly ClaudePeer[];
  onPeers(cb: (change: unknown) => void, onError?: (e: { code?: string }) => void): () => void;
  leave(): Promise<unknown>;
}
interface ClaudeRooms { join(name: string): Promise<ClaudeRoom>; }
interface ClaudePage { use(name: string): Promise<unknown>; }

/** the page runs inside a Claude artifact: there, WebRTC and other sites are not allowed */
export function artifactPage(): ClaudePage | null {
  const c = (globalThis as { claude?: Partial<ClaudePage> }).claude;
  return c && typeof c.use === 'function' ? (c as ClaudePage) : null;
}

/** null when this page has no room: capability not declared, viewer not admitted, older version... */
export async function claudeRooms(): Promise<ClaudeRooms | null> {
  try {
    const rooms = (await artifactPage()?.use('room')) as Partial<ClaudeRooms> | null | undefined;
    return rooms && typeof rooms.join === 'function' ? (rooms as ClaudeRooms) : null;
  } catch {
    return null;
  }
}

/** a room that ends with one of these codes can be joined again */
const PASSING = ['upstream_error', 'limit_reached'];
const codeOf = (e: unknown) => String((e as { code?: unknown } | null)?.code ?? 'upstream_error');

export function enterClaudeRoom(rooms: ClaudeRooms, env: Env): (name: string) => Promise<Board> {
  return async (name) => {
    let room: ClaudeRoom | null = null, last: Record<string, unknown> | null = null, left = false, tries = 0;
    const enter = async () => {
      const r = await rooms.join(name);
      if (left) { void r.leave().catch(() => undefined); return; }
      room = r;
      tries = 0;
      // the last state of the others is read with peers(): this listener only tells when the room ends
      r.onPeers(() => undefined, (e) => { if (room === r) { room = null; again(codeOf(e)); } });
      if (last) board.write(last);
    };
    const again = (code: string) => {
      if (left) return;
      if (!PASSING.includes(code) || tries >= 6) { board.onClosed?.(); return; }
      after(env, 500 * 2 ** tries++, () => { if (!left) enter().catch((e) => again(codeOf(e))); });
    };
    const board: Board = {
      write(value) {
        last = value;
        // a refused change (too many, connection lost) is not an error: the next one carries everything again
        room?.presence(value).catch(() => undefined);
      },
      read: () => (room ? room.peers().filter((p) => !p.sameTab).map((p) => ({ peer: p.peer, value: p.presence })) : []),
      self: () => room?.peers().find((p) => p.sameTab)?.peer ?? null,
      leave() { left = true; room?.leave().catch(() => undefined); room = null; },
      onClosed: null,
    };
    try { await enter(); } catch (e) { throw new NetError(codeOf(e) === 'not_permitted' || codeOf(e) === 'not_granted' ? 'notAllowed' : 'roomClosed'); }
    return board;
  };
}
