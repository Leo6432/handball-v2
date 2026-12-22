/** Choice of the next control in a direction, from the rectangles on screen. Pure function, see tests/ui/spatial.test.ts. */
export type Dir = 'up' | 'down' | 'left' | 'right';
export interface Box { left: number; top: number; right: number; bottom: number; }

/** distance between two intervals, 0 when they overlap */
const gap = (a0: number, a1: number, b0: number, b1: number) => Math.max(0, b0 - a1, a0 - b1);

/**
 * Index of the best candidate, -1 when nothing lies in this direction.
 * A control counts as "in the direction" when its centre is beyond the near half of the current one and when it
 * is not mostly beside it. Among them the closest wins; a sideways offset costs more than distance, so that a column stays a column.
 */
export function pickNext(from: Box, list: readonly Box[], dir: Dir): number {
  const horizontal = dir === 'left' || dir === 'right';
  const sign = dir === 'right' || dir === 'down' ? 1 : -1;
  const near = (b: Box) => (horizontal ? (sign > 0 ? b.left - from.right : from.left - b.right) : sign > 0 ? b.top - from.bottom : from.top - b.bottom);
  const cx = (b: Box) => (b.left + b.right) / 2;
  const cy = (b: Box) => (b.top + b.bottom) / 2;
  let best = -1;
  let bestScore = Infinity;
  for (let i = 0; i < list.length; i++) {
    const b = list[i];
    const ahead = sign * (horizontal ? cx(b) - cx(from) : cy(b) - cy(from));
    const distance = near(b);
    const size = horizontal ? Math.min(from.right - from.left, b.right - b.left) : Math.min(from.bottom - from.top, b.bottom - b.top);
    // overlapping rows are allowed as long as the control is really further in the direction
    if (ahead <= 1 || distance < -0.5 * size) continue;
    const aside = horizontal ? gap(from.top, from.bottom, b.top, b.bottom) : gap(from.left, from.right, b.left, b.right);
    const offset = Math.abs(horizontal ? cy(b) - cy(from) : cx(b) - cx(from));
    const score = Math.max(0, distance) + aside * 2.5 + (aside > 0 ? 40 : 0) + offset * 0.12;
    if (score < bestScore) { bestScore = score; best = i; }
  }
  return best;
}
