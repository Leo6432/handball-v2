/**
 * Loudness of every sound in the mix, in LUFS over its loudest 400 ms, with all the sliders at their default position.
 * The files carry their own loudness (measured by tools/audio/build.py): the engine applies the difference.
 */
export const LEVEL: Record<string, number> = {
  // court, for a sound in front of the camera
  dribble: -29, bounce: -27, catch: -31, catchHard: -26.5, throw: -33, shot: -25.5, post: -17.5, bar: -17, net: -23,
  saveArm: -20.5, saveLeg: -21.5, saveBody: -22, block: -21.5, contact: -27, fall: -24, slide: -29, squeak: -30.5, step: -35, land: -29.5,
  whistleShort: -20.5, whistleLong: -19.5, whistleDouble: -20, buzzer: -16.5, bench: -27,
  // supporters
  horn: -26, drum: -24.5, tom: -27.5,
  roar: -13.5, away: -20.5, groan: -19.5, gasp: -18.5, hurrah: -17, rise: -21.5, allez: -22.5, hey: -22.5, oh: -24, beat: -23.5,
  // music
  stingGoal: -21, stingVictory: -15, stingDefeat: -17, wipe: -22, jingle: -21,
  // interface
  uiMove: -30, uiOk: -23, uiBack: -26, uiError: -23, uiWhoosh: -26, uiReveal: -18,
};

/** loops, integrated loudness when their fader is fully open */
export const BED = { murmur: -29.5, buzz: -25, cheer: -18.5, claps: -21, protest: -20.5, theme: -14, hall: -23 } as const;
export type BedName = 'murmur' | 'buzz' | 'cheer' | 'claps' | 'protest';
