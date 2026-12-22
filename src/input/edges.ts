/**
 * Memory of the buttons between two polls of the game.
 *
 * Keys, touches and pads change at any moment, the match reads them once per image. Every button keeps the list of its changes and
 * gives them out one after the other, each for at least one tick of the engine: a tap shorter than an image is still a press, and two
 * quick taps are still two presses.
 */
import { Btn } from '../shared/types';

const COUNT = 8;
/** one tick of the engine (16.7 ms) and a margin: on a 144 Hz screen several polls fall inside the same tick */
export const MIN_HOLD = 20;
/** two complete taps can wait; anything older is no longer what the player wants */
const MAX_WAITING = 4;

const indexOf = (btn: Btn) => 31 - Math.clz32(btn);

export class ButtonBuffer {
  /** what holds each button down: a button may have several keys */
  private readonly sources = Array.from({ length: COUNT }, () => new Set<string>());
  /** changes that the game has not seen yet */
  private readonly waiting = Array.from({ length: COUNT }, (): boolean[] => []);
  private readonly shown = new Array<boolean>(COUNT).fill(false);
  private readonly shownAt = new Array<number>(COUNT).fill(-Infinity);

  set(btn: Btn, source: string, down: boolean): void {
    const i = indexOf(btn);
    const held = this.sources[i];
    const before = held.size > 0;
    if (down) held.add(source); else held.delete(source);
    const after = held.size > 0;
    if (after === before) return;
    const list = this.waiting[i];
    list.push(after);
    if (list.length > MAX_WAITING) list.splice(0, 2);
  }

  /** a press and its release in one call, for gestures */
  tap(btn: Btn): void {
    this.set(btn, 'tap', true);
    this.set(btn, 'tap', false);
  }

  isDown(btn: Btn): boolean { return this.sources[indexOf(btn)].size > 0; }

  /** mask of the buttons for this image */
  read(now: number): number {
    let mask = 0;
    for (let i = 0; i < COUNT; i++) {
      const list = this.waiting[i];
      if (list.length && now - this.shownAt[i] >= MIN_HOLD) {
        this.shown[i] = list.shift()!;
        this.shownAt[i] = now;
      }
      if (this.shown[i]) mask |= 1 << i;
    }
    return mask;
  }

  /** forgets everything: what is still held must be released and pressed again */
  clear(): void {
    for (let i = 0; i < COUNT; i++) {
      this.sources[i].clear();
      this.waiting[i].length = 0;
      this.shown[i] = false;
      this.shownAt[i] = -Infinity;
    }
  }
}
