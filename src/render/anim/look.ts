/**
 * Head and gaze: the head keeps looking at its subject whatever the body does, with human speeds and limits; the neck, then the top of the
 * back help. Breathing.
 */
import { ARM, B, Body } from './pose';
import type { Pose } from './pose';
import { qAxis, qInvMul, qMul, qRotate, ramp, softClamp, spring, identity, vec } from './quat';
import { wrap } from './root';

const a = vec(3), b = vec(3), q = identity(1), local = identity(1);
const DEG = Math.PI / 180;

/** fastest turn of the head, rad/s */
const FAST = 8.5;

export class Look {
  /** heading of the gaze from the chest (never through the back), height in the world: [value, rate] */
  private readonly yaw = vec(2);
  private readonly pitch = vec(2);
  /** 1 = the gaze leads, 0 = the clip leads */
  private readonly weight = vec(2);
  /** share taken by the top of the back */
  private readonly help = vec(2);
  /** side kept for a subject behind the back */
  private side = 1;
  private chest = 0;
  private fresh = true;
  private breath = 0;

  constructor(private readonly rhythm: number) { this.breath = rhythm * 40; }

  reset() { this.fresh = true; }

  /** opens the chest and lifts the shoulders with the breath; `tired` 0..1. Changes the local rotations of the pose */
  breathe(pose: Pose, tired: number, dt: number) {
    this.breath += dt * (0.26 + 0.5 * tired) * this.rhythm;
    // the air goes in faster than it goes out
    const s = Math.sin(this.breath * Math.PI * 2 + 0.35 * Math.sin(this.breath * Math.PI * 2)), k = (0.009 + 0.026 * tired) * s;
    qAxis(q, 0, 1, 0, 0, -k);
    qMul(pose.q, B.chest * 4, pose.q, B.chest * 4, q, 0);
    qAxis(q, 0, 1, 0, 0, k * 0.8);
    qMul(pose.q, B.neck * 4, pose.q, B.neck * 4, q, 0);
    for (let i = 0; i < 2; i++) {
      qAxis(q, 0, 0, 0, 1, (i === 0 ? 1 : -1) * (k * 0.9 + 0.01 * tired));
      qMul(pose.q, ARM[i] * 4, q, 0, pose.q, ARM[i] * 4);
    }
  }

