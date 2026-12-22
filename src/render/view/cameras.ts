/**
 * The cameras used to play. All of them are driven like a real operator: springs instead of rigid links, anticipation in the
 * direction of the attack, the narrowest frame that keeps what matters (ball, goal under attack, athletes of this device).
 *
 *   tv, tvClose : on the side of the benches (+Z), the main cameras of a broadcast
 *   behind      : behind the attack, looks at the goal; flies to the other side when the ball changes hands
 *   player      : third person, behind the athlete of the first controller of this device
 *   keeper      : behind the net, for a human goalkeeper who faces a seven metre throw
 *   thrower     : behind the shoulder of a human who takes a seven metre throw
 */
import { Act } from '../../shared/actions';
import { COURT, GOAL } from '../../shared/constants';
import type { CameraMode } from '../../shared/contracts';
import { clamp, clamp01, lerp, smooth, wrapAngle } from '../../shared/math';
import { Phase } from '../../shared/types';
import type { FrameState, PlayerFrame } from '../../shared/types';
import {
  AngleSpring, aimAt, copyPose, createPose, fitFrame, fovOfTan, keepInside, mixPose, projectPoint, Spring, sway, tanHalf,
} from './framing';
import type { CameraPose, FrameLimits, Interest, Projected } from './framing';

export type RigName = CameraMode | 'keeper' | 'thrower';

/** what every rig needs to know about this instant, computed once per image */
interface Situation {
  frame: FrameState;
  dt: number;
  time: number;
  aspect: number;
  zoom: number;
  /** slots of the athletes played on this device */
  slots: readonly number[];
  /** direction of the attack on x, and the goal under attack */
  dir: number;
  goalX: number;
  /** direction of the last seven metre throw: the possession may already have changed while its camera is still there */
  throwDir: number;
  /** 0 = the ball is far from the goal under attack, 1 = set attack in front of it (smoothed) */
  siege: number;
  /** direction of the attack, smoothed between -1 and 1 */
  lead: number;
  /** ball, and its speed on the floor smoothed like the eye of an operator */
  bx: number; by: number; bz: number;
  vx: number; vz: number;
  /** first image, or a jump in time: the rigs take their ideal position at once */
  cut: boolean;
}

/** the operators follow the ball up to a step behind the lines of the court */
const OUT_X = COURT.halfLength + 0.9, OUT_Z = COURT.halfWidth + 0.7;

const ramp = (v: number, from: number, to: number) => smooth(clamp01((v - from) / (to - from)));

/** list of points of interest without allocation */
class Interests {
  readonly list: Interest[] = Array.from({ length: 48 }, () => ({ x: 0, y: 0, z: 0, weight: 0 }));
  count = 0;
  clear(): this { this.count = 0; return this; }
  add(x: number, y: number, z: number, weight: number): this {
    if (weight <= 0.001 || this.count >= this.list.length) return this;
    const p = this.list[this.count++];
    p.x = x; p.y = y; p.z = z; p.weight = Math.min(1, weight);
    return this;
  }
  /** feet and raised hands of an athlete */
  athlete(p: PlayerFrame, weight: number): this {
    return this.add(p.x, Math.max(0, p.y - 0.1), p.z, weight).add(p.x, p.y + 2.15, p.z, weight);
  }
  goal(x: number, weight: number): this {
    for (const z of [-GOAL.halfWidth - 0.1, GOAL.halfWidth + 0.1]) this.add(x, 0, z, weight).add(x, GOAL.height + 0.15, z, weight);
    return this;
  }
}

abstract class Rig {
  protected readonly ideal = createPose();
  protected readonly points = new Interests();
  readonly pose = createPose();
  abstract update(s: Situation): void;

