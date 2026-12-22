/**
 * Which message is on the screen: one at a time, the most important first. A message that waited too long is forgotten, so that the
 * screen never tells the past. Pure, see tests/hud/banners.test.ts.
 */
import type { Side } from '../../shared/types';
import type { SanctionType } from './texts';

export type BannerKind = 'goal' | 'save' | SanctionType | 'seven' | 'call' | 'sub' | 'period';

export interface Banner {
  key: number;
  kind: BannerKind;
  side: Side | -1;
  /** person of the message: his number is shown on the colours of his shirt */
  num?: number;
  keeper?: boolean;
  /** small line above: « But », « Arrêt » */
  label: string;
  title: string;
  detail: string;
  /** big number in the goal area at the end of the bar */
  figure?: string;
  unit?: string;
  priority: number;
  /** seconds on the screen, and the least before a more important message takes the place */
  time: number;
  least: number;
}

/** seconds after which a waiting message is not news any more */
const PATIENCE = 3.4;

export class BannerQueue {
  current: Banner | null = null;
  private t = 0;
  private waiting: { banner: Banner; age: number }[] = [];
  private next = 1;

  push(b: Omit<Banner, 'key'>): void {
    const banner: Banner = { key: this.next++, ...b };
    const c = this.current;
    if (!c || (banner.priority >= c.priority && this.t >= c.least)) { this.show(banner); return; }
    this.waiting.push({ banner, age: 0 });
    this.waiting.sort((x, y) => y.banner.priority - x.banner.priority);
  }

  private show(b: Banner): void {
    this.current = b;
    this.t = 0;
  }

  update(dt: number): Banner | null {
    this.t += dt;
    for (const w of this.waiting) w.age += dt;
    this.waiting = this.waiting.filter((w) => w.age < PATIENCE);
    const c = this.current, first = this.waiting[0];
    const over = !c || this.t >= c.time;
    if (first && (over || (c && first.banner.priority >= c.priority && this.t >= c.least))) {
      this.waiting.shift();
      this.show(first.banner);
    } else if (over && c) this.current = null;
    return this.current;
  }

  /** forgets what is less important than `priority`: a goal erases the small news before it */
  drop(priority = Infinity): void {
    this.waiting = this.waiting.filter((w) => w.banner.priority >= priority);
    if (this.current && this.current.priority < priority) this.current = null;
  }
}
