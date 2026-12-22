/**
 * Inverse kinematics on the world pose of a Body.
 * A limb is moved as a whole towards its target, then bends at its hinge: the plane of the knee or of the elbow stays the one of
 * the clip and a correction of zero changes nothing, so weights can rise and fall without any visible start.
 */
import { BONE_PARENT } from '../../shared/skeleton';
import { Body } from './pose';
import { identity, qAxis, qBetween, qMul, qRotate, vec } from './quat';

const turn = identity(1), bend = identity(1), v = vec(3), k = vec(3);

/** longest and shortest distance between the two ends of a limb, compared with its length */
const MAX_REACH = 0.996;
const SOFT = 0.03;

/**
 * Distance really used for a wanted distance `d`: approaches the full length without ever locking the joint.
 * `pose` = distance in the pose: a limb already stretched by the clip keeps its length, only what is asked beyond is damped.
 */
export function softReach(d: number, length: number, pose = 0): number {
  const max = length * MAX_REACH, start = Math.min(max - 1e-4 * length, Math.max(length * (MAX_REACH - SOFT), pose));
  if (d <= start) return d;
  const soft = max - start;
  return max - soft * Math.exp(-(d - start) / soft);
}

/**
 * Two-bone solver: `first` = upper arm or thigh; the next two bones are the middle and the end of the limb.
 * Brings the end joint on (tx, ty, tz), keeps the world rotation of the hand or of the foot.
 * `swivel` turns the elbow or the knee about the line between the two ends (radians).
 * Returns the distance that could not be covered.
 */
export function solveLimb(body: Body, first: number, tx: number, ty: number, tz: number, swivel = 0): number {
  const { w, p, rig } = body;
  const a = first * 3, b = a + 3, c = a + 6, mid = first + 1;
  const ax = p[a], ay = p[a + 1], az = p[a + 2];
  const arm = BONE_PARENT[first] !== 0;
  const l1 = arm ? rig.armLength[0] : rig.thigh, l2 = arm ? rig.armLength[1] : rig.calf;

  // direction and length of the new chord
  let nx = tx - ax, ny = ty - ay, nz = tz - az;
  const wanted = Math.sqrt(nx * nx + ny * ny + nz * nz);
  const ox = p[c] - ax, oy = p[c + 1] - ay, oz = p[c + 2] - az;
  if (wanted < 1e-5) { nx = ox; ny = oy; nz = oz; }
  const inv = 1 / Math.max(1e-9, Math.sqrt(nx * nx + ny * ny + nz * nz));
  nx *= inv; ny *= inv; nz *= inv;
  // a joint folds up to about 155 degrees
  const shortest = Math.sqrt(l1 * l1 + l2 * l2 - 2 * l1 * l2 * 0.906);
  const L = Math.max(shortest, softReach(wanted, l1 + l2, Math.sqrt(ox * ox + oy * oy + oz * oz)));

  // the whole limb turns with its chord, then about it
  qBetween(turn, 0, ox, oy, oz, nx, ny, nz);
  if (swivel !== 0) { qAxis(bend, 0, nx, ny, nz, swivel); qMul(turn, 0, bend, 0, turn, 0); }
  qMul(w, first * 4, turn, 0, w, first * 4);
  qMul(w, mid * 4, turn, 0, w, mid * 4);

  // side of the bend: the one of the pose, or the hinge of the joint when the limb is almost straight
  qRotate(v, 0, turn, 0, p[b] - ax, p[b + 1] - ay, p[b + 2] - az);
  const along = v[0] * nx + v[1] * ny + v[2] * nz;
  let hx = v[0] - nx * along, hy = v[1] - ny * along, hz = v[2] - nz * along;
  const side = Math.sqrt(hx * hx + hy * hy + hz * hz);
  const h = rig.hinge;
  qRotate(k, 0, w, first * 4, h[b], h[b + 1], h[b + 2]);
  const kx = ny * k[2] - nz * k[1], ky = nz * k[0] - nx * k[2], kz = nx * k[1] - ny * k[0];
  const same = hx * kx + hy * ky + hz * kz;
  const trust = same <= 0 ? 0 : Math.min(1, side / (0.14 * l1));
  if (trust < 1) {
    const s = side > 1e-9 ? trust / side : 0;
    hx = hx * s + kx * (1 - trust); hy = hy * s + ky * (1 - trust); hz = hz * s + kz * (1 - trust);
    const d = hx * nx + hy * ny + hz * nz;
    hx -= nx * d; hy -= ny * d; hz -= nz * d;
  }
  const hl = 1 / Math.max(1e-9, Math.sqrt(hx * hx + hy * hy + hz * hz));
  hx *= hl; hy *= hl; hz *= hl;

  const ca = Math.min(1, (l1 * l1 + L * L - l2 * l2) / (2 * l1 * L)), sa = Math.sqrt(1 - ca * ca);
  const bx = ax + (nx * ca + hx * sa) * l1, by = ay + (ny * ca + hy * sa) * l1, bz = az + (nz * ca + hz * sa) * l1;
  const cx = ax + nx * L, cy = ay + ny * L, cz = az + nz * L;

  // both segments turn inside the plane of the limb
  qRotate(k, 0, turn, 0, p[c] - p[b], p[c + 1] - p[b + 1], p[c + 2] - p[b + 2]);
  qBetween(bend, 0, v[0], v[1], v[2], bx - ax, by - ay, bz - az);
  qMul(w, first * 4, bend, 0, w, first * 4);
  qBetween(bend, 0, k[0], k[1], k[2], cx - bx, cy - by, cz - bz);
  qMul(w, mid * 4, bend, 0, w, mid * 4);
  p[b] = bx; p[b + 1] = by; p[b + 2] = bz;
  p[c] = cx; p[c + 1] = cy; p[c + 2] = cz;
  return Math.max(0, wanted - L);
}
