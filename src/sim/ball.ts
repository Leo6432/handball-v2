/**
 * The ball in the air: gravity, drag, Magnus effect, bounces with spin, posts and bar, nets, lines, and predictions.
 *
 * The posts stand on the outer edge of the goal line: x from 19.92 to 20.00, inner faces at z = +-1.5, bar from y = 2.00
 * to 2.08. A goal is scored when the whole ball is beyond x = 20.
 * Contacts with hands and bodies are not decided here: `stepBall` calls `touch` after each small step.
 */
import { BALL, COURT, DT, GOAL, GRAVITY } from '../shared/constants';
import { clamp } from '../shared/math';
import { TUNING, emit } from './world';
import type { BallBody, BallPath, Flying, World } from './world';

const R = BALL.radius;
const LINE = COURT.halfLength;
/** acceleration of the air = AIR * coefficient * speed² (air at 20 °C, 1.2 kg/m³) */
const AIR = (1.2 * Math.PI * R * R) / (2 * BALL.mass);
/** hollow sphere: inertia 2/3 m r², so a tangential impulse j changes the slip by 2.5 j */
const SLIP = 2.5;

/* ------------------------------------------------------------------ */
/* Free flight and floor                                               */
/* ------------------------------------------------------------------ */

/** Advances the ball by h seconds in the air: velocity first, then the position with the mean velocity (exact under gravity). */
export function fly(b: Flying, h: number): void {
  const v = Math.sqrt(b.vx * b.vx + b.vy * b.vy + b.vz * b.vz);
  const s = Math.sqrt(b.sx * b.sx + b.sy * b.sy + b.sz * b.sz);
  const drag = AIR * BALL.drag * v;
  let lift = 0;
  if (s > 2 && v > 1) {
    const ratio = (R * s) / v; // the lift grows with the spin ratio and saturates
    lift = (TUNING.ball.magnus * AIR * v * ratio) / (0.6 + 2.4 * ratio) / s;
  }
  const ax = -drag * b.vx + lift * (b.sy * b.vz - b.sz * b.vy);
  const ay = -GRAVITY - drag * b.vy + lift * (b.sz * b.vx - b.sx * b.vz);
  const az = -drag * b.vz + lift * (b.sx * b.vy - b.sy * b.vx);
  const vx = b.vx + ax * h, vy = b.vy + ay * h, vz = b.vz + az * h;
  b.x += (b.vx + vx) * 0.5 * h;
  b.y += (b.vy + vy) * 0.5 * h;
  b.z += (b.vz + vz) * 0.5 * h;
  b.vx = vx; b.vy = vy; b.vz = vz;
  const keep = 1 - TUNING.ball.spinLoss * h;
  b.sx *= keep; b.sy *= keep; b.sz *= keep;
}

/**
 * Friction of a contact on the skin of the ball. n = unit normal towards the ball, push = normal impulse per kilogram.
 * The spin and the velocity exchange until the contact point does not slip any more, within the limit of the friction.
 */
function rub(b: Flying, nx: number, ny: number, nz: number, push: number, friction: number): void {
  // velocity of the contact point: v + spin x (-R n)
  let ux = b.vx - R * (b.sy * nz - b.sz * ny);
  let uy = b.vy - R * (b.sz * nx - b.sx * nz);
  let uz = b.vz - R * (b.sx * ny - b.sy * nx);
  const un = ux * nx + uy * ny + uz * nz;
  ux -= un * nx; uy -= un * ny; uz -= un * nz;
  const slip = Math.sqrt(ux * ux + uy * uy + uz * uz);
  if (slip < 1e-6) return;
  const j = Math.min(((1 + TUNING.ball.grab) * slip) / SLIP, friction * push) / slip;
  const jx = -j * ux, jy = -j * uy, jz = -j * uz;
  b.vx += jx; b.vy += jy; b.vz += jz;
  const k = -1.5 / R; // (-R n) x j / (2/3 R²)
  b.sx += k * (ny * jz - nz * jy);
  b.sy += k * (nz * jx - nx * jz);
  b.sz += k * (nx * jy - ny * jx);
}

/** speed kept after a vertical impact on the floor */
const floorBounce = (impact: number) =>
  Math.max(TUNING.ball.bounceMin, BALL.restitution + TUNING.ball.bounceSoft - TUNING.ball.bounceFall * impact);

