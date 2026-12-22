/**
 * Actions: the vocabulary shared by the simulation (decides), the animator (shows) and the network.
 *
 * Every action has nominal timings in seconds:
 *   key  : the instant that matters (ball released, ball touched, body contact...)
 *   dur  : end of the action, the player is free again
 *   up / down : take-off and landing for jumps (the simulation gives the height y of the feet)
 * The simulation may play an action faster, slower, or with another key time (goalkeeper saves): the frame
 * carries the real `actKey` and `actDur`; the animator warps its clip so that the clip marker "key" falls
 * exactly on `actKey` and the end on `actDur`.
 *
 * `upper: true` = upper body only, the legs keep following the locomotion.
 * Clips are authored RIGHT handed / to the RIGHT; the animator mirrors them for left handers.
 */
export enum Act {
  None = 0,

  // ball handling
  Catch = 1,
  PassStand = 2,
  PassRun = 3,
  PassJump = 4,
  PassBounce = 5,
  PassWrist = 6,
  PassBehind = 7,
  PassLong = 8,
  Pickup = 9,

  // shots
  ShotStand = 10,
  ShotJump = 11,
  ShotWing = 12,
  ShotHip = 13,
  ShotDive = 14,
  Shot7m = 15,
  /** alley-oop: the ball is caught and thrown in the air */
  ShotKempa = 16,

  // feints (Left / Right = side of the final escape, seen by the player)
  FeintLeft = 20,
  FeintRight = 21,
  FeintShot = 22,
  SpinLeft = 23,
  SpinRight = 24,

  // defence
  Block = 30,
  Tackle = 31,
  Steal = 32,

  // contact and falls
  Held = 40,
  Stumble = 41,
  FallForward = 42,
  FallBack = 43,
  GetUp = 44,

  // goalkeeper
  Save = 50,
  /** spreads arms and legs in front of a close shooter */
  SaveStar = 51,

  // emotions
  Celebrate = 60,
  Dejected = 61,
  Protest = 62,
  Clap = 63,

  // referees
  RefWhistle = 70,
  RefGoal = 71,
  RefDirection = 72,
  RefSevenMetre = 73,
  RefTwoMinutes = 74,
  RefYellow = 75,
  RefRed = 76,
  RefPassive = 77,
  RefTimeout = 78,
}

export interface ActionDef {
  key: number;
  dur: number;
  up?: number;
  down?: number;
  upper?: boolean;
  /** number of visual variants, chosen with `actVar` (0 .. variants - 1) */
  variants?: number;
  /** stays on its last pose until another action starts */
  hold?: boolean;
}

