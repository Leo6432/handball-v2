/**
 * Map of the town: three quarters around a square, a court in the open air, a harbour. Only numbers here, shared by the walk
 * (session.ts), the 3D view (src/render/town) and the small map of the HUD. Metres, x to the east, z to the south.
 */
import { makeRng } from './chance';

export type Style = 'france' | 'germany' | 'denmark' | 'palace' | 'gym' | 'tower';
/** side of the street: s = the front looks at +z */
export type Face = 'n' | 's' | 'e' | 'w';
export interface Box { x0: number; z0: number; x1: number; z1: number; }
export interface House extends Box { h: number; style: Style; face: Face; seed: number; }
interface Row extends Box { style: Style; face: Face; h: number; }

export const HALF = 80;
export const COURT_AT = { x: 48, z: 0 } as const;
export const SQUARE = { r: 17, statue: 3.1 } as const;
export const PIER = { x: 4.4, z: 62 } as const;
export const QUAY = 46;

const ROWS: readonly Row[] = [
  // the French quarter, on both sides of the avenue; the south row is lower and lets the sun in
  { style: 'france', x0: -72, z0: -18, x1: -53, z1: -7, face: 's', h: 13.2 }, { style: 'france', x0: -46, z0: -18, x1: -20, z1: -7, face: 's', h: 13.2 },
  { style: 'france', x0: -72, z0: 7, x1: -53, z1: 18, face: 'n', h: 10.2 }, { style: 'france', x0: -46, z0: 7, x1: -20, z1: 18, face: 'n', h: 10.2 },
  { style: 'france', x0: -80, z0: -45, x1: -28, z1: -34, face: 's', h: 13.2 },
  { style: 'france', x0: -91, z0: -45, x1: -80, z1: -5, face: 'e', h: 13.2 }, { style: 'france', x0: -91, z0: 5, x1: -80, z1: 24, face: 'e', h: 13.2 },
  // the harbour
  { style: 'denmark', x0: -72, z0: 25, x1: -8, z1: 34, face: 's', h: 9 }, { style: 'denmark', x0: 8, z0: 25, x1: 72, z1: 34, face: 's', h: 9 },
  { style: 'denmark', x0: -91, z0: 24, x1: -80, z1: 60, face: 'e', h: 9 }, { style: 'denmark', x0: 80, z0: 24, x1: 91, z1: 60, face: 'w', h: 9 },
  // the German quarter, around the court
  { style: 'germany', x0: 24, z0: -34, x1: 80, z1: -17, face: 's', h: 8.6 }, { style: 'germany', x0: 24, z0: 17, x1: 72, z1: 25, face: 'n', h: 8.6 },
  { style: 'germany', x0: 80, z0: -34, x1: 91, z1: -14, face: 'w', h: 8.6 }, { style: 'germany', x0: 80, z0: 14, x1: 91, z1: 24, face: 'w', h: 8.6 },
];

/** the rows cut into houses of different widths and heights */
export const HOUSES: readonly House[] = (() => {
  const out: House[] = [];
  let seed = 1;
  for (const r of ROWS) {
    const rng = makeRng(seed * 77 + 5), along = r.face === 'n' || r.face === 's', from = along ? r.x0 : r.z0, to = along ? r.x1 : r.z1;
    const wide = r.style === 'france' ? 11 : r.style === 'germany' ? 8.6 : 6.8, n = Math.max(1, Math.round((to - from) / wide));
    const cuts = Array.from({ length: n + 1 }, (_, i) => from + ((to - from) * (i + (i && i < n ? (rng() - 0.5) * 0.36 : 0))) / n);
    for (let i = 0; i < n; i++) {
      const floors = r.style === 'france' ? 0 : (Math.floor(rng() * 3) - 1) * 2.8;
      out.push({ x0: along ? cuts[i] : r.x0, x1: along ? cuts[i + 1] : r.x1, z0: along ? r.z0 : cuts[i], z1: along ? r.z1 : cuts[i + 1], h: r.h + Math.max(-2.8, floors), style: r.style, face: r.face, seed: seed++ });
    }
  }
  out.push({ x0: -28, z0: -62, x1: 28, z1: -34, h: 13, style: 'palace', face: 's', seed: seed++ });
  out.push({ x0: 80, z0: -14, x1: 97, z1: 14, h: 8, style: 'gym', face: 'w', seed: seed++ });
  out.push({ x0: -90, z0: -5, x1: -80, z1: 5, h: 26, style: 'tower', face: 'e', seed: seed++ });
  return out;
})();

