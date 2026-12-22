/**
 * From the sticks to the world, and from the sticks to the goal.
 *
 * Movement: the stick is read on the screen (up = top of the picture) and turned into the axes of the court with the two floor vectors
 * of the camera.
 *
 * Aiming, while a shot is loaded:
 *   - LEFT STICK, arrows, touch stick: read on the screen like the run, whatever the camera.
 *       across the attack      -> the post on that side of the screen (TV camera: up = far post, down = near post)
 *       towards the goal       -> high
 *       away from the goal     -> low
 *     With the camera behind the attack this becomes the natural reading of a goal seen from the front (up = high, left = left post).
 *   - RIGHT STICK, swipe on the shoot button: read on the goal as the shooter sees it (up = high, left = the post on his left).
 *   - MOUSE: the point of the goal under the pointer.
 *
 * Nobody lets go of the stick to shoot: the direction of the run when the button goes down is not a wish for the height ("towards the
 * goal" would send every ball under the bar). It only chooses the post when it clearly leans to one side. As soon as the stick leaves
 * this direction the player really aims: the run goes on straight and the stick moves the target.
 */
import { clamp } from '../shared/math';

export type Vec2 = readonly [number, number];

export interface Aim { side: number; high: number; }

/** the end of the stick is the corner a hand's breadth inside the frame, not the post itself */
export const AIM_EDGE = 0.87;
/** the stick leaves the direction of the run: from now on it aims */
const LEAVE_RUN = 0.42;
/** part of the stick across the attack that counts as a wish for a post during the run */
const LEAN = 0.5;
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

/** left stick, already in world axes; `dir` = direction of the attack on x (+1 or -1) */
export const aimFromRun = (mx: number, mz: number, dir: number): Aim => toSquare(mz, mx * dir);

/** right stick or swipe on the goal seen by the shooter: x to his right, y up. His right hand is on +z when he attacks towards +x */
export const aimFromGoalFace = (x: number, y: number, dir: number): Aim => toSquare(x * dir, y);

const edge = (a: Aim): Aim => ({ side: a.side * AIM_EDGE, high: a.high * AIM_EDGE });

export interface AimInput {
  now: number;
  /** left stick in world axes */
  mx: number;
  mz: number;
  /** aim given directly by the right stick, the swipe or the mouse, in the axes of PlayerInput (world z, height); null when unused */
  direct: Aim | null;
  /** direction of the attack that aims at the goal */
  dir: number;
  /** the shoot button is down and the ball is his */
  loading: boolean;
  /** he does not run (7 m throw, goalkeeper on his line): the stick aims all the time */
  still: boolean;
}

export interface AimOutput { mx: number; mz: number; side: number; high: number; }

/** aim of one controller: remembers the run at the moment the shot is loaded */
export class ShotAim {
  private loading = false;
  private runX = 0;
  private runZ = 0;
  /** the stick has left the direction of the run: it aims */
  private free = false;
  /** the right stick, the swipe or the mouse was used for this shot: it keeps the last word until the release */
  private byHand: Aim | null = null;
  private last: Aim = { side: 0, high: 0 };
  private releasedAt = -Infinity;

  update(i: AimInput): AimOutput {
    if (i.still) {
      this.loading = i.loading;
      if (i.direct) this.byHand = i.direct;
      else if (!i.loading && Math.hypot(i.mx, i.mz) > REST) this.byHand = null;
      return this.keep(i.mx, i.mz, this.byHand ?? aimFromRun(i.mx, i.mz, i.dir));
    }
    if (!i.loading) {
      if (this.loading) { this.loading = false; this.releasedAt = i.now; }
      this.byHand = null;
      if (i.now - this.releasedAt < AFTER_RELEASE) return { mx: i.mx, mz: i.mz, side: this.last.side, high: this.last.high };
      return { mx: i.mx, mz: i.mz, side: 0, high: 0 };
    }
    if (!this.loading) {
      this.loading = true;
      this.free = false;
      this.runX = i.mx;
      this.runZ = i.mz;
    }
    if (i.direct) this.byHand = i.direct;
    // the other thumb or the mouse aims: the left stick only runs
    if (this.byHand) return this.keep(i.mx, i.mz, this.byHand);

    if (!this.free && Math.hypot(i.mx - this.runX, i.mz - this.runZ) > LEAVE_RUN) this.free = true;
    if (!this.free) {
      // a run on the diagonal already means the post itself
      const lean = Math.abs(i.mz) > LEAN ? clamp(i.mz / Math.SQRT1_2, -1, 1) : 0;
      return this.keep(i.mx, i.mz, { side: lean, high: 0 });
    }
    const push = Math.hypot(i.mx, i.mz);
    const run = Math.hypot(this.runX, this.runZ);
    const k = run > REST ? Math.min(1, push) : 0;
    return this.keep(this.runX * k, this.runZ * k, aimFromRun(i.mx, i.mz, i.dir));
  }

  reset(): void {
    this.loading = this.free = false;
    this.byHand = null;
    this.releasedAt = -Infinity;
    this.last = { side: 0, high: 0 };
  }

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
