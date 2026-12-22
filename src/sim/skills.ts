/** Attributes 0-99 of a player -> physical and technical values of the moment (fatigue, level of the AI). */
import { clamp, clamp01 } from '../shared/math';
import type { FieldAttrs, KeeperAttrs, PlayerData, Side, SquadPlayer } from '../shared/types';
import { TUNING, byQuality } from './world';
import type { Athlete, Member, Skills } from './world';

const FIELD_KEYS: readonly (keyof FieldAttrs)[] = [
  'vit', 'acc', 'pui', 'pre', 'loin', 'six', 'aile', 'm7', 'pas', 'vis', 'dri', 'def', 'con', 'int', 'fo', 'end', 'det',
];
const KEEPER_KEYS: readonly (keyof KeeperAttrs)[] = [
  'ref', 'pla', 'det', 'all', 'duel', 'aile', 'loin', 'm7', 'rel', 'vit', 'acc', 'end', 'fo',
];

/** 0 = amateur (attribute 50), 1 = best of the world (95) */
export const quality = (attribute: number) => clamp((attribute - 50) / 45, -0.35, 1.1);

const isKeeperData = (d: PlayerData) => 'ref' in d.a;

/** a goalkeeper sent among the court players runs and throws, but knows little of the rest */
function fieldAttrs(d: PlayerData): FieldAttrs {
  if (!isKeeperData(d)) return d.a as FieldAttrs;
  const k = d.a as KeeperAttrs;
  return {
    vit: k.vit, acc: k.acc, pui: 60, pre: 52, loin: 48, six: 50, aile: 42, m7: 50, pas: k.rel, vis: k.rel - 8,
    dri: 44, def: 46, con: 52, int: 48, fo: k.fo, end: k.end, det: k.det - 8,
  };
}

/** a court player in the goal has reflexes, not the job */
function keeperAttrs(d: PlayerData): KeeperAttrs {
  if (isKeeperData(d)) return d.a as KeeperAttrs;
  const f = d.a as FieldAttrs;
  return { ref: 45, pla: 38, det: f.det - 20, all: 45, duel: 42, aile: 38, loin: 40, m7: 36, rel: f.pas, vit: f.vit, acc: f.acc, end: f.end, fo: f.fo };
}

export function createMember(side: Side, p: SquadPlayer): Member {
  return {
    pid: p.pid, num: p.num, side, data: p.data, field: fieldAttrs(p.data), keeper: keeperAttrs(p.data),
    energy: 1, breath: 1, yellow: 0, twoMin: 0, red: false, onCourt: false,
  };
}

export function createSkills(): Skills {
  const q = {} as Skills['q'], qk = {} as Skills['qk'];
  for (const k of FIELD_KEYS) q[k] = 0;
  for (const k of KEEPER_KEYS) qk[k] = 0;
  return {
    sprint: 7, run: 4.5, side: 3.5, back: 3.2, shuffle: 3, accel: 7, brake: 9, grip: 8, turn: 9,
    jump: 0.6, reachUp: 2.4, reachOut: 0.82, mass: 90, q, qk,
  };
}

/** Recomputes the values of an athlete: after a substitution, and twice per second because fatigue is slow. */
export function refreshSkills(a: Athlete, edge: number): void {
  const T = TUNING.skills;
  const m = a.member, s = a.skill;
  const tired = 1 - m.energy;
  const shift = edge - T.tiredLoss * Math.pow(tired, 1.3);
  for (const k of FIELD_KEYS) s.q[k] = quality(m.field[k] + shift);
  for (const k of KEEPER_KEYS) s.qk[k] = quality(m.keeper[k] + shift);

  // the legs feel the fatigue by themselves: the attributes of speed only carry the level of the AI
  const fresh = (1 - T.tiredSpeed * tired) * (1 - T.breathSpeed * (1 - clamp01(m.breath / 0.35)));
  const vit = quality(m.field.vit + edge), acc = quality(m.field.acc + edge);
  s.sprint = byQuality(T.sprint, vit) * fresh;
  s.run = s.sprint * T.run;
  s.side = s.sprint * T.side;
  s.back = s.sprint * T.back;
  s.shuffle = byQuality(T.shuffle, acc) * fresh;
  s.accel = byQuality(T.accel, acc) * fresh;
  s.brake = byQuality(T.brake, acc) * fresh;
  s.grip = byQuality(T.grip, acc) * fresh;
  s.turn = byQuality(T.turn, acc);
  s.jump = byQuality(T.jump, a.index === 0 ? s.qk.det : s.q.det);
  s.reachUp = (m.data.height / 100) * T.reachUp;
  s.reachOut = (m.data.height / 100) * T.reachOut;
  s.mass = m.data.weight;
}

/** height of the athlete, m */
export const heightOf = (a: Athlete) => a.member.data.height / 100;
