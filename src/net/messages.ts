/**
 * Messages that are not pictures: lobby, start of a match, orders of the bench. JSON on the channel that loses nothing.
 * Whatever arrives was written by another device: `readGuestMessage` and `readHostMessage` only let through objects with
 * exactly the expected fields, types and sizes; everything else gives null.
 */
import type { Side } from '../shared/types';
import { NAME_LENGTH, isToken } from './codes';
import { TEXTS } from './errors';
import type { NetErrorCode } from './errors';
import { KIND, MAX_PEOPLE } from './protocol';
import type { WireSetup, WireTeam } from './setup';

/** bytes of the longest message (start of a match with both squads: about 700) */
export const MAX_JSON = 6000;

/** -1 = watches */
export type WireSide = -1 | 0 | 1;

export interface WireMember { i: string; n: string; s: WireSide; r: boolean; h: boolean; p: number; a: boolean; }
export interface WireState {
  phase: 'lobby' | 'match';
  members: WireMember[];
  setup: WireSetup;
  /** seconds before the start */
  count?: number;
}
export interface WirePerson { n: string; s: Side; a: 0 | 1 | 2; }

/** a match that begins, or that is already running for somebody who comes back */
export interface StartMessage {
  k: 'start';
  match: number;
  setup: WireSetup;
  /** the people who play, in the order of the controllers */
  people: WirePerson[];
  /** number of this guest among them, -1 = watches */
  you: number;
  /** number of this guest among the guests, for the echoes in the pictures */
  seat: number;
  /** number of the next event */
  event: number;
  /** pictures per second */
  rate: number;
  /** same teams and players on both devices, see configKey */
  key: string;
  /** the match has already ended: only for a page that is still drawing it */
  done: boolean;
}

export type HostMessage =
  | { k: 'welcome'; you: string; token: string; state: WireState }
  | { k: 'refuse'; why: NetErrorCode }
  | { k: 'state'; state: WireState }
  | StartMessage
  /** during a match, one entry per controller: here or not, ping; `wait` = people still loading */
  | { k: 'people'; here: boolean[]; ping: number[]; wait: number[] }
  /** the host stopped the match before its end */
  | { k: 'over'; match: number }
  | { k: 'bye' };

export type Order =
  | { o: 'skip' } | { o: 'timeout' } | { o: 'tactics'; t: Record<string, unknown> } | { o: 'sub'; out: string; in: string }
  /** toy cannon of this guest: taken out or put away, throw */
  | { o: 'cannon'; on: boolean } | { o: 'fire' };

export type GuestMessage =
  | { k: 'hello'; v: number; db: string; name: string; token: string; assist: 0 | 1 | 2 }
  | { k: 'side'; side: WireSide }
  | { k: 'ready'; on: boolean }
  | { k: 'team'; team: WireTeam }
  /** the 3D view of this match is ready on this device */
  | { k: 'loaded'; match: number }
  | { k: 'order'; match: number; order: Order }
  /** leaves the match, stays in the room */
  | { k: 'quit'; match: number }
  | { k: 'resume' }
  | { k: 'bye' };

const utf8 = new TextEncoder(), reader = new TextDecoder();

export function writeMessage(m: HostMessage | GuestMessage): Uint8Array {
  const text = utf8.encode(JSON.stringify(m)), out = new Uint8Array(text.length + 1);
  out[0] = KIND.json;
  out.set(text, 1);
  return out;
}

type Fields = Record<string, unknown>;
const isRecord = (v: unknown): v is Fields => typeof v === 'object' && v !== null && !Array.isArray(v);

function parse(data: Uint8Array): Fields | null {
  if (data[0] !== KIND.json || data.length > MAX_JSON) return null;
  try {
    const v: unknown = JSON.parse(reader.decode(data.subarray(1)));
    return isRecord(v) ? v : null;
  } catch {
    return null;
  }
}

