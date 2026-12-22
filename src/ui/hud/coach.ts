/** Chooses the hints of each person of this device: his control, what he is doing, what he already knows. See tests/hud/coach.test.ts. */
import { situationOf } from '../../input/situation';
import type { Situation } from '../../input/situation';
import type { DeviceId, InputManager } from '../../shared/contracts';
import type { FrameState, PlayerInput } from '../../shared/types';
import { Pupil, familyOf } from './lessons';
import type { Hint, Lessons } from './lessons';
import type { HintLine, HudState } from './state';

/** the ball goes from hand to hand: a hint that appears for half a second only disturbs */
const STEADY = 0.35;
/** what is learnt is written at this pace */
const SAVE_EVERY = 5;

interface Person { index: number; controller: number; pupil: Pupil; shown: Situation; next: Situation; since: number; key: string; }

export class Coach {
  private readonly people: Person[];
  private wait = SAVE_EVERY;

  constructor(private readonly input: Pick<InputManager, 'label' | 'current' | 'last'>, private readonly devices: readonly DeviceId[], locals: readonly number[], private readonly lessons: Lessons, private readonly state: HudState) {
    this.people = locals.map((controller, index) => ({ index, controller, pupil: new Pupil(), shown: 'wait', next: 'wait', since: 0, key: '' }));
  }

  private device(i: number): DeviceId { return this.input.current?.(i) ?? this.devices[i] ?? 'keyboard1'; }

  /** `on` = false: hints switched off, but the person still learns */
  update(frame: FrameState, dt: number, on: boolean): void {
    // four people around a television: the lines would hide the picture
    const visible = on && this.people.length <= 2;
    let changed = false;
    for (const p of this.people) {
      const device = this.device(p.index), family = familyOf(device), now = situationOf(frame, p.controller);
      const input: Readonly<PlayerInput> | undefined = this.input.last?.(p.index);
      if (input) p.pupil.watch(input, now, dt, (l) => this.lessons.used(family, l));
      if (now !== p.next) { p.next = now; p.since = 0; } else p.since += dt;
      if (p.since >= STEADY || now === 'throw') p.shown = now;
      const loading = (frame.charge[p.controller] ?? 0) > 0;
      const key = visible ? `${device}|${loading ? 'load' : p.shown}|${this.lessons.version}` : '';
      if (key !== p.key) { p.key = key; changed = true; }
    }
    if (changed) this.state.hints.value = visible ? this.people.map((p) => this.line(p, frame)).filter((l) => l.hints.length) : [];
    if ((this.wait -= dt) <= 0) { this.wait = SAVE_EVERY; this.lessons.flush(); }
  }

  private line(p: Person, frame: FrameState): HintLine {
    const device = this.device(p.index), family = familyOf(device);
    const list = this.lessons.hints(family, p.shown, (frame.charge[p.controller] ?? 0) > 0, family === 'touch' ? 1 : this.people.length > 1 ? 3 : 4);
    return { controller: p.controller, hints: list.map((hint) => ({ hint, keys: this.keys(device, hint) })) };
  }

  /** on the screen the sentence says everything; on the keyboard the keys that run also aim, the mouse is a bonus */
  private keys(device: DeviceId, hint: Hint): string {
    if (device === 'touch') return '';
    return this.input.label(device, hint.control === 'aim' && !device.startsWith('pad') ? 'move' : hint.control);
  }
}
