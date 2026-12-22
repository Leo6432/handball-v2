/** Music: theme of the menus, calls of the loudspeakers during the match, stingers. */
import type { Rng } from '../shared/rng';
import { Phase } from '../shared/types';
import type { FrameState, MatchConfig, MatchEvent } from '../shared/types';
import type { Bank } from './bank';
import { BED } from './levels';
import type { Mixer } from './mixer';
import { BedLoop } from './player';
import type { Player, Playing } from './player';

export class MenuMusic {
  private theme: BedLoop | null = null;
  private wanted = false;

  constructor(private readonly ctx: BaseAudioContext, private readonly bank: Bank, private readonly mixer: Mixer) {}

  set(on: boolean): void {
    this.wanted = on;
    if (!on) { this.theme?.stop(0.9); this.theme = null; return; }
    if (this.theme) return;
    void this.bank.load('theme').then(() => {
      const l = this.bank.loop('theme');
      if (!this.wanted || this.theme || !l) return;
      this.theme = new BedLoop(this.ctx, l.buffer, l.start, l.end, l.loud, BED.theme, this.mixer.music, () => 0, 1);
      this.theme.set(0, 0.5);
    });
  }
}

/** loudspeakers of the hall */
export class HallMusic {
  private loop: BedLoop | null = null;
  private jingle: Playing | null = null;
  private lastJingle = -40;
  private phase: Phase = Phase.Intro;

  constructor(private readonly ctx: BaseAudioContext, private readonly bank: Bank, private readonly mixer: Mixer, private readonly player: Player, private readonly rng: Rng, private readonly cfg: MatchConfig) {}

  private call(name: string, delay: number, gain = 0): void {
    this.jingle?.stop(0, 0.3);
    this.jingle = this.player.play(name, { to: this.mixer.pa, at: this.ctx.currentTime + delay, gain });
    this.lastJingle = this.ctx.currentTime;
  }

  onEvents(events: readonly MatchEvent[], f: FrameState): void {
    for (const e of events) {
      if (e.type === 'goal' && e.side !== undefined) {
        const home = e.side === 0 || !!this.cfg.info?.neutral;
        const free = this.ctx.currentTime - this.lastJingle;
        // the music of the goals belongs to the home team; not each time, a match has sixty goals
        if (home && free > 16 && this.rng.chance(0.55)) this.call(this.rng.chance(0.55) ? 'stingGoal' : 'jingle', 0.9);
      } else if (e.type === 'end') this.final(f);
    }
  }

  /** the end is played for the people in front of the screen */
  private final(f: FrameState): void {
    const d = f.teams[0].score - f.teams[1].score;
    const mine = new Set(this.cfg.controllers.map((c) => c.side));
    const lost = d !== 0 && mine.size === 1 && mine.has(d > 0 ? 1 : 0);
    if (d === 0) return;
    this.player.play(lost ? 'stingDefeat' : 'stingVictory', { to: this.mixer.music, at: this.ctx.currentTime + 1.4, gain: 5 });
  }

  update(f: FrameState): void {
    const wants = f.phase === Phase.Timeout || f.phase === Phase.HalfTime || f.phase === Phase.Intro || (f.phase === Phase.FullTime && f.phaseT > 9);
    if (wants && !this.loop) {
      const l = this.bank.loop('hall');
      if (l) {
        this.loop = new BedLoop(this.ctx, l.buffer, l.start, l.end, l.loud, BED.hall, this.mixer.pa, () => 0, 1);
        this.loop.set(f.phase === Phase.FullTime ? -4 : 0, 0.4);
      }
    } else if (!wants && this.loop) { this.loop.stop(1.2); this.loop = null; }
    if (f.phase !== this.phase) {
      if (f.phase === Phase.Play) { this.jingle?.stop(0, 0.7); this.jingle = null; } // the loudspeakers stop when the ball is played
      else if ((f.phase === Phase.ThrowIn || f.phase === Phase.GoalThrow) && this.ctx.currentTime - this.lastJingle > 45 && this.rng.chance(0.16)) this.call('jingle', 0.4, -3);
      this.phase = f.phase;
    }
  }

  stop(): void {
    this.jingle?.stop(0, 0.4);
    this.loop?.stop(0.6);
    this.jingle = null;
    this.loop = null;
  }
}