  /**
   * The ball may not leave the picture: the closer it is to the edge, the more it pulls the camera. `u`, `v` = part of the half
   * picture where it starts to pull. The turn is limited to the speed of a real tripod.
   */
  protected holdBall(s: Situation, yaw: Spring, pitch: Spring, u: number, v: number): void {
    const p = this.pose;
    projectPoint(p, s.aspect, s.bx, s.by, s.bz, seen);
    const au = Math.abs(seen.u), av = Math.abs(seen.v);
    if (seen.depth < 0.5 || (au <= u && av <= v)) return;
    const soft = (d: number, from: number, room: number) => (d <= from ? d : from + room * (1 - Math.exp((from - d) / room)));
    const turn = keepInside(p, s.aspect, s.bx, s.by, s.bz, soft(au, u, 0.92 - u), soft(av, v, 0.9 - v));
    const most = s.cut ? 9 : 2.6 * s.dt;
    const dy = clamp(turn.yaw, -most, most), dp = clamp(turn.pitch, -most, most);
    p.yaw += dy; p.pitch += dp;
    yaw.x += dy; pitch.x += dp;
  }
}

const seen: Projected = { u: 0, v: 0, depth: 0 };

/* ------------------------------------------------------------------ */
/* Television: tv, tvClose                                              */
/* ------------------------------------------------------------------ */

interface OperatorStyle {
  y: number;
  z: number;
  /** part of the lateral movement of the play followed by the tripod, and its limit in metres */
  slide: number;
  slideMax: number;
  /** height of the picture in metres at the place of the action, [narrowest, widest]: on the run, during a set attack */
  run: [number, number];
  siege: [number, number];
  /** how much the attackers without the ball are kept in the picture of a set attack */
  others: number;
  /** metres of free space in front of the ball on the run */
  lead: number;
}

// tvClose stands high enough to see the near wing above the coach, who walks along the side line
const OPERATORS: Record<'tv' | 'tvClose', OperatorStyle> = {
  tv: { y: 9.2, z: 22.5, slide: 0.16, slideMax: 3, run: [11.4, 14.5], siege: [9.5, 13.4], others: 0.95, lead: 3.6 },
  tvClose: { y: 6.4, z: 15.7, slide: 0.52, slideMax: 9.5, run: [8.4, 11.2], siege: [7.2, 10.2], others: 0.66, lead: 2.8 },
};

class OperatorRig extends Rig {
  private readonly yaw = new AngleSpring(-Math.PI / 2);
  private readonly pitch = new Spring(-0.35);
  /** logarithm of the zoom: a constant speed of the zoom looks constant */
  private readonly scale = new Spring(Math.log(tanHalf(26)));
  private readonly place = new Spring(0);
  private readonly limits: FrameLimits = { minTan: 0.1, maxTan: 0.3, marginX: 0.08, marginBottom: 0.1, marginTop: 0.18 };
  private readonly anchor = { x: 0, y: 1, z: 0 };

  constructor(private readonly style: OperatorStyle) { super(); }

