/**
 * Plan of a hall from its capacity: rows of seats, aisles, entrances, roof, lamps. Pure geometry without WebGL, tested in Node.
 *
 *   up to 5500 seats : club hall. Straight stands on four sides, or three and a wall, under steel trusses.
 *   above            : bowl with round corners, second and third tier when they are needed, boxes between the tiers.
 *
 * Distances behind the inner edge of the stands are called `offset`; the first row is close to 0.
 */
import { Rng } from '../../shared/rng';

/** places of the LED boards */
export const BOARDS = { farZ: -12.25, endX: 23.1, nearZ: 14.35, height: 0.92 } as const;

/** one straight side or one round corner of the hall, seen from above */
export interface Piece {
  /** 0 far side (z < 0), 1 end x > 0, 2 near side (benches, cameras), 3 end x < 0, 4..7 corners between them */
  side: number;
  round: boolean;
  /** straight: ends of the inner edge and direction towards the outside; round: centre, radius and angles */
  ax: number; az: number; bx: number; bz: number; nx: number; nz: number;
  radius: number; from: number; to: number;
}

export interface Row {
  tier: number;
  index: number;
  offset: number;
  depth: number;
  /** floor under the feet, and height of the step in front of it */
  y: number;
  rise: number;
  /** tiers of the arenas go all around; the ends of a club hall have fewer rows */
  sides: readonly number[];
}

export interface Tier {
  index: number;
  rows: Row[];
  /** parapet in front of the first row: offset, bottom and top */
  front: { offset: number; bottom: number; top: number };
  back: { offset: number; y: number };
}

/** part of a row between two aisles: `t0`, `t1` = positions on the piece, 0..1 */
export interface Run { row: Row; piece: Piece; t0: number; t1: number; }

/** opening in the seats: a stair, or the mouth of a corridor (rows `from` to `to`) */
export interface Gap { piece: Piece; tier: number; /** centre on the piece, 0..1 */ t: number; width: number; mouth: { from: number; to: number } | null; }

export interface Seat { x: number; y: number; z: number; /** direction of the look: (cos, sin) in (x, z) */ yaw: number; tier: number; row: number; rows: number; side: number; /** position on the side, -1..1 */ along: number; }

export interface Lamp { x: number; y: number; z: number; /** point of the floor it looks at */ tx: number; tz: number; }

export interface HallPlan {
  capacity: number;
  style: 'club' | 'arena';
  pieces: Piece[];
  tiers: Tier[];
  runs: Run[];
  gaps: Gap[];
  seats: Seat[];
  /** half sizes of the walls, height of the ceiling and of the lower part of the beams */
  walls: { x0: number; x1: number; z0: number; z1: number };
  roof: number;
  beams: number;
  lamps: Lamp[];
  /** hanging scoreboard, or two boards at the ends */
  cube: { y: number; width: number; height: number } | null;
  screens: { x: number; y: number; z: number; yaw: number; width: number; height: number }[];
}

export const SEAT_WIDTH = 0.5;
const AISLE = 1.2, MOUTH = 2.6;
/** inner edge of the stands: behind the boards there is a corridor for photographers and stewards */
export const INNER = { x: 25.3, far: -14.3, near: 16.2 } as const;

const straight = (side: number, ax: number, az: number, bx: number, bz: number, nx: number, nz: number): Piece => ({ side, round: false, ax, az, bx, bz, nx, nz, radius: 0, from: 0, to: 0 });
const corner = (side: number, cx: number, cz: number, radius: number, from: number): Piece => ({ side, round: true, ax: cx, az: cz, bx: 0, bz: 0, nx: 0, nz: 0, radius, from, to: from + Math.PI / 2 });

/** length of a piece at an offset */
export const pieceLength = (p: Piece, offset: number) => (p.round ? (p.radius + offset) * (p.to - p.from) : Math.hypot(p.bx - p.ax, p.bz - p.az));

export interface Spot { x: number; z: number; /** direction towards the outside */ nx: number; nz: number; }
export function onPiece(p: Piece, t: number, offset: number, out: Spot = { x: 0, z: 0, nx: 0, nz: 0 }): Spot {
  if (p.round) {
    const a = p.from + (p.to - p.from) * t;
    out.nx = Math.cos(a); out.nz = Math.sin(a);
    out.x = p.ax + out.nx * (p.radius + offset); out.z = p.az + out.nz * (p.radius + offset);
  } else {
    out.nx = p.nx; out.nz = p.nz;
    out.x = p.ax + (p.bx - p.ax) * t + p.nx * offset; out.z = p.az + (p.bz - p.az) * t + p.nz * offset;
  }
  return out;
}

/** number of straight segments that draw a round piece well */
export const pieceSteps = (p: Piece) => (p.round ? 7 : 1);

