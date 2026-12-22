/**
 * Mathematics of the cameras: poses, springs and the framing of points of interest. Pure functions without WebGL: tested in Node.
 *
 * A pose uses the convention of the players: yaw 0 looks along +x, PI/2 along +z; pitch > 0 looks up.
 */
import { clamp, wrapAngle } from '../../shared/math';

export interface CameraPose {
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  roll: number;
  /** vertical field of view, degrees */
  fov: number;
  /** distance of the sharp plane in metres; null = the whole picture is sharp */
  focus: number | null;
  /** strength of the blur in front of and behind the sharp plane (1 = long lens of a sideline camera) */
  aperture: number;
}

export const createPose = (): CameraPose => ({ x: 0, y: 9, z: 22, yaw: -Math.PI / 2, pitch: -0.35, roll: 0, fov: 26, focus: null, aperture: 1 });

export const copyPose = (from: CameraPose, to: CameraPose): CameraPose => Object.assign(to, from);

const DEG = Math.PI / 180;
export const tanHalf = (fovDegrees: number) => Math.tan((fovDegrees * DEG) / 2);
export const fovOfTan = (t: number) => (2 * Math.atan(t)) / DEG;

/** turns the pose towards a point */
export function aimAt(p: CameraPose, x: number, y: number, z: number): CameraPose {
  const dx = x - p.x, dy = y - p.y, dz = z - p.z;
  p.yaw = Math.atan2(dz, dx);
  p.pitch = Math.atan2(dy, Math.hypot(dx, dz));
  return p;
}

/** field of view that shows `height` metres at the distance of a point */
export const fovForHeight = (p: CameraPose, x: number, y: number, z: number, height: number) =>
  fovOfTan(height / 2 / Math.max(0.3, Math.hypot(x - p.x, y - p.y, z - p.z)));

/** pose between a (t = 0) and b (t = 1): the zoom is interpolated in scale, the angles on the short way */
export function mixPose(a: CameraPose, b: CameraPose, t: number, out: CameraPose): CameraPose {
  const u = 1 - t;
  const fov = fovOfTan(Math.exp(Math.log(tanHalf(a.fov)) * u + Math.log(tanHalf(b.fov)) * t));
  out.yaw = a.yaw + wrapAngle(b.yaw - a.yaw) * t;
  out.x = a.x * u + b.x * t; out.y = a.y * u + b.y * t; out.z = a.z * u + b.z * t;
  out.pitch = a.pitch * u + b.pitch * t;
  out.roll = a.roll * u + b.roll * t;
  out.fov = fov;
  out.focus = t < 0.5 ? a.focus : b.focus;
  out.aperture = a.aperture * u + b.aperture * t;
  return out;
}

/** position of a point in the picture of a pose: u, v in -1..1 (left to right, bottom to top) and the depth along the axis */
export interface Projected { u: number; v: number; depth: number; }

export function projectPoint(p: CameraPose, aspect: number, x: number, y: number, z: number, out: Projected = { u: 0, v: 0, depth: 0 }): Projected {
  const cy = Math.cos(p.yaw), sy = Math.sin(p.yaw), cp = Math.cos(p.pitch), sp = Math.sin(p.pitch);
  const dx = x - p.x, dy = y - p.y, dz = z - p.z;
  const flat = dx * cy + dz * sy;              // along the direction of view, on the floor
  const depth = flat * cp + dy * sp;
  const up = dy * cp - flat * sp;
  const right = dz * cy - dx * sy;
  const t = tanHalf(p.fov);
  const d = Math.abs(depth) < 1e-4 ? 1e-4 : depth;
  out.u = right / d / (t * aspect);
  out.v = up / d / t;
  out.depth = depth;
  return out;
}

/** critically damped spring: reaches its target without overshoot in about 4 / omega seconds, whatever the frame rate */
export class Spring {
  v = 0;
  constructor(public x = 0) {}
  step(target: number, omega: number, dt: number): number {
    const d = this.x - target;
    const e = Math.exp(-omega * dt);
    const c = (this.v + omega * d) * dt;
    this.x = target + (d + c) * e;
    this.v = (this.v - omega * c) * e;
    return this.x;
  }
  set(x: number): void { this.x = x; this.v = 0; }
}

/** same for an angle: always turns on the short way */
export class AngleSpring extends Spring {
  override step(target: number, omega: number, dt: number): number {
    return super.step(this.x + wrapAngle(target - this.x), omega, dt);
  }
}

/** a point that the operator wants in the picture; weight 0 = ignored, 1 = must be inside, between = partly pulled in */
export interface Interest { x: number; y: number; z: number; weight: number; }