  update(s: Situation): void {
    const { frame, dt, aspect } = s;
    const st = this.style, a = this.anchor, points = this.points.clear();
    const throwAlone = frame.phase === Phase.SevenMetre || frame.phase === Phase.Shootout;
    const still = frame.phase === Phase.Timeout || frame.phase === Phase.HalfTime || frame.phase === Phase.FullTime || frame.phase === Phase.Intro;
    let near = lerp(st.run[0], st.siege[0], s.siege), wide = lerp(st.run[1], st.siege[1], s.siege);

    if (still) {
      a.x = 0; a.y = 1.2; a.z = 0;
      near = wide = st.run[1];
    } else if (throwAlone) {
      a.x = s.goalX - s.dir * 4.2; a.y = 1.1; a.z = 0;
      near = st.siege[0] * 0.66; wide = st.siege[1];
      points.add(s.bx, s.by, s.bz, 1).goal(s.goalX, 1).add(s.goalX - s.dir * 8.2, 0, 0.6, 1).add(s.goalX - s.dir * 8.2, 2, 0, 1);
    } else {
      // on the run: the ball where it will be when the camera has turned, plus free space in the direction of the attack
      const ahead = 0.62;
      const rx = clamp(s.bx + s.vx * ahead + s.lead * st.lead, -17.5, 17.5), rz = clamp(s.bz + s.vz * ahead * 0.6, -9, 9) * 0.7;
      // set attack: a calm picture built on the goal and the free throw line; only the ball that goes far away moves it
      const sx = s.goalX - s.dir * 7.8, sz = s.bz * 0.15 + 1.1;
      a.x = lerp(rx, sx, s.siege); a.y = 1; a.z = lerp(rz, sz, s.siege);
      points.add(s.bx, Math.min(s.by, 5), s.bz, 1).goal(s.goalX, s.siege);
      const others = st.others * s.siege;
      for (const p of frame.players) {
        if (!p.on) continue;
        if (s.slots.includes(p.slot)) {
          const far = Math.hypot(p.x - s.bx, p.z - s.bz);
          points.athlete(p, 1 - ramp(far, 13, 20));
        } else if (p.slot % 7 !== 0 && frame.teams[p.side].dir === s.dir) {
          // the ball may leave for a counter-attack while somebody is still at the other end
          points.athlete(p, others * (1 - ramp(Math.abs(p.x - s.goalX), 13, 17)));
        }
      }
    }

    // the tripod
    const x = clamp(a.x * st.slide, -st.slideMax, st.slideMax);
    if (s.cut) this.place.set(x); else this.place.step(x, 1.1, dt);
    const ideal = this.ideal;
    ideal.x = this.place.x; ideal.y = st.y; ideal.z = st.z;

    const distance = Math.hypot(a.x - ideal.x, a.y - ideal.y, a.z - ideal.z);
    // a narrow screen shows less of the width: opens the frame instead of cutting the wings
    const narrow = clamp(1.7 / aspect, 0.94, 1.45);
    this.limits.minTan = near / 2 / distance / s.zoom;
    this.limits.maxTan = (wide * narrow) / 2 / distance / s.zoom;
    fitFrame(ideal, aspect, a, points.list, points.count, this.limits);

    if (s.cut) {
      this.yaw.set(ideal.yaw); this.pitch.set(ideal.pitch); this.scale.set(Math.log(tanHalf(ideal.fov)));
    } else {
      // calm hand while the action stays in the middle, quick when it runs towards the edge
      const now = projectPoint(this.pose, aspect, s.bx + s.vx * 0.25, 1, s.bz, seen);
      const urgency = ramp(Math.abs(now.u), 0.42, 0.95);
      this.yaw.step(ideal.yaw, lerp(2.1, 6.5, urgency), dt);
      this.pitch.step(ideal.pitch, lerp(1.9, 4.5, urgency), dt);
      const target = Math.log(tanHalf(ideal.fov));
      this.scale.step(target, target > this.scale.x ? 2 : 1.15, dt);
    }

    const pose = this.pose;
    copyPose(ideal, pose);
    pose.yaw = this.yaw.x; pose.pitch = this.pitch.x; pose.fov = fovOfTan(Math.exp(this.scale.x));
    if (!still) this.holdBall(s, this.yaw, this.pitch, 0.72, 0.68);
  }
}

/* ------------------------------------------------------------------ */
/* Behind the attack                                                    */
/* ------------------------------------------------------------------ */

class BehindRig extends Rig {
  /**
   * Angle of the axis of the camera, between -PI (attack towards -x) and 0 (towards +x). It is never wrapped: to change side the
   * camera always turns on the side of the benches, over nothing that could hide the court.
   */
  private readonly turn = new Spring(0);
  private readonly fx = new Spring(0);
  private readonly fz = new Spring(0);
  private readonly yaw = new AngleSpring(0);
  private readonly pitch = new Spring(-0.25);
  private readonly scale = new Spring(Math.log(tanHalf(40)));
  private side = 0;
  private wish = 0;
  private wishTime = 0;
  private readonly limits: FrameLimits = { minTan: tanHalf(37), maxTan: tanHalf(48), marginX: 0.06, marginBottom: 0.06, marginTop: 0.12 };
  private readonly anchor = { x: 0, y: 1, z: 0 };

