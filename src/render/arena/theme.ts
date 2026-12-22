/**
 * Colours and words of an evening: floor, goals, seats, boards. Each competition has its own dress; the neutral ones are chosen by
 * the match itself. Only generic words: name of the competition, of the city, of the teams. No logo, no brand.
 */
import { Rng } from '../../shared/rng';
import type { ArenaConfig } from '../types';

export interface Palette {
  court: string;
  area: string;
  /** zone around the court */
  runoff: string;
  line: string;
  /** disc of the throw-off */
  circle: string;
  /** lettering inside the court, and in the zone around it */
  ink: string;
  inkOut: string;
  /** the two colours of the posts */
  posts: [string, string];
  seats: [string, string];
  /** parapets and walls */
  wall: string;
  /** background and light of the LED boards */
  led: string;
  ledInk: string;
  ledAccent: string;
}

export interface Theme extends Palette {
  id: string;
  /** big word of the competition, of the place, and small words of the boards */
  title: string;
  place: string;
  words: string[];
}

const P = (
  court: string, area: string, runoff: string, circle: string, ink: string, inkOut: string, posts: [string, string], seats: [string, string], wall: string,
  led: string, ledInk: string, ledAccent: string,
): Palette => ({ court, area, runoff, line: '#ffffff', circle, ink, inkOut, posts, seats, wall, led, ledInk, ledAccent });

/** two or three dresses per competition: the one that leaves both shirts best visible is used */
const DRESS: Record<string, Palette[]> = {
  // azure in the night
  ehfcl: [
    P('#2c7cbf', '#15286b', '#0c1436', '#15286b', '#4a97d6', '#5fb2ee', ['#1f6fd0', '#f4f7fb'], ['#1a2c66', '#22387f'], '#0e1838', '#0a1550', '#ffffff', '#33b3ff'),
    P('#5a86a8', '#1b2a5c', '#0d1430', '#1b2a5c', '#7ba3c2', '#6aaee0', ['#1f6fd0', '#f4f7fb'], ['#1a2c66', '#22387f'], '#0e1838', '#0a1550', '#ffffff', '#33b3ff'),
  ],
  // blue floor, areas in the colour of the club (see dress())
  starligue: [
    P('#3a83bd', '#123a72', '#0f2544', '#123a72', '#5c9fd2', '#7fb6e2', ['#c7202c', '#f7f7f5'], ['#20406f', '#2a5390'], '#16263f', '#0b2a63', '#ffffff', '#ffb02e'),
    P('#c79a68', '#1d4f86', '#17365c', '#1d4f86', '#d9b388', '#8fb9df', ['#c7202c', '#f7f7f5'], ['#20406f', '#2a5390'], '#16263f', '#0b2a63', '#ffffff', '#ffb02e'),
  ],
  hbl: [
    P('#3f8f95', '#0f3d49', '#0b2229', '#0f3d49', '#61aab0', '#74c0c4', ['#d3262b', '#f7f7f5'], ['#23434b', '#2d555f'], '#13282d', '#08313a', '#ffffff', '#ff5a36'),
    P('#6f8f9d', '#7c1f2b', '#241318', '#7c1f2b', '#8facb8', '#d3646c', ['#d3262b', '#f7f7f5'], ['#3a2a30', '#4a343b'], '#201519', '#3a0c14', '#ffffff', '#ff5a36'),
  ],
  // world championship 2027 in Germany
  wc2027: [
    P('#3b93b3', '#c9482f', '#251a45', '#c9482f', '#5fb0cc', '#8f7fd6', ['#e0a526', '#1a1622'], ['#33245f', '#402f76'], '#1c1433', '#2a1560', '#ffffff', '#ffc43d'),
    P('#8a7fc0', '#2a1c5a', '#170f33', '#2a1c5a', '#a69cd6', '#ffc43d', ['#e0a526', '#1a1622'], ['#33245f', '#402f76'], '#1c1433', '#2a1560', '#ffffff', '#ffc43d'),
  ],
  '': [
    P('#3b80b6', '#d2703a', '#1c3b60', '#d2703a', '#5b9bcb', '#7fb0d8', ['#c7202c', '#f7f7f5'], ['#2a4468', '#34557f'], '#1b2b40', '#0d2c57', '#ffffff', '#ff9a3d'),
    P('#c89c6a', '#2b6a5c', '#1f4a41', '#2b6a5c', '#dbb68a', '#7fc0ad', ['#c7202c', '#f7f7f5'], ['#2b4a43', '#365d54'], '#1b2f2a', '#0c3b30', '#ffffff', '#ffc24a'),
    P('#5b9a6e', '#24496b', '#1c3550', '#24496b', '#7cb48c', '#86acd0', ['#1f56b0', '#f7f7f5'], ['#2c4662', '#38577a'], '#1b2a3b', '#10325c', '#ffffff', '#8fe06a'),
    P('#8895a3', '#8a2b34', '#2a2f38', '#8a2b34', '#a3aebb', '#b9c3ce', ['#c7202c', '#f7f7f5'], ['#3a4049', '#4a515c'], '#22262d', '#25303f', '#ffffff', '#ff5b4d'),
  ],
};

