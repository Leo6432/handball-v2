/** Two players on one keyboard, or one player with both halves. Knows nothing of the page: the manager forwards the events. */
import { ACTION_BTN, KEYBOARD, KEY_USES } from './bindings';
import type { Action, Dir, KeyCluster } from './bindings';
import { ButtonBuffer } from './edges';
import { KeyNames } from './keynames';
import type { Layout } from './keynames';
import { emptyReading } from './reading';
import type { Reading } from './reading';

/** longest delay between a false release of Shift and the key of the numeric pad that caused it */
const SHIFT_GAP = 25;

class KeyPlayer {
  readonly buttons = new ButtonBuffer();
  /** keys of direction held down, with the order in which they were pressed: the last one wins over the opposite one */
  readonly dirs = new Map<string, { dir: Dir; order: number }>();
  /** directions pressed since the last image, even if they are already released */
  readonly tapped = new Set<Dir>();
  cluster: KeyCluster['id'];
  arrows: boolean;
  constructor(readonly index: 0 | 1) {
    this.cluster = KEYBOARD[index].clusters[0].id;
    this.arrows = index === 1;
  }

  axis(minus: Dir, plus: Dir): number {
    let a = 0, b = 0;
    for (const k of this.dirs.values()) {
      if (k.dir === minus) a = Math.max(a, k.order);
      if (k.dir === plus) b = Math.max(b, k.order);
    }
    if (a || b) return b > a ? 1 : -1;
    return this.tapped.has(plus) ? 1 : this.tapped.has(minus) ? -1 : 0;
  }
}

export class Keyboard {
  readonly names: KeyNames;
  /** the player who receives all the keys when only one person uses the keyboard */
  solo: 0 | 1 | null = 0;
  private readonly players = [new KeyPlayer(0), new KeyPlayer(1)] as const;
  private order = 0;
  /** Shift was released a moment ago, perhaps by Windows and not by the player (see key()) */
  private shiftUp: { code: string; at: number } | null = null;

  constructor(layout: Layout) { this.names = new KeyNames(layout); }

  /** true when the key means something in a match */
  uses(code: string): boolean { return KEY_USES.has(code); }

  /**
   * `navigates`: the key of the numeric pad arrives as an arrow (Num Lock on + Shift). Windows then hides Shift while this key is down: it sends a
   * false release just before and a false press just after. Without care the sprint of player 1 would stop at each pass of player 2.
   */
  key(code: string, down: boolean, repeat: boolean, now: number, navigates = false): void {
    const use = KEY_USES.get(code);
    if (!use) return;
    if (this.shiftUp) {
      if (down && (navigates || code === this.shiftUp.code) && now - this.shiftUp.at <= SHIFT_GAP) this.shiftUp = null;
      else this.flushShift(now);
    }
    if (!down && (code === 'ShiftLeft' || code === 'ShiftRight')) {
      this.shiftUp = { code, at: now };
      return;
    }
    const p = this.players[this.solo ?? use.player];
    if ('dir' in use) {
      if (down) {
        if (!p.dirs.has(code)) {
          p.dirs.set(code, { dir: use.dir, order: ++this.order });
          p.tapped.add(use.dir);
        }
        p.arrows = use.player === 1;
      } else p.dirs.delete(code);
      return;
    }
    if (down && repeat) return;
    p.buttons.set(ACTION_BTN[use.action], code, down);
    if (down && use.clusters.length === 1) p.cluster = use.clusters[0];
  }

  private flushShift(now: number): void {
    const s = this.shiftUp;
    if (!s || now - s.at <= SHIFT_GAP) return;
    this.shiftUp = null;
    const use = KEY_USES.get(s.code);
    if (use && 'action' in use) this.players[this.solo ?? use.player].buttons.set(ACTION_BTN[use.action], s.code, false);
  }

  read(player: 0 | 1, now: number): Reading {
    this.flushShift(now);
    const p = this.players[player];
    const r = emptyReading();
    const x = p.axis('left', 'right'), y = p.axis('down', 'up');
    p.tapped.clear();
    const l = Math.hypot(x, y) || 1;
    r.x = x / l;
    r.y = y / l;
    r.btn = p.buttons.read(now);
    return r;
  }

  /** the mouse shoots and passes for the person who is alone on the keyboard */
  mouseButton(action: Action, down: boolean): void {
    if (this.solo !== null) this.players[this.solo].buttons.set(ACTION_BTN[action], 'mouse', down);
  }

  label(player: 0 | 1, action: Action | 'move'): string {
    const p = this.players[player];
    if (action === 'move') {
      if (p.arrows) return 'Flèches';
      const m = KEYBOARD[0].move;
      return [m.up, m.left, m.down, m.right].map((c) => this.names.name(c)).join('');
    }
    // the cluster in use may belong to the other half of the keyboard when one person has both
    const all = [...KEYBOARD[player].clusters, ...KEYBOARD[player === 0 ? 1 : 0].clusters];
    const cluster = all.find((c) => c.id === p.cluster) ?? all[0];
    const code = cluster.keys[action]?.[0] ?? all[0].keys[action]?.[0];
    return code ? this.names.name(code) : '';
  }

  /** the buttons still held must be pressed again; the directions stay: the player already runs when the game comes back */
  forgetButtons(): void {
    for (const p of this.players) { p.buttons.clear(); p.tapped.clear(); }
    this.shiftUp = null;
  }

  /** the window lost the focus: no release will come */
  clear(): void {
    this.forgetButtons();
    for (const p of this.players) p.dirs.clear();
  }
}
