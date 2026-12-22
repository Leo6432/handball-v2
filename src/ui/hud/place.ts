/** Part of the picture that stays free for the messages, between the thumbs. Computed when the size of the screen changes, never while the match runs. */
import { layoutTouch, TOUCH_BUTTONS } from '../../input/touchlayout';
import type { Insets } from '../../input/touchlayout';

/** distances to the edges of the screen, in CSS pixels */
export interface LowZone { left: number; right: number; bottom: number; }

export function lowZone(width: number, height: number, safe: Insets, touch: boolean): LowZone {
  const edge = Math.max(10, Math.min(28, width * 0.014, height * 0.024));
  const sides = { left: Math.max(edge, safe.left), right: Math.max(edge, safe.right), bottom: Math.max(edge, safe.bottom) };
  if (!touch) return sides;
  const t = layoutTouch(width, height, safe), gap = 10;
  // the outer ring of the stick, where the sprint begins
  const ring = t.sprintAt;
  if (t.portrait) {
    // held upright, both thumbs need the whole width: the messages go above them
    const top = Math.min(t.home.y - ring, ...TOUCH_BUTTONS.map((b) => t.buttons[b].y - t.buttons[b].r));
    return { ...sides, bottom: Math.round(height - top + gap) };
  }
  const right = Math.min(...TOUCH_BUTTONS.map((b) => t.buttons[b].x - t.buttons[b].r));
  return { left: Math.round(t.home.x + ring + gap), right: Math.round(width - right + gap), bottom: sides.bottom };
}