export type Rgb = [number, number, number];
export function hexRgb(hex: string): Rgb {
  const h = hex.replace('#', '');
  const f = h.length === 3 ? h.split('').map((c) => c + c).join('') : h.padEnd(6, '0');
  const n = parseInt(f.slice(0, 6), 16) || 0;
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
export const rgbHex = (c: Rgb) => `#${c.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('')}`;
export const mixHex = (a: string, b: string, t: number) => { const x = hexRgb(a), y = hexRgb(b); return rgbHex([0, 1, 2].map((i) => x[i] + (y[i] - x[i]) * t) as Rgb); };

const linear = (v: number) => (v <= 10.31 ? v / 3294.6 : ((v / 255 + 0.055) / 1.055) ** 2.4);
/** relative luminance 0..1 */
export const luminance = (hex: string) => { const [r, g, b] = hexRgb(hex).map(linear); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
/** contrast ratio between two colours, 1..21 */
export const contrast = (a: string, b: string) => { const x = luminance(a), y = luminance(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };

/** visible difference between two colours (distance in OKLab, about 0..1; 0.02 = just visible) */
export function colorDistance(a: string, b: string): number {
  const lab = (hex: string) => {
    const [r, g, u] = hexRgb(hex).map(linear);
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * u);
    const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * u);
    const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * u);
    return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
  };
  const p = lab(a), q = lab(b);
  return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
}

/** colour usable as the light of a board or on a dark hall: never darker than a given luminance */
export function brighten(hex: string, least: number): string {
  let c = hex;
  for (let i = 0; i < 12 && luminance(c) < least; i++) c = mixHex(c, '#ffffff', 0.12);
  return c;
}
/** colour that carries white letters */
export function darken(hex: string, most: number): string {
  let c = hex;
  for (let i = 0; i < 16 && luminance(c) > most; i++) c = mixHex(c, '#000000', 0.12);
  return c;
}

const TITLE: Record<string, string> = { starligue: 'STARLIGUE', hbl: 'BUNDESLIGA', ehfcl: 'LIGUE DES CHAMPIONS', wc2027: 'MONDIAL 2027' };

export const upper = (s: string) => s.toLocaleUpperCase('fr-FR');

/** main colour of a team for lights, scarves and boards: its shirt, or its second colour when the shirt is nearly white or black */
export function teamColor(colors: readonly string[], shirt: string): string {
  const usable = (c: string) => { const l = luminance(c); return l > 0.02 && l < 0.75; };
  return [shirt, ...colors].find(usable) ?? colors[0] ?? shirt;
}

function dress(cfg: ArenaConfig): Palette {
  const list = (DRESS[cfg.league] ?? DRESS['']).map((p) => ({ ...p }));
  const home = teamColor(cfg.home.colors, cfg.homeKit.shirt);
  if (cfg.league === 'starligue') {
    // the clubs paint the goal areas in their colour
    const area = darken(home, 0.09);
    for (const p of list) if (colorDistance(area, p.court) > 0.16) { p.area = area; p.circle = area; p.runoff = darken(mixHex(area, '#0d1a2c', 0.72), 0.03); p.seats = [darken(home, 0.05), darken(home, 0.08)]; }
  }
  const shirts = [cfg.homeKit.shirt, cfg.awayKit.shirt];
  const rng = new Rng(cfg.seed * 31 + 7);
  let best = list[0], score = -1;
  for (const p of list) {
    // the players run most of the time on the court colour, the defenders on the edge of the area
    const seen = Math.min(...shirts.map((s) => Math.min(colorDistance(s, p.court), colorDistance(s, p.area) * 1.35)));
    // beyond a clear difference, chance decides: not always the same floor
    const s = Math.min(seen, 0.2) + rng.next() * 0.04 - (list.indexOf(p) && cfg.league ? 0.05 : 0);
    if (s > score) { score = s; best = p; }
  }
  return best;
}

export function themeFor(cfg: ArenaConfig): Theme {
  const city = upper(cfg.home.city || cfg.home.arena?.city || cfg.home.short || cfg.home.name);
  const national = cfg.league === 'wc2027';
  const place = national ? 'ALLEMAGNE' : city;
  return {
    id: DRESS[cfg.league] ? cfg.league : '', ...dress(cfg), title: TITLE[cfg.league] ?? 'HANDBALL', place,
    words: ['FAIR-PLAY', 'SEPT MÈTRES', 'RESPECT', 'PASSION HANDBALL'],
  };
}
