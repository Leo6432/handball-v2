/**
 * From the sticks to the world, and from the sticks to the goal.
 *
 * Movement: the stick is read on the screen (up = top of the picture) and turned into the axes of the court with the two floor vectors
 * of the camera.
 *
 * Aiming, while a shot is loaded: everything is read on the goal as the shooter sees it, like the small goal drawn next to him, whatever
 * the camera (up = high, down = low, left = post on his left).
 *   - KEYS, LEFT STICK: each axis keeps its last wish; an axis without a wish keeps the corner chosen by the assistance. The direction of
 *     the run when the button goes down is not a wish: an axis only counts once it has left it. The run itself goes on straight.
 *   - RIGHT STICK, swipe on the shoot button: the point of the goal, directly.
 *   - MOUSE: moves the target like a pointer; when the goal faces the camera, the point of the goal under the pointer.
 * A goalkeeper on his line moves with the same stick: his is read on the floor, like his steps.
 */
import { clamp } from '../shared/math';

export type Vec2 = readonly [number, number];

export interface Aim { side: number; high: number; }

/** the end of the stick is the corner a hand's breadth inside the frame, not the post itself */
export const AIM_EDGE = 0.87;
/** an axis of the stick leaves the direction of the run: from now on it aims */
const LEAVE_RUN = 0.42;
/** part of the stick on an axis that counts as a wish */
const WISH = 0.35;
const REST = 0.2;
/** the last aim is still given just after the release: the ball leaves the hand a little later */
const AFTER_RELEASE = 300;

/** stick on the screen (x to the right, y to the top) to a direction on the floor, length 0..1 */
export function toWorld(sx: number, sy: number, up: Vec2, right: Vec2): { x: number; z: number } {
  let x = right[0] * sx + up[0] * sy;
  let z = right[1] * sx + up[1] * sy;
  const l = Math.hypot(x, z);
  if (l > 1) { x /= l; z /= l; }
  return { x, z };
}

/** a round stick reaches the corners of a square goal: (0.7, 0.7) becomes (1, 1) */
export function toSquare(side: number, high: number): Aim {
  const longest = Math.max(Math.abs(side), Math.abs(high));
  if (longest < 1e-6) return { side: 0, high: 0 };
  const k = Math.min(1, Math.hypot(side, high)) / longest;
  return { side: clamp(side * k, -1, 1), high: clamp(high * k, -1, 1) };
}

/** left stick of a goalkeeper, already in world axes; `dir` = direction of the attack on x (+1 or -1) */
export const aimFromRun = (mx: number, mz: number, dir: number): Aim => toSquare(mz, mx * dir);

/** right stick or swipe on the goal seen by the shooter: x to his right, y up. His right hand is on +z when he attacks towards +x */
export const aimFromGoalFace = (x: number, y: number, dir: number): Aim => toSquare(x * dir, y);

const edge = (a: Aim): Aim => ({ side: a.side * AIM_EDGE, high: a.high * AIM_EDGE });

export interface AimInput {
  now: number;
  /** left stick in world axes */
  mx: number;
  mz: number;
  /** the same on the screen: x to the right, y up */
  sx: number;
  sy: number;
  /** aim given directly by the right stick, the swipe or the mouse, in the axes of PlayerInput (world z, height); null when unused */
  direct: Aim | null;
  /** target shown now, same axes: the choice of the assistance as long as the player has no wish */
  shown: Aim | null;
  /** direction of the attack that aims at the goal */
  dir: number;
  /** the shoot button is down and the ball is his */
  loading: boolean;
  /** throw = seven metres, he does not run: the stick aims all the time; keeper = on his line in front of a thrower */
  mode: 'run' | 'throw' | 'keeper';
}

export interface AimOutput { mx: number; mz: number; side: number; high: number; }

/** aim of one controller: remembers the run at the moment the shot is loaded */
export class ShotAim {
  private loading = false;
  private mode: AimInput['mode'] = 'run';
  /** run at the start, in the world and on the screen */
  private runX = 0;
  private runZ = 0;
  private startX = 0;
  private startY = 0;
  /** the axis has left the run: it aims */
  private freeX = false;
  private freeY = false;
  /** last wishes on the goal seen by the shooter: x to his right, y up */
  private wishX: number | null = null;
  private wishY: number | null = null;
  /** first target of this shot, chosen by the assistance */
  private base: Aim | null = null;
  /** the right stick, the swipe or the mouse was used for this shot: it keeps the last word until the release */
  private byHand: Aim | null = null;
  private last: Aim = { side: 0, high: 0 };
  private releasedAt = -Infinity;

