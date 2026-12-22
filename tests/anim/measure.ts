/** Measures on the drawn bodies: what an eye would notice (sliding feet, jumps of a joint, inverted knees, feet under the floor, hands in the trunk). */
import type { AthleteAnimator } from '../../src/render/anim/animator';
import { B, FOOT, HAND, NB, flexion } from '../../src/render/anim/pose';
import { qMulInv, qRotate, qToVector, qUnrotate, vec } from '../../src/render/anim/quat';
import { BONE_NAMES } from '../../src/shared/skeleton';

export interface Worst { value: number; t: number; what: string; }

export class Measure {
  /** longest slide of a sole during one contact, m */
  readonly slide: Worst = { value: 0, t: 0, what: '' };
  /** slides of all the contacts, m */
  readonly slides: number[] = [];
  /** largest change of angular velocity of a bone between two images, rad/s */
  readonly jerk: Worst = { value: 0, t: 0, what: '' };
  /** same thing for the speed of the joints, m/s */
  readonly kick: Worst = { value: 0, t: 0, what: '' };
  /** fastest rotation of a bone, rad/s */
  readonly spin: Worst = { value: 0, t: 0, what: '' };
  /** smallest flexion of the knees and of the elbows, rad (negative = inverted) */
  readonly bend: Worst = { value: 9, t: 0, what: '' };
  /** deepest point of a sole under the floor, m */
  readonly under: Worst = { value: 0, t: 0, what: '' };
  /** deepest hand inside the trunk, m */
  readonly inside: Worst = { value: 0, t: 0, what: '' };
  /** largest angle of a wrist, rad */
  readonly events: Worst[] = [];

  private readonly w = vec(NB * 4);
  private readonly p = vec(NB * 3);
  private readonly om = vec(NB * 3);
  private readonly ve = vec(NB * 3);
  private readonly contact = [0, 0].map(() => ({ on: false, sum: 0, start: 0, heel: vec(3), ball: vec(3), x: 0, z: 0 }));
  private n = 0;

  constructor(private readonly keep = 0) {}

  private worst(o: Worst, value: number, t: number, what: string) {
    if (value > o.value) { o.value = value; o.t = t; o.what = what; }
  }

  /** `floor` = height of the feet of the player (jump) */
  add(a: AthleteAnimator, t: number, dt: number, floor = 0) {
    const { body } = a, rig = body.rig, { w, p, om, ve } = this, v = vec(3), q = vec(4), heel = vec(3), ball = vec(3);
    let worst = 0, name = '';
    for (let i = 0; i < NB; i++) {
      qMulInv(q, 0, body.w, i * 4, w, i * 4);
      qToVector(v, 0, q, 0);
      let j = 0, k = 0, s = 0;
      for (let c = 0; c < 3; c++) {
        const o = v[c] / dt, d = (body.p[i * 3 + c] - p[i * 3 + c]) / dt;
        j += (o - om[i * 3 + c]) ** 2; k += (d - ve[i * 3 + c]) ** 2; s += o * o;
        om[i * 3 + c] = o; ve[i * 3 + c] = d;
      }
      if (this.n > 1) {
        j = Math.sqrt(j); k = Math.sqrt(k);
        this.worst(this.jerk, j, t, BONE_NAMES[i]);
        this.worst(this.kick, k, t, BONE_NAMES[i]);
        if (j > worst) { worst = j; name = BONE_NAMES[i]; }
      }
      if (this.n > 0) this.worst(this.spin, Math.sqrt(s), t, BONE_NAMES[i]);
    }
    if (this.keep && worst > this.keep) this.events.push({ value: worst, t, what: name });
    w.set(body.w.subarray(0, NB * 4)); p.set(body.p.subarray(0, NB * 3));

    for (const b of [B.calfL, B.calfR, B.lowerarmL, B.lowerarmR]) {
      const f = flexion(body, b);
      if (f < this.bend.value) { this.bend.value = f; this.bend.t = t; this.bend.what = BONE_NAMES[b]; }
    }

    for (let f = 0; f < 2; f++) {
      body.point(heel, 0, FOOT[f], rig.heel, f * 3);
      body.point(ball, 0, FOOT[f], rig.ball, f * 3);
      const low = Math.min(heel[1], ball[1]), c = this.contact[f], foot = f ? 'right' : 'left';
      this.worst(this.under, floor - low, t, foot);
      const on = low < 0.008 && floor < 0.01;
      if (on && c.on && this.n > 0) {
        // the lowest point of the sole must stay where it is; between the heel and the ball of the foot, both count
        const k = Math.max(0, Math.min(1, 0.5 + (ball[1] - heel[1]) / 0.02));
        c.x += (heel[0] - c.heel[0]) * k + (ball[0] - c.ball[0]) * (1 - k); c.z += (heel[2] - c.heel[2]) * k + (ball[2] - c.ball[2]) * (1 - k);
        c.sum = Math.max(c.sum, Math.hypot(c.x, c.z));
      }
      if (on && !c.on) { c.on = true; c.sum = 0; c.x = c.z = 0; c.start = t; }
      if (!on && c.on) this.lift(f, t);
      c.heel.set(heel); c.ball.set(ball);
    }

    for (let s = 0; s < 2; s++) {
      body.point(v, 0, HAND[s], rig.palmCentre, s * 3);
      const lowY = body.p[1], top = body.p[B.neck * 3 + 1];
      // only an upright trunk: on the floor the section is not horizontal any more
      if (v[1] < lowY || v[1] > top || top - lowY < 0.35) continue;
      const k = (v[1] - lowY) / (top - lowY), cx = body.p[0] + (body.p[B.neck * 3] - body.p[0]) * k, cz = body.p[2] + (body.p[B.neck * 3 + 2] - body.p[2]) * k;
      qUnrotate(q, 0, body.w, (k > 0.5 ? B.chest : B.pelvis) * 4, v[0] - cx, 0, v[2] - cz);
      const wide = (0.155 + 0.03 * k) * rig.scale, deep = (q[2] > 0 ? 0.12 : 0.1) * rig.scale, e = Math.hypot(q[0] / wide, q[2] / deep);
      if (e < 1) this.worst(this.inside, (1 - e) * deep, t, s ? 'right' : 'left');
    }
    void qRotate;
    this.n++;
  }

  private lift(f: number, t: number) {
    const c = this.contact[f];
    c.on = false;
    // brushing the floor for one image is not a contact
    if (t - c.start < 0.03) return;
    this.slides.push(c.sum);
    this.worst(this.slide, c.sum, c.start, f ? 'right' : 'left');
  }

  end(t: number) { for (let f = 0; f < 2; f++) if (this.contact[f].on) this.lift(f, t); }
}