  update(s: Situation): void {
    const { dt, frame } = s;
    // the camera changes side for a real change of possession, not for a ball touched by a defender
    if (s.cut || !this.side) { this.side = s.dir; this.wishTime = 0; }
    if (s.dir !== this.side) {
      if (this.wish !== s.dir) { this.wish = s.dir; this.wishTime = 0; }
      this.wishTime += dt;
      if (this.wishTime > 0.4) { this.side = s.dir; this.wishTime = 0; }
    } else this.wishTime = 0;
    const side = this.side;
    const angle = side > 0 ? 0 : -Math.PI;
    const goalX = COURT.halfLength * side;
    const depth = Math.max(0, COURT.halfLength - s.bx * side);
    const throwAlone = frame.phase === Phase.SevenMetre || frame.phase === Phase.Shootout;
    // follows the ball without copying each of its movements
    const wantX = throwAlone ? goalX - side * 7.5 : s.bx + clamp(s.vx * 0.25, -2.5, 2.5), wantZ = throwAlone ? 0 : s.bz * 0.62;
    if (s.cut) { this.turn.set(angle); this.fx.set(wantX); this.fz.set(wantZ); }
    this.turn.step(angle, 2.7, dt); this.fx.step(wantX, 3.4, dt); this.fz.step(wantZ, 2.2, dt);

    const across = Math.sin(this.turn.x) ** 2;                    // 1 in the middle of the flight to the other side
    const back = lerp(7.3, 8.3, ramp(depth, 9, 18)) + across * 3.5;
    const ideal = this.ideal;
    ideal.x = clamp(this.fx.x - Math.cos(this.turn.x) * back, -21.6, 21.6);
    ideal.z = clamp(this.fz.x - Math.sin(this.turn.x) * back, -10.5, 13);
    ideal.y = lerp(3.9, 4.7, ramp(depth, 9, 22)) + across * 2.6;

    const a = this.anchor, points = this.points.clear();
    const look = Math.min(depth * 0.62, 9);
    a.x = lerp(this.fx.x, s.bx, 0.5) + side * look * (1 - across); a.z = this.fz.x * lerp(0.75, 0.45, clamp01(1 - depth / 20)); a.y = 0.9;
    points.add(s.bx, Math.min(4, s.by), s.bz, 1).goal(goalX, ramp(depth, 30, 20) * (1 - across));
    for (const p of frame.players) {
      if (!p.on || p.slot % 7 === 0) continue;
      const mine = s.slots.includes(p.slot);
      if (!mine && frame.teams[p.side].dir !== side) continue;
      const ahead = (p.x - ideal.x) * side;
      const holder = p.slot === frame.ball.owner;
      points.athlete(p, (mine || holder ? 1 : 0.55 * s.siege) * ramp(ahead, 1.5, 4.5) * (1 - across));
    }
    this.limits.minTan = tanHalf(37) / s.zoom;
    this.limits.maxTan = tanHalf(48) / s.zoom;
    fitFrame(ideal, s.aspect, a, points.list, points.count, this.limits);
    if (s.cut) { this.yaw.set(ideal.yaw); this.pitch.set(ideal.pitch); this.scale.set(Math.log(tanHalf(ideal.fov))); }
    // during the flight the camera keeps looking at the ball; otherwise the picture must be steady to aim
    this.yaw.step(ideal.yaw, lerp(3.6, 9, across), dt); this.pitch.step(ideal.pitch, 3.6, dt); this.scale.step(Math.log(tanHalf(ideal.fov)), 1.8, dt);
    copyPose(ideal, this.pose);
    this.pose.yaw = this.yaw.x; this.pose.pitch = this.pitch.x; this.pose.fov = fovOfTan(Math.exp(this.scale.x));
    this.holdBall(s, this.yaw, this.pitch, 0.74, 0.8);
  }
}