  update(i: AimInput): AimOutput {
    if (i.mode !== this.mode) { this.reset(); this.mode = i.mode; }
    if (i.mode === 'keeper') {
      if (i.direct) this.byHand = i.direct;
      else if (!i.loading && Math.hypot(i.mx, i.mz) > REST) this.byHand = null;
      return this.keep(i.mx, i.mz, this.byHand ?? aimFromRun(i.mx, i.mz, i.dir));
    }
    if (i.loading && !this.loading) this.begin(i);
    if (!i.loading && this.loading) { this.loading = false; this.releasedAt = i.now; this.byHand = null; }
    if (i.loading) this.base ??= i.shown;
    if (i.direct) this.byHand = i.direct;

    if (i.mode === 'throw') {
      if (!i.loading && i.now - this.releasedAt < AFTER_RELEASE) return this.same(i);
      this.freeX = this.freeY = true;
      this.listen(i);
      return this.keep(i.mx, i.mz, this.byHand ?? this.wish(i.dir));
    }
    if (!i.loading) {
      this.byHand = null;
      return i.now - this.releasedAt < AFTER_RELEASE ? this.same(i) : { mx: i.mx, mz: i.mz, side: 0, high: 0 };
    }
    // the other thumb or the mouse aims: the left stick only runs
    if (this.byHand) return this.keep(i.mx, i.mz, this.byHand);
    if (Math.abs(i.sx - this.startX) > LEAVE_RUN) this.freeX = true;
    if (Math.abs(i.sy - this.startY) > LEAVE_RUN) this.freeY = true;
    if (!this.freeX && !this.freeY) return this.keep(i.mx, i.mz, this.wish(i.dir));
    this.listen(i);
    const run = Math.hypot(this.runX, this.runZ), k = run > REST ? Math.min(1, Math.hypot(i.mx, i.mz)) : 0;
    return this.keep(this.runX * k, this.runZ * k, this.wish(i.dir));
  }

  reset(): void {
    this.loading = this.freeX = this.freeY = false;
    this.wishX = this.wishY = null;
    this.byHand = this.base = null;
    this.releasedAt = -Infinity;
    this.last = { side: 0, high: 0 };
  }

  private begin(i: AimInput): void {
    this.loading = true;
    this.base = null;
    this.runX = i.mx; this.runZ = i.mz;
    this.startX = i.sx; this.startY = i.sy;
    if (i.mode === 'throw') return; // he has aimed before he raises his arm
    this.freeX = this.freeY = false;
    this.wishX = this.wishY = null;
  }

  /** a round stick reaches the corners: 0.7 on an axis is already the edge */
  private listen(i: AimInput): void {
    if (this.freeX && Math.abs(i.sx) > WISH) this.wishX = clamp(i.sx * Math.SQRT2, -1, 1);
    if (this.freeY && Math.abs(i.sy) > WISH) this.wishY = clamp(i.sy * Math.SQRT2, -1, 1);
  }

  private wish(dir: number): Aim {
    if (this.wishX === null && this.wishY === null) return { side: 0, high: 0 };
    return { side: this.wishX === null ? this.base?.side ?? 0 : this.wishX * dir, high: this.wishY ?? this.base?.high ?? 0 };
  }

  private same(i: AimInput): AimOutput { return { mx: i.mx, mz: i.mz, side: this.last.side, high: this.last.high }; }

  private keep(mx: number, mz: number, aim: Aim): AimOutput {
    this.last = edge(aim);
    return { mx, mz, side: this.last.side, high: this.last.high };
  }
}

/* ------------------------------------------------------------------ */
/* Mouse                                                               */
/* ------------------------------------------------------------------ */

export type Project = (x: number, y: number, z: number) => { x: number; y: number };

/**
 * Point of the goal mouth under the pointer. The goal is far from the camera: its picture is close to a parallelogram, two axes are enough.
 * Returns null when the pointer is far from the goal (the player does not aim with the mouse) or when the goal is seen exactly edge-on.
 */
