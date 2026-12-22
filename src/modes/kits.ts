/**
 * Kits of a match: two teams and two goalkeepers that nobody can mix up, even on a small phone.
 *
 * Colours are compared in OKLab (distance close to what the eye sees), after a thin veil of light: in a bright hall a
 * black shirt and a navy shirt look the same. Results are rounded, so every device takes the same decision (online play).
 */
import type { Kit, KitPattern, TeamData } from '../shared/types';

type Lab = readonly [number, number, number];

/** part of the shirt covered by the second colour */
const SECOND_COLOUR: Record<KitPattern, number> = {
  plain: 0, center: 0.25, sides: 0.2, sash: 0.2, hoops: 0.45, stripes: 0.45, halves: 0.5, gradient: 0.45, chevron: 0.2, shoulders: 0.2,
};

/** two kits closer than this may be mixed up (see kitDistance) */
export const KIT_CLASH = 0.15;
/** from here nobody hesitates, even on a small screen */
const COMFORT = 0.2;
/** same idea for people who confuse red and green: something else than the hue must differ */
const COMFORT_RED_GREEN = 0.1;
/** a goalkeeper must stand out from the shirts of both teams and from the other goalkeeper */
const KEEPER_CLASH = 0.18;

const round = (v: number) => Math.round(v * 1e4) / 1e4;
/** share of the light reflected by the darkest fabric */
const VEIL = 0.04;
const linear = (v: number) => {
  const c = v / 255;
  return VEIL + (1 - 2 * VEIL) * (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
};

const cache = new Map<string, Lab>();
/** '#rrggbb' or '#rgb' to OKLab; an unreadable colour counts as grey */
export function lab(hex: string): Lab {
  let v = cache.get(hex);
  if (v) return v;
  let h = hex.trim().replace('#', '');
  if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
  const n = /^[0-9a-f]{6}$/i.test(h) ? parseInt(h, 16) : 0x808080;
  const r = linear(n >> 16), g = linear((n >> 8) & 255), b = linear(n & 255);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  v = [
    round(0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s),
    round(1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s),
    round(0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s),
  ];
  cache.set(hex, v);
  return v;
}

const distance = (a: Lab, b: Lab) => round(Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]));

/** perceived distance of two colours: 0 = identical, 0.05 = hard to tell, 0.2 = clearly different, 0.65 = black and white */
export const colourDistance = (a: string, b: string) => distance(lab(a), lab(b));