const isWhole = (v: unknown, low: number, high: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= low && v <= high;
const isText = (v: unknown, most: number): v is string => typeof v === 'string' && v.length <= most;
const isSide = (v: unknown): v is WireSide => v === -1 || v === 0 || v === 1;
const isFlag = (v: unknown): v is boolean => typeof v === 'boolean';
const isAssist = (v: unknown): v is 0 | 1 | 2 => v === 0 || v === 1 || v === 2;
const isList = (v: unknown, most: number): v is unknown[] => Array.isArray(v) && v.length <= most;
const MATCHES = 1e9;

function readOrder(v: unknown): Order | null {
  if (!isRecord(v)) return null;
  if (v.o === 'skip' || v.o === 'timeout' || v.o === 'fire') return { o: v.o };
  if (v.o === 'cannon' && isFlag(v.on)) return { o: 'cannon', on: v.on };
  if (v.o === 'tactics' && isRecord(v.t)) return { o: 'tactics', t: v.t };
  if (v.o === 'sub' && isText(v.out, 60) && isText(v.in, 60)) return { o: 'sub', out: v.out, in: v.in };
  return null;
}

export function readGuestMessage(data: Uint8Array): GuestMessage | null {
  const m = parse(data);
  switch (m?.k) {
    case 'hello':
      return isWhole(m.v, 0, 1e6) && isText(m.db, 40) && isText(m.name, 200) && isAssist(m.assist)
        ? { k: 'hello', v: m.v, db: m.db, name: m.name, token: isToken(m.token) ? m.token : '', assist: m.assist } : null;
    case 'side': return isSide(m.side) ? { k: 'side', side: m.side } : null;
    case 'ready': return isFlag(m.on) ? { k: 'ready', on: m.on } : null;
    case 'team': return isRecord(m.team) && isText(m.team.i, 60) ? { k: 'team', team: m.team as unknown as WireTeam } : null;
    case 'loaded': case 'quit': return isWhole(m.match, 0, MATCHES) ? { k: m.k, match: m.match } : null;
    case 'order': {
      const order = readOrder(m.order);
      return order && isWhole(m.match, 0, MATCHES) ? { k: 'order', match: m.match, order } : null;
    }
    case 'resume': case 'bye': return { k: m.k };
    default: return null;
  }
}

function readState(v: unknown): WireState | null {
  if (!isRecord(v) || (v.phase !== 'lobby' && v.phase !== 'match') || !isRecord(v.setup) || !isList(v.members, 8)) return null;
  const members: WireMember[] = [];
  for (const m of v.members) {
    if (!isRecord(m) || !isText(m.i, 8) || !isText(m.n, NAME_LENGTH * 4) || !isSide(m.s) || !isFlag(m.r) || !isFlag(m.h) || !isWhole(m.p, 0, 1e5) || !isFlag(m.a)) return null;
    members.push({ i: m.i, n: m.n, s: m.s, r: m.r, h: m.h, p: m.p, a: m.a });
  }
  return { phase: v.phase, members, setup: v.setup as unknown as WireSetup, ...(isWhole(v.count, 0, 60) ? { count: v.count } : {}) };
}

export function readHostMessage(data: Uint8Array): HostMessage | null {
  const m = parse(data);
  switch (m?.k) {
    case 'welcome': {
      const state = readState(m.state);
      return state && isText(m.you, 8) && isToken(m.token) ? { k: 'welcome', you: m.you, token: m.token, state } : null;
    }
    case 'refuse': return typeof m.why === 'string' && Object.hasOwn(TEXTS, m.why) ? { k: 'refuse', why: m.why as NetErrorCode } : { k: 'refuse', why: 'refused' };
    case 'state': {
      const state = readState(m.state);
      return state ? { k: 'state', state } : null;
    }
    case 'start': {
      if (!isWhole(m.match, 0, MATCHES) || !isRecord(m.setup) || !isList(m.people, MAX_PEOPLE) || !isWhole(m.you, -1, m.people.length - 1)
        || !isWhole(m.seat, 1, 7) || !isWhole(m.event, 0, MATCHES) || !isWhole(m.rate, 5, 60) || !isText(m.key, 40) || !isFlag(m.done)) return null;
      const people: WirePerson[] = [];
      for (const p of m.people) {
        if (!isRecord(p) || !isText(p.n, NAME_LENGTH * 4) || (p.s !== 0 && p.s !== 1) || !isAssist(p.a)) return null;
        people.push({ n: p.n, s: p.s, a: p.a });
      }
      return { k: 'start', match: m.match, setup: m.setup as unknown as WireSetup, people, you: m.you, seat: m.seat, event: m.event, rate: m.rate, key: m.key, done: m.done };
    }
    case 'people': {
      const { here, ping, wait } = m;
      return isList(here, MAX_PEOPLE) && here.every(isFlag) && isList(ping, MAX_PEOPLE) && ping.every((p) => isWhole(p, 0, 1e5)) && isList(wait, MAX_PEOPLE) && wait.every((w) => isWhole(w, 0, MAX_PEOPLE))
        ? { k: 'people', here: here as boolean[], ping: ping as number[], wait: wait as number[] } : null;
    }
    case 'over': return isWhole(m.match, 0, MATCHES) ? { k: 'over', match: m.match } : null;
    case 'bye': return { k: 'bye' };
    default: return null;
  }
}
