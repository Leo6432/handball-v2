/**
 * Hints of the controls: the few keys that are useful now, and only those that the player has not used enough yet. What is learnt is remembered on
 * the device, for each kind of control (keys, pad, screen). Pure except the storage, see tests/hud/lessons.test.ts.
 */
import { Btn } from '../../shared/types';
import type { PlayerInput } from '../../shared/types';
import type { DeviceId } from '../../shared/contracts';
import type { Situation } from '../../input/situation';
import { NB } from '../lib/format';
import { load, save } from '../lib/storage';

export type Lesson = 'pass' | 'shoot' | 'aim' | 'feint' | 'special' | 'sprint' | 'call' | 'switch' | 'tackle' | 'block' | 'steal' | 'throw' | 'tactic' | 'dive';
export type Family = 'keys' | 'pad' | 'touch';
export type Control = 'pass' | 'shoot' | 'feint' | 'special' | 'sprint' | 'tactic' | 'move' | 'aim';

export const familyOf = (d: DeviceId): Family => (d === 'touch' ? 'touch' : d.startsWith('pad') ? 'pad' : 'keys');

/** uses after which nobody needs to read the hint again */
const ENOUGH: Record<Lesson, number> = { pass: 6, shoot: 5, aim: 5, feint: 4, special: 3, sprint: 4, call: 3, switch: 6, tackle: 5, block: 4, steal: 3, throw: 2, tactic: 2, dive: 4 };

export interface Hint { lesson: Lesson; control: Control; text: string; }

const HINTS: Record<Lesson, Hint> = {
  pass: { lesson: 'pass', control: 'pass', text: 'Passe' },
  shoot: { lesson: 'shoot', control: 'shoot', text: 'Tir, maintenir pour armer' },
  aim: { lesson: 'aim', control: 'aim', text: 'Viser dans le petit but' },
  feint: { lesson: 'feint', control: 'feint', text: 'Feinte' },
  special: { lesson: 'special', control: 'special', text: `Avec Tir${NB}: lob ou roucoulette` },
  sprint: { lesson: 'sprint', control: 'sprint', text: 'Sprint' },
  call: { lesson: 'call', control: 'pass', text: 'Appeler le ballon' },
  switch: { lesson: 'switch', control: 'pass', text: 'Changer de joueur' },
  tackle: { lesson: 'tackle', control: 'shoot', text: 'Neutraliser' },
  block: { lesson: 'block', control: 'feint', text: 'Contrer le tir' },
  steal: { lesson: 'steal', control: 'special', text: 'Intercepter' },
  throw: { lesson: 'throw', control: 'shoot', text: 'Tirer, maintenir pour armer' },
  tactic: { lesson: 'tactic', control: 'tactic', text: 'Changer de tactique' },
  dive: { lesson: 'dive', control: 'shoot', text: 'Plonger vers le coin choisi avec les directions' },
};

/** in order of importance */
const PLANS: Record<Situation | 'loading', readonly Lesson[]> = {
  ball: ['pass', 'shoot', 'feint', 'sprint', 'special'],
  loading: ['aim', 'special'],
  support: ['call', 'sprint', 'tactic'],
  throw: ['aim', 'throw'],
  defence: ['tackle', 'switch', 'block', 'steal', 'sprint'],
  keeper: ['dive'],
  wait: [],
};
/** on the screen the buttons have their names: only the gestures need words */
const TOUCH_PLANS: Partial<Record<Situation | 'loading', readonly Lesson[]>> = { ball: ['aim', 'sprint'], loading: ['aim'], throw: ['aim'], support: ['sprint'], defence: ['sprint'], keeper: ['dive'] };
const TOUCH_TEXT: Partial<Record<Lesson, string>> = { aim: 'Glissez le pouce sur Tir pour viser', sprint: 'Poussez le pouce hors du cercle pour sprinter', dive: 'Glissez le pouce sur Neutraliser pour plonger' };

const KEY = 'hints';

export class Lessons {
  private counts: Record<string, number>;
  private dirty = false;
  /** changes when something is learnt or forgotten: the hints must be chosen again */
  version = 0;

  constructor(private readonly store: { load: typeof load; save: typeof save } = { load, save }) {
    const saved = store.load<unknown>(KEY, {});
    this.counts = {};
    if (saved && typeof saved === 'object') for (const [k, v] of Object.entries(saved)) if (typeof v === 'number' && v > 0) this.counts[k] = Math.min(99, v);
  }

  knows(family: Family, lesson: Lesson): boolean { return (this.counts[`${family}.${lesson}`] ?? 0) >= ENOUGH[lesson]; }

  used(family: Family, lesson: Lesson): void {
    const k = `${family}.${lesson}`;
    const n = this.counts[k] ?? 0;
    if (n >= ENOUGH[lesson]) return;
    this.counts[k] = n + 1;
    this.dirty = true;
    if (n + 1 === ENOUGH[lesson]) this.version++;
  }

  /** written from time to time, not at every press */
  flush(): void {
    if (this.dirty) { this.dirty = false; this.store.save(KEY, this.counts); }
  }

  forget(): void {
    this.counts = {};
    this.dirty = false;
    this.version++;
    this.store.save(KEY, null);
  }

  /** what to show now, `most` lines at most */
  hints(family: Family, situation: Situation, loading: boolean, most: number): Hint[] {
    const plan = loading && situation !== 'throw' ? 'loading' : situation;
    const list = (family === 'touch' ? TOUCH_PLANS[plan] : PLANS[plan]) ?? [];
    const out: Hint[] = [];
    for (const l of list) {
      if (out.length >= most) break;
      if (this.knows(family, l)) continue;
      out.push(family === 'touch' ? { ...HINTS[l], text: TOUCH_TEXT[l] ?? HINTS[l].text } : HINTS[l]);
    }
    return out;
  }
}

/** Watches the buttons of one person and tells what he has just used. */
export class Pupil {
  private before = 0;
  private aimed = false;
  private sprint = 0;
  private sprinted = false;

  watch(input: Readonly<PlayerInput>, situation: Situation, dt: number, used: (l: Lesson) => void): void {
    const down = input.btn & ~this.before, up = this.before & ~input.btn;
    this.before = input.btn;
    const attack = situation === 'ball' || situation === 'throw';
    if (attack && input.btn & Btn.Shoot && (input.aimSide !== 0 || input.aimHigh !== 0)) this.aimed = true;
    if (up & Btn.Shoot) {
      if (this.aimed) used('aim');
      this.aimed = false;
    }
    if (down & Btn.Tactic) used('tactic');
    if (input.btn & Btn.Sprint && Math.hypot(input.mx, input.mz) > 0.3) {
      this.sprint += dt;
      if (this.sprint > 0.6 && !this.sprinted) { this.sprinted = true; used('sprint'); }
    } else { this.sprint = 0; this.sprinted = false; }
    switch (situation) {
      case 'ball':
        if (down & Btn.Pass) used('pass');
        if (up & Btn.Shoot) used('shoot');
        if (down & Btn.Feint) used('feint');
        if (down & Btn.Special) used('special');
        break;
      case 'throw': if (up & Btn.Shoot) used('throw'); break;
      case 'support': if (down & Btn.Pass) used('call'); break;
      case 'defence':
        if (down & Btn.Pass) used('switch');
        if (down & Btn.Shoot) used('tackle');
        if (down & Btn.Feint) used('block');
        if (down & Btn.Special) used('steal');
        break;
      case 'keeper': if (down & Btn.Shoot) used('dive'); break;
      default:
    }
  }
}