/** Floor contact. Returns the speed of the impact when the ball bounced, 0 otherwise. */
export function hitFloor(b: Flying, h: number): number {
  const T = TUNING.ball;
  if (b.y > R || b.vy > 0) return 0;
  const impact = -b.vy;
  if (impact < T.rollBelow) {
    // rolls: friction until the ball does not slip, then a slow loss of speed
    b.y = R;
    b.vy = 0;
    rub(b, 0, 1, 0, GRAVITY * h, T.friction);
    const keep = Math.max(0, 1 - (T.rollLoss * h) / Math.max(0.3, Math.hypot(b.vx, b.vz)) - 0.12 * h);
    b.vx *= keep; b.vz *= keep;
    b.sx *= keep; b.sy *= Math.max(0, 1 - 3 * h); b.sz *= keep;
    return 0;
  }
  const e = floorBounce(impact);
  b.y = R + (R - b.y) * e; // what went below the floor comes back
  b.vy = impact * e;
  rub(b, 0, 1, 0, impact * (1 + e), T.friction);
  return impact;
}

/* ------------------------------------------------------------------ */
/* Goals                                                               */
/* ------------------------------------------------------------------ */

const box = { nx: 0, ny: 0, nz: 0, depth: 0 };

/** Sphere against a box with rounded edges, all in the frame of one goal. True when they overlap, with the result in `box`. */
function sphereBox(x: number, y: number, z: number, x0: number, x1: number, y0: number, y1: number, z0: number, z1: number): boolean {
  const edge = TUNING.ball.frameEdge;
  const dx = x - clamp(x, x0 + edge, x1 - edge);
  const dy = y - clamp(y, y0 + edge, y1 - edge);
  const dz = z - clamp(z, z0 + edge, z1 - edge);
  const d2 = dx * dx + dy * dy + dz * dz;
  const reach = R + edge;
  if (d2 >= reach * reach || d2 < 1e-12) return false;
  const d = Math.sqrt(d2);
  box.nx = dx / d; box.ny = dy / d; box.nz = dz / d;
  box.depth = reach - d;
  return true;
}

const OUT = GOAL.halfWidth + GOAL.post, TOP = GOAL.height + GOAL.post;

/** Posts and crossbar of the goal on the side `end`. Returns the speed of the impact, 0 = no contact; `bar` in frameHit. */
export const frameHit = { bar: false };
export function hitFrame(b: Flying, end: number): number {
  const x = b.x * end - LINE; // 0 on the outer edge of the goal line, negative on the court
  if (x < -GOAL.post - R || x > R || b.y > TOP + R || Math.abs(b.z) > OUT + R) return 0;
  let hit = 0;
  const side = b.z >= 0 ? 1 : -1;
  frameHit.bar = false;
  if (sphereBox(x, b.y, b.z * side, -GOAL.post, 0, -1, TOP, GOAL.halfWidth, OUT)) hit = bounceOnFrame(b, end, side);
  if (hit === 0 && sphereBox(x, b.y, b.z, -GOAL.post, 0, GOAL.height, TOP, -OUT, OUT)) {
    hit = bounceOnFrame(b, end, 1);
    frameHit.bar = hit > 0;
  }
  return hit;
}

function bounceOnFrame(b: Flying, end: number, side: number): number {
  const nx = box.nx * end, ny = box.ny, nz = box.nz * side;
  b.x += nx * box.depth; b.y += ny * box.depth; b.z += nz * box.depth;
  const vn = b.vx * nx + b.vy * ny + b.vz * nz;
  if (vn >= 0) return 0;
  const j = -(1 + TUNING.ball.frameBounce) * vn;
  b.vx += j * nx; b.vy += j * ny; b.vz += j * nz;
  rub(b, nx, ny, nz, j, TUNING.ball.frameFriction);
  return -vn;
}

/** depth of the back net at a height (deeper on the floor) */
const netDepth = (y: number) => GOAL.depthBottom + (GOAL.depthTop - GOAL.depthBottom) * clamp(y / GOAL.height, 0, 1);
const NET_SIDE = GOAL.halfWidth + GOAL.post / 2, NET_TOP = GOAL.height + GOAL.post / 2;

/** soft wall: pushes along the normal n while the ball is `depth` metres inside the net */
function pushNet(b: Flying, nx: number, ny: number, nz: number, depth: number, h: number): number {
  const T = TUNING.ball;
  const vn = b.vx * nx + b.vy * ny + b.vz * nz;
  const pull = Math.max(0, T.netSpring * depth - (vn < 0 ? T.netDamp : T.netDamp * 0.35) * vn);
  const dv = Math.min(pull * h, vn < 0 ? -vn + 0.6 : 0.6); // a net gives almost nothing back
  b.vx += dv * nx; b.vy += dv * ny; b.vz += dv * nz;
  const keep = Math.max(0, 1 - T.netDrag * h);
  const tn = b.vx * nx + b.vy * ny + b.vz * nz;
  b.vx = tn * nx + (b.vx - tn * nx) * keep;
  b.vy = tn * ny + (b.vy - tn * ny) * keep;
  b.vz = tn * nz + (b.vz - tn * nz) * keep;
  b.sx *= keep; b.sy *= keep; b.sz *= keep;
  return vn < 0 ? -vn : 0;
}

