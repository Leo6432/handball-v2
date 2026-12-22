/**
 * One way to carry packets between the host and his guests. Three exist: WebRTC (peer), the room of a Claude artifact (room),
 * two tabs of the same browser (local). The host is linked to every guest, a guest only to the host.
 *
 * What every transport promises: packets come from the peer they say; reliable packets arrive once and in order as long as
 * the link stands; unreliable ones may be lost, late or doubled; a lost link is opened again without being asked, and a new
 * `up` then says that packets may be missing.
 */
import type { TransportKind } from '../../shared/contracts';
import type { NetError } from '../errors';

export interface TransportHandler {
  /** the link with this peer is open; again after a loss */
  up(peer: string): void;
  down(peer: string): void;
  message(peer: string, data: Uint8Array): void;
  /** nothing works any more, the transport is closed */
  failed(error: NetError): void;
}

export interface Transport {
  readonly kind: TransportKind;
  /** pictures of the match per second that this path can carry */
  readonly rate: 30 | 20;
  /** bytes of one unreliable packet at most */
  readonly limit: number;
  handler: TransportHandler;
  peers(): readonly string[];
  /** to one peer, or to all (null) */
  send(to: string | null, data: Uint8Array, reliable: boolean): void;
  /** closes the link with one peer, for good */
  drop(peer: string): void;
  close(): void;
}

export interface TransportOpener {
  /** throws CodeTaken when somebody already uses this code */
  host(code: string): Promise<Transport>;
  /** ends when the host has answered; throws a NetError otherwise */
  join(code: string): Promise<Transport>;
}

export class CodeTaken extends Error {}

/** prefix of the names used in shared places (broker, rooms, channels) */
export const PREFIX = 'sept-metres-';

export const NO_HANDLER: TransportHandler = { up() {}, down() {}, message() {}, failed() {} };

/** a packet bigger than this is never one of ours */
export const MAX_MESSAGE = 16384;

/** bytes of whatever a channel delivered; null for anything else than a packet */
export function asBytes(v: unknown): Uint8Array | null {
  const data = v instanceof Uint8Array ? v : v instanceof ArrayBuffer ? new Uint8Array(v) : null;
  return data && data.length > 0 && data.length <= MAX_MESSAGE ? data : null;
}
