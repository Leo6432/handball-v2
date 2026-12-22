/**
 * Light that leaves the court and dies in the stands: the bright floor lights the first rows from below, the edge of the beams falls on
 * them from above, the last rows stay in the dark. Computed once per vertex and per spectator.
 */

/** the floor seen as a few lamps that shine upwards */
const POINTS: [number, number][] = [];
for (const x of [-17.6, -8.8, 0, 8.8, 17.6]) for (const z of [-7.5, 0, 7.5]) POINTS.push([x, z]);
const AREA = (44 * 22) / POINTS.length;
/** average colour of the floor: part of the light that comes back */
const FLOOR = 0.42;

const smooth = (a: number, b: number, v: number) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };

/** radiance of a white surface at a place, 1 = white line in the middle of the court */
export function courtGlow(x: number, y: number, z: number, nx: number, ny: number, nz: number): number {
  let sum = 0;
  for (const [px, pz] of POINTS) {
    const dx = px - x, dy = -y, dz = pz - z, r2 = Math.max(6, dx * dx + dy * dy + dz * dz), r = Math.sqrt(r2);
    const facing = (dx * nx + dy * ny + dz * nz) / r;
    if (facing > 0) sum += (facing * Math.max(0.03, y / r)) / r2;
  }
  // edge of the beams of the projectors: strong at the parapets, gone after a dozen metres
  const out = Math.max(Math.abs(x) - 20, Math.abs(z) - 10, 0);
  const spill = 0.40 * (1 - smooth(1, 13, out + y * 0.45)) + 0.035 * (1 - smooth(10, 40, out + y * 0.5));
  const towards = Math.max(0, ny * 0.72 - (nx * Math.sign(x) * Math.min(1, Math.max(0, Math.abs(x) - 20) / 4) + nz * Math.sign(z) * Math.min(1, Math.max(0, Math.abs(z) - 10) / 4)) * 0.6);
  return (sum * AREA * FLOOR) / Math.PI + spill * Math.min(1, towards + 0.12);
}