/* ------------------------------------------------------------------ */
/* Third person                                                        */
/* ------------------------------------------------------------------ */

class PlayerRig extends Rig {
  private readonly heading = new AngleSpring(0);
  private readonly px = new Spring(0);
  private readonly py = new Spring(0);
  private readonly pz = new Spring(0);
  private readonly speed = new Spring(0);
  private slot = -1;
  private readonly before = createPose();
  private blend = 1;

  update(s: Situation): void {
    const { dt, frame } = s;
    const p = frame.players[s.slots[0] ?? -1] ?? frame.players[frame.ball.owner] ?? frame.players[3];
    let cut = s.cut;
    // another athlete is controlled: glides to him, but over a long distance a cut is clearer than a flight through the bodies
    if (this.slot !== p.slot) {
      if (this.slot >= 0 && !cut) {
        copyPose(this.pose, this.before);
        this.blend = Math.hypot(p.x - this.px.x, p.z - this.pz.x) < 12 ? 0 : 1;
      }
      this.slot = p.slot;
      this.px.set(p.x); this.py.set(p.y); this.pz.set(p.z);
    }
    const attack = frame.teams[p.side].dir === s.dir;
    // in attack the goal is always in front; in defence the ball. The centre of attention never turns around him when he is close to it
    const tx = attack ? s.goalX : s.bx, tz = attack ? lerp(0, s.bz, 0.22) : s.bz;
    const dx = tx - p.x, dz = tz - p.z, d = Math.hypot(dx, dz);
    const wanted = d > (attack ? 1.5 : 2.6) ? Math.atan2(dz, dx) : this.heading.x;
    if (cut) { this.heading.set(wanted); this.px.set(p.x); this.py.set(p.y); this.pz.set(p.z); this.blend = 1; }
    this.heading.step(wanted, 2.5, dt);
    this.px.step(p.x + p.vx * 0.1, 11, dt); this.py.step(p.y, 9, dt); this.pz.step(p.z + p.vz * 0.1, 11, dt);
    this.speed.step(Math.hypot(p.vx, p.vz), 2.5, dt);

    const fast = ramp(this.speed.x, 4.5, 8);
    const c = Math.cos(this.heading.x), n = Math.sin(this.heading.x);
    const back = (3.7 + fast * 0.5) / Math.sqrt(s.zoom), side = 0.55;
    const ideal = this.ideal;
    const x = this.px.x - c * back - n * side, z = this.pz.x - n * back + c * side;
    ideal.x = clamp(x, -22.4, 22.4); ideal.z = clamp(z, -11.7, 11.7);
    // squeezed against the boards: goes up instead of into the back of the athlete
    const squeezed = Math.hypot(x - ideal.x, z - ideal.z);
    ideal.y = 2.3 + this.py.x * 0.55 + Math.min(1.6, squeezed * 0.55);
    aimAt(ideal, this.px.x + c * 3.4, 1.25 + this.py.x * 0.6, this.pz.x + n * 3.4);
    ideal.roll = 0; ideal.fov = 54 + fast * 5; ideal.focus = null;
    this.blend = Math.min(1, this.blend + dt / 0.45);
    if (this.blend < 1) mixPose(this.before, ideal, smooth(this.blend), this.pose); else copyPose(ideal, this.pose);
  }
}

/* ------------------------------------------------------------------ */
/* Seven metre throw played by a human                                  */
/* ------------------------------------------------------------------ */

