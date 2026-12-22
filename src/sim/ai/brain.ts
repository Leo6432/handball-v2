/** Entry of the brains: fills the intent of every athlete that no human drives. */
import { other } from '../../shared/court';
import { Stance } from '../../shared/types';
import { humanDrives } from '../human';
import { thinkKeeper } from '../keeper';
import { holderOf, isKeeper } from '../world';
import type { Athlete, World } from '../world';
import { supportAttack } from './attack';
import { carry } from './carrier';
import { chases, chooseChasers, runToBall } from './chase';
import { assignMarks, defend } from './defence';
import { updatePlan } from './plan';
import { thinkSeries } from '../series';
import { keeperPass, leave, thinkStoppage } from './restarts';
import { stay } from './steer';
import { carryForward, getBack, runForward } from './transition';

export function think(w: World): void {
  updatePlan(w, 0);
  updatePlan(w, 1);
  if (w.possession !== -1 && w.tick % 6 === 0) assignMarks(w, other(w.possession));
  chooseChasers(w);
  for (const a of w.athletes) {
    if (!a.on) continue;
    if (a.human >= 0 && !a.out && humanDrives(w, a)) continue;
    a.intent.look = null;
    a.intent.dribble = null;
    decide(w, a);
  }
}

function decide(w: World, a: Athlete): void {
  if (w.series && thinkSeries(w, a)) return;
  if (a.out) { leave(w, a); return; }
  if (w.ball.flight?.to === a.slot) { a.mind.task = 'receive'; runToBall(w, a); return; }
  if (!w.live) { thinkStoppage(w, a); return; }
  if (chases(a)) { a.mind.task = 'ball'; runToBall(w, a); return; }
  const h = holderOf(w);
  if (isKeeper(a)) { a.mind.task = 'keeper'; if (h === a) keeperPass(w, a); else thinkKeeper(w, a); return; }
  if (h === a) {
    a.mind.task = 'carry';
    if (w.attack.fast) carryForward(w, a); else carry(w, a);
    return;
  }
  if (w.possession === a.side) {
    a.mind.task = 'support';
    if (w.attack.fast || a.goalD > 14) runForward(w, a); else supportAttack(w, a);
    return;
  }
  a.mind.task = 'defend';
  if (w.possession === -1) { stay(a, Stance.Relaxed); return; }
  if (w.attack.fast || a.ownD > 11.5) getBack(w, a); else defend(w, a);
}
