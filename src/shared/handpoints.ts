/**
 * Centre of the ball at the key instant of the throwing actions, for the reference athlete (1.90 m, right handed),
 * in the frame of the player: [forward, up from the feet, to the right], metres. Multiply by height / 1.9; mirror the
 * third value for a left hander. Measured on the clips by tools/anim/measure_hands.py: the simulation releases the
 * ball exactly where the picture shows it.
 */
import { Act } from './actions';

export const HAND_AT_KEY: Record<number, [number, number, number]> = {
  [Act.PassStand]: [0.52, 1.78, 0.28],
  [Act.PassRun]: [0.55, 1.76, 0.28],
  [Act.PassJump]: [0.5, 1.95, 0.25],
  [Act.PassBounce]: [0.6, 1.25, 0.32],
  [Act.PassWrist]: [0.35, 1.2, 0.55],
  [Act.PassBehind]: [-0.15, 1.05, -0.4],
  [Act.PassLong]: [0.5, 1.95, 0.25],
  [Act.ShotStand]: [0.55, 1.92, 0.3],
  [Act.ShotJump]: [0.5, 2.1, 0.32],
  [Act.ShotWing]: [0.45, 2.05, 0.4],
  [Act.ShotHip]: [0.6, 1.05, 0.5],
  [Act.ShotDive]: [0.75, 1.15, 0.25],
  [Act.Shot7m]: [0.62, 1.85, 0.32],
  [Act.ShotKempa]: [0.5, 2.15, 0.25],
};
/** ball held while waiting, running with the ball, and at the top of the arm swing before a throw */
export const HAND_CARRY: [number, number, number] = [0.34, 1.18, 0.18];
export const HAND_COCKED: [number, number, number] = [-0.3, 1.95, 0.42];
/** hand height when a dribble leaves the hand */
export const HAND_DRIBBLE: [number, number, number] = [0.42, 0.98, 0.34];