class KeeperRig extends Rig {
  private readonly z = new Spring(0);
  update(s: Situation): void {
    const out = s.throwDir, goalX = COURT.halfLength * out;           // the court is on the side of -out
    const keeper = s.frame.players[this.slotOf(s, -out)];
    const z = keeper?.on ? keeper.z * 0.3 : 0;
    if (s.cut) this.z.set(z); else this.z.step(z, 4, s.dt);
    const p = this.pose;
    // above the first row of the stands: the thrower is visible from the knees up over the goalkeeper, and the whole goal mouth under them
    p.x = goalX + out * 4.2; p.y = 4.3; p.z = this.z.x;
    aimAt(p, goalX - out * 3.6, 0.55, 0);
    p.fov = fovOfTan((0.42 * clamp(1.7 / s.aspect, 0.92, 1.3)) / s.zoom); p.roll = 0; p.focus = null;
  }
  /** goalkeeper of the team that attacks towards `dir` */
  private slotOf(s: Situation, dir: number): number { return s.frame.teams[0].dir === dir ? 0 : 7; }
}

class ThrowerRig extends Rig {
  private readonly push = new Spring(0);
  update(s: Situation): void {
    const out = s.throwDir, goalX = COURT.halfLength * out;
    const p = this.pose;
    const thrower = s.frame.players[s.frame.ball.owner];
    // on the side of the free arm, so that neither the arm nor the head hides the goal
    const hand = (thrower?.hand ?? 'R') === 'R' ? 1 : -1;
    const armed = thrower && thrower.act === Act.Shot7m ? 1 : 0;
    if (s.cut) this.push.set(0); else this.push.step(armed, 2.4, s.dt);
    p.x = goalX - out * (COURT.sevenMetre + 4.1 - this.push.x * 0.5); p.y = 2.55; p.z = -out * hand * 1.05;
    aimAt(p, goalX, 1.02, -out * hand * 0.12);
    p.fov = fovOfTan((0.285 * clamp(1.7 / s.aspect, 0.92, 1.3)) / s.zoom); p.roll = 0; p.focus = null;
  }
}

/* ------------------------------------------------------------------ */
/* Directions of the sticks                                             */
/* ------------------------------------------------------------------ */

/** beyond this angle the picture has really changed (other side, other camera) and the stick must be released first */
const JUMP = 0.75;

/**
 * Floor directions of the top and of the right of the screen. They follow the slow movements of the camera, but when the view jumps
 * (change of side, other camera) an athlete who runs with the stick held keeps his run: the new directions wait until the stick is
 * released or clearly turned.
 */
export class ScreenAxes {
  readonly up: [number, number] = [0, -1];
  readonly right: [number, number] = [1, 0];
  private yaw = -Math.PI / 2;
  private locked = false;
  private readonly heldAngles: (number | null)[] = [];

  /** `sticks`: wanted directions of the humans of this device in the world, null when released */
  update(cameraYaw: number, sticks: readonly ({ x: number; z: number } | null)[], dt: number): void {
    let held = false, turned = false;
    for (let i = 0; i < sticks.length; i++) {
      const s = sticks[i];
      if (!s) { this.heldAngles[i] = null; continue; }
      held = true;
      const angle = Math.atan2(s.z, s.x) - this.yaw;                  // direction on the stick itself
      if (!this.locked || this.heldAngles[i] == null) this.heldAngles[i] = angle;
      else if (Math.abs(wrapAngle(angle - this.heldAngles[i]!)) > 0.8) turned = true;
    }
    const gap = wrapAngle(cameraYaw - this.yaw);
    if (!held || turned) { this.yaw = cameraYaw; this.locked = false; this.heldAngles.length = 0; }
    else if (this.locked) { if (Math.abs(gap) < 0.12) this.locked = false; }
    else if (Math.abs(gap) > JUMP) this.locked = true;
    else this.yaw = wrapAngle(this.yaw + clamp(gap, -1.2 * dt, 1.2 * dt));   // a pan of the operator: at most 70 degrees per second
    const c = Math.cos(this.yaw), n = Math.sin(this.yaw);
    this.up[0] = c; this.up[1] = n;
    this.right[0] = -n; this.right[1] = c;
  }

  reset(cameraYaw: number): void { this.locked = false; this.heldAngles.length = 0; this.yaw = cameraYaw; this.update(cameraYaw, [], 0); }
}

