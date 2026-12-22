/**
 * Net of a goal as a cloth of knots and cords (positions only, no WebGL: tested in Node). Written for the goal on x = +20; the other
 * one is its mirror image. Coordinates: x = depth behind the goal line, y = height, z = width.
 *
 * The cords cannot be stretched but fold freely, so the net hangs from its frame with soft curves. The ball pushes the knots to the
 * other side of its surface: the pocket, the wave and the rebound come from the inertia of the knots.
 */
import { BALL, GOAL } from '../../shared/constants';

const HALF = GOAL.halfWidth + GOAL.post / 2, TOP = GOAL.height + GOAL.post / 2;
/** cells of ten centimetres */
const NZ = 30, ND = 9, NY = 21;
const STEP = 1 / 120, ITERATIONS = 7;
/** the net is a little larger than its frame */
const SLACK = 1.035;
/** the air slows down such a light cloth: it falls more softly than the ball */
const GRAVITY = 6.2;

/** cable stretched between the two arms: it carries the back of the net and hangs a little in the middle */
export const cableHeight = (z: number) => TOP - 0.055 * (1 - (z / HALF) ** 2);

/** depth of the back of the frame at a height */
export const frameDepth = (y: number) => GOAL.depthBottom + (GOAL.depthTop - GOAL.depthBottom) * Math.min(1, Math.max(0, y / GOAL.height));

export interface Panel { cols: number; rows: number; /** knot of each crossing, (cols + 1) x (rows + 1) */ knots: Int32Array; }

export class NetCloth {
  readonly position: Float32Array;
  private readonly before: Float32Array;
  /** 0 = tied to the frame, 1 = free */
  private readonly free: Float32Array;
  private readonly cords: Int32Array;
  private readonly rest: Float32Array;
  readonly panels: Panel[] = [];
  readonly count: number;
  /** seconds of movement left before the net sleeps */
  private awake = 0;
  private time = 0;
  /** last known place of the ball, NaN = far away */
  private bx = NaN; private by = 0; private bz = 0;
  /** +1: the ball is inside the goal and pushes outwards, -1: it comes from outside */
  private from = 1;
  /** path of the ball during the next steps */
  private readonly path = { x0: 0, y0: 0, z0: 0, x1: 0, y1: 0, z1: 0, on: false };

  constructor(settled?: Float32Array) {
    const points: number[] = [], free: number[] = [], names = new Map<string, number>();
    const knot = (x: number, y: number, z: number, tied: boolean): number => {
      const key = `${Math.round(x * 1e3)},${Math.round(y * 1e3)},${Math.round(z * 1e3)}`;
      let i = names.get(key);
      if (i === undefined) { i = points.length / 3; names.set(key, i); points.push(x, y, z); free.push(1); }
      if (tied) free[i] = 0;
      return i;
    };
    const panel = (cols: number, rows: number, at: (i: number, j: number) => [number, number, number, boolean]) => {
      const knots = new Int32Array((cols + 1) * (rows + 1));
      for (let j = 0; j <= rows; j++) for (let i = 0; i <= cols; i++) knots[j * (cols + 1) + i] = knot(...at(i, j));
      this.panels.push({ cols, rows, knots });
    };
    const Z = (i: number) => -HALF + (2 * HALF * i) / NZ;
    const Y = (j: number) => TOP - ((TOP - 0.03) * j) / NY;
    // roof: tied to the bar and, here and there, to the two arms
    panel(NZ, ND, (i, j) => [(GOAL.depthTop * j) / ND, j === ND ? cableHeight(Z(i)) : TOP, Z(i), j === 0 || ((i === 0 || i === NZ) && j % 3 === 0) || (j === ND && i % 5 === 0)]);
    // back: hangs from the roof, tied to the hoops and to the bar on the floor
    panel(NZ, NY, (i, j) => [frameDepthAt(j), j === 0 ? cableHeight(Z(i)) : Y(j), Z(i), j === NY || ((i === 0 || i === NZ) && j % 3 === 0)]);
    for (const e of [-1, 1]) panel(ND, NY, (i, j) => [(frameDepthAt(j) * i) / ND, Y(j), e * HALF, i === 0 || j === NY || (i === ND && j % 3 === 0) || (j === 0 && i % 3 === 0)]);
    function frameDepthAt(j: number): number { return j === 0 ? GOAL.depthTop : frameDepth(Y(j)); }

    this.count = points.length / 3;
    this.position = Float32Array.from(points); this.before = Float32Array.from(points); this.free = Float32Array.from(free);
    const cords: number[] = [], rest: number[] = [], seen = new Set<number>();
    const cord = (a: number, b: number) => {
      const key = Math.min(a, b) * this.count + Math.max(a, b);
      if (a === b || seen.has(key) || (!free[a] && !free[b])) return;
      seen.add(key);
      cords.push(a, b);
      rest.push(Math.hypot(points[a * 3] - points[b * 3], points[a * 3 + 1] - points[b * 3 + 1], points[a * 3 + 2] - points[b * 3 + 2]) * SLACK);
    };
    for (const { cols, rows, knots } of this.panels) for (let j = 0; j <= rows; j++) for (let i = 0; i <= cols; i++) {
      const k = j * (cols + 1) + i;
      if (i < cols) cord(knots[k], knots[k + 1]);
      if (j < rows) cord(knots[k], knots[k + cols + 1]);
    }
    this.cords = Int32Array.from(cords); this.rest = Float32Array.from(rest);
    if (settled) { this.position.set(settled); this.before.set(settled); } else this.settle();
  }

