/** The public: layers that never stop moving, reactions to the match, chants. What it feels comes from mood.ts. */
import type { Rng } from '../shared/rng';
import { Phase } from '../shared/types';
import type { FrameState, MatchConfig, MatchEvent, Side } from '../shared/types';
import type { Bank } from './bank';
import { CHANTS, ChantRun } from './chants';
import { BED } from './levels';
import type { BedName } from './levels';
import type { Mixer } from './mixer';
import { Mood } from './mood';
import { BedLoop } from './player';
import type { Player, Playing } from './player';

const BEDS: BedName[] = ['murmur', 'buzz', 'cheer', 'claps', 'protest'];
/** chants are written this far ahead: longer than the time between two images of a slow phone */
const AHEAD = 0.3;

export class Crowd {
  readonly mood: Mood;
  private readonly beds = new Map<BedName, BedLoop>();
  private chant: ChantRun | null = null;
  private lastChant = -1;
  private readonly singing: Playing[] = [];
  private readonly shouting: Playing[] = [];
  /** seconds before the supporters may start something again */
  private rest: number;
  private sinceWander = 0;
  private wasRunning = false;
  private lastRoar = -99;
  private readonly neutral: boolean;

  constructor(private readonly ctx: BaseAudioContext, private readonly bank: Bank, private readonly mixer: Mixer, private readonly player: Player, private readonly rng: Rng, cfg: MatchConfig) {
    this.neutral = !!cfg.info?.neutral;
    this.mood = new Mood({ neutral: this.neutral, knockout: cfg.knockout, capacity: cfg.teams[0].team.arena?.capacity ?? 0 });
    this.rest = rng.range(4, 10);
  }

  /** the files may arrive after the start of the match: a layer appears as soon as it is there */
  private bed(name: BedName): BedLoop | undefined {
    let b = this.beds.get(name);
    if (!b) {
      const l = this.bank.loop(name);
      if (!l) return undefined;
      b = new BedLoop(this.ctx, l.buffer, l.start, l.end, l.loud, BED[name], this.mixer.beds, () => this.rng.next());
      this.beds.set(name, b);
    }
    return b;
  }

  private shout(name: string, gain = 0, delay = 0, variant?: number, rate = this.rng.range(0.965, 1.035)): Playing | null {
    const p = this.player.play(name, { to: this.mixer.reactions, gain: gain + this.mood.size, at: this.ctx.currentTime + delay, rate, variant });
    if (p) this.shouting.push(p);
    return p;
  }

  /** what this side enjoys is a joy for the whole hall, for the small group of visitors, or for one half of a neutral hall */
  private joyOf(side: Side, name: 'roar' | 'hurrah', gain = 0): void {
    if (this.neutral) { this.shout(name, gain - 3.5); return; }
    if (side === 0) this.shout(name, gain);
    else if (name === 'roar') this.shout('away', gain);
    else this.shout('away', gain - 5);
  }

  onEvent(e: MatchEvent, f: FrameState): void {
    this.mood.onEvent(e, f);
    const now = this.ctx.currentTime, { rng, mood } = this;
    const side = e.side;
    const home = side === 0;
    switch (e.type) {
      case 'goal': {
        this.hushChant(home || this.neutral ? 0.25 : 1.2);
        if (side === undefined) break;
        // somebody who shouts his joy covers the sigh of before
        for (const p of this.shouting.splice(0)) p.stop(now, 0.5);
        this.joyOf(side, 'roar', -2.5 + 3.5 * mood.stakes);
        if (home && mood.stakes > 0.72) this.shout('roar', -2.5, 0.35);
        if (!home && !this.neutral) this.shout('groan', -1.5 + 2.5 * mood.stakes, 0.06);
        if (home && rng.chance(0.3)) this.supporter('horn', rng.range(0.7, 2.2));
        this.lastRoar = now;
        this.rest = rng.range(1.5, 6);
        break;
      }
      case 'save':
        if (side === undefined) break;
        this.joyOf(side, 'hurrah', home ? -0.5 : 0);
        if (!home && !this.neutral) this.shout('groan', -3, 0.05);
        break;
      case 'frame': if (f.phase === Phase.Play || f.phase === Phase.SevenMetre || f.phase === Phase.Shootout) this.shout('gasp', -1); break;
      case 'miss': if (home || this.neutral) this.shout('groan', -3.5, 0.05); else this.shout('hurrah', -8); break;
      case 'block': if (side !== undefined) this.joyOf(side, 'hurrah', -6); break;
      case 'steal': if (home) this.shout('hurrah', -8); break;
      case 'turnover': if (!home && !this.neutral && e.data !== 'pass') this.shout('hurrah', -7, 0.1); break;
      case 'sevenMetre': if (home) this.shout('hurrah', -5, 0.1); else if (!this.neutral) this.shout('groan', -5, 0.1); break;
      case 'twoMin': if (!home && !this.neutral) this.shout('hurrah', -6, 0.2); break;
      case 'red': if (!home && !this.neutral) this.shout('hurrah', -4, 0.2); break;
      case 'end': {
        const d = f.teams[0].score - f.teams[1].score;
        this.hushChant(0.2);
        if (d > 0 || this.neutral) { this.shout('roar', 0.5); this.shout('roar', -2, 0.7); this.supporter('horn', 1.4); }
        else if (d < 0) { this.shout('away', 2); this.shout('groan', -2, 0.1); }
        else this.shout('gasp', -2);
        this.rest = 5;
        break;
      }
      default:
    }
  }