/* ------------------------------------------------------------------ */
/* Choice of the rig                                                    */
/* ------------------------------------------------------------------ */

export interface LocalPlayer {
  /** index in MatchConfig.controllers */
  controller: number;
  manualKeeper: boolean;
}

export class GameCamera {
  readonly pose = createPose();
  readonly axes = new ScreenAxes();
  /** rig that draws the picture */
  rig: RigName = 'tv';
  private readonly rigs: Record<RigName, Rig> = {
    tv: new OperatorRig(OPERATORS.tv), tvClose: new OperatorRig(OPERATORS.tvClose), behind: new BehindRig(),
    player: new PlayerRig(), keeper: new KeeperRig(), thrower: new ThrowerRig(),
  };
  private mode: CameraMode = 'tv';
  private zoom = 1;
  private calm = false;
  private locals: LocalPlayer[] = [];
  /** the seven metre rig stays a moment after the throw */
  private linger = 0;
  private readonly from = createPose();
  private blend = 1;
  private blendTime = 1;
  private started = false;
  private time = 0;
  private readonly leadSpring = new Spring(1);
  private readonly siegeSpring = new Spring(0);
  private readonly speedX = new Spring(0);
  private readonly speedZ = new Spring(0);
  private readonly slots: number[] = [];
  private readonly sticks: ({ x: number; z: number } | null)[] = [];
  private givenSticks: ({ x: number; z: number } | null)[] | null = null;
  private readonly s: Situation = {
    frame: null as unknown as FrameState, dt: 0, time: 0, aspect: 16 / 9, zoom: 1, slots: this.slots, dir: 1, goalX: 20, throwDir: 1, siege: 0, lead: 1,
    bx: 0, by: 1, bz: 0, vx: 0, vz: 0, cut: true,
  };

  configure(mode: CameraMode, zoom: number, calm: boolean): void {
    this.mode = mode; this.zoom = clamp(zoom, 0.6, 1.6); this.calm = calm;
  }

  setLocals(list: LocalPlayer[]): void { this.locals = list; }

  /** wanted directions of the humans, when the loop gives them (more precise than what the frame tells) */
  noteSticks(sticks: ({ x: number; z: number } | null)[] | null): void { this.givenSticks = sticks; }

  /** next image without any smoothing (start of a match, jump in time) */
  reset(): void { this.started = false; }

  get direction(): number { return this.s.dir; }
  get siege(): number { return this.s.siege; }

  /** which rig should draw this instant */
  private choose(frame: FrameState, alone: boolean): RigName {
    if (alone) {
      const attackers = frame.teams[0].dir === this.s.throwDir ? 0 : 1;
      let keeper = false, thrower = false;
      for (const l of this.locals) {
        const slot = frame.controlled[l.controller] ?? -1;
        if (slot < 0) continue;
        if ((slot < 7 ? 0 : 1) === attackers) thrower = true;
        else if (l.manualKeeper) keeper = true;
      }
      // two humans face to face on the same screen: the neutral camera of the television
      if (keeper !== thrower) return keeper ? 'keeper' : 'thrower';
    } else if (this.linger > 0 && (this.rig === 'keeper' || this.rig === 'thrower')) return this.rig;
    // third person only makes sense for one human
    return this.mode === 'player' && this.locals.length !== 1 ? 'tv' : this.mode;
  }