  /** hangs freely until nothing moves */
  private settle(): void {
    // small irregularities: a perfect net would stay flat
    for (let i = 0; i < this.count; i++) if (this.free[i]) { this.position[i * 3] += Math.sin(i * 12.9) * 0.004; this.position[i * 3 + 2] += Math.sin(i * 7.3) * 0.004; }
    for (let k = 0; k < 200; k++) this.step(0.965);
    this.before.set(this.position);
  }

  get active(): boolean { return this.awake > 0; }

  /** place of the ball for this image, in the coordinates of the net */
  ball(x: number, y: number, z: number): void {
    const r = BALL.radius, near = x > -0.3 && x < 2.2 && y < 2.8 && Math.abs(z) < 2.6;
    const p = this.path;
    if (!near) { this.bx = NaN; p.on = false; return; }
    const inside = x > -r && x < frameDepth(y) + 0.9 && Math.abs(z) < HALF + 0.05 && y < TOP + 0.05;
    if (Number.isNaN(this.bx)) { this.bx = x; this.by = y; this.bz = z; this.from = inside && x < frameDepth(y) ? 1 : -1; }
    // a jump of the picture (replay, restart) is not a movement of the ball
    if (Math.hypot(x - this.bx, y - this.by, z - this.bz) > 1.6) { this.bx = x; this.by = y; this.bz = z; this.from = inside ? 1 : -1; }
    if (this.from < 0 && x < 0.15 && Math.abs(z) < GOAL.halfWidth && y < GOAL.height) this.from = 1;
    p.x0 = this.bx; p.y0 = this.by; p.z0 = this.bz; p.x1 = x; p.y1 = y; p.z1 = z; p.on = true;
    this.bx = x; this.by = y; this.bz = z;
  }

  /** advances the cloth; returns true when the knots moved */
  update(dt: number): boolean {
    const p = this.path;
    if (p.on && this.touches(p.x1, p.y1, p.z1)) this.awake = 2.6;
    if (this.awake <= 0) { p.on = false; return false; }
    this.time += Math.min(dt, 0.05);
    const steps = Math.floor(this.time / STEP);
    this.time -= steps * STEP;
    for (let s = 0; s < steps; s++) {
      const k = (s + 1) / steps;
      this.step(0.982, p.on ? [p.x0 + (p.x1 - p.x0) * k, p.y0 + (p.y1 - p.y0) * k, p.z0 + (p.z1 - p.z0) * k] : undefined);
    }
    this.awake -= dt;
    if (this.awake <= 0) this.before.set(this.position);
    return steps > 0;
  }

