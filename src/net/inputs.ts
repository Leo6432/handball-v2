/**
 * Inputs of one guest, on the side of the host. The match uses exactly one sample per tick; the network delivers them in
 * bursts, late or not at all. A few samples wait here so that the stick stays smooth; the shorter the queue, the faster
 * the answer, so it is made longer only when it was empty, and shorter again when it never is.
 */
import { NO_INPUT } from '../shared/types';
import type { PlayerInput } from '../shared/types';

/** ticks during which the last sample is repeated when nothing arrives; then the hands leave the controls */
const REPEAT = 15;
/** more samples than this waiting: the network had stopped, the past is thrown away */
const MOST = 14, AFTER_STOP = 3;
/** ticks between two decisions about the length of the queue */
const WATCH = 45;
export class InputBuffer {
  /** number of the last sample used by the match */
  used = 0;
  private newest = 0;
  private readonly samples = new Map<number, PlayerInput>();
  private last: PlayerInput = NO_INPUT;
  private dry = 0;
  private lowest = Infinity;
  private watched = 0;
  private begun = false;
  /** ticks without any sample since the beginning, for the quality of the connection */
  missed = 0;

  /** samples received and not used yet */
  get waiting(): number { return this.newest - this.used; }

  /** `list[list.length - 1]` has the number `seq` */
  add(seq: number, list: readonly PlayerInput[]): void {
    if (!list.length || !Number.isInteger(seq) || seq < list.length || seq > 2 ** 40) return;
    if (!this.begun) { this.begun = true; this.used = this.newest = seq - Math.min(2, list.length); }
    for (let i = 0; i < list.length; i++) {
      const n = seq - list.length + 1 + i;
      if (n > this.used && !this.samples.has(n)) this.samples.set(n, list[i]);
    }
    this.newest = Math.max(this.newest, seq);
    if (this.waiting > MOST) this.jump(this.newest - AFTER_STOP);
  }

  /** the sample of this tick */
  take(): PlayerInput {
    const next = this.next();
    if (next === 0) {
      this.lowest = 0;
      if (++this.dry > 1) this.missed++;
      if (this.dry > REPEAT) this.last = NO_INPUT;
      return this.last;
    }
    this.dry = 0;
    this.use(next);
    this.lowest = Math.min(this.lowest, this.waiting);
    if (++this.watched >= WATCH && this.lowest >= 2) {
      // always two or more in advance: skips one, but never the beginning or the end of a pressed button
      const b = this.samples.get(this.used + 1);
      if (b && b.btn === this.last.btn) { this.use(this.used + 1); this.restart(); }
    } else if (this.watched >= WATCH * 2) this.restart();
    return this.last;
  }

  /** the person is not there any more: nothing pressed, nothing kept, and the next packet starts a new count */
  clear(): void {
    this.last = NO_INPUT;
    this.samples.clear();
    this.used = this.newest;
    this.begun = false;
    this.restart();
  }

  private restart(): void { this.watched = 0; this.lowest = Infinity; }

  private use(n: number): void {
    this.last = this.samples.get(n)!;
    this.samples.delete(n);
    this.used = n;
  }

  /** oldest sample not used yet, 0 = none; a hole (long loss) is stepped over */
  private next(): number {
    for (let n = this.used + 1; n <= this.newest; n++) if (this.samples.has(n)) return n;
    return 0;
  }

  private jump(to: number): void {
    for (const n of [...this.samples.keys()]) if (n <= to) this.samples.delete(n);
    this.used = Math.max(this.used, to);
    this.restart();
  }
}