export function aimFromPointer(px: number, py: number, project: Project, goalX: number, halfWidth: number, height: number): Aim | null {
  const near = project(goalX, height / 2, halfWidth), nearX = near.x, nearY = near.y;
  const far = project(goalX, height / 2, -halfWidth), farX = far.x, farY = far.y;
  const top = project(goalX, height, 0), topX = top.x, topY = top.y;
  const low = project(goalX, 0, 0), lowX = low.x, lowY = low.y;
  const ax = (nearX - farX) / 2, ay = (nearY - farY) / 2;    // half a goal towards +z
  const bx = (topX - lowX) / 2, by = (topY - lowY) / 2;      // half a goal upwards
  const cx = (nearX + farX + topX + lowX) / 4, cy = (nearY + farY + topY + lowY) / 4;
  const det = ax * by - ay * bx;
  const size = Math.hypot(ax, ay) + Math.hypot(bx, by);
  if (!Number.isFinite(det) || Math.abs(det) < 0.02 * size * size) return null;
  const dx = px - cx, dy = py - cy;
  if (Math.hypot(dx, dy) > size * 2.2 + 40) return null;
  return { side: clamp((dx * by - dy * bx) / det, -1, 1), high: clamp((ax * dy - ay * dx) / det, -1, 1) };
}

/** the goal is seen from the front and large enough: the player points at it directly */
export function facesCamera(project: Project, goalX: number, halfWidth: number, height: number): boolean {
  const a = project(goalX, height / 2, -halfWidth), ax = a.x, ay = a.y, b = project(goalX, height / 2, halfWidth);
  return Math.abs(b.x - ax) > 120 && Math.abs(b.x - ax) > 2 * Math.abs(b.y - ay);
}

/** Target moved by the mouse from its place at the first movement: it stops at the edge of the goal and comes back at once. */
export class MouseTarget {
  private x = 0;
  private y = 0;
  private px = 0;
  private py = 0;
  private on = false;
  private moved = false;

  /** `reach` = pixels from the middle of the goal to a post; null as long as the mouse does not move */
  update(loading: boolean, px: number, py: number, shown: Aim | null, dir: number, reach: number): Aim | null {
    if (!loading) { this.on = this.moved = false; return null; }
    if (!this.on) { this.on = true; this.px = px; this.py = py; return null; }
    if (!this.moved) {
      if (Math.hypot(px - this.px, py - this.py) < 4) return null;
      this.moved = true;
      this.x = (shown?.side ?? 0) * dir;
      this.y = shown?.high ?? 0;
    }
    this.x = clamp(this.x + (px - this.px) / reach, -1, 1);
    this.y = clamp(this.y - (py - this.py) / reach, -1, 1);
    this.px = px; this.py = py;
    return { side: this.x * dir, high: this.y };
  }
}

/** Direction on the floor from an athlete to what is under the pointer: an opponent of the picture if there is one close, otherwise the floor. */
export function floorDirection(px: number, py: number, project: Project, from: { x: number; z: number }, foes: readonly { x: number; z: number }[], close = 70): { x: number; z: number } | null {
  let tx = from.x, tz = from.z, best = close;
  for (const f of foes) {
    const q = project(f.x, 1, f.z), d = Math.hypot(q.x - px, q.y - py);
    if (d < best) { best = d; tx = f.x; tz = f.z; }
  }
  if (best === close) { // the picture of the floor is almost flat around a point: a few steps find the place under the pointer
    for (let k = 0; k < 6; k++) {
      const o = project(tx, 0, tz), ox = o.x, oy = o.y, a = project(tx + 0.5, 0, tz), ax = (a.x - ox) * 2, ay = (a.y - oy) * 2;
      const b = project(tx, 0, tz + 0.5), bx = (b.x - ox) * 2, by = (b.y - oy) * 2, det = ax * by - ay * bx;
      if (!Number.isFinite(det) || Math.abs(det) < 1e-3) return null;
      const dx = px - ox, dy = py - oy, mx = (dx * by - dy * bx) / det, mz = (ax * dy - ay * dx) / det, l = Math.hypot(mx, mz), most = l > 8 ? 8 / l : 1;
      tx += mx * most; tz += mz * most;
      if (l < 0.05) break;
    }
  }
  const x = tx - from.x, z = tz - from.z, l = Math.hypot(x, z);
  return l > 0.3 ? { x: x / l, z: z / l } : null;
}
