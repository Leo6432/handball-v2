/** Camera of the walk: behind the player, turns with the mouse or by itself behind the run, never goes through a wall. */
import { clamp, damp, dampAngle, lerp, wrapAngle } from '../../shared/math';
import type { FrameState } from '../../shared/types';
import { COURT_AT, clearWay } from '../../town/plan';
import { ME } from '../../town/session';
import { show } from '../../town/show';
import { aimAt, createPose } from '../view/framing';
import type { CameraPose } from '../view/framing';

export class TownCamera {
  readonly up: [number, number] = [1, 0];
  readonly right: [number, number] = [0, 1];
  private readonly pose = createPose();
  private yaw = 0;
  private pitch = -0.13;
  private far = 4.6;
  /** distance really used: a wall behind the player brings the camera closer */
  private room = 4.6;
  private x = 0;
  private y = 0;
  private z = 0;
  private fresh = true;
  /** seconds since the mouse turned the camera */
  private free = 9;
  private aimed = 0;

  reset(): void { this.fresh = true; }
  /** movement of the mouse or of a finger, in parts of the height of the picture */
  orbit(dx: number, dy: number): void { this.yaw = wrapAngle(this.yaw + dx * 2.6); this.pitch = clamp(this.pitch - dy * 1.5, -0.75, 0.32); this.free = 0; }
  zoom(step: number): void { this.far = clamp(this.far * (1 + step * 0.1), 2.6, 9); }

  update(frame: FrameState, dt: number, aspect: number): CameraPose {
    const p = frame.players[ME], c = this.pose, speed = Math.hypot(p.vx, p.vz);
    if (this.fresh) { this.yaw = p.yaw; this.x = p.x; this.z = p.z; this.y = 0; this.pitch = -0.13; this.room = this.far; this.free = 9; }
    this.free += dt;
    const aim = show.aim;
    this.aimed = damp(this.aimed, aim ? 1 : 0, 9, dt);
    if (aim) this.yaw = dampAngle(this.yaw, Math.atan2(COURT_AT.z - p.z, COURT_AT.x + aim.x - p.x), 7, dt);
    else if (speed > 0.8 && this.free > 1.1) {
      // turns behind the run, slowly when he runs towards the camera
      const off = wrapAngle(Math.atan2(p.vz, p.vx) - this.yaw), k = Math.min(1, speed / 5) * (Math.abs(off) > 2.4 ? 0.25 : 1);
      this.yaw = wrapAngle(this.yaw + clamp(off, -1.1, 1.1) * k * 1.55 * dt);
      if (this.free > 3) this.pitch = damp(this.pitch, -0.13, 0.9, dt);
    }
    const follow = this.fresh ? 1 : 1 - Math.exp(-13 * dt);
    this.x += (p.x - this.x) * follow; this.z += (p.z - this.z) * follow; this.y += (p.y * 0.45 - this.y) * follow;
    const co = Math.cos(this.yaw), si = Math.sin(this.yaw), side = lerp(0.42, 0.75, this.aimed), far = lerp(this.far, 3.6, this.aimed), flat = Math.cos(this.pitch);
    // over the right shoulder
    const hx = this.x - si * side, hz = this.z + co * side, hy = this.y + 1.62;
    const bx = this.x - co * far * flat, bz = this.z - si * far * flat, way = clearWay(this.x, this.z, bx - si * side, bz + co * side, 0.32);
    const want = Math.max(0.9, far * way);
    this.room = this.fresh || want < this.room ? want : damp(this.room, want, 4, dt);
    const d = this.room;
    c.x = hx - co * d * flat; c.z = hz - si * d * flat; c.y = Math.max(0.35, hy - Math.sin(this.pitch) * d + 0.12 * d);
    aimAt(c, hx + co * 6 * flat, hy + Math.sin(this.pitch) * 6, hz + si * 6 * flat);
    c.fov = clamp(lerp(52, 44, this.aimed) + Math.min(5, speed * 0.7), 40, 60) * (aspect < 1 ? 1.25 : 1);
    c.roll = 0; c.focus = null;
    this.up[0] = co; this.up[1] = si; this.right[0] = -si; this.right[1] = co;
    this.fresh = false;
    return c;
  }
}
