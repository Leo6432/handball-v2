/** Concrete, seats, stairs, rails, corridors and boxes of the stands, built from the plan; one mesh with the walls and the roof. */
import type { Builder } from './builder';
import { onPiece, pieceLength, pieceSteps, SEAT_WIDTH } from './plan';
import type { Gap, HallPlan, Piece, Row, Spot, Tier } from './plan';
import { mixHex } from './theme';
import type { Theme } from './theme';

/** kinds of surface, read by the material of the hall */
export const enum Kind { Matte, Seat, Tread, Metal, Light, Corridor, Window, Panel, Cloth }

const spot: Spot = { x: 0, z: 0, nx: 0, nz: 0 };

/** band that follows a piece between two profiles (offset, height): lower or front edge first */
export function ribbon(b: Builder, p: Piece, t0: number, t1: number, o0: number, y0: number, o1: number, y1: number, v0 = 0, v1 = 1, uv = 1): void {
  const steps = p.round ? Math.max(1, Math.ceil(pieceSteps(p) * (t1 - t0) - 0.01)) : 1, length = pieceLength(p, (o0 + o1) / 2) * uv;
  for (let i = 0; i < steps; i++) {
    const a = t0 + ((t1 - t0) * i) / steps, c = t0 + ((t1 - t0) * (i + 1)) / steps;
    const q = (t: number, o: number, y: number): [number, number, number] => { onPiece(p, t, o, spot); return [spot.x, y, spot.z]; };
    b.quad(q(a, o0, y0), q(c, o0, y0), q(c, o1, y1), q(a, o1, y1), [a * length, v0, c * length, v1]);
  }
}

/** box that crosses a piece: used for steps, rails and walls */
function block(b: Builder, p: Piece, t0: number, t1: number, o0: number, o1: number, y0: number, y1: number, faces = 'ftlr'): void {
  if (faces.includes('f')) ribbon(b, p, t0, t1, o0, y0, o0, y1);
  if (faces.includes('t')) ribbon(b, p, t0, t1, o0, y1, o1, y1);
  if (faces.includes('b')) ribbon(b, p, t0, t1, o1, y0, o0, y0);
  const side = (t: number, left: boolean) => {
    onPiece(p, t, o0, spot); const x0 = spot.x, z0 = spot.z; onPiece(p, t, o1, spot); const x1 = spot.x, z1 = spot.z;
    if (left) b.quad([x1, y0, z1], [x0, y0, z0], [x0, y1, z0], [x1, y1, z1]); else b.quad([x0, y0, z0], [x1, y0, z1], [x1, y1, z1], [x0, y1, z0]);
  };
  if (faces.includes('l')) side(t0, true);
  if (faces.includes('r')) side(t1, false);
}

const has = (r: Row, p: Piece) => r.sides.includes(p.side);

/** parts of a row that are not cut by the mouth of a corridor */
function solid(row: Row, p: Piece, gaps: readonly Gap[]): [number, number][] {
  const parts: [number, number][] = [];
  const length = pieceLength(p, row.offset + row.depth / 2);
  let t = 0;
  for (const g of gaps) {
    if (!g.mouth || row.index < g.mouth.from || row.index >= g.mouth.to) continue;
    const half = MOUTH / 2 / length;
    parts.push([t, g.t - half]); t = g.t + half;
  }
  parts.push([t, 1]);
  return parts;
}
const MOUTH = 2.6;

export function buildStands(b: Builder, plan: HallPlan, theme: Theme): void {
  const club = plan.style === 'club';
  const tread = club ? '#6f747c' : '#4b5059', riser = club ? '#5f656e' : '#3b4048', step = club ? '#8a8f96' : '#666c76';
  for (const tier of plan.tiers) {
    for (const p of plan.pieces) {
      const rows = tier.rows.filter((r) => has(r, p));
      if (!rows.length) continue;
      const gaps = plan.gaps.filter((g) => g.piece === p && g.tier === tier.index);
      concrete(b, p, rows, gaps, tread, riser);
      stairs(b, p, rows, gaps, step);
      rails(b, p, tier, rows, gaps, club);
      for (const g of gaps) if (g.mouth) corridor(b, p, rows, g, theme);
      back(b, plan, p, tier, rows, theme);
      parapet(b, p, tier, theme, club);
    }
  }
  seats(b, plan, theme);
}

function concrete(b: Builder, p: Piece, rows: readonly Row[], gaps: readonly Gap[], tread: string, riser: string): void {
  rows.forEach((r) => {
    for (const [t0, t1] of solid(r, p, gaps)) {
      if (r.rise) { b.paint(riser, Kind.Matte); ribbon(b, p, t0, t1, r.offset, r.y - r.rise, r.offset, r.y); }
      b.paint(tread, Kind.Tread); ribbon(b, p, t0, t1, r.offset, r.y, r.offset + r.depth, r.y, 0, r.depth);
    }
  });
}