/* ---------------- places ---------------- */

export type PlaceId = 'palace' | 'gym' | 'seven' | 'shop' | 'cafe' | 'cups' | 'lockers' | 'targets' | 'race';
export interface Place { id: PlaceId; name: string; /** what happens there, for the prompt */ text: string; x: number; z: number; face: Face; /** no door: a mark on the ground */ open?: boolean; }

export const PLACES: readonly Place[] = [
  { id: 'palace', name: 'Palais des sports', text: 'Jouer un match', x: 0, z: -34, face: 's' },
  { id: 'gym', name: 'Gymnase', text: 'S’entraîner', x: 80, z: 0, face: 'w' },
  { id: 'seven', name: 'Salle des 7 mètres', text: 'Séance de 7 mètres', x: -30, z: 34, face: 's' },
  { id: 'shop', name: 'Boutique', text: 'Acheter une tenue', x: -33, z: -7, face: 's' },
  { id: 'cafe', name: 'Café des sports', text: 'Jouer en ligne', x: -33, z: 7, face: 'n' },
  { id: 'cups', name: 'Maison des coupes', text: 'Compétitions', x: -62, z: -7, face: 's' },
  { id: 'lockers', name: 'Vestiaire', text: 'Changer de joueur', x: -62, z: 7, face: 'n' },
  { id: 'targets', name: 'Tir aux cibles', text: '40 secondes, 40 € par cible', x: 25, z: 3.4, face: 'e', open: true },
  { id: 'race', name: 'Course de la ville', text: 'Jusqu’à 300 €', x: 0, z: 20, face: 's', open: true },
];
/** where one stands to go in */
export const doorstep = (p: Place): [number, number] => {
  const d = p.open ? 0 : 1.4;
  return [p.x + (p.face === 'e' ? d : p.face === 'w' ? -d : 0), p.z + (p.face === 's' ? d : p.face === 'n' ? -d : 0)];
};

/** race: down to the harbour, along the water, back by the avenue */
export const GATES: readonly [number, number][] = [[0, 30], [-10, 40], [-34, 40.5], [-58, 40.5], [-75.5, 38], [-76, 21.5], [-74, 1], [-49.5, 0], [-26, 0], [-9, 9]];
export const RACE = { gold: 30, silver: 35, bronze: 44, out: 75, pay: [300, 200, 100] } as const;

/* ---------------- furniture ---------------- */

