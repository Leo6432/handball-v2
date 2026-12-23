/** What the walk shows in the 3D town besides the people and the ball: written by the session, read by src/render/town at each image. */
export interface TownShow {
  coins: { x: number; z: number; on: boolean }[];
  /** next gate of the race, -1 = no race */
  gate: number;
  /** target in the goal of the court: x of the goal (local, ±20), z, y, and how it was hit (0 = waiting .. 1 = gone) */
  target: { x: number; z: number; y: number; hit: number } | null;
  /** point aimed at, same axes */
  aim: { x: number; z: number; y: number } | null;
  /** place of the player at hand (index in PLACES), -1 = none */
  near: number;
}
export const show: TownShow = { coins: [], gate: -1, target: null, aim: null, near: -1 };

/** where the player stands when he comes back from a match */
export const memory = { x: 0, z: 13, yaw: -Math.PI / 2, met: [] as string[] };