export interface FrameLimits {
  /** smallest and largest field of view (tangent of the vertical half angle) */
  minTan: number;
  maxTan: number;
  /** part of the half picture that stays free around the points: left and right, bottom, top */
  marginX: number;
  marginBottom: number;
  marginTop: number;
}

const point: Projected = { u: 0, v: 0, depth: 0 };

/** place of the centre of the picture on one axis: on the anchor when every point fits, otherwise as close as possible */
function centre(anchor: number, low: number, high: number, room: number, must: number): number {
  if (high - low <= 2 * room) return clamp(anchor, high - room, low + room);
  return clamp((low + high) / 2, must - room * 0.9, must + room * 0.9);
}

/**
 * Turns and zooms `pose` (its position is given) like an operator: the anchor in the centre, the narrowest frame that contains the
 * points, the anchor moved aside only as much as needed. When the points cannot all fit in the widest allowed frame, the first one
 * (the ball) stays inside and the others are cut. A point with a partial weight is moved towards the anchor, so that the result
 * changes smoothly with the weights.
 */
export function fitFrame(pose: CameraPose, aspect: number, anchor: Readonly<{ x: number; y: number; z: number }>, points: readonly Interest[], count: number, limits: FrameLimits): CameraPose {
  aimAt(pose, anchor.x, anchor.y, anchor.z);
  pose.roll = 0;
  pose.fov = fovOfTan(limits.maxTan);
  // the projection is not linear in the angles: three passes are enough for less than a pixel of error
  for (let pass = 0; pass < 3; pass++) {
    const t = tanHalf(pose.fov);
    projectPoint(pose, aspect, anchor.x, anchor.y, anchor.z, point);
    const anchorU = point.u * t * aspect, anchorV = point.v * t;   // tangents: independent of the current zoom
    let left = anchorU, right = anchorU, low = anchorV, high = anchorV;
    let mustU = anchorU, mustV = anchorV;
    for (let i = 0; i < count; i++) {
      const q = points[i], w = q.weight;
      if (w <= 0) continue;
      projectPoint(pose, aspect, anchor.x + (q.x - anchor.x) * w, anchor.y + (q.y - anchor.y) * w, anchor.z + (q.z - anchor.z) * w, point);
      if (point.depth < 0.5) continue;
      const u = point.u * t * aspect, v = point.v * t;
      if (i === 0) { mustU = u; mustV = v; }
      if (u < left) left = u;
      if (u > right) right = u;
      if (v < low) low = v;
      if (v > high) high = v;
    }
    const freeX = 1 - limits.marginX, freeY = 1 - (limits.marginBottom + limits.marginTop) / 2;
    const need = Math.max((right - left) / 2 / aspect / freeX, (high - low) / 2 / freeY);
    const tan = clamp(need, limits.minTan, limits.maxTan);
    const cu = centre(anchorU, left, right, tan * aspect * freeX, mustU);
    const cv = centre(anchorV, low, high, tan * freeY, mustV) + ((limits.marginTop - limits.marginBottom) / 2) * tan;
    pose.yaw += Math.atan(cu / Math.max(0.2, Math.cos(pose.pitch)));
    pose.pitch = clamp(pose.pitch + Math.atan(cv), -1.45, 1.2);
    pose.fov = fovOfTan(tan);
  }
  return pose;
}

/** smallest turn that brings a point back inside the central part of the picture (limitU, limitV = part of the half picture) */
export function keepInside(pose: CameraPose, aspect: number, x: number, y: number, z: number, limitU: number, limitV: number): { yaw: number; pitch: number } {
  projectPoint(pose, aspect, x, y, z, point);
  const t = tanHalf(pose.fov);
  let yaw = 0, pitch = 0;
  if (point.depth < 0.2) return { yaw, pitch };
  if (Math.abs(point.u) > limitU) {
    const over = (point.u - Math.sign(point.u) * limitU) * t * aspect;
    yaw = Math.atan(over / Math.max(0.2, Math.cos(pose.pitch)));
  }
  if (Math.abs(point.v) > limitV) pitch = Math.atan((point.v - Math.sign(point.v) * limitV) * t);
  return { yaw, pitch };
}

/** slow irregular movement of a camera held by a human, around 0, amplitude about 1 */
export const sway = (time: number, seed: number) =>
  Math.sin(time * 0.71 + seed * 1.7) * 0.5 + Math.sin(time * 1.37 + seed * 4.1) * 0.3 + Math.sin(time * 2.63 + seed * 2.3) * 0.2;
