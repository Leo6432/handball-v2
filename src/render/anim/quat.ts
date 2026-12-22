/**
 * Quaternion and vector helpers on flat arrays, without allocation: every function writes in `out` at index `o`.
 * Quaternions are x, y, z, w (same order as three.js and as the clips). `out` may be one of the inputs.
 */
export type Vec = Float64Array;

export const vec = (n: number): Vec => new Float64Array(n);

/** array of `n` identity quaternions */
export function identity(n: number): Vec {
  const q = vec(n * 4);
  for (let i = 0; i < n; i++) q[i * 4 + 3] = 1;
  return q;
}

export function copy4(out: Vec, o: number, a: ArrayLike<number>, i: number) {
  out[o] = a[i]; out[o + 1] = a[i + 1]; out[o + 2] = a[i + 2]; out[o + 3] = a[i + 3];
}

export function copy3(out: Vec, o: number, a: ArrayLike<number>, i: number) {
  out[o] = a[i]; out[o + 1] = a[i + 1]; out[o + 2] = a[i + 2];
}

/** out = a * b (b first) */
export function qMul(out: Vec, o: number, a: Vec, i: number, b: Vec, j: number) {
  const ax = a[i], ay = a[i + 1], az = a[i + 2], aw = a[i + 3], bx = b[j], by = b[j + 1], bz = b[j + 2], bw = b[j + 3];
  out[o] = aw * bx + ax * bw + ay * bz - az * by;
  out[o + 1] = aw * by - ax * bz + ay * bw + az * bx;
  out[o + 2] = aw * bz + ax * by - ay * bx + az * bw;
  out[o + 3] = aw * bw - ax * bx - ay * by - az * bz;
}

/** out = inverse(a) * b */
export function qInvMul(out: Vec, o: number, a: Vec, i: number, b: Vec, j: number) {
  const ax = -a[i], ay = -a[i + 1], az = -a[i + 2], aw = a[i + 3], bx = b[j], by = b[j + 1], bz = b[j + 2], bw = b[j + 3];
  out[o] = aw * bx + ax * bw + ay * bz - az * by;
  out[o + 1] = aw * by - ax * bz + ay * bw + az * bx;
  out[o + 2] = aw * bz + ax * by - ay * bx + az * bw;
  out[o + 3] = aw * bw - ax * bx - ay * by - az * bz;
}

/** out = a * inverse(b) */
export function qMulInv(out: Vec, o: number, a: Vec, i: number, b: Vec, j: number) {
  const ax = a[i], ay = a[i + 1], az = a[i + 2], aw = a[i + 3], bx = -b[j], by = -b[j + 1], bz = -b[j + 2], bw = b[j + 3];
  out[o] = aw * bx + ax * bw + ay * bz - az * by;
  out[o + 1] = aw * by - ax * bz + ay * bw + az * bx;
  out[o + 2] = aw * bz + ax * by - ay * bx + az * bw;
  out[o + 3] = aw * bw - ax * bx - ay * by - az * bz;
}

export function qNormalize(q: Vec, i: number) {
  const x = q[i], y = q[i + 1], z = q[i + 2], w = q[i + 3];
  const l = x * x + y * y + z * z + w * w;
  if (l < 1e-18) { q[i] = q[i + 1] = q[i + 2] = 0; q[i + 3] = 1; return; }
  const k = 1 / Math.sqrt(l);
  q[i] = x * k; q[i + 1] = y * k; q[i + 2] = z * k; q[i + 3] = w * k;
}

/** out = q * (x, y, z) */
export function qRotate(out: Vec, o: number, q: Vec, i: number, x: number, y: number, z: number) {
  const qx = q[i], qy = q[i + 1], qz = q[i + 2], qw = q[i + 3];
  const tx = 2 * (qy * z - qz * y), ty = 2 * (qz * x - qx * z), tz = 2 * (qx * y - qy * x);
  out[o] = x + qw * tx + qy * tz - qz * ty;
  out[o + 1] = y + qw * ty + qz * tx - qx * tz;
  out[o + 2] = z + qw * tz + qx * ty - qy * tx;
}