  update(frame: FrameState, dt: number, aspect: number): CameraPose {
    const s = this.s, ball = frame.ball;
    const cut = !this.started;
    this.time += dt;
    s.frame = frame; s.dt = dt; s.time = this.time; s.aspect = aspect; s.zoom = this.zoom; s.cut = cut;
    // a ball that is brought back at once to the place of a restart does not whip the camera
    const jump = Math.hypot(ball.x - s.bx, ball.y - s.by, ball.z - s.bz), most = 48 * dt + 0.02;
    const k = cut || jump <= most ? 1 : most / jump;
    // a ball that flies out of the court is not followed into the stands: the action goes on with the athletes
    s.bx = clamp(s.bx + (ball.x - s.bx) * k, -OUT_X, OUT_X); s.by += (ball.y - s.by) * k; s.bz = clamp(s.bz + (ball.z - s.bz) * k, -OUT_Z, OUT_Z);

    this.slots.length = 0;
    for (const l of this.locals) {
      const slot = frame.controlled[l.controller] ?? -1;
      if (slot >= 0) this.slots.push(slot);
    }

    // direction of the attack. Just after a goal the operator stays on the goal, whoever will restart
    const celebrating = frame.phase === Phase.Goal && frame.phaseT < 1.7;
    if (cut || (!celebrating && frame.possession >= 0)) {
      s.dir = frame.teams[frame.possession === 1 ? 1 : 0].dir;
    }
    s.goalX = COURT.halfLength * s.dir;
    const depth = COURT.halfLength - s.bx * s.dir;
    const siege = frame.phase === Phase.Goal && !celebrating ? 0 : ramp(depth, 20.5, 13.5);
    const owner = frame.players[ball.owner];
    const vx = owner ? owner.vx : ball.vx, vz = owner ? owner.vz : ball.vz;
    if (cut) { this.leadSpring.set(s.dir); this.siegeSpring.set(siege); this.speedX.set(vx); this.speedZ.set(vz); }
    s.lead = this.leadSpring.step(s.dir, 2.2, dt);
    s.siege = clamp01(this.siegeSpring.step(siege, siege < this.siegeSpring.x ? 2.6 : 1.9, dt));
    s.vx = this.speedX.step(clamp(vx, -16, 16), 5, dt);
    s.vz = this.speedZ.step(clamp(vz, -12, 12), 5, dt);

    // the special view of a seven metre throw stays until the result is clear
    const alone = frame.phase === Phase.SevenMetre || frame.phase === Phase.Shootout;
    if (alone || cut) s.throwDir = s.dir;
    this.linger = alone ? 0.9 : Math.max(0, this.linger - dt);
    const wanted = this.choose(frame, alone);
    if (wanted !== this.rig || cut) {
      const special = wanted === 'keeper' || wanted === 'thrower' || this.rig === 'keeper' || this.rig === 'thrower';
      copyPose(this.pose, this.from);
      this.blendTime = 0.85;
      this.blend = cut || special ? 1 : 0;         // a cut for the seven metre views, a flight for a change in the settings
      this.rig = wanted;
      s.cut = true;
      this.rigs[wanted].update(s);
      s.cut = cut;
    } else this.rigs[this.rig].update(s);

    this.blend = Math.min(1, this.blend + dt / this.blendTime);
    if (this.blend < 1) mixPose(this.from, this.rigs[this.rig].pose, smooth(this.blend), this.pose);
    else copyPose(this.rigs[this.rig].pose, this.pose);
    if (!this.calm) {
      // the breath of the operator: about one pixel on a television
      const k = tanHalf(this.pose.fov) * 0.0022;
      this.pose.yaw += sway(this.time, 1) * k; this.pose.pitch += sway(this.time, 5) * k * 0.7;
    }

    this.readSticks(frame);
    if (cut) this.axes.reset(this.pose.yaw); else this.axes.update(this.rigs[this.rig].pose.yaw, this.sticks, dt);
    this.started = true;
    return this.pose;
  }

  private readSticks(frame: FrameState): void {
    this.sticks.length = 0;
    if (this.givenSticks) { this.sticks.push(...this.givenSticks); return; }
    // without the inputs: an athlete who wants to go somewhere has his stick held
    for (const slot of this.slots) {
      const p = frame.players[slot];
      this.sticks.push(p && Math.hypot(p.wx, p.wz) > 0.4 ? { x: p.wx, z: p.wz } : null);
    }
  }
}
