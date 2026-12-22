/** Commands of the menus: a direction that stays pressed repeats itself, the same way for the keys and for the pads. */
export type MenuCommand = 'up' | 'down' | 'left' | 'right' | 'ok' | 'back' | 'pause' | 'tabLeft' | 'tabRight';

export const REPEAT_FIRST = 380;
export const REPEAT_NEXT = 105;

const REPEATS: ReadonlySet<MenuCommand> = new Set(['up', 'down', 'left', 'right']);

export class Repeater<D extends string> {
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly held = new Set<string>();
  constructor(private readonly emit: (cmd: MenuCommand, device: D) => void) {}

  /** `source` identifies the key or the button; a second call while it is held does nothing */
  press(source: string, cmd: MenuCommand, device: D): void {
    if (this.held.has(source)) return;
    this.held.add(source);
    this.emit(cmd, device);
    if (!REPEATS.has(cmd) || !this.held.has(source)) return;
    // only the last direction repeats
    for (const t of this.timers.values()) clearTimeout(t);
    this.timers.clear();
    const again = () => {
      this.emit(cmd, device);
      if (this.held.has(source)) this.timers.set(source, setTimeout(again, REPEAT_NEXT));
    };
    this.timers.set(source, setTimeout(again, REPEAT_FIRST));
  }

  release(source: string): void {
    this.held.delete(source);
    const t = this.timers.get(source);
    if (t !== undefined) { clearTimeout(t); this.timers.delete(source); }
  }

  /** stops the repetitions; what is still held must be released before it counts again */
  stop(): void {
    for (const t of this.timers.values()) clearTimeout(t);
    this.timers.clear();
  }

  clear(): void {
    this.stop();
    this.held.clear();
  }
}