  /** turns the head (and the chest a little) to the point (x, y, z). `w` = wanted weight. The trunk must be placed; moves the bones from the chest up. */
  update(body: Body, pose: Pose, x: number, y: number, z: number, w: number, dt: number) {
    const { w: rot, p } = body, head = B.head * 3;
    const dx = x - p[head], dy = y - p[head + 1] - 0.08, dz = z - p[head + 2], flat = Math.hypot(dx, dz);
    // subject at his feet or on himself: he keeps his direction
    const sure = ramp(flat, 0.25, 0.8);
    qRotate(a, 0, rot, B.chest * 4, 0, 0, 1);
    const chest = Math.atan2(a[0], a[2]);
    const wantYaw = sure > 0.01 ? chest + wrap(Math.atan2(dx, dz) - chest) * sure : chest, wantPitch = Math.max(-0.85, Math.min(0.8, Math.atan2(dy, Math.max(0.3, flat))));
    if (this.fresh) {
      this.fresh = false;
      this.chest = chest;
      this.yaw[0] = softClamp(wrap(wantYaw - chest), 82 * DEG, 0.75); this.pitch[0] = wantPitch; this.yaw[1] = this.pitch[1] = 0;
      this.weight[0] = w; this.weight[1] = this.help[0] = this.help[1] = 0;
      this.side = Math.sign(wrap(wantYaw - chest)) || 1;
    }
    // behind him: turns the head on the side where it already is, until the other side is clearly shorter
    let rel = wrap(wantYaw - chest);
    if (Math.abs(rel) > 2.3 && Math.sign(rel) !== this.side) rel += this.side * 2 * Math.PI; else this.side = Math.sign(rel) || this.side;
    const limited = softClamp(rel, 82 * DEG, 0.75);
    // still in the world while the chest turns
    this.yaw[0] -= wrap(chest - this.chest);
    this.chest = chest;
    spring(this.yaw, 0, limited, 12, dt);
    spring(this.pitch, 0, wantPitch, 12, dt);
    this.yaw[1] = Math.max(-FAST, Math.min(FAST, this.yaw[1]));
    spring(this.weight, 0, w, 9, dt);
    // lying down, the chest has no heading any more: the head belongs to the clip
    qRotate(b, 0, rot, B.chest * 4, 0, 1, 0);
    const k = Math.max(0, Math.min(1, this.weight[0])) * ramp(b[1], 0.3, 0.7);
    if (k < 0.002) return;

    // the top of the back turns when the neck comes to its end
    const gaze = chest + this.yaw[0];
    let turn = softClamp(this.yaw[0], 100 * DEG, 0.8);
    const extra = Math.sign(turn) * Math.max(0, Math.abs(turn) - 38 * DEG) * 0.42;
    spring(this.help, 0, extra * k, 14, dt);
    const h = Math.max(-0.4, Math.min(0.4, this.help[0]));
    if (Math.abs(h) > 1e-4) {
      qAxis(q, 0, 0, 1, 0, h * 0.4);
      qMul(rot, B.spine2 * 4, q, 0, rot, B.spine2 * 4);
      body.place(B.chest);
      qAxis(q, 0, 0, 1, 0, h);
      qMul(rot, B.chest * 4, q, 0, rot, B.chest * 4);
      body.forward(pose.q, B.neck, B.handR);
    }

    // gaze of the pose, in the world
    qRotate(a, 0, rot, B.head * 4, 0, 0, 1);
    const yaw0 = Math.atan2(a[0], a[2]), pitch0 = Math.asin(Math.max(-1, Math.min(1, a[1])));
    // the chest has turned: the limits of the neck are measured from its new direction
    qRotate(b, 0, rot, B.chest * 4, 0, 0, 1);
    const from = Math.atan2(b[0], b[2]);
    turn = softClamp(this.yaw[0] - wrap(from - chest), 74 * DEG, 0.8);
    void gaze;
    const dYaw = wrap(from + turn - yaw0) * k, dPitch = (this.pitch[0] - pitch0) * k;
    // the head stays level when the body leans on a side
    qRotate(b, 0, rot, B.head * 4, 1, 0, 0);
    const roll = -Math.asin(Math.max(-0.9, Math.min(0.9, b[1]))) * 0.55 * k;
    for (let i = 0; i < 2; i++) {
      const bone = i === 0 ? B.neck : B.head, part = i === 0 ? 0.42 : 1;
      if (i === 1) { qInvMul(local, 0, pose.q, 0, pose.q, 0); body.place(B.head); qMul(rot, B.head * 4, rot, B.neck * 4, pose.q, B.head * 4); }
      if (i === 0) this.apply(rot, bone, dYaw * part, dPitch * part, roll * part, yaw0);
      else {
        // what the neck has not done
        qRotate(a, 0, rot, B.head * 4, 0, 0, 1);
        const y1 = Math.atan2(a[0], a[2]), p1 = Math.asin(Math.max(-1, Math.min(1, a[1])));
        this.apply(rot, bone, wrap(yaw0 + dYaw - y1), pitch0 + dPitch - p1, roll * 0.58, y1);
      }
    }
  }

  private apply(rot: Float64Array, bone: number, yaw: number, pitch: number, roll: number, heading: number) {
    // roll about the gaze, pitch about the horizontal axis on his left, then yaw about the vertical
    const s = Math.sin(heading), c = Math.cos(heading);
    qAxis(q, 0, s, 0, c, roll);
    qMul(rot, bone * 4, q, 0, rot, bone * 4);
    qAxis(q, 0, c, 0, -s, -pitch);
    qMul(rot, bone * 4, q, 0, rot, bone * 4);
    qAxis(q, 0, 0, 1, 0, yaw);
    qMul(rot, bone * 4, q, 0, rot, bone * 4);
  }
}
