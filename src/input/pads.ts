/** Gamepads: dead zones, buttons, vibration. */
import { ACTIONS_LIST, ACTION_BTN, PAD, PAD_BUTTONS, padBrand } from './bindings';
import type { PadBrand } from './bindings';
import { ButtonBuffer } from './edges';
import { emptyReading } from './reading';
import type { Reading } from './reading';

export const MAX_PADS = 4;
const LEFT_ZONE = [0.17, 0.93] as const;
const RIGHT_ZONE = [0.26, 0.9] as const;
/** a trigger is pressed from a third of its travel */
const TRIGGER = 0.34;
/** push of the right stick that makes a feint, and rest that allows the next one */
const FLICK = 0.78;
const FLICK_REST = 0.35;
const FLICK_TIME = 110;

/** round dead zone: nothing under `inner`, everything from `outer`, the direction is never changed. y is turned to the top */
export function stickValue(x: number, y: number, [inner, outer]: readonly [number, number]): { x: number; y: number } {
  const l = Math.hypot(x, y);
  if (!(l > inner)) return { x: 0, y: 0 };
  const k = Math.min(1, (l - inner) / (outer - inner)) / l;
  return { x: x * k, y: -y * k };
}

/** the part of the Gamepad interface that is used: easy to imitate in the tests */
export interface PadLike {
  readonly index: number;
  readonly id: string;
  readonly connected: boolean;
  readonly axes: readonly number[];
  readonly buttons: readonly { readonly pressed: boolean; readonly value: number }[];
}

const pressed = (pad: PadLike, i: number) => {
  const b = pad.buttons[i];
  return !!b && (b.pressed || b.value > TRIGGER);
};

export class PadReader {
  readonly buttons = new ButtonBuffer();
  brand: PadBrand = 'other';
  id = '';
  connected = false;
  private left = { x: 0, y: 0 };
  private right = { x: 0, y: 0 };
  private flickReady = true;
  private flick: { x: number; y: number; until: number; given: boolean } | null = null;
  /** buttons held when the match came back: ignored until they are released (the one that closed the panel must not make a pass) */
  private readonly masked = new Set<number>();

  sample(pad: PadLike, now: number): void {
    if (pad.id !== this.id) { this.id = pad.id; this.brand = padBrand(pad.id); }
    this.connected = pad.connected;
    this.left = stickValue(pad.axes[0] ?? 0, pad.axes[1] ?? 0, LEFT_ZONE);
    this.right = stickValue(pad.axes[2] ?? 0, pad.axes[3] ?? 0, RIGHT_ZONE);
    const push = Math.hypot(this.right.x, this.right.y);
    if (push < FLICK_REST) this.flickReady = true;
    else if (push > FLICK && this.flickReady) {
      this.flickReady = false;
      this.flick = { x: this.right.x / push, y: this.right.y / push, until: now + FLICK_TIME, given: false };
    }
    for (const i of this.masked) if (!pressed(pad, i)) this.masked.delete(i);
    for (const a of ACTIONS_LIST) {
      for (const i of PAD_BUTTONS[a]) this.buttons.set(ACTION_BTN[a], `b${i}`, pressed(pad, i) && !this.masked.has(i));
    }
  }

  read(now: number): Reading {
    const r = emptyReading();
    r.x = this.left.x;
    r.y = this.left.y;
    if (this.right.x || this.right.y) r.face = { ...this.right };
    if (this.flick) {
      if (now > this.flick.until && this.flick.given) this.flick = null;
      else { r.flick = { x: this.flick.x, y: this.flick.y }; this.flick.given = true; }
    }
    r.btn = this.buttons.read(now);
    return r;
  }

  forgetButtons(pad: PadLike | null): void {
    this.buttons.clear();
    this.flick = null;
    if (pad) pad.buttons.forEach((_, i) => { if (pressed(pad, i)) this.masked.add(i); });
  }

  unplugged(): void {
    this.connected = false;
    this.buttons.clear();
    this.left = { x: 0, y: 0 };
    this.right = { x: 0, y: 0 };
    this.flick = null;
    this.masked.clear();
  }
}

/** commands of a pad in the menus, true while the button or the stick is held */
export function padMenuState(pad: PadLike): Record<'up' | 'down' | 'left' | 'right' | 'ok' | 'back' | 'pause' | 'tabLeft' | 'tabRight', boolean> {
  const x = pad.axes[0] ?? 0, y = pad.axes[1] ?? 0;
  // one direction at a time: the stronger axis
  const h = Math.abs(x) > 0.55 && Math.abs(x) > Math.abs(y), v = Math.abs(y) > 0.55 && !h;
  return {
    up: pressed(pad, PAD.up) || (v && y < 0),
    down: pressed(pad, PAD.down) || (v && y > 0),
    left: pressed(pad, PAD.left) || (h && x < 0),
    right: pressed(pad, PAD.right) || (h && x > 0),
    ok: pressed(pad, PAD.south),
    back: pressed(pad, PAD.east),
    pause: pressed(pad, PAD.start),
    tabLeft: pressed(pad, PAD.l1) || pressed(pad, PAD.l2),
    tabRight: pressed(pad, PAD.r1) || pressed(pad, PAD.r2),
  };
}

type Actuator = {
  playEffect?(type: string, p: { duration: number; startDelay: number; strongMagnitude: number; weakMagnitude: number }): Promise<unknown>;
  pulse?(value: number, duration: number): Promise<unknown>;
};

export function rumblePad(pad: PadLike | null, strength: number, ms: number): void {
  const p = pad as (PadLike & { vibrationActuator?: Actuator | null; hapticActuators?: Actuator[] }) | null;
  const motor = p?.vibrationActuator ?? p?.hapticActuators?.[0];
  if (!motor) return;
  const s = Math.max(0, Math.min(1, strength));
  try {
    const done = motor.playEffect
      ? motor.playEffect('dual-rumble', { duration: ms, startDelay: 0, strongMagnitude: s, weakMagnitude: Math.min(1, s * 0.8 + 0.1) })
      : motor.pulse?.(s, ms);
    // a pad without motor refuses: nothing to do about it
    void done?.catch?.(() => undefined);
  } catch { /* same */ }
}