/** one step more between two rows, with a light edge */
function stairs(b: Builder, p: Piece, rows: readonly Row[], gaps: readonly Gap[], color: string): void {
  for (const g of gaps) for (const r of rows) {
    if (!r.rise || (g.mouth && r.index > g.mouth.from && r.index <= g.mouth.to)) continue;
    const half = g.width / 2 / pieceLength(p, r.offset), t0 = g.t - half, t1 = g.t + half;
    b.paint(color, Kind.Tread);
    ribbon(b, p, t0, t1, r.offset - 0.3, r.y - r.rise / 2, r.offset, r.y - r.rise / 2, 0, 0.3);
    ribbon(b, p, t0, t1, r.offset, r.y + 0.004, r.offset + 0.34, r.y + 0.004, 0, 0.34);
    b.paint(color, Kind.Matte);
    ribbon(b, p, t0, t1, r.offset - 0.3, r.y - r.rise, r.offset - 0.3, r.y - r.rise / 2);
  }
}

/** handrails in the stairs: a post on every second row, a sloping tube */
function rails(b: Builder, p: Piece, tier: Tier, rows: readonly Row[], gaps: readonly Gap[], club: boolean): void {
  b.paint(club ? '#b9bec6' : '#8d939c', Kind.Metal);
  for (const g of gaps) for (let i = 1; i + 2 < rows.length; i += 3) {
    const r = rows[i], n = rows[i + 2];
    if (g.mouth && n.index >= g.mouth.from && r.index <= g.mouth.to) continue;
    const t = g.t + (g.width / 2 - 0.06) / pieceLength(p, r.offset), w = 0.022 / pieceLength(p, r.offset);
    for (const q of [r, n]) block(b, p, t - w, t + w, q.offset + 0.3, q.offset + 0.345, q.y, q.y + 0.94, 'flr');
    ribbon(b, p, t - w, t + w, r.offset + 0.3, r.y + 0.94, n.offset + 0.345, n.y + 0.94);
    onPiece(p, t - w, r.offset + 0.3, spot); const ax = spot.x, az = spot.z; onPiece(p, t - w, n.offset + 0.3, spot);
    b.quad([spot.x, n.y + 0.9, spot.z], [ax, r.y + 0.9, az], [ax, r.y + 0.94, az], [spot.x, n.y + 0.94, spot.z]);
    onPiece(p, t + w, r.offset + 0.3, spot); const cx = spot.x, cz = spot.z; onPiece(p, t + w, n.offset + 0.3, spot);
    b.quad([cx, r.y + 0.9, cz], [spot.x, n.y + 0.9, spot.z], [spot.x, n.y + 0.94, spot.z], [cx, r.y + 0.94, cz]);
  }
  // guard rail on the parapet
  const f = tier.front;
  ribbon(b, p, 0, 1, f.offset + 0.02, f.top + 0.02, f.offset + 0.02, f.top + 0.07); ribbon(b, p, 0, 1, f.offset + 0.02, f.top + 0.07, f.offset + 0.08, f.top + 0.07);
}

/** opening in the seats: floor, side walls, bright corridor behind, green sign */
function corridor(b: Builder, p: Piece, rows: readonly Row[], g: Gap, theme: Theme): void {
  const m = g.mouth!, first = rows[m.from], last = rows[Math.min(rows.length - 1, m.to)];
  if (!first || !last) return;
  const half = MOUTH / 2 / pieceLength(p, first.offset), t0 = g.t - half, t1 = g.t + half, floor = first.y, end = last.offset;
  b.paint('#5a5f68', Kind.Matte); ribbon(b, p, t0, t1, first.offset, floor, end, floor);
  b.paint(theme.wall, Kind.Matte);
  for (let i = m.from; i < m.to && rows[i]; i++) {
    const r = rows[i], top = r.y + 0.95;
    for (const [t, left] of [[t0, false], [t1, true]] as const) {
      onPiece(p, t, r.offset, spot); const x0 = spot.x, z0 = spot.z; onPiece(p, t, r.offset + r.depth, spot);
      if (left) b.quad([spot.x, floor, spot.z], [x0, floor, z0], [x0, top, z0], [spot.x, top, spot.z]); else b.quad([x0, floor, z0], [spot.x, floor, spot.z], [spot.x, top, spot.z], [x0, top, z0]);
    }
  }
  b.paint('#ffffff', Kind.Corridor); ribbon(b, p, t0, t1, end, floor, end, last.y + 0.02);
  // lintel with the sign, then a rail in front of the hole
  b.paint(theme.wall, Kind.Matte); block(b, p, t0, t1, end - 0.05, end + 0.12, last.y, last.y + 0.95, 'ft');
  b.paint('#19e07a', Kind.Light);
  const s = 0.32 / pieceLength(p, end); ribbon(b, p, g.t - s, g.t + s, end - 0.09, last.y + 0.12, end - 0.09, last.y + 0.34, 0, 1.3);
  b.paint('#9aa0a8', Kind.Metal);
  for (const y of [0.45, 0.95]) { ribbon(b, p, t0, t1, first.offset + 0.06, floor + y, first.offset + 0.06, floor + y + 0.04); }
}