/** out = inverse(q) * (x, y, z) */
export function qUnrotate(out: Vec, o: number, q: Vec, i: number, x: number, y: number, z: number) {
  const qx = -q[i], qy = -q[i + 1], qz = -q[i + 2], qw = q[i + 3];
  const tx = 2 * (qy * z - qz * y), ty = 2 * (qz * x - qx * z), tz = 2 * (qx * y - qy * x);
  out[o] = x + qw * tx + qy * tz - qz * ty;
  out[o + 1] = y + qw * ty + qz * tx - qx * tz;
  out[o + 2] = z + qw * tz + qx * ty - qy * tx;
}

/** normalised linear interpolation on the short side */
export function qNlerp(out: Vec, o: number, a: Vec, i: number, b: Vec, j: number, t: number) {
  const d = a[i] * b[j] + a[i + 1] * b[j + 1] + a[i + 2] * b[j + 2] + a[i + 3] * b[j + 3];
  const u = 1 - t, v = d < 0 ? -t : t;
  out[o] = a[i] * u + b[j] * v;
  out[o + 1] = a[i + 1] * u + b[j + 1] * v;
  out[o + 2] = a[i + 2] * u + b[j + 2] * v;
  out[o + 3] = a[i + 3] * u + b[j + 3] * v;
  qNormalize(out, o);
}

/** constant speed interpolation, for large angles */
export function qSlerp(out: Vec, o: number, a: Vec, i: number, b: Vec, j: number, t: number) {
  let d = a[i] * b[j] + a[i + 1] * b[j + 1] + a[i + 2] * b[j + 2] + a[i + 3] * b[j + 3];
  const s = d < 0 ? -1 : 1;
  d *= s;
  let u: number, v: number;
  if (d > 0.9995) { u = 1 - t; v = t * s; } else {
    const th = Math.acos(d), k = 1 / Math.sin(th);
    u = Math.sin((1 - t) * th) * k; v = Math.sin(t * th) * k * s;
  }
  out[o] = a[i] * u + b[j] * v;
  out[o + 1] = a[i + 1] * u + b[j + 1] * v;
  out[o + 2] = a[i + 2] * u + b[j + 2] * v;
  out[o + 3] = a[i + 3] * u + b[j + 3] * v;
  qNormalize(out, o);
}

/** rotation of `angle` about a unit axis */
export function qAxis(out: Vec, o: number, x: number, y: number, z: number, angle: number) {
  const s = Math.sin(angle / 2);
  out[o] = x * s; out[o + 1] = y * s; out[o + 2] = z * s; out[o + 3] = Math.cos(angle / 2);
}

/** rotation given by a vector: axis = direction, angle = length */
export function qFromVector(out: Vec, o: number, x: number, y: number, z: number) {
  const a = Math.sqrt(x * x + y * y + z * z);
  const k = a < 1e-6 ? 0.5 : Math.sin(a / 2) / a;
  out[o] = x * k; out[o + 1] = y * k; out[o + 2] = z * k; out[o + 3] = Math.cos(a / 2);
}

/** inverse of qFromVector, angle between 0 and PI */
export function qToVector(out: Vec, o: number, q: Vec, i: number) {
  const s = q[i + 3] < 0 ? -1 : 1;
  const x = q[i] * s, y = q[i + 1] * s, z = q[i + 2] * s, w = q[i + 3] * s;
  const l = Math.sqrt(x * x + y * y + z * z);
  const k = l < 1e-9 ? 2 : (2 * Math.atan2(l, w)) / l;
  out[o] = x * k; out[o + 1] = y * k; out[o + 2] = z * k;
}

/** shortest rotation that brings the direction a on the direction b (any length) */
export function qBetween(out: Vec, o: number, ax: number, ay: number, az: number, bx: number, by: number, bz: number) {
  const l = Math.sqrt((ax * ax + ay * ay + az * az) * (bx * bx + by * by + bz * bz));
  const w = l + ax * bx + ay * by + az * bz;
  if (w < l * 1e-7 || l < 1e-18) {
    // opposite directions: half a turn about any perpendicular axis
    if (Math.abs(ax) > Math.abs(az)) { out[o] = -ay; out[o + 1] = ax; out[o + 2] = 0; } else { out[o] = 0; out[o + 1] = -az; out[o + 2] = ay; }
    out[o + 3] = l < 1e-18 ? 1 : 0;
    if (l < 1e-18) out[o] = out[o + 1] = out[o + 2] = 0;
  } else {
    out[o] = ay * bz - az * by; out[o + 1] = az * bx - ax * bz; out[o + 2] = ax * by - ay * bx; out[o + 3] = w;
  }
  qNormalize(out, o);
}

