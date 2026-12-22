/**
 * Songs and rhythms of the supporters. They have no words: 'a-llez' and 'oh' are sung syllables, everything else is hands and drums.
 * A chant is a short score repeated a few times; the beats are played a little early or late, like a real group.
 */
import type { Rng } from '../shared/rng';

export interface Beat {
  /** position in quarter notes */
  at: number;
  sound: 'beat' | 'drum' | 'tom' | 'allez' | 'oh' | 'hey' | 'horn';
  /** note of 'oh' (0 low, 1 middle, 2 high), melody of 'allez' */
  variant?: number;
  /** dB relative to the usual level */
  gain?: number;
}

export interface Chant {
  name: string;
  /** quarter notes per minute, slowest and fastest */
  tempo: [number, number];
  /** quarter notes in one turn */
  length: number;
  turns: [number, number];
  /** tension of the hall for which it is made: calm 0 .. excited 1 */
  mood: [number, number];
  /** gets faster from turn to turn (ratio) */
  rush?: number;
  score: Beat[];
}

const drums = (...at: number[]): Beat[] => at.map((t, i) => ({ at: t, sound: 'drum', gain: i ? -2 : 0 }));
const toms = (...at: number[]): Beat[] => at.map((t) => ({ at: t, sound: 'tom' }));
const hands = (...at: number[]): Beat[] => at.map((t) => ({ at: t, sound: 'beat' }));
const allez = (variant: number, ...at: number[]): Beat[] => at.map((t) => ({ at: t, sound: 'allez', variant }));
const song = (...notes: [number, number][]): Beat[] => notes.map(([at, variant]) => ({ at, sound: 'oh', variant }));

export const CHANTS: Chant[] = [
  { name: 'allez, réponse des mains', tempo: [104, 112], length: 8, turns: [3, 5], mood: [0.1, 0.8], score: [...allez(0, 0, 2), ...hands(4, 5, 6, 6.5, 7), ...drums(0, 2, 4, 5, 6, 6.5, 7)] },
  { name: 'allez en marche', tempo: [112, 122], length: 4, turns: [5, 9], mood: [0.2, 1], score: [...allez(1, 0), ...allez(2, 2), ...drums(0, 1, 2, 3), ...toms(1.5, 3.5), ...hands(1, 3)] },
  { name: 'mélodie', tempo: [96, 104], length: 16, turns: [2, 3], mood: [0, 0.6], score: [...song([0, 0], [1.5, 0], [2, 1], [3, 2], [5, 1], [6, 0], [8, 1], [9.5, 1], [10, 2], [11, 2], [13, 1], [14, 0]), ...drums(0, 2, 4, 6, 8, 10, 12, 14), ...hands(3, 7, 11, 15)] },
  { name: 'mélodie courte', tempo: [108, 116], length: 8, turns: [3, 6], mood: [0.1, 0.9], score: [...song([0, 2], [1, 1], [2, 2], [4, 1], [5, 0], [6, 1]), ...drums(0, 1, 2, 3, 4, 5, 6, 7), ...toms(3.5, 7.5), ...hands(1, 3, 5, 7)] },
  { name: 'mains', tempo: [118, 128], length: 4, turns: [6, 11], mood: [0.2, 1], score: hands(0, 1, 2, 3) },
  { name: 'mains qui accélèrent', tempo: [72, 80], length: 4, turns: [5, 7], mood: [0.3, 1], rush: 1.14, score: [...hands(0, 1, 2, 3), ...drums(0, 2)] },
  { name: 'tambours', tempo: [116, 126], length: 8, turns: [3, 5], mood: [0, 0.7], score: [...drums(0, 1.5, 2, 4, 5.5, 6), ...toms(1, 3, 3.5, 5, 7, 7.25, 7.5, 7.75)] },
  { name: 'tambours et mains', tempo: [104, 114], length: 4, turns: [6, 9], mood: [0.1, 1], score: [...drums(0, 0.75, 2, 2.75), ...toms(1, 1.5, 3, 3.5), ...hands(1, 3)] },
  { name: 'hey', tempo: [120, 132], length: 4, turns: [5, 8], mood: [0.4, 1], score: [...drums(0, 1, 2), ...toms(0.5, 1.5, 2.5), { at: 3, sound: 'hey', variant: 0 }, { at: 3, sound: 'beat' }] },
  { name: 'trompe', tempo: [120, 130], length: 8, turns: [1, 2], mood: [0, 1], score: [{ at: 0, sound: 'horn', variant: 1 }, { at: 1, sound: 'horn', variant: 1 }, { at: 2, sound: 'horn', variant: 0 }, ...drums(4, 5, 6, 6.5, 7)] },
];

/** a chant that is being sung: gives the beats of the next moments */
export class ChantRun {
  private turn = 0;
  private index = 0;
  private origin: number;
  private beat: number;
  private readonly turns: number;
  private readonly score: Beat[];
  done = false;

  constructor(readonly chant: Chant, start: number, private readonly rng: Rng, public level = 0) {
    this.beat = 60 / rng.range(chant.tempo[0], chant.tempo[1]);
    this.turns = chant.turns[0] + rng.int(chant.turns[1] - chant.turns[0] + 1);
    this.score = chant.score.slice().sort((a, b) => a.at - b.at);
    this.origin = start;
  }

  /** calls back every beat due before `until`; the group swells during the first turn and gets tired in the last one */
  advance(until: number, play: (beat: Beat, at: number, gain: number) => void): void {
    while (!this.done) {
      const b = this.score[this.index];
      const at = this.origin + b.at * this.beat;
      if (at > until) return;
      const join = this.turn === 0 ? -7 + (7 * b.at) / this.chant.length : 0;
      const tired = this.turn === this.turns - 1 && this.turns > 2 ? (-5 * b.at) / this.chant.length : 0;
      play(b, at + this.rng.gauss() * 0.007, this.level + join + tired + (b.gain ?? 0) + this.rng.gauss() * 0.8);
      if (++this.index < this.score.length) continue;
      this.index = 0;
      this.origin += this.chant.length * this.beat;
      this.beat /= this.chant.rush ?? 1;
      if (++this.turn >= this.turns) this.done = true;
    }
  }
}
