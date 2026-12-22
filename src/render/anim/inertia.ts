/**
 * Transitions without a pop. When the pose changes of source (an action starts, ends, follows another one, a first step), the drawn body
 * goes on for one image with its own speed; then the difference with the new source, and the difference of speed, are measured and fade to
 * zero on a minimum-jerk curve. Only the new movement has to be computed, and position and speed are continuous whatever the source does.
 */
import { NB, Pose } from './pose';
import { ease, identity, qFromVector, qMul, qMulInv, qNormalize, qToVector, vec } from './quat';

const COUNT = NB * 3 + 3 + 6 + 6; // bones, pelvis, ankles, feet
const PELVIS = NB * 3, ANKLES = PELVIS + 3, FEET = ANKLES + 6;
const r = identity(1), a = vec(3), b = vec(3);
/** highest speed taken over from the last movement: beyond, a joint would swing out of its limits (rad/s) */
const MOST = 16;

export class Inertia {
  /** the two last drawn poses, `gap` seconds apart */
  private last = new Pose();
  private before = new Pose();
  private gap = 0;
  /** what the source showed in the last image */
  private readonly source = new Pose();
  private readonly x = vec(COUNT);
  private readonly v = vec(COUNT);
  private t = 1;
  private time = 1;
  private wait = false;
  private fresh = true;

  reset() { this.t = this.time = 1; this.wait = false; this.fresh = true; }

  /** the source changes in this image; `time` = seconds given to the transition */
  start(time: number) { this.wait = true; this.time = time; }

  /** `out` = the source, plus what is left of the last difference */
  apply(out: Pose, source: Pose, dt: number) {
    if (this.fresh) {
      this.fresh = false; this.wait = false; this.t = this.time = 1;
      out.copy(source); this.last.copy(out); this.before.copy(out); this.source.copy(source); this.gap = 0;
      return;
    }
    if (this.wait) {
      this.wait = false;
      this.goOn(out, dt);
      this.t = -1; // the difference is measured in the next image
    } else {
      if (this.t < 0) { this.measure(source, dt); this.t = 0; }
      out.copy(source);
      if (this.t < this.time) this.fade(out, dt);
    }
    this.source.copy(source);
    if (dt > 0) { const o = this.before; this.before = this.last; this.last = o; this.gap = dt; }
    this.last.copy(out);
  }

  /** the drawn movement for one more image */
  private goOn(out: Pose, dt: number) {
    const { last, before, gap } = this;
    out.copy(last);
    const k = gap > 1e-6 ? Math.min(1.5, dt / gap) : 0;
    if (k <= 0) return;
    const turn = (q: Float64Array, p: Float64Array, i: number) => {
      qMulInv(r, 0, q, i, p, i); qToVector(a, 0, r, 0);
      qFromVector(r, 0, a[0] * k, a[1] * k, a[2] * k);
      qMul(q, i, r, 0, q, i); qNormalize(q, i);
    };
    for (let i = 0; i < NB; i++) turn(out.q, before.q, i * 4);
    for (let i = 0; i < 2; i++) turn(out.footQ, before.footQ, i * 4);
    for (let j = 0; j < 3; j++) out.p[j] += (last.p[j] - before.p[j]) * k;
    for (let j = 0; j < 6; j++) out.foot[j] += (last.foot[j] - before.foot[j]) * k;
  }

  /** difference between the last drawn pose and the last image of the source, and their speeds */
  private measure(now: Pose, dt: number) {
    const { x, v, last, before, gap, source } = this;
    for (let i = 0; i < NB; i++) this.joint(i * 3, last.q, before.q, source.q, now.q, i * 4, gap, dt);
    for (let i = 0; i < 2; i++) this.joint(FEET + i * 3, last.footQ, before.footQ, source.footQ, now.footQ, i * 4, gap, dt);
    const line = (o: number, l: Float64Array, p: Float64Array, f: Float64Array, n: Float64Array, count: number) => {
      for (let k = 0; k < count; k++) { x[o + k] = l[k] - f[k]; v[o + k] = (gap > 1e-6 ? (l[k] - p[k]) / gap : 0) - (dt > 1e-6 ? (n[k] - f[k]) / dt : 0); }
    };
    line(PELVIS, last.p, before.p, source.p, now.p, 3);
    line(ANKLES, last.foot, before.foot, source.foot, now.foot, 6);
  }

