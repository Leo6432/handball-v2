/** Positional attack without the ball: places of the 3-3, runs of the backs, wings in the corners, pivot in the gaps. */
import { ATTACK_SPOTS, other, worldX, worldZ } from '../../shared/court';
import { clamp } from '../../shared/math';
import { Stance } from '../../shared/types';
import type { Athlete, World } from '../world';
import { lineDepth } from './defence';
import { courtPlayers, widthFor } from './plan';
import { goTo, yawTo } from './steer';

const wall: Athlete[] = [];

export interface Place { x: number; z: number; run: boolean; }
const place: Place = { x: 0, z: 0, run: false };

/** Widest gaps between the defenders near a width: used by the pivot and by the runs. Returns the width of the middle. */
export function gapNear(w: World, a: Athlete, width: number, limit: number): { width: number; size: number } {
  courtPlayers(w, other(a.side), wall).sort((p, q) => widthFor(w, a.side, p.z) - widthFor(w, a.side, q.z));
  let best = width, size = 0, bestV = -Infinity;
  let before = -limit - 1;
  for (let i = 0; i <= wall.length; i++) {
    const after = i < wall.length ? widthFor(w, a.side, wall[i].z) : limit + 1;
    if (after > before) {
      const mid = clamp((before + after) / 2, -limit, limit), s = after - before;
      const v = Math.min(s, 3.5) - Math.abs(mid - width) * 0.9;
      if (v > bestV) { bestV = v; best = mid; size = s; }
      before = after;
    }
  }
  return { width: best, size };
}

/** Where an attacker without the ball should be now. */
export function attackPlace(w: World, a: Athlete): Place {
  const p = w.plans[a.side], dir = w.teams[a.side].dir, ball = p.ballWidth;
  let [depth, width] = ATTACK_SPOTS[a.pos];
  place.run = false;
  const next = p.next === a.slot;
  if (a.pos === 'PV') {
    const g = gapNear(w, a, clamp(ball * 0.5, -3.4, 3.4), 4.2);
    width = g.width;
    depth = lineDepth(width, 6.42);
  } else if (a.pos === 'LW' || a.pos === 'RW') {
    const side = Math.sign(width), near = Math.abs(ball - width) < 6.5;
    if (next) { // starts from the corner to take the ball at speed
      depth = 5.4; width = side * 6.9; place.run = true;
    } else { depth = near ? 3.4 : 2.7; width = side * (near ? 9.1 : 8.6); }
  } else {
    width += ball * 0.14;
    depth += 0.9 + a.mind.mood * 0.3;
    if (next) {
      const g = gapNear(w, a, width * 0.85, 6.4); // runs between two defenders
      width = clamp(g.width, width - 1.8, width + 1.8);
      depth = 8.4;
      place.run = true;
    } else if (Math.abs(ball - width) > 7) depth += 0.5;
  }
  place.x = worldX(depth, dir);
  place.z = worldZ(width, dir);
  return place;
}

export function supportAttack(w: World, a: Athlete): void {
  const s = attackPlace(w, a), b = w.ball;
  // the chest between the ball and the goal: he sees both
  const toBall = yawTo(a, b.x, b.z);
  goTo(w, a, s.x, s.z, { pace: s.run ? 1 : 0.8, through: s.run, face: toBall, stance: Stance.Attack });
}
