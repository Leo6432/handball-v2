/**
 * Handball court, ball and rule constants (IHF rules of the game).
 *
 * World axes (metres, right handed, Y up):
 *   X = length of the court, goals on x = -20 and x = +20
 *   Z = width of the court, side lines on z = -10 and z = +10
 *   Y = height, floor at y = 0
 * The benches, the table and the main TV camera are on the +Z side.
 */

export const COURT = {
  halfLength: 20,
  halfWidth: 10,
  /** goal area line ("6 m") and free throw line ("9 m"): straight part of 3 m, then arcs centred on the posts */
  goalArea: 6,
  freeThrow: 9,
  sevenMetre: 7,
  goalkeeperLine: 4,
  /** substitution zone: from the centre line to 4.5 m on each side, on z = +10 */
  subZone: 4.5,
  throwOffRadius: 2,
  lineWidth: 0.05,
  goalLineWidth: 0.08,
  /** free run-off area around the court before the boards */
  runOffX: 3,
  runOffZ: 2.2,
} as const;

export const GOAL = {
  halfWidth: 1.5,
  height: 2,
  /** square section of the posts and of the crossbar */
  post: 0.08,
  depthTop: 0.9,
  depthBottom: 1.1,
} as const;

export const BALL = {
  /** size 3: 58 to 60 cm of circumference, 425 to 475 g */
  radius: 0.0945,
  mass: 0.45,
  /** speed kept after a bounce on the floor */
  restitution: 0.76,
  drag: 0.45,
} as const;

export const GRAVITY = 9.81;

/** The simulation runs at a fixed rate. */
export const TICK_RATE = 60;
export const DT = 1 / TICK_RATE;

export const RULES = {
  /** seconds of match clock in a real half */
  half: 30 * 60,
  extraHalf: 5 * 60,
  suspension: 120,
  teamTimeouts: 3,
  timeoutLength: 60,
  maxYellowPerTeam: 3,
  maxTwoMinPerPlayer: 3,
  steps: 3,
  holdSeconds: 3,
  /** passes left once the referee has shown the passive play forewarning */
  passivePasses: 4,
  playersPerSide: 7,
  maxSquad: 16,
} as const;

/** Reference athlete used by the models and by the animation clips. */
export const REF_HEIGHT = 1.9;

/** hidden cartoon bomb (sim/bomb.ts): seconds of the fall, total life with its cloud, metres where people fall over, height of the drop */
export const BOMB = { fall: 1.6, gone: 7.5, reach: 17, height: 15 } as const;
