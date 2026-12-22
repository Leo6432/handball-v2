/**
 * Centre of the ball at the key instant of the throwing actions, for the reference athlete (1.90 m, right handed),
 * in the frame of the player: [forward, up from the feet, to the right], metres. Multiply by height / 1.9; mirror the
 * third value for a left hander. Measured on the clips by tools/anim/measure_hands.py: the simulation releases the
 * ball exactly where the picture shows it.
 */
import { Act } from './actions';

export const HAND_AT_KEY: Record<number, [number, number, number]> = {
  [Act.PassStand]: [0.55, 1.9, 0.48],
  [Act.PassRun]: [0.59, 1.81, 0.54],
  [Act.PassJump]: [0.45, 2.1, 0.43],
  [Act.PassBounce]: [0.44, 0.88, 0.77],
  [Act.PassWrist]: [0.69, 1.04, 0.19],
  [Act.PassBehind]: [-0.17, 1.07, -0.29],
  [Act.PassLong]: [-0.04, 1.94, 0.28],
  [Act.ShotStand]: [0.37, 1.96, 0.39],
  [Act.ShotJump]: [0.47, 2.17, 0.27],
  [Act.ShotWing]: [0.45, 2.04, 0.56],
  [Act.ShotHip]: [0.28, 0.83, 0.94],
  [Act.ShotDive]: [0.73, 1.56, 0.37],
  [Act.Shot7m]: [0.55, 2.01, 0.29],
  [Act.ShotKempa]: [0.45, 2.14, 0.32],
};
/** second variant (`actVar` 1) of the shots that let the ball go somewhere else: the late jump shot, the wing shot with the low arm */
export const HAND_AT_KEY_2: Record<number, [number, number, number]> = {
  [Act.ShotJump]: [0.42, 2.19, 0.23],
  [Act.ShotWing]: [0.43, 1.44, 0.9],
};
/** the point of one variant of an action; undefined for an action that does not throw */
export const handAtKey = (act: Act, variant: number): [number, number, number] | undefined =>
  (variant % 2 ? HAND_AT_KEY_2[act] : undefined) ?? HAND_AT_KEY[act];

/** ball held while waiting, running with the ball, and at the top of the arm swing before a throw */
export const HAND_CARRY: [number, number, number] = [0.35, 1.16, 0.22];
export const HAND_COCKED: [number, number, number] = [-0.5, 1.93, -0.15];
/** hand height when a dribble leaves the hand */
export const HAND_DRIBBLE: [number, number, number] = [0.42, 0.98, 0.34];