/** colour of a shirt seen from far away: both colours of the pattern mixed */
function shirtLab(kit: Kit): Lab {
  const a = lab(kit.shirt), b = lab(kit.shirt2), t = SECOND_COLOUR[kit.pattern] ?? 0;
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

export const shirtDistance = (a: Kit, b: Kit) => distance(shirtLab(a), shirtLab(b));
/** shirt and shorts together: the shirt counts four times more */
export const kitDistance = (a: Kit, b: Kit) => round(0.8 * shirtDistance(a, b) + 0.2 * colourDistance(a.shorts, b.shorts));
export const kitsClash = (a: Kit, b: Kit) => kitDistance(a, b) < KIT_CLASH || shirtDistance(a, b) < KIT_CLASH;

/** shirts as seen with a red-green deficiency (one man in twelve): the red-green axis hardly counts */
const withoutRedGreen = (v: Lab): Lab => [v[0], v[1] * 0.35, v[2]];
const comfortable = (a: Kit, b: Kit) => kitDistance(a, b) >= COMFORT && shirtDistance(a, b) >= KIT_CLASH
  && distance(withoutRedGreen(shirtLab(a)), withoutRedGreen(shirtLab(b))) >= COMFORT_RED_GREEN;

/** black or white, whichever is easier to read on this colour */
export const inkOn = (hex: string) => (lab(hex)[0] > 0.68 ? '#14161a' : '#ffffff');

const plainKit = (shirt: string, shirt2: string, accent: string, shorts: string): Kit => ({
  shirt, shirt2, accent, shorts, socks: shirt, number: inkOn(shirt), pattern: 'plain',
});

/** last resort when all the kits of a team clash with the opponent: plain colours that no club claims, with the accent of the team */
const SPARE_SHIRTS: [string, string, string][] = [
  ['#f4f6f8', '#d9dee5', '#f4f6f8'], ['#15181e', '#2a2f38', '#15181e'], ['#f2c21a', '#d9a90a', '#1b1d22'],
  ['#7fc4ee', '#5aa9d8', '#17304a'], ['#ef7d1a', '#cf6207', '#1b1d22'],
];
/** plain shirts for goalkeepers, brightest first */
const KEEPER_SHIRTS: [string, string, string][] = [
  ['#c4ef2e', '#a3cc14', '#1c2410'], ['#ff7a1f', '#e05f05', '#26150a'], ['#ff4d9d', '#dd2f7f', '#2a0d1b'], ['#20c9c0', '#0fa59d', '#0b2a29'],
  ['#8a4be8', '#6c31c4', '#1b0f33'], ['#ffd51f', '#e0b700', '#2a2407'], ['#9aa3ad', '#7d868f', '#22262b'], ['#15181e', '#2a2f38', '#15181e'],
  ['#e0202f', '#b91422', '#2a0a0d'], ['#1fae55', '#128a3f', '#0a2414'], ['#2b6be4', '#1a50bb', '#0c1a38'], ['#f4f6f8', '#d9dee5', '#33383f'],
];

export type KitName = 'home' | 'away';
/** 'auto': home kit at home, away kit on the road */
export type KitWish = KitName | 'auto';

export interface MatchKits {
  /** kit and goalkeeper kit of each side */
  field: [Kit, Kit];
  keeper: [Kit, Kit];
  /** which kit of the team is worn; null = spare kit made for this match */
  names: [KitName | null, KitName | null];
}

/**
 * Chooses the four kits of a match. A kit asked for by a player is kept as long as the teams are not mixed up; otherwise the
 * visitors change first (rule of handball), then the home team, and the visitors get a spare kit when nothing else works.
 */
export function chooseKits(home: TeamData, away: TeamData, wishes: readonly [KitWish, KitWish] = ['auto', 'auto']): MatchKits {
  const h: KitName = wishes[0] === 'away' ? 'away' : 'home';
  const a: KitName = wishes[1] === 'home' ? 'home' : 'away';
  const swap = (k: KitName): KitName => (k === 'home' ? 'away' : 'home');
  const options: [KitName, KitName][] = [[h, a], [h, swap(a)], [swap(h), a], [swap(h), swap(a)]];
  const pair = (o: [KitName, KitName]): [Kit, Kit] => [home.kits[o[0]], away.kits[o[1]]];
  const asked = wishes[0] !== 'auto' || wishes[1] !== 'auto';

  let chosen = asked && !kitsClash(...pair(options[0])) ? options[0] : options.find((o) => comfortable(...pair(o)));
  if (!chosen) {
    const best = options.reduce((x, y) => (kitDistance(...pair(y)) > kitDistance(...pair(x)) ? y : x));
    if (!kitsClash(...pair(best))) chosen = best;
  }
  const names: [KitName | null, KitName | null] = chosen ? [...chosen] : [h, null];
  const field = pair(chosen ?? options[0]);
  if (!chosen) {
    const accent = away.colors[0] ?? '#c9a227';
    field[1] = farthest(SPARE_SHIRTS.map(([s, s2, shorts]) => plainKit(s, s2, accent, shorts)), (k) => kitDistance(k, field[0]));
  }

  const spare = KEEPER_SHIRTS.map(([s, s2, shorts]) => plainKit(s, s2, inkOn(s), shorts));
  const pick = (team: TeamData, own: [Kit, Kit], others: Kit[]) => {
    const list = [...own, ...spare];
    const score = (k: Kit) => Math.min(...others.map((o) => shirtDistance(k, o)));
    return list.find((k) => score(k) >= KEEPER_CLASH) ?? farthest(list, score);
  };
  const first = pick(home, names[0] === 'away' ? [home.kits.gkAway, home.kits.gk] : [home.kits.gk, home.kits.gkAway], field);
  const second = pick(away, names[1] === 'home' ? [away.kits.gk, away.kits.gkAway] : [away.kits.gkAway, away.kits.gk], [...field, first]);
  return { field, keeper: [first, second], names };
}

function farthest(list: Kit[], score: (k: Kit) => number): Kit {
  let best = list[0], top = -1;
  for (const k of list) {
    const s = score(k);
    if (s > top) { top = s; best = k; }
  }
  return best;
}