/** part of q that turns about the unit axis (q = swing * twist) */
export function qTwist(out: Vec, o: number, q: Vec, i: number, ax: number, ay: number, az: number) {
  const p = q[i] * ax + q[i + 1] * ay + q[i + 2] * az, w = q[i + 3];
  const l = Math.sqrt(p * p + w * w);
  if (l < 1e-9) { out[o] = out[o + 1] = out[o + 2] = 0; out[o + 3] = 1; return; }
  const k = 1 / l;
  out[o] = p * ax * k; out[o + 1] = p * ay * k; out[o + 2] = p * az * k; out[o + 3] = w * k;
}

/** angle of the twist of q about the unit axis, -PI..PI */
export function twistAngle(q: Vec, i: number, ax: number, ay: number, az: number) {
  const p = q[i] * ax + q[i + 1] * ay + q[i + 2] * az, w = q[i + 3];
  const a = 2 * Math.atan2(p, w);
  return a > Math.PI ? a - 2 * Math.PI : a < -Math.PI ? a + 2 * Math.PI : a;
}

/** out = q^k, for a rotation of less than half a turn */
export function qPow(out: Vec, o: number, q: Vec, i: number, k: number) {
  const s = q[i + 3] < 0 ? -1 : 1;
  const x = q[i] * s, y = q[i + 1] * s, z = q[i + 2] * s, w = q[i + 3] * s;
  const l = Math.sqrt(x * x + y * y + z * z);
  if (l < 1e-9) { out[o] = x * k; out[o + 1] = y * k; out[o + 2] = z * k; out[o + 3] = 1; return; }
  const a = Math.atan2(l, w) * k, m = Math.sin(a) / l;
  out[o] = x * m; out[o + 1] = y * m; out[o + 2] = z * m; out[o + 3] = Math.cos(a);
}

/* ------------------------------------------------------------------ scalar helpers */

/** step with zero slope and zero curvature at both ends (minimum jerk) */
export const ease = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * t * (10 + t * (6 * t - 15)));

/** 0 before `a`, 1 after `b`, smooth in between */
export const ramp = (v: number, a: number, b: number) => {
  const t = (v - a) / (b - a);
  return t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t);
};

/** same as Math.max(0, v), but with a round corner of width `r` */
export const softPlus = (v: number, r: number) => (v <= -r ? 0 : v >= r ? v : ((v + r) * (v + r)) / (4 * r));

/** v limited to +-max with a progressive resistance from `knee` * max */
export function softClamp(v: number, max: number, knee = 0.7) {
  const a = Math.abs(v), k = max * knee;
  if (a <= k) return v;
  const r = max - k;
  return Math.sign(v) * (k + r * (1 - Math.exp(-(a - k) / r)));
}

/**
 * Critically damped spring, exact for any time step (never explodes, does not depend on the frame rate).
 * s[i] = value, s[i + 1] = speed. `omega`: 1 / omega is about the time to do two thirds of the way... 5 / omega to be there.
 */
export function spring(s: Vec, i: number, target: number, omega: number, dt: number) {
  const x = s[i] - target, v = s[i + 1];
  const e = Math.exp(-omega * dt), t = (v + omega * x) * dt;
  s[i] = target + (x + t) * e;
  s[i + 1] = (v - omega * t) * e;
}

/** spring on an angle: goes to the target by the short way */
export function springAngle(s: Vec, i: number, target: number, omega: number, dt: number) {
  let d = (target - s[i]) % (2 * Math.PI);
  if (d > Math.PI) d -= 2 * Math.PI; else if (d < -Math.PI) d += 2 * Math.PI;
  spring(s, i, s[i] + d, omega, dt);
}

/** the same spring behind a target that moves at `rate`: no delay as long as the target keeps its speed */
export function springWith(s: Vec, i: number, target: number, rate: number, omega: number, dt: number) {
  const x = s[i] - (target - rate * dt), v = s[i + 1] - rate;
  const e = Math.exp(-omega * dt), t = (v + omega * x) * dt;
  s[i] = target + (x + t) * e;
  s[i + 1] = rate + (v - omega * t) * e;
}