export const ACTIONS: Record<number, ActionDef> = {
  [Act.Catch]: { key: 0.22, dur: 0.42, upper: true, variants: 3 }, // 0 chest, 1 high, 2 low
  [Act.PassStand]: { key: 0.18, dur: 0.45, upper: true },
  [Act.PassRun]: { key: 0.16, dur: 0.42, upper: true },
  [Act.PassJump]: { key: 0.4, dur: 0.92, up: 0.14, down: 0.72 },
  [Act.PassBounce]: { key: 0.2, dur: 0.48, upper: true },
  [Act.PassWrist]: { key: 0.13, dur: 0.36, upper: true },
  [Act.PassBehind]: { key: 0.18, dur: 0.48, upper: true },
  [Act.PassLong]: { key: 0.36, dur: 0.85 },
  [Act.Pickup]: { key: 0.24, dur: 0.55 },

  [Act.ShotStand]: { key: 0.38, dur: 0.9 },
  [Act.ShotJump]: { key: 0.54, dur: 1.1, up: 0.2, down: 0.9, variants: 2 },
  [Act.ShotWing]: { key: 0.58, dur: 1.2, up: 0.2, down: 0.96, variants: 2 },
  [Act.ShotHip]: { key: 0.28, dur: 0.72 },
  [Act.ShotDive]: { key: 0.36, dur: 1.15, up: 0.12, down: 0.62 },
  [Act.Shot7m]: { key: 0.42, dur: 0.95 },
  [Act.ShotKempa]: { key: 0.62, dur: 1.2, up: 0.18, down: 0.96 },

  [Act.FeintLeft]: { key: 0.2, dur: 0.56 },
  [Act.FeintRight]: { key: 0.2, dur: 0.56 },
  [Act.FeintShot]: { key: 0.22, dur: 0.5, upper: true },
  [Act.SpinLeft]: { key: 0.3, dur: 0.66 },
  [Act.SpinRight]: { key: 0.3, dur: 0.66 },

  [Act.Block]: { key: 0.34, dur: 0.95, up: 0.12, down: 0.7 },
  [Act.Tackle]: { key: 0.18, dur: 0.6 },
  [Act.Steal]: { key: 0.18, dur: 0.5, upper: true },

  [Act.Held]: { key: 0.1, dur: 0.6, hold: true },
  [Act.Stumble]: { key: 0.2, dur: 0.75 },
  [Act.FallForward]: { key: 0.4, dur: 1.0, hold: true },
  [Act.FallBack]: { key: 0.4, dur: 1.0, hold: true },
  [Act.GetUp]: { key: 0.5, dur: 1.0 },

  [Act.Save]: { key: 0.24, dur: 0.95, variants: 9 }, // see SaveVar
  [Act.SaveStar]: { key: 0.24, dur: 0.9, up: 0.06, down: 0.56 },

  [Act.Celebrate]: { key: 0.4, dur: 3.2, variants: 8 },
  [Act.Dejected]: { key: 0.5, dur: 2.6, variants: 3 },
  [Act.Protest]: { key: 0.4, dur: 1.8, upper: true, variants: 2 },
  [Act.Clap]: { key: 0.2, dur: 1.6, upper: true },

  [Act.RefWhistle]: { key: 0.25, dur: 0.9, upper: true },
  [Act.RefGoal]: { key: 0.4, dur: 1.6, upper: true },
  [Act.RefDirection]: { key: 0.35, dur: 1.5, upper: true },
  [Act.RefSevenMetre]: { key: 0.4, dur: 1.6, upper: true },
  [Act.RefTwoMinutes]: { key: 0.4, dur: 2.2, upper: true },
  [Act.RefYellow]: { key: 0.4, dur: 1.8, upper: true },
  [Act.RefRed]: { key: 0.4, dur: 2.0, upper: true },
  [Act.RefPassive]: { key: 0.35, dur: 1.5, upper: true, hold: true },
  [Act.RefTimeout]: { key: 0.4, dur: 1.8, upper: true },
};

/** `actVar` of Act.Save. Left / Right = side of the goalkeeper himself. */
export enum SaveVar {
  Body = 0,
  HighRight = 1,
  HighLeft = 2,
  MidRight = 3,
  MidLeft = 4,
  /** leg (and hand) on the floor */
  LowRight = 5,
  LowLeft = 6,
  LowCentre = 7,
  /** ball over the head: steps back, one arm up */
  Lob = 8,
}

/**
 * Save variant for a ball crossing at `side` metres (positive = right of the goalkeeper) and `height` metres.
 * Used by the simulation and by the animator, so both always agree.
 */
export function saveVariant(side: number, height: number, behind = false): SaveVar {
  if (behind && height > 1.9) return SaveVar.Lob;
  const s = Math.abs(side);
  if (s < 0.28) {
    if (height < 0.6) return SaveVar.LowCentre;
    if (height < 1.75) return SaveVar.Body;
    return side >= 0 ? SaveVar.HighRight : SaveVar.HighLeft;
  }
  if (height < 0.75) return side > 0 ? SaveVar.LowRight : SaveVar.LowLeft;
  if (height < 1.45) return side > 0 ? SaveVar.MidRight : SaveVar.MidLeft;
  return side > 0 ? SaveVar.HighRight : SaveVar.HighLeft;
}

export const isShot = (a: Act) => a >= Act.ShotStand && a <= Act.ShotKempa;
export const isPass = (a: Act) => a >= Act.PassStand && a <= Act.PassLong;
export const isFeint = (a: Act) => a >= Act.FeintLeft && a <= Act.SpinRight;
export const isDown = (a: Act) => a === Act.FallForward || a === Act.FallBack;
