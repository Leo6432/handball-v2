/**
 * Hidden extra, asked with the C key: a cartoon bomb falls from the roof. Everybody around is knocked over for a moment, and the team of the
 * person who asked for it gets one point; the others start again from the centre.
 */
import { BOMB, COURT } from '../shared/constants';
import { isDown } from '../shared/actions';
import { clamp } from '../shared/math';
import { Phase } from '../shared/types';
import type { Side } from '../shared/types';
import { endAct, fall } from './actions';
import { bombPoint } from './flow';
import { freeBall } from './hands';
import { emit, plays } from './world';
import type { World } from './world';

/** Bomb in the air, then its cloud. */
export interface Bomb {
  side: Side;
  /** the player of the person who asked for it: the point is his */
  pid: string;
  x: number;
  z: number;
  /** seconds since it was dropped; it explodes at BOMB.fall */
  t: number;
}

/** not during the ceremonies, the breaks and the moment after a goal */
const PLAYED: readonly Phase[] = [Phase.Play, Phase.ThrowOff, Phase.FreeThrow, Phase.ThrowIn, Phase.GoalThrow, Phase.SevenMetre];

export function dropBomb(w: World, index: number): boolean {
  const p = w.pilots[index], a = p && p.slot >= 0 ? w.athletes[p.slot] : null;
  if (!a || w.bomb || w.series || w.config.mode !== 'match' || !PLAYED.includes(w.phase)) return false;
  // where the play is: the picture is already there
  const x = clamp(w.ball.x, -COURT.halfLength + 5, COURT.halfLength - 5), z = clamp(w.ball.z * 0.5, -4, 4);
  w.bomb = { side: a.side, pid: a.member.pid, x, z, t: 0 };
  emit(w, 'bomb', { side: a.side, pid: a.member.pid, x, z });
  return true;
}

export function updateBomb(w: World, dt: number): void {
  const b = w.bomb!, before = b.t;
  b.t += dt;
  if (before < BOMB.fall && b.t >= BOMB.fall) explode(w, b);
  if (b.t >= BOMB.gone) w.bomb = null;
}

function explode(w: World, b: Bomb): void {
  emit(w, 'blast', { side: b.side, pid: b.pid, x: b.x, y: 0, z: b.z });
  const ball = w.ball, bd = Math.hypot(ball.x - b.x, ball.z - b.z) || 1;
  freeBall(w, ((ball.x - b.x) / bd) * 5, 5, ((ball.z - b.z) / bd) * 5, 'dead');
  bombPoint(w, b.side, b.pid);
  for (const a of w.athletes) {
    const dx = a.x - b.x, dz = a.z - b.z, d = Math.hypot(dx, dz) || 1;
    if (!plays(a) || d > BOMB.reach) continue;
    a.intent.act = null;
    if (!isDown(a.act)) { endAct(a); fall(w, a, dx / d, dz / d, 0.7 + w.rng.next() * 0.5); }
    const push = 4.5 * (1 - d / BOMB.reach);
    a.vx += (dx / d) * push; a.vz += (dz / d) * push;
  }
}