const near = (x: number, z: number, d: number) => PLACES.some((p) => { const [a, b] = doorstep(p); return Math.hypot(a - x, b - z) < d; });
const AVENUE = Array.from({ length: 11 }, (_, i) => -70 + i * 4.6);
export const TREES: readonly { x: number; z: number; size: number; seed: number }[] = (() => {
  const out: { x: number; z: number; size: number; seed: number }[] = [], rng = makeRng(41);
  const add = (x: number, z: number, size: number) => { if (!near(x, z, 3.4)) out.push({ x, z, size: size * (0.9 + rng() * 0.22), seed: out.length }); };
  AVENUE.forEach((x, i) => { if (i % 2 === 0 && Math.abs(x + 49.5) > 4) { add(x, -4.5, 1); add(x, 4.5, 1); } });
  for (let i = 0; i < 12; i++) { const a = (i / 12) * Math.PI * 2 + 0.26; if (Math.abs(Math.cos(a)) < 0.93 && Math.abs(Math.sin(a)) < 0.93) add(Math.cos(a) * 14.6, Math.sin(a) * 14.6, 1.05); }
  for (const [x, z] of [[-73, -30], [-66, -22], [-58, -30.5], [-55, -22], [-45, -30.5], [-43, -21.5], [-35, -30.5], [-70, -31], [-50, -31.5], [-31.5, -21]]) add(x, z, 1.15);
  for (const [x, z] of [[-22, -30], [19, -30], [-16, -21.5], [16, -21.5]]) add(x, z, 1);
  for (const x of [30, 39, 57, 66]) add(x, 14.9, 0.85);
  for (const [x, z] of [[74.2, 21], [78, 31], [78, -11], [-20, 21.4]]) add(x, z, 0.85);
  return out;
})();
export const LAMPS: readonly [number, number][] = [
  ...AVENUE.filter((x, i) => i % 2 === 1 && Math.abs(x + 49.5) > 4).flatMap((x) => [[x, -3.9], [x, 3.9]] as [number, number][]),
  ...[-70, -56, -42, -28, -14, 14, 28, 42, 56, 70].map((x) => [x, 44.7] as [number, number]),
  [-11.5, -11.5], [11.5, -11.5], [11.5, 11.5], [-11.5, 11.5], [-7, 23], [7, 23], [-64.5, 21.5 + 2.6], [-20.5, -26], [20, -25],
];
/** masts of the court */
export const MASTS: readonly [number, number][] = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => [COURT_AT.x + a * 21.6, COURT_AT.z + b * 12.2]);
/** x, z, turn (0 = one looks at +z) */
export const BENCHES: readonly [number, number, number][] = [
  ...[-63, -49, -35, -21, 21, 35, 49, 63].map((x) => [x, 43.6, 0] as [number, number, number]),
  [-60.8, -26.5, 0], [-46.5, -26.5, Math.PI], [-9.5, -9.5, Math.PI / 4], [9.5, -9.5, -Math.PI / 4], [-9.5, 12.4, Math.PI * 0.75], [9.5, 12.4, -Math.PI * 0.75], [40, -12.4, 0], [56, -12.4, 0],
];
export const TABLES: readonly [number, number][] = [[-39.4, 5.1], [-36.9, 4.7], [-29.2, 5], [-26.8, 4.7], [-24.2, 5.2]];

/* ---------------- where one can walk ---------------- */

const MARGIN = 0.38;
const SOLID: readonly Box[] = [...ROWS, ...HOUSES.filter((h) => h.style === 'palace' || h.style === 'gym' || h.style === 'tower')];
const ROUND: readonly (readonly [number, number, number])[] = [
  [0, 0, SQUARE.statue], ...TREES.map((t) => [t.x, t.z, 0.24] as const), ...LAMPS.map((l) => [l[0], l[1], 0.12] as const), ...MASTS.map((m) => [m[0], m[1], 0.25] as const),
  ...TABLES.map((t) => [t[0], t[1], 0.5] as const), ...BENCHES.map((b) => [b[0], b[1], 0.55] as const),
];

/** pushes a body out of the walls and of the furniture; returns the free place */
export function freePlace(x: number, z: number, r = MARGIN, out: [number, number] = [0, 0]): [number, number] {
  for (let turn = 0; turn < 2; turn++) {
    for (const b of SOLID) {
      const l = x - (b.x0 - r), ri = b.x1 + r - x, t = z - (b.z0 - r), bo = b.z1 + r - z;
      if (l <= 0 || ri <= 0 || t <= 0 || bo <= 0) continue;
      const m = Math.min(l, ri, t, bo);
      if (m === l) x = b.x0 - r; else if (m === ri) x = b.x1 + r; else if (m === t) z = b.z0 - r; else z = b.z1 + r;
    }
    for (const [cx, cz, cr] of ROUND) {
      const dx = x - cx, dz = z - cz, d = Math.hypot(dx, dz), far = cr + r;
      if (d < far) { const k = d > 1e-4 ? far / d : 0; x = cx + (k ? dx * k : far); z = cz + dz * k; }
    }
    x = Math.max(-HALF + r, Math.min(HALF - r, x));
    const edge = QUAY - r;
    if (z > edge) { // the water, except on the pier
      if (Math.abs(x) < PIER.x + 0.6) { x = Math.max(-PIER.x + r, Math.min(PIER.x - r, x)); z = Math.min(z, PIER.z - r); } else z = edge;
    }
  }
  out[0] = x; out[1] = z;
  return out;
}
export const isFree = (x: number, z: number, r = MARGIN) => { const p = freePlace(x, z, r); return Math.hypot(p[0] - x, p[1] - z) < 1e-3; };