/** Net of the goal in which the ball is (inside), or against which it comes from outside. Returns the speed of the contact. */
function hitNet(b: BallBody, h: number): number {
  const end = b.x >= 0 ? 1 : -1;
  const x = b.x * end - LINE;
  if (x < 0) { // between the posts only the frame can touch it
    if (x < -R) b.inGoal = 0;
    return 0;
  }
  const side = b.z >= 0 ? 1 : -1;
  if (b.inGoal === end) return insideNet(b, end, side, x, h);
  if (x > GOAL.depthBottom + R || b.y > NET_TOP + R || Math.abs(b.z) > NET_SIDE + R) return 0;
  // from outside: the closest side of the net stops the ball
  const back = netDepth(b.y) + R - x, lateral = NET_SIDE + R - Math.abs(b.z), roof = NET_TOP + R - b.y;
  if (back <= 0 || lateral <= 0 || roof <= 0) return 0;
  if (lateral <= roof && lateral <= back) return pushNet(b, 0, 0, side, lateral, h);
  return roof <= back ? pushNet(b, 0, 1, 0, roof, h) : pushNet(b, end, 0, 0, back, h);
}

/** The net holds the ball from the inside, and never gives way by more than a quarter of a metre. */
function insideNet(b: Flying, end: number, side: number, x: number, h: number): number {
  const most = 0.25, depth = netDepth(b.y);
  const back = x + R - depth, lateral = Math.abs(b.z) + R - NET_SIDE, roof = b.y + R - NET_TOP;
  let speed = 0;
  if (back > 0) speed = pushNet(b, -end, 0, 0, back, h);
  if (lateral > 0) speed = Math.max(speed, pushNet(b, 0, 0, -side, lateral, h));
  if (roof > 0) speed = Math.max(speed, pushNet(b, 0, -1, 0, roof, h));
  if (back > most) { b.x = end * (LINE + depth - R + most); b.vx = Math.min(0, b.vx * end) * end; }
  if (lateral > most) { b.z = side * (NET_SIDE - R + most); b.vz = Math.min(0, b.vz * side) * side; }
  if (roof > most) { b.y = NET_TOP - R + most; b.vy = Math.min(0, b.vy); }
  return speed;
}

/** Boards and safety nets around the run-off area keep the ball near the court. A dead ball does not come back far. */
function hitWalls(b: BallBody, h: number): void {
  const mx = LINE + COURT.runOffX - R, mz = COURT.halfWidth + COURT.runOffZ - R, dead = b.state === 'dead';
  const e = dead ? TUNING.ball.deadBounce : TUNING.ball.wallBounce, keep = dead ? 0.45 : 0.8;
  if (Math.abs(b.x) > mx) { b.x = Math.sign(b.x) * mx; if (b.vx * b.x > 0) { b.vx *= -e; b.vz *= keep; b.vy *= keep; } }
  if (Math.abs(b.z) > mz) { b.z = Math.sign(b.z) * mz; if (b.vz * b.z > 0) { b.vz *= -e; b.vx *= keep; b.vy *= keep; } }
  if (dead && (Math.abs(b.x) > LINE || Math.abs(b.z) > COURT.halfWidth)) { // the people around the court stop it
    const slow = Math.max(0, 1 - 1.6 * h);
    b.vx *= slow; b.vz *= slow;
  }
}

/* ------------------------------------------------------------------ */
/* One tick of a free ball                                             */
/* ------------------------------------------------------------------ */

/** contact of the ball with a body or a hand after a small step; true when it changed the flight */
export type Touch = (w: World) => boolean;

/** Moves a ball that nobody holds. The step is short enough never to jump over a post, a hand or the floor. */
export function stepBall(w: World, dt: number, touch: Touch): void {
  const b = w.ball;
  const speed = Math.sqrt(b.vx * b.vx + b.vy * b.vy + b.vz * b.vz);
  const n = clamp(Math.ceil((speed * dt) / TUNING.ball.maxStep), 2, 18);
  const h = dt / n;
  for (let i = 0; i < n; i++) {
    const x = b.x;
    fly(b, h);
    enterGoal(b, x);
    if (touch(w)) b.rev++;
    if (b.owner >= 0) return;
    const impact = hitFloor(b, h);
    if (impact > 0.8) {
      w.signals.floor = impact;
      emit(w, 'bounce', { x: b.x, y: 0, z: b.z, value: impact });
    }
    const end = b.x >= 0 ? 1 : -1;
    const frame = hitFrame(b, end);
    if (frame > 0) onFrame(w, frame);
    const net = hitNet(b, h);
    if (net > 0) onNet(w, net);
    hitWalls(b, h);
    watchLines(w, end);
  }
}