  /** somebody of the stand opposite the camera */
  private supporter(name: 'horn' | 'drum' | 'tom', delay: number, gain = 0): void {
    this.player.play(name, { to: this.mixer.reactions, send: { to: this.mixer.send, amount: 0.9 }, gain: gain + this.mood.size - 2, at: this.ctx.currentTime + delay, pan: -0.45, cut: 5200 });
  }

  private hushChant(fade: number): void {
    this.chant = null;
    const now = this.ctx.currentTime;
    for (const p of this.singing.splice(0)) if (p.until > now) p.stop(now, fade);
  }

  update(f: FrameState, dt: number): void {
    const { mood, rng } = this;
    const now = this.ctx.currentTime;
    mood.update(f, dt);
    const levels = mood.beds();
    for (const name of BEDS) this.bed(name)?.set(levels[name], name === 'murmur' || name === 'buzz' ? 0.5 : 0.35);
    this.sinceWander += dt;
    if (this.sinceWander > 2.2) {
      this.sinceWander = 0;
      for (const b of this.beds.values()) b.wander();
    }
    prune(this.singing, now);
    prune(this.shouting, now);

    // the noise swells during a fast break of the favourites
    const breaking = f.phase === Phase.Play && f.possession >= 0 && mood.love(f.possession as Side) >= 0.5 && isBreak(f);
    if (breaking && !this.wasRunning && now - this.lastRoar > 3) this.shout('rise', -1.5);
    this.wasRunning = breaking;

    this.chants(f, dt, now);
  }

  private chants(f: FrameState, dt: number, now: number): void {
    const { mood, rng } = this;
    // nobody sings before a seven metre throw of his team, nor just after a goal of the others
    const silent = mood.hush > 0.4 || mood.sorrow > 0.35 || f.phase === Phase.FullTime;
    if (this.chant) {
      if (silent) this.hushChant(0.8);
      else {
        this.chant.advance(now + AHEAD, (b, at, gain) => this.sing(b, at, gain));
        if (this.chant.done) { this.chant = null; this.rest = rng.range(7, 22) * (1.35 - mood.tension); }
      }
      return;
    }
    this.rest -= dt;
    if (this.rest > 0 || silent) return;
    const fit = CHANTS.map((c, i) => (i !== this.lastChant && mood.tension >= c.mood[0] && mood.tension <= c.mood[1] ? 1 : 0));
    if (!fit.some(Boolean)) { this.rest = 3; return; }
    this.lastChant = rng.weighted(fit);
    this.chant = new ChantRun(CHANTS[this.lastChant], now + 0.1, rng, (this.neutral ? -4 : -3) + 3 * mood.tension + 2 * mood.momentum);
  }

  private sing(b: { sound: string; variant?: number }, at: number, gain: number): void {
    const p = b.sound === 'drum' || b.sound === 'tom' || b.sound === 'horn'
      ? this.player.play(b.sound, { to: this.mixer.reactions, send: { to: this.mixer.send, amount: 0.8 }, gain: gain + this.mood.size, at, pan: -0.35, cut: 6500, variant: b.sound === 'horn' ? b.variant : undefined, rate: this.rng.range(0.985, 1.015) })
      : this.player.play(b.sound, { to: this.mixer.reactions, gain: gain + this.mood.size, at, variant: b.variant, rate: b.sound === 'beat' ? this.rng.range(0.96, 1.05) : 1 });
    if (p) this.singing.push(p);
  }

  stop(): void {
    this.hushChant(0.4);
    for (const p of this.shouting.splice(0)) p.stop(0, 0.5);
    for (const b of this.beds.values()) b.stop(0.8);
    this.beds.clear();
  }
}

function prune(list: Playing[], now: number): void {
  for (let i = list.length - 1; i >= 0; i--) if (list[i].until < now) list.splice(i, 1);
}

/** the ball runs towards the goal with almost nobody in front of it */
export function isBreak(f: FrameState): boolean {
  const side = f.possession;
  if (side < 0) return false;
  const dir = f.teams[side as Side].dir, ball = 20 - f.ball.x * dir;
  if (ball > 26 || ball < 7 || f.ball.vx * dir < 4) return false;
  let back = 0;
  for (const p of f.players) if (p.on && p.side !== side && p.pos !== 'GK' && 20 - p.x * dir < ball) back++;
  return back <= 1;
}