/** first wall between two points of the floor, as a part of the way 0..1; 1 = nothing in between. For the camera */
export function clearWay(x: number, z: number, tx: number, tz: number, margin = 0.3): number {
  let best = 1;
  const dx = tx - x, dz = tz - z;
  for (const b of SOLID) {
    let a = 0, e = best;
    for (const [p, d, lo, hi] of [[x, dx, b.x0 - margin, b.x1 + margin], [z, dz, b.z0 - margin, b.z1 + margin]] as const) {
      if (Math.abs(d) < 1e-6) { if (p < lo || p > hi) { e = -1; break; } continue; }
      const u = (lo - p) / d, v = (hi - p) / d;
      a = Math.max(a, Math.min(u, v)); e = Math.min(e, Math.max(u, v));
    }
    if (a <= e && a > 0) best = Math.min(best, a);
  }
  return best;
}

/** quarter of a place, for the title of the HUD */
export function quarterOf(x: number, z: number): string {
  if (z > QUAY) return 'La jetée';
  if (z > 34 || (z > 24.5 && Math.abs(x) > 72)) return 'Le port danois';
  if (x > 22) return Math.abs(z) < 11 && x < 70 ? 'Le terrain' : 'Le quartier allemand';
  if (z < -17.5) return x < -29 ? 'Le jardin' : 'Le parvis du palais';
  return x < -20 ? 'Le quartier français' : 'La place du ballon d’or';
}

/* ---------------- ways of the passers-by ---------------- */

export const NODES: readonly [number, number][] = [
  [-9.5, -5], [9.5, -5], [10, 6.5], [-10, 6.5],                                        // 0..3 square
  [-22, 0], [-40, 0], [-49.5, 0], [-64, 0], [-76, 0],                                  // 4..8 avenue
  [-49.5, -13], [-49.5, -24.5], [-39, -26], [-64, -26], [-76, -24], [-27, -26], [0, -23], [15.5, -26], // 9..16 garden, forecourt
  [-49.5, 13], [-49.5, 21.5], [-68, 21.5], [-76, 21.5], [-29, 21.5], [-14, 18.5],      // 17..22 lane
  [0, 24.5], [0, 40], [-28, 40.5], [-54, 40.5], [-76, 40], [28, 40.5], [54, 40.5], [76, 40], // 23..30 harbour
  [76, 24], [76, 10], [76, -13.5], [48, -14], [22, -13.5], [22, 13], [48, 12.6], [73.5, 12.6], [21.5, 0], // 31..39 around the court
  [0, 58],                                                                              // 40 pier
];
export const WAYS: readonly [number, number][] = [
  [0, 1], [1, 2], [3, 0], [0, 4], [3, 4], [4, 5], [5, 6], [6, 7], [7, 8], [6, 9], [9, 10], [10, 11], [10, 12], [12, 13], [13, 8], [11, 14], [14, 15], [15, 16], [15, 0], [15, 1],
  [6, 17], [17, 18], [18, 19], [19, 20], [18, 21], [21, 22], [22, 3], [22, 23], [23, 24], [24, 25], [25, 26], [26, 27], [27, 20], [20, 8], [24, 28], [28, 29], [29, 30], [30, 31], [31, 32],
  [32, 33], [33, 34], [34, 35], [35, 39], [39, 36], [36, 37], [37, 38], [38, 32], [1, 39], [2, 39], [24, 40], [2, 23],
];
export const NEIGHBOURS: readonly (readonly number[])[] = NODES.map((_, i) => WAYS.flatMap(([a, b]) => (a === i ? [b] : b === i ? [a] : [])));

/** golden balls of the day: always the same ones for one day, far from each other */
export const COINS = 24;
export function coinPlaces(day: number): [number, number][] {
  const rng = makeRng(day * 131 + 17), out: [number, number][] = [];
  for (let tries = 0; out.length < COINS && tries < 6000; tries++) {
    const x = (rng() * 2 - 1) * 78, z = rng() < 0.06 ? 48 + rng() * 12 : -33 + rng() * 78;
    const apart = tries < 4000 ? 11 : 6;
    if ((z > QUAY && Math.abs(x) > PIER.x - 1) || !isFree(x, z, 0.9) || near(x, z, 3) || out.some(([a, b]) => Math.hypot(a - x, b - z) < apart)) continue;
    out.push([x, z]);
  }
  return out;
}