/** the ball passes between the posts, under the bar */
function enterGoal(b: BallBody, xBefore: number): void {
  const end = b.x >= 0 ? 1 : -1;
  if (xBefore * end <= LINE && b.x * end > LINE && Math.abs(b.z) < GOAL.halfWidth && b.y < GOAL.height) b.inGoal = end;
}

function onFrame(w: World, speed: number): void {
  const b = w.ball;
  b.rev++;
  w.signals.frame = true;
  if (w.time - b.frameAt > 0.12 && speed > 1) emit(w, 'frame', { x: b.x, y: b.y, z: b.z, value: speed, data: frameHit.bar ? 'bar' : 'post' });
  b.frameAt = w.time;
}

function onNet(w: World, speed: number): void {
  const b = w.ball;
  b.rev++;
  if (w.time - b.netAt > 0.3 && speed > 1.2) emit(w, 'net', { x: b.x, y: b.y, z: b.z, value: speed });
  b.netAt = w.time;
}

/** exact goal (whole ball over the line) and ball out of the court; judged once per ball by flow.ts */
function watchLines(w: World, end: number): void {
  const b = w.ball, s = w.signals;
  if (b.judged) return;
  const over = b.x * end - R - LINE;
  if (b.entering && b.flight && (over > 0 || Math.abs(b.z) - R > COURT.halfWidth)) return;
  b.entering = false;
  if (over > 0 && b.inGoal === end) {
    s.goal = end;
    b.judged = true;
  } else if (over > 0) {
    s.out = 'line';
  } else if (Math.abs(b.z) - R > COURT.halfWidth) {
    s.out = 'side';
  } else return;
  s.outX = b.x;
  s.outZ = b.z;
  b.judged = true;
}

/* ------------------------------------------------------------------ */
/* Predictions                                                         */
/* ------------------------------------------------------------------ */

/** 2.5 seconds: a long throw of the goalkeeper lasts 2 */
const PATH = 150;

export const createPath = (): BallPath => ({ rev: -1, t0: 0, n: 0, x: new Float32Array(PATH), y: new Float32Array(PATH), z: new Float32Array(PATH) });

const ghost: Flying = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, sx: 0, sy: 0, sz: 0 };

function copyFlying(a: Flying, out: Flying): Flying {
  out.x = a.x; out.y = a.y; out.z = a.z;
  out.vx = a.vx; out.vy = a.vy; out.vz = a.vz;
  out.sx = a.sx; out.sy = a.sy; out.sz = a.sz;
  return out;
}

/** Writes the future of the ball in `path`, floor bounces included, bodies and frame ignored. */
export function predict(b: Flying, path: BallPath, t0: number, rev: number): BallPath {
  copyFlying(b, ghost);
  path.t0 = t0;
  path.rev = rev;
  path.n = PATH;
  const h = DT / 2;
  for (let i = 0; i < PATH; i++) {
    path.x[i] = ghost.x; path.y[i] = ghost.y; path.z[i] = ghost.z;
    fly(ghost, h); hitFloor(ghost, h);
    fly(ghost, h); hitFloor(ghost, h);
  }
  return path;
}

/** The prediction of the free ball, computed again only when something touched it. */
export function pathOf(w: World): BallPath {
  const b = w.ball;
  const age = (w.time - b.path.t0) / DT;
  if (b.path.rev !== b.rev || age > PATH * 0.5) predict(b, b.path, w.time, b.rev);
  return b.path;
}

/** index of the sample of the path at a World.time (clamped) */
export const pathIndex = (p: BallPath, time: number) => clamp(Math.round((time - p.t0) / DT), 0, p.n - 1);

/* ------------------------------------------------------------------ */
/* Launch: which velocity brings the ball to a point                    */
/* ------------------------------------------------------------------ */

export interface Launch { vx: number; vy: number; vz: number; time: number; }

/**
 * Velocity (length `speed`) that brings the ball from p to the target through the real air, found by trial flights:
 * the aim point is corrected by the miss of the previous one. `spin` is the angular velocity given by the hand.
 */
