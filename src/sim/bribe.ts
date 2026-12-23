/** Hidden extra: the referee is paid. He whistles a seven metre throw for the person who paid and sends the closest opponent off for two minutes. */
import { Act } from '../shared/actions';
import { COURT } from '../shared/constants';
import { other } from '../shared/court';
import { Phase } from '../shared/types';
import { award, punish } from './flow';
import { gesture } from './referees';
import { emit, isKeeper, plays } from './world';
import type { World } from './world';

const PLAYED: readonly Phase[] = [Phase.Play, Phase.ThrowOff, Phase.FreeThrow, Phase.ThrowIn, Phase.GoalThrow];
/** court players that a team keeps whatever is paid */
const LEAST = 4;

export function bribe(w: World, index: number): boolean {
  const p = w.pilots[index], a = p && p.slot >= 0 ? w.athletes[p.slot] : null;
  if (!a || w.bomb || w.series || w.config.mode !== 'match' || !PLAYED.includes(w.phase)) return false;
  const end = w.teams[a.side].dir, foes = w.athletes.filter((q) => q.side === other(a.side) && plays(q) && !isKeeper(q));
  emit(w, 'bribe', { side: a.side, pid: a.member.pid, value: p.controller.id, x: a.x, z: a.z });
  emit(w, 'whistle', { side: a.side, data: 'stop', x: a.x, z: a.z });
  if (w.shot?.shot?.outcome === 'flying') w.shot = null;
  if (foes.length > LEAST) punish(w, foes.reduce((m, q) => (Math.hypot(q.x - a.x, q.z - a.z) < Math.hypot(m.x - a.x, m.z - a.z) ? q : m)), 1);
  emit(w, 'sevenMetre', { side: a.side, pid: a.member.pid, x: a.x, z: a.z });
  gesture(w, Act.RefSevenMetre, end);
  award(w, 'sevenMetre', a.side, end * (COURT.halfLength - COURT.sevenMetre - 0.25), 0);
  return true;
}
