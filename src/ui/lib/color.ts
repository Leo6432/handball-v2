/** Colour maths of the drawings. The clash of two shirts is decided in src/modes/kits.ts. */
import type { Kit } from '../../shared/types';

const INK = '#0a1315', LINE = '#fff8ec';
export type Rgb = [number, number, number];

export function parseHex(hex: string): Rgb {
  let h = hex.replace('#', '');
  if (h.length === 3) h = [...h].map((c) => c + c).join('');
  const n = parseInt(h.slice(0, 6), 16);
  return Number.isNaN(n) ? [128, 128, 128] : [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

const linear = (v: number) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };

export function luminance(hex: string): number {
  const [r, g, b] = parseHex(hex).map(linear);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio, 1..21 */
export function contrast(a: string, b: string): number {
  const x = luminance(a), y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/** ink or white, whichever reads best on this colour */
export const inkOn = (hex: string) => (luminance(hex) > 0.3 ? INK : LINE);

/** mixes a colour with another one, t = 0..1 */
export function mix(a: string, b: string, t: number): string {
  const x = parseHex(a), y = parseHex(b);
  return `#${x.map((v, i) => Math.round(v + (y[i] - v) * t).toString(16).padStart(2, '0')).join('')}`;
}

/**
 * A ground painted with the shirt of a team: values for the semantic tokens of theme.css, so that every component of the
 * kit can stand on it. The secondary text keeps a contrast of 4.5 at least when the colour allows it.
 */
export function teamGround(kit: Kit): Record<string, string> {
  const bg = kit.shirt;
  const fg = contrast(INK, bg) >= contrast(LINE, bg) ? INK : LINE;
  let soft = 0.24;
  while (soft > 0 && contrast(mix(fg, bg, soft), bg) < 4.6) soft -= 0.04;
  const second = mix(fg, bg, Math.max(0, soft));
  const light = luminance(bg) > 0.5;
  return {
    '--bg': bg, '--fg': fg, '--fg-2': second, '--fg-3': second,
    '--well': mix(bg, light ? INK : '#000000', light ? 0.1 : 0.22), '--raise': mix(bg, fg, 0.16), '--rule': mix(bg, fg, 0.34),
    '--pick': fg, '--pick-fg': fg === INK ? LINE : INK, '--good': fg, '--warn': fg, '--bad': fg,
  };
}