export function solveLaunch(
  px: number, py: number, pz: number, tx: number, ty: number, tz: number, speed: number,
  sx: number, sy: number, sz: number, out: Launch,
): Launch {
  const dx = tx - px, dz = tz - pz;
  const flat = Math.max(0.2, Math.hypot(dx, dz));
  const ux = dx / flat, uz = dz / flat;
  let up = ty - py + (GRAVITY * flat * flat) / (2 * speed * speed);
  let side = 0;
  for (let k = 0; k < 4; k++) {
    up = Math.min(up, flat * 1.2); // steeper would be a waste: the throw is too long for this speed
    const l = speed / Math.sqrt(flat * flat + up * up + side * side);
    out.vx = (ux * flat - uz * side) * l;
    out.vy = up * l;
    out.vz = (uz * flat + ux * side) * l;
    ghost.x = px; ghost.y = py; ghost.z = pz;
    ghost.vx = out.vx; ghost.vy = out.vy; ghost.vz = out.vz;
    ghost.sx = sx; ghost.sy = sy; ghost.sz = sz;
    out.time = flyTo(ux, uz, px, pz, flat, false);
    up += ty - ghost.y;
    side -= -(ghost.x - px) * uz + (ghost.z - pz) * ux;
  }
  return out;
}

/** The same for a given flight time instead of a given speed: passes and lobs, whose arc depends on the time only. */
export function solveTimed(
  px: number, py: number, pz: number, tx: number, ty: number, tz: number, time: number,
  sx: number, sy: number, sz: number, out: Launch,
): Launch {
  const steps = Math.max(2, Math.round(time / (DT / 2))), h = time / steps;
  out.time = time;
  out.vx = (tx - px) / time;
  out.vy = (ty - py) / time + (GRAVITY * time) / 2;
  out.vz = (tz - pz) / time;
  for (let k = 0; k < 3; k++) {
    ghost.x = px; ghost.y = py; ghost.z = pz;
    ghost.vx = out.vx; ghost.vy = out.vy; ghost.vz = out.vz;
    ghost.sx = sx; ghost.sy = sy; ghost.sz = sz;
    for (let i = 0; i < steps; i++) fly(ghost, h);
    out.vx += (tx - ghost.x) / time;
    out.vy += (ty - ghost.y) / time;
    out.vz += (tz - ghost.z) / time;
  }
  return out;
}

/** Like solveLaunch with one bounce at `share` of the way: the share is adjusted so that the ball comes up to the height ty. */
export function solveBounce(
  px: number, py: number, pz: number, tx: number, ty: number, tz: number, speed: number, share: number,
  sx: number, sy: number, sz: number, out: Launch,
): Launch {
  const flat = Math.max(0.5, Math.hypot(tx - px, tz - pz));
  let ux = (tx - px) / flat, uz = (tz - pz) / flat;
  let f = share, side = 0;
  for (let k = 0; k < 5; k++) {
    const d = flat * f;
    const bx = px + ux * d - uz * side * f, bz = pz + uz * d + ux * side * f;
    solveLaunch(px, py, pz, bx, R, bz, speed, sx, sy, sz, out);
    ghost.x = px; ghost.y = py; ghost.z = pz;
    ghost.vx = out.vx; ghost.vy = out.vy; ghost.vz = out.vz;
    ghost.sx = sx; ghost.sy = sy; ghost.sz = sz;
    out.time = flyTo(ux, uz, px, pz, flat, true);
    // the later the bounce, the lower the ball arrives
    f = clamp(f + clamp((ghost.y - ty) * 0.18, -0.12, 0.12), 0.35, 0.93);
    side -= -(ghost.x - px) * uz + (ghost.z - pz) * ux;
  }
  return out;
}

/** flies the ghost until it has covered `flat` metres along (ux, uz); returns the time */
function flyTo(ux: number, uz: number, px: number, pz: number, flat: number, floor: boolean): number {
  const h = DT / 2;
  let t = 0;
  while (t < 3) {
    const before = (ghost.x - px) * ux + (ghost.z - pz) * uz;
    const x = ghost.x, y = ghost.y, z = ghost.z;
    fly(ghost, h);
    if (floor) hitFloor(ghost, h);
    t += h;
    const after = (ghost.x - px) * ux + (ghost.z - pz) * uz;
    if (after >= flat) {
      const k = after === before ? 1 : (flat - before) / (after - before);
      ghost.x = x + (ghost.x - x) * k; ghost.y = y + (ghost.y - y) * k; ghost.z = z + (ghost.z - z) * k;
      return t - h * (1 - k);
    }
  }
  return t;
}
