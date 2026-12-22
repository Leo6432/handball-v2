/**
 * Places of the touch controls, in CSS pixels. Pure functions: the drawing and the detection of the fingers use the same numbers.
 *
 * The right thumb turns around the bottom right corner like an attack around the goal: the shot in the goal area, the four other
 * buttons on the 9 m line.
 */
export type TouchButton = 'shoot' | 'pass' | 'feint' | 'special' | 'sprint';
export const TOUCH_BUTTONS: readonly TouchButton[] = ['shoot', 'pass', 'sprint', 'special', 'feint'];

export interface Insets { top: number; right: number; bottom: number; left: number; }
export interface Circle { x: number; y: number; r: number; }

export interface TouchLayout {
  width: number;
  height: number;
  portrait: boolean;
  /** scale of everything: 1 on a usual phone */
  k: number;
  /** centre of the arcs of the right thumb */
  corner: { x: number; y: number };
  /** radius of the solid arc (6 m) and of the dashed one (9 m) */
  inner: number;
  outer: number;
  buttons: Record<TouchButton, Circle>;
  /** where the stick waits for the thumb */
  home: { x: number; y: number };
  /** full speed at this distance of the thumb; the dashed ring where the sprint begins; longest distance before the base follows */
  reach: number;
  sprintAt: number;
  leash: number;
  /** fingers in the left part (x below) and under this height move the stick */
  stickRight: number;
  stickTop: number;
}

const DEG = Math.PI / 180;
/** angle of each button on the 9 m line, from the horizontal */
const ANGLES: Record<Exclude<TouchButton, 'shoot'>, number> = { pass: 10.5, sprint: 33.5, special: 56.5, feint: 79.5 };

export function layoutTouch(width: number, height: number, safe: Insets = { top: 0, right: 0, bottom: 0, left: 0 }): TouchLayout {
  const portrait = height > width;
  const short = Math.min(width, height);
  const k = Math.max(0.84, Math.min(1.3, short / 390));
  // on a tablet the thumbs are at the sides, not in the corners
  const lift = Math.max(0, height - 620) * (portrait ? 0.05 : 0.12);
  const corner = { x: width - Math.max(6, safe.right * 0.8), y: height - Math.max(6, safe.bottom * 0.75) - lift };
  const small = 31 * k;
  const outer = Math.min(200 * k, width * 0.62 - small);
  const shot = 46 * k;
  const buttons = {} as Record<TouchButton, Circle>;
  const at = shot + 14 * k;
  buttons.shoot = { x: corner.x - at, y: corner.y - at, r: shot };
  for (const b of ['pass', 'sprint', 'special', 'feint'] as const) {
    const a = ANGLES[b] * DEG;
    // the pass is the button used most: a little bigger than the others
    const r = b === 'pass' ? 34 * k : small;
    buttons[b] = { x: corner.x - Math.cos(a) * outer, y: corner.y - Math.sin(a) * outer, r };
  }
  const reach = 50 * k;
  return {
    width, height, portrait, k, corner, inner: outer * 0.75, outer, buttons,
    // held upright the pass button is close to the ring: the stick goes a little further to the side
    home: { x: Math.max(12, safe.left) + (portrait ? 76 : 84) * k, y: height - Math.max(10, safe.bottom) - 84 * k - lift },
    reach, sprintAt: reach * 1.5, leash: reach * 1.95,
    stickRight: width * 0.5, stickTop: Math.max(56, height * 0.2),
  };
}

/** button under a finger: thumbs are wide and nobody looks at them, the closest button wins within a generous margin */
export function hitButton(l: TouchLayout, x: number, y: number, margin = 26): TouchButton | null {
  let best: TouchButton | null = null;
  let bestGap = margin * l.k;
  for (const b of TOUCH_BUTTONS) {
    const c = l.buttons[b];
    const gap = Math.hypot(x - c.x, y - c.y) - c.r;
    if (gap < bestGap) { bestGap = gap; best = b; }
  }
  return best;
}

export interface StickState { baseX: number; baseY: number; x: number; y: number; sprint: boolean; }

/** movement of the thumb: value of the stick (y to the top), sprint beyond the dashed ring, base pulled along when the thumb goes far */
export function dragStick(l: TouchLayout, s: StickState, fingerX: number, fingerY: number): StickState {
  let dx = fingerX - s.baseX, dy = fingerY - s.baseY;
  let d = Math.hypot(dx, dy);
  let { baseX, baseY } = s;
  if (d > l.leash) {
    const k = (d - l.leash) / d;
    baseX += dx * k; baseY += dy * k;
    dx = fingerX - baseX; dy = fingerY - baseY;
    d = l.leash;
  }
  const rest = l.reach * 0.16;
  const push = d <= rest ? 0 : Math.min(1, (d - rest) / (l.reach - rest));
  const u = d > 0 ? push / d : 0;
  // the sprint stops a little under the ring where it began: a thumb is never perfectly still
  const sprint = d > (s.sprint ? l.sprintAt * 0.88 : l.sprintAt);
  return { baseX, baseY, x: dx * u, y: -dy * u, sprint };
}

/** swipe on the shoot button: null under a small movement, otherwise the point of the goal seen by the shooter */
export function swipeAim(l: TouchLayout, dx: number, dy: number, started: boolean): { x: number; y: number } | null {
  if (!started && Math.hypot(dx, dy) < 11 * l.k) return null;
  const c = (v: number) => Math.max(-1, Math.min(1, v));
  return { x: c(dx / (46 * l.k)), y: c(-dy / (38 * l.k)) };
}