/** centres of the stairs: about every nine metres, never in the middle of a corner */
function gapsOf(pieces: readonly Piece[], tier: Tier, mouths: boolean): Gap[] {
  const gaps: Gap[] = [];
  for (const piece of pieces) {
    if (!tier.rows.some((r) => r.sides.includes(piece.side))) continue;
    const first = tier.rows[0].offset;
    const n = piece.round ? 2 : Math.max(2, Math.round(pieceLength(piece, first) / (tier.index ? 11 : 9.5)));
    const rows = tier.rows.filter((r) => r.sides.includes(piece.side)).length;
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) / n;
      const mouth = mouths && rows >= 12 && (piece.round || i % 2 === 1) ? { from: Math.floor(rows * 0.42), to: Math.floor(rows * 0.42) + 5 } : null;
      gaps.push({ piece, tier: tier.index, t, width: AISLE, mouth });
    }
  }
  return gaps;
}

/** runs of seats left between the gaps */
function cut(row: Row, pieces: readonly Piece[], gaps: readonly Gap[]): Run[] {
  const runs: Run[] = [];
  for (const piece of pieces) {
    if (!row.sides.includes(piece.side)) continue;
    const length = pieceLength(piece, row.offset + row.depth * 0.6);
    let t = 0;
    for (const g of gaps) {
      if (g.piece !== piece || g.tier !== row.tier) continue;
      const open = g.mouth && row.index >= g.mouth.from && row.index < g.mouth.to ? MOUTH : g.width;
      const half = open / 2 / length;
      if (g.t - half - t > (1.2 * SEAT_WIDTH) / length) runs.push({ row, piece, t0: t, t1: g.t - half });
      t = g.t + half;
    }
    if (1 - t > (1.2 * SEAT_WIDTH) / length) runs.push({ row, piece, t0: t, t1: 1 });
  }
  return runs;
}

function seatsOf(runs: readonly Run[], tiers: readonly Tier[]): Seat[] {
  const seats: Seat[] = [], spot: Spot = { x: 0, z: 0, nx: 0, nz: 0 };
  for (const { row, piece, t0, t1 } of runs) {
    const offset = row.offset + row.depth * 0.62;
    const length = pieceLength(piece, offset) * (t1 - t0);
    const n = Math.floor(length / SEAT_WIDTH + 0.02);
    for (let i = 0; i < n; i++) {
      const t = t0 + ((i + 0.5) / n) * (t1 - t0);
      onPiece(piece, t, offset, spot);
      seats.push({ x: spot.x, y: row.y, z: spot.z, yaw: Math.atan2(-spot.nz, -spot.nx), tier: row.tier, row: row.index, rows: tiers[row.tier].rows.length, side: piece.side, along: t * 2 - 1 });
    }
  }
  return seats;
}

const ALL = [0, 1, 2, 3, 4, 5, 6, 7];

function tierOf(index: number, start: number, y0: number, count: number, depth: number, rise: number, more: number, sides: (row: number) => readonly number[], parapet: number): Tier {
  const rows: Row[] = [];
  let y = y0;
  for (let i = 0; i < count; i++) {
    const step = i ? rise + more * i : 0;
    y += step;
    rows.push({ tier: index, index: i, offset: start + 0.25 + i * depth, depth, y, rise: step, sides: sides(i) });
  }
  return { index, rows, front: { offset: start, bottom: index ? y0 - 1.1 : 0, top: y0 + parapet }, back: { offset: start + 0.25 + count * depth, y } };
}

/** people who find a seat in this tier */
const count = (pieces: readonly Piece[], tier: Tier, mouths: boolean) => { const gaps = gapsOf(pieces, tier, mouths); return seatsOf(tier.rows.flatMap((r) => cut(r, pieces, gaps)), Array(tier.index + 1).fill(tier)).length; };

function lampLines(xs: number, count: number, lines: readonly [number, number][]): Lamp[] {
  const lamps: Lamp[] = [];
  for (const [z, y] of lines) for (let i = 0; i < count; i++) {
    const x = -xs + (2 * xs * i) / (count - 1);
    lamps.push({ x, y, z, tx: x * 0.72, tz: -Math.sign(z) * 2.5 });
  }
  return lamps;
}

export function makePlan(capacity: number, seed = 1): HallPlan {
  const wanted = Math.max(1500, Math.min(20500, Math.round(capacity) || 4000));
  const rng = new Rng(seed * 17 + wanted);
  return wanted <= 5500 ? club(wanted, rng) : bowl(wanted, rng);
}

function finish(plan: Omit<HallPlan, 'runs' | 'gaps' | 'seats'>, mouths: boolean): HallPlan {
  const gaps = plan.tiers.flatMap((t) => gapsOf(plan.pieces, t, mouths));
  const runs = plan.tiers.flatMap((t) => t.rows.flatMap((r) => cut(r, plan.pieces, gaps)));
  return { ...plan, gaps, runs, seats: seatsOf(runs, plan.tiers) };
}

