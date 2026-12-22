/**
 * Place and motion of an athlete, read from the frames: displacement since the last image, velocity, acceleration felt by the body
 * (measured + wanted), flight and landing. Everything the other files need to know about the simulation, without its jerks.
 */
import { GRAVITY } from '../../shared/constants';
import type { PlayerFrame } from '../../shared/types';
import { spring, springWith, vec } from './quat';

const TAU = Math.PI * 2;
export const wrap = (a: number) => { a = (a + Math.PI) % TAU; return a < 0 ? a + Math.PI : a - Math.PI; };

const most = (v: number, m: number) => Math.max(-m, Math.min(m, v));

export class Root {
  x = 0; y = 0; z = 0;
  /** direction of the chest in the simulation */
  yaw = 0;
  /** since the last update */
  dx = 0; dz = 0; dyaw = 0;
  /** velocity, m/s, and its smoothed rate, m/s²: [value, rate] */
  readonly vx = vec(2);
  readonly vz = vec(2);
  speed = 0;
  /** velocity wanted by the player */
  wx = 0; wz = 0;
  /** acceleration of the body, a little ahead of the real one: what the lean of the body answers to (m/s²) */
  readonly ax = vec(2);
  readonly az = vec(2);
  /** rad/s, smoothed */
  readonly turn = vec(2);
  /** vertical speed of the feet, seconds before the landing (0 on the floor), true while the feet are off the floor */
  rise = 0; landIn = 0; air = false;
  /** speed of the last landing, set during the update in which the feet touch the floor again */
  impact = 0;
  private fresh = true;
  /** smoothed velocity */
  private readonly sx = vec(2);
  private readonly sz = vec(2);

  reset() { this.fresh = true; }

  /**
   * returns true when the past must be forgotten (first image, player moved to another place).
   * `will` = 1 when he moves as he wants, 0 during an action that carries the whole body: his wishes then say nothing about his balance
   */
  update(p: PlayerFrame, dt: number, will = 1): boolean {
    let cut = this.fresh;
    if (!cut) {
      const dx = p.x - this.x, dz = p.z - this.z;
      // nobody covers more than 12 m/s: a longer way is a cut (substitution, restart, replay)
      if (dx * dx + dz * dz > (0.6 + 12 * dt) ** 2) cut = true;
    }
    if (cut) {
      this.fresh = false;
      this.x = p.x; this.y = p.y; this.z = p.z; this.yaw = p.yaw;
      this.dx = this.dz = this.dyaw = 0;
      this.vx[0] = this.sx[0] = p.vx; this.vz[0] = this.sz[0] = p.vz; this.vx[1] = this.vz[1] = this.sx[1] = this.sz[1] = 0;
      this.ax.fill(0); this.az.fill(0); this.turn.fill(0);
      this.rise = 0; this.impact = 0; this.air = p.y > 0.02; this.landIn = 0;
      this.wx = p.wx; this.wz = p.wz;
      this.speed = Math.hypot(p.vx, p.vz);
      return true;
    }
    this.dx = p.x - this.x; this.dz = p.z - this.z; this.dyaw = wrap(p.yaw - this.yaw);
    const dy = p.y - this.y;
    this.x = p.x; this.y = p.y; this.z = p.z; this.yaw = p.yaw;
    this.wx = p.wx; this.wz = p.wz;
    this.impact = 0;
    if (dt <= 1e-6) return false;

    // acceleration without delay, but a shock only counts softly
    springWith(this.sx, 0, p.vx, most((p.vx - this.vx[0]) / dt, 12), 20, dt);
    springWith(this.sz, 0, p.vz, most((p.vz - this.vz[0]) / dt, 12), 20, dt);
    this.vx[0] = p.vx; this.vx[1] = this.sx[1];
    this.vz[0] = p.vz; this.vz[1] = this.sz[1];
    this.speed = Math.hypot(p.vx, p.vz);
    // what the player is about to do counts as much as what he does: he leans before his speed changes; nobody pushes in the air
    const real = p.y > 0.015 ? 0 : 0.6, wish = p.y > 0.015 ? 0 : 1.8 * will;
    let ax = real * this.vx[1] + wish * (p.wx - p.vx), az = real * this.vz[1] + wish * (p.wz - p.vz);
    const a = Math.hypot(ax, az);
    if (a > 9) { ax *= 9 / a; az *= 9 / a; }
    spring(this.ax, 0, ax, 13, dt);
    spring(this.az, 0, az, 13, dt);
    spring(this.turn, 0, most(this.dyaw / dt, 14), 16, dt);

    const was = this.air;
    this.air = p.y > 0.015;
    if (this.air) {
      const rise = dy / dt;
      // the flight is ballistic: measured speed, then corrected by gravity between two images
      this.rise = was ? this.rise - GRAVITY * dt + (rise - (this.rise - GRAVITY * dt * 0.5)) * Math.min(1, dt * 40) : rise;
      this.landIn = Math.max(0, (this.rise + Math.sqrt(Math.max(0, this.rise * this.rise + 2 * GRAVITY * p.y))) / GRAVITY);
    } else {
      if (was) this.impact = Math.max(0, -this.rise);
      this.rise = 0;
      this.landIn = 0;
    }
    return false;
  }
}