  /** the net sleeps until the ball comes close to one of its walls */
  private touches(x: number, y: number, z: number): boolean {
    const m = BALL.radius + 0.12;
    if (x < -m || Math.abs(z) > HALF + m || y > TOP + m) return false;
    return x > frameDepth(y) - m || Math.abs(z) > HALF - m || y > TOP - m;
  }

  private step(keep: number, ball?: readonly [number, number, number]): void {
    const { position: x, before: b, free, cords, rest, count } = this;
    const fall = GRAVITY * STEP * STEP, most = 34 * STEP;
    for (let i = 0; i < count; i++) {
      if (!free[i]) continue;
      const o = i * 3;
      let vx = (x[o] - b[o]) * keep, vy = (x[o + 1] - b[o + 1]) * keep, vz = (x[o + 2] - b[o + 2]) * keep;
      const l = Math.hypot(vx, vy, vz);
      if (l > most) { const k = most / l; vx *= k; vy *= k; vz *= k; }
      b[o] = x[o]; b[o + 1] = x[o + 1]; b[o + 2] = x[o + 2];
      x[o] += vx; x[o + 1] += vy - fall; x[o + 2] += vz;
    }
    if (ball) this.collide(ball);
    const n = rest.length;
    for (let it = 0; it < ITERATIONS; it++) {
      // one pass in each direction: no preferred side
      for (let q = 0; q < n; q++) {
        const c = it & 1 ? n - 1 - q : q;
        const a = cords[c * 2], d = cords[c * 2 + 1], i = a * 3, j = d * 3;
        const dx = x[j] - x[i], dy = x[j + 1] - x[i + 1], dz = x[j + 2] - x[i + 2];
        const l2 = dx * dx + dy * dy + dz * dz, r = rest[c];
        if (l2 <= r * r) continue; // a cord does not resist when it folds
        const l = Math.sqrt(l2), wa = free[a], wd = free[d], k = (l - r) / l / (wa + wd);
        x[i] += dx * k * wa; x[i + 1] += dy * k * wa; x[i + 2] += dz * k * wa;
        x[j] -= dx * k * wd; x[j + 1] -= dy * k * wd; x[j + 2] -= dz * k * wd;
      }
      if (ball && it === ITERATIONS - 2) this.collide(ball);
    }
    for (let i = 0; i < count; i++) if (free[i] && x[i * 3 + 1] < 0.012) { x[i * 3 + 1] = 0.012; b[i * 3] = x[i * 3]; b[i * 3 + 2] = x[i * 3 + 2]; }
  }

  /** each wall of the net stays on the outer side of a ball that is inside (or on the inner side of a ball that comes from outside) */
  private collide(ball: readonly [number, number, number]): void {
    const { position: x, free, panels, from } = this, r = BALL.radius + 0.012, r2 = r * r;
    for (let k = 0; k < panels.length; k++) {
      // axis of the wall: roof +y, back +x, sides -z, +z
      const axis = k === 0 ? 1 : k === 1 ? 0 : 2, out = (k === 2 ? -1 : 1) * from;
      const p = axis === 0 ? 1 : 0, q = axis === 2 ? 1 : 2, knots = panels[k].knots;
      for (let i = 0; i < knots.length; i++) {
        const n = knots[i];
        if (!free[n]) continue;
        const o = n * 3, d2 = (x[o + p] - ball[p]) ** 2 + (x[o + q] - ball[q]) ** 2;
        if (d2 >= r2) continue;
        const side = (x[o + axis] - ball[axis]) * out, limit = Math.sqrt(r2 - d2);
        // only the cords that the ball has already reached: the opposite wall is far away
        if (side < limit && side > -1.3) x[o + axis] = ball[axis] + limit * out;
      }
    }
  }

  /** largest distance between two tied neighbours, for the tests */
  stretch(): number {
    let most = 0;
    for (let c = 0; c < this.rest.length; c++) {
      const i = this.cords[c * 2] * 3, j = this.cords[c * 2 + 1] * 3, x = this.position;
      most = Math.max(most, Math.hypot(x[j] - x[i], x[j + 1] - x[i + 1], x[j + 2] - x[i + 2]) / this.rest[c]);
    }
    return most;
  }
}
