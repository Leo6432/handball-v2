/** What the athlete of a controller is doing: decides the names of the touch buttons, the hints and the way the stick aims. */
import { Phase } from '../shared/types';
import type { FrameState, PlayerFrame } from '../shared/types';

export type Situation =
  | 'ball'      // owns the ball
  | 'support'   // his team attacks, somebody else has the ball
  | 'throw'     // seven metre throw: he stands on the line, the stick only aims
  | 'defence'
  | 'keeper'    // goalkeeper driven by hand while the others attack
  | 'wait';     // nothing to do: entrance, time-out, end of a period

export const isAttack = (s: Situation) => s === 'ball' || s === 'support' || s === 'throw';

/** athlete of a controller, null when he drives nobody */
export function athleteOf(frame: FrameState, controller: number): PlayerFrame | null {
  const slot = frame.controlled[controller];
  const p = slot === undefined || slot < 0 ? undefined : frame.players[slot];
  return p && p.on ? p : null;
}

export function situationOf(frame: FrameState, controller: number): Situation {
  const p = athleteOf(frame, controller);
  if (!p) return 'wait';
  switch (frame.phase) {
    case Phase.Intro: case Phase.Timeout: case Phase.HalfTime: case Phase.FullTime: return 'wait';
    case Phase.SevenMetre: case Phase.Shootout:
      if (frame.possession === p.side) return p.ball ? 'throw' : 'support';
      return p.slot % 7 === 0 ? 'keeper' : 'defence';
    default:
  }
  if (p.ball) return 'ball';
  // a free ball belongs to nobody: whoever attacked keeps his buttons until the other team has it
  if (frame.possession === p.side || frame.possession === -1) return 'support';
  return p.slot % 7 === 0 ? 'keeper' : 'defence';
}