/** what stands behind the last row: rail, boxes with windows under the next tier, or the wall */
function back(b: Builder, plan: HallPlan, p: Piece, tier: Tier, rows: readonly Row[], theme: Theme): void {
  const last = rows[rows.length - 1], end = last.offset + last.depth, next = plan.tiers[tier.index + 1];
  if (next) {
    const y = last.y, top = next.front.bottom, deep = end + 1.2;
    b.paint('#3b4048', Kind.Tread); ribbon(b, p, 0, 1, end, y, deep, y, 0, 1.2);
    b.paint('#ffffff', Kind.Window); ribbon(b, p, 0, 1, deep, y + 0.9, deep, Math.max(y + 1.6, top - 0.25));
    b.paint(theme.wall, Kind.Matte); ribbon(b, p, 0, 1, deep - 0.06, y, deep - 0.06, y + 0.9); ribbon(b, p, 0, 1, deep - 0.06, top - 0.3, deep - 0.06, top + 0.1);
    // underside of the upper tier
    b.paint('#23262c', Kind.Matte); ribbon(b, p, 0, 1, deep + 0.2, top, next.front.offset, top);
    return;
  }
  // straight side of a club hall whose neighbours are higher or lower: closed at both ends
  const wall = plan.style === 'club' ? 0.95 : 1.05;
  b.paint(theme.wall, Kind.Panel); ribbon(b, p, 0, 1, end, last.y, end, last.y + wall, 0, wall);
  b.paint('#4b5059', Kind.Matte); ribbon(b, p, 0, 1, end, last.y + wall, end + 0.18, last.y + wall);
  if (plan.style === 'club') for (const [t, left] of [[0, true], [1, false]] as const) for (const r of rows) {
    onPiece(p, t, r.offset, spot); const x0 = spot.x, z0 = spot.z; onPiece(p, t, r.offset + r.depth, spot);
    b.paint(theme.wall, Kind.Matte);
    if (left) b.quad([spot.x, 0, spot.z], [x0, 0, z0], [x0, r.y + 0.5, z0], [spot.x, r.y + 0.5, spot.z]); else b.quad([x0, 0, z0], [spot.x, 0, spot.z], [spot.x, r.y + 0.5, spot.z], [x0, r.y + 0.5, z0]);
  }
}

function parapet(b: Builder, p: Piece, tier: Tier, theme: Theme, club: boolean): void {
  const f = tier.front;
  b.paint(club ? mixHex(theme.wall, '#ffffff', 0.18) : theme.wall, Kind.Panel);
  ribbon(b, p, 0, 1, f.offset, f.bottom, f.offset, f.top + 0.02, 0, f.top - f.bottom);
  b.paint('#2b2f36', Kind.Matte); ribbon(b, p, 0, 1, f.offset, f.top + 0.02, tier.rows[0].offset, f.top + 0.02);
}

/** seat and backrest of each run: two bands, the material cuts the places */
function seats(b: Builder, plan: HallPlan, theme: Theme): void {
  for (const { row, piece, t0, t1 } of plan.runs) {
    const middle = row.offset + row.depth * 0.62, length = pieceLength(piece, middle) * (t1 - t0), n = Math.floor(length / SEAT_WIDTH + 0.02);
    if (n < 1) continue;
    // u counts the places: the material needs no other information
    const count = (from: number) => { // replaces the metres written by ribbon
      const uv = b.uv;
      for (let i = from; i < uv.length; i += 2) uv[i] = ((uv[i] - lo) / (hi - lo)) * n;
    };
    let lo = 0, hi = 1;
    const band = (o0: number, y0: number, o1: number, y1: number, v0: number, v1: number) => {
      const from = b.uv.length, l = pieceLength(piece, (o0 + o1) / 2);
      lo = t0 * l; hi = t1 * l;
      ribbon(b, piece, t0, t1, o0, y0, o1, y1, v0, v1);
      count(from);
    };
    b.paint(theme.seats[(row.index >> 1) % 2], Kind.Seat);
    const o = row.offset, d = row.depth, y = row.y;
    band(o + d * 0.42, y + 0.40, o + d * 0.42, y + 0.44, 0.02, 0.1);       // front edge
    band(o + d * 0.42, y + 0.44, o + d * 0.86, y + 0.41, 0.1, 0.5);        // seat
    band(o + d * 0.86, y + 0.43, o + d * 0.97, y + 0.83, 0.5, 1);          // backrest
  }
}