function club(wanted: number, rng: Rng): HallPlan {
  const threeSides = wanted < 3600 && rng.chance(0.6);
  const half = wanted > 4300 ? 26 : wanted > 3000 ? 23.5 : 21;
  const pieces: Piece[] = [
    straight(0, -half, INNER.far, half, INNER.far, 0, -1),
    straight(1, INNER.x, -11.5, INNER.x, 13, 1, 0),
    straight(2, half, INNER.near, -half, INNER.near, 0, 1),
    straight(3, -INNER.x, 13, -INNER.x, -11.5, -1, 0),
  ];
  let tier = tierOf(0, 0, 0.62, 5, 0.8, 0.34, 0.004, () => ALL, 0.12);
  for (let rows = 5; rows <= 24; rows++) {
    // the ends are lower than the sides
    const ends = Math.max(4, Math.round(rows * (threeSides ? 0.8 : 0.7)));
    tier = tierOf(0, 0, 0.62, rows, 0.8, 0.34, 0.004, (i) => (i < ends ? (threeSides ? [0, 1, 2] : [0, 1, 2, 3]) : [0, 2]), 0.12);
    if (count(pieces, tier, false) >= wanted) break;
  }
  const back = tier.back.offset, top = tier.back.y;
  const endRows = tier.rows.filter((r) => r.sides.includes(1)).length;
  const endBack = tier.rows[endRows - 1].offset + 0.8;
  const roof = Math.max(14, top + 5.4), beams = roof - 1.7;
  const x1 = INNER.x + endBack + 2.6, x0 = threeSides ? -(INNER.x + 1.6) : -x1;
  return finish({
    capacity: wanted, style: 'club', pieces, tiers: [tier], walls: { x0, x1, z0: INNER.far - back - 2.2, z1: INNER.near + back + 2.2 }, roof, beams,
    lamps: lampLines(19.5, 11, [[-12.5, beams - 0.25], [-4.6, beams - 0.25], [4.6, beams - 0.25], [12.5, beams - 0.25]]),
    cube: null,
    screens: [
      { x: threeSides ? x0 + 0.25 : -INNER.x - 1.2, y: Math.min(beams - 1.9, 10.2), z: 0, yaw: 0, width: 5.6, height: 3.15 },
      { x: INNER.x + 1.2, y: Math.min(beams - 1.9, 10.2), z: 0, yaw: Math.PI, width: 5.6, height: 3.15 },
    ],
  }, false);
}

function bowl(wanted: number, _rng: Rng): HallPlan {
  const r = 4.2, x = INNER.x, far = INNER.far, near = INNER.near;
  const pieces: Piece[] = [
    straight(0, -x + r, far, x - r, far, 0, -1), corner(4, x - r, far + r, r, -Math.PI / 2),
    straight(1, x, far + r, x, near - r, 1, 0), corner(5, x - r, near - r, r, 0),
    straight(2, x - r, near, -x + r, near, 0, 1), corner(6, -x + r, near - r, r, Math.PI / 2),
    straight(3, -x, near - r, -x, far + r, -1, 0), corner(7, -x + r, far + r, r, Math.PI),
  ];
  const all = () => ALL;
  const tiers: Tier[] = [];
  let left = wanted;
  const add = (most: number, make: (rows: number) => Tier): void => {
    let tier = make(4);
    for (let rows = 4; rows <= most; rows++) { tier = make(rows); if (count(pieces, tier, true) >= left) break; }
    left -= count(pieces, tier, true);
    tiers.push(tier);
  };
  // a second tier of two or three rows would look poor: the first one becomes lower instead
  add(wanted > 7000 && wanted < 11000 ? 16 : 22, (rows) => tierOf(0, 0, 0.95, rows, 0.82, 0.31, 0.007, all, 0.1));
  // boxes and corridors between the tiers; the next one starts above the last rows
  if (left > 150) { const b = tiers[0].back; add(15, (rows) => tierOf(1, b.offset - 2.2, b.y + 4.4, rows, 0.82, 0.5, 0.006, all, 0.35)); }
  if (left > 150) { const b = tiers[1].back; add(13, (rows) => tierOf(2, b.offset - 1.8, b.y + 3.9, rows, 0.84, 0.56, 0.004, all, 0.35)); }
  const last = tiers[tiers.length - 1].back;
  const roof = Math.max(19, last.y + 6.2), beams = Math.max(16, roof - 3.4);
  const back = last.offset + 3;
  const lampY = Math.min(beams - 0.5, 17.5);
  return finish({
    capacity: wanted, style: 'arena', pieces, tiers, walls: { x0: -x - back, x1: x + back, z0: far - back, z1: near + back }, roof, beams,
    lamps: lampLines(21, 15, [[-14.5, lampY], [-6, lampY + 0.4], [6, lampY + 0.4], [14.5, lampY]]),
    cube: { y: Math.min(beams - 3.6, 13.6), width: 6.2, height: 3.5 }, screens: [],
  }, true);
}