  private joint(o: number, last: Float64Array, before: Float64Array, from: Float64Array, to: Float64Array, i: number, gap: number, dt: number) {
    const { x, v } = this;
    qMulInv(r, 0, last, i, from, i); qToVector(x, o, r, 0);
    qMulInv(r, 0, last, i, before, i); qToVector(a, 0, r, 0);
    qMulInv(r, 0, to, i, from, i); qToVector(b, 0, r, 0);
    let l = 0;
    for (let k = 0; k < 3; k++) { const s = (gap > 1e-6 ? a[k] / gap : 0) - (dt > 1e-6 ? b[k] / dt : 0); v[o + k] = s; l += s * s; }
    l = Math.sqrt(l);
    if (l > MOST) for (let k = 0; k < 3; k++) v[o + k] *= MOST / l;
  }

  private fade(out: Pose, dt: number) {
    this.t += dt;
    const s = Math.min(1, this.t / this.time);
    if (s >= 1) return;
    const { x, v } = this, k = 1 - ease(s), g = s * (1 - s * s * (6 - s * (8 - 3 * s))) * this.time;
    const turn = (q: Float64Array, i: number, o: number) => {
      qFromVector(r, 0, x[o] * k + v[o] * g, x[o + 1] * k + v[o + 1] * g, x[o + 2] * k + v[o + 2] * g);
      qMul(q, i, r, 0, q, i);
    };
    for (let i = 0; i < NB; i++) turn(out.q, i * 4, i * 3);
    for (let i = 0; i < 2; i++) turn(out.footQ, i * 4, FEET + i * 3);
    for (let j = 0; j < 3; j++) out.p[j] += x[PELVIS + j] * k + v[PELVIS + j] * g;
    for (let j = 0; j < 6; j++) out.foot[j] += x[ANKLES + j] * k + v[ANKLES + j] * g;
  }
}

/** Same principle for a few numbers (correction of a hand, height of a foot): `value` follows `source`, and start() hides a change of the source. */
export class Passage {
  readonly value: Float64Array;
  readonly speed: Float64Array;
  private readonly source: Float64Array;
  private readonly x: Float64Array;
  private readonly v: Float64Array;
  private t = 1;
  private time = 1;
  private wait = false;
  private fresh = true;

  /** `most` = highest speed taken over from the last movement */
  constructor(private readonly n: number, private readonly most = Infinity) {
    this.value = vec(n); this.speed = vec(n); this.source = vec(n); this.x = vec(n); this.v = vec(n);
  }

  reset() { this.fresh = true; this.value.fill(0); this.speed.fill(0); }
  start(time: number) { this.wait = true; this.time = time; }
  /** part of the passage already done */
  get done() { return this.t < 0 ? 0 : Math.min(1, this.t / this.time); }

  follow(source: ArrayLike<number>, dt: number) {
    const { n, value, speed, x, v } = this;
    if (this.fresh) {
      this.fresh = false; this.wait = false; this.t = this.time = 1;
      for (let i = 0; i < n; i++) { value[i] = this.source[i] = source[i]; speed[i] = 0; }
      return;
    }
    if (dt <= 0) return;
    if (this.wait) {
      this.wait = false; this.t = -1;
      let l = 0;
      for (let i = 0; i < n; i++) l += speed[i] * speed[i];
      l = Math.sqrt(l);
      const k = l > this.most ? this.most / l : 1;
      for (let i = 0; i < n; i++) { speed[i] *= k; value[i] += speed[i] * dt; this.source[i] = source[i]; }
      return;
    }
    if (this.t < 0) {
      this.t = 0;
      for (let i = 0; i < n; i++) { x[i] = value[i] - this.source[i]; v[i] = speed[i] - (source[i] - this.source[i]) / dt; }
    }
    let k = 0, g = 0;
    if (this.t < this.time) {
      this.t += dt;
      const s = Math.min(1, this.t / this.time);
      k = 1 - ease(s); g = s >= 1 ? 0 : s * (1 - s * s * (6 - s * (8 - 3 * s))) * this.time;
    }
    for (let i = 0; i < n; i++) {
      const y = source[i] + x[i] * k + v[i] * g;
      speed[i] = (y - value[i]) / dt;
      value[i] = y; this.source[i] = source[i];
    }
  }
}
