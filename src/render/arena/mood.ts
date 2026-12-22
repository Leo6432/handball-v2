/**
 * What the public feels: pure logic, from the state of the match to a few levels between 0 and 1. A spectator takes part in a movement
 * when his own threshold is under the level: a level that rises slowly makes a wave of people who stand up one after the other.
 */
import { Phase } from '../../shared/types';
import type { FrameState, MatchEvent, Side } from '../../shared/types';

export interface GroupMood { stand: number; cheer: number; clap: number; sad: number; }
/** groups of the public: supporters of each team, and the others */
export const HOME = 0, AWAY = 1, NEUTRAL = 2;

const calm = (): GroupMood => ({ stand: 0.03, cheer: 0, clap: 0.04, sad: 0 });

interface Reaction { group: number; age: number; length: number; to: Partial<GroupMood>; }

export class Moods {
  readonly groups: [GroupMood, GroupMood, GroupMood] = [calm(), calm(), calm()];
  /** part of the spectators who are at their place */
  presence = 1;
  /** angle of the wave that runs around the hall, or -1 */
  ola = -1;
  /** photographs per second and per person, small lights of the telephones during the entrance */
  flashes = 0;
  phones = 0;
  /** noise of the hall 0..1, for the light effects */
  energy = 0;
  private readonly reactions: Reaction[] = [];
  private olaTime = -1;
  private timeouts = 0;

  private react(group: number, length: number, to: Partial<GroupMood>, delay = 0): void { this.reactions.push({ group, age: -delay, length, to }); }

  private goal(side: Side): void {
    const other = 1 - side;
    this.reactions.length = 0;
    this.react(side, 3.4, { stand: 0.80, cheer: 0.92, sad: 0 });
    this.react(side, 7.5, { stand: 0.42, clap: 0.85 }, 2.6);
    this.react(NEUTRAL, 3.2, side === HOME ? { stand: 0.34, cheer: 0.40, clap: 0.55 } : { clap: 0.30 });
    this.react(NEUTRAL, 6, { clap: side === HOME ? 0.5 : 0.2 }, 2.4);
    this.react(other, 3.2, { sad: 0.5, clap: 0, cheer: 0 });
    this.flashes = side === HOME ? 0.06 : 0.02;
  }

  update(frame: FrameState, events: readonly MatchEvent[], dt: number): void {
    for (const e of events) {
      if (e.type === 'goal' && e.side !== undefined) this.goal(e.side);
      else if (e.type === 'save' && e.side !== undefined) { this.react(e.side, 2.2, { clap: 0.65, cheer: 0.35, stand: 0.16 }); this.react(1 - e.side, 1.6, { sad: 0.28 }); this.react(NEUTRAL, 2.4, { clap: 0.35 }); }
      else if (e.type === 'frame' || e.type === 'miss') { this.react(frame.possession === -1 ? HOME : frame.possession, 1.5, { sad: 0.4 }); this.react(NEUTRAL, 1.4, { sad: 0.18 }); }
      else if (e.type === 'steal' && e.side !== undefined) this.react(e.side, 2, { clap: 0.45, stand: 0.12 });
      else if (e.type === 'timeout') { this.timeouts++; if (this.timeouts % 2 === 1) this.olaTime = 0; }
      else if (e.type === 'end') { const d = frame.teams[0].score - frame.teams[1].score; if (d) { this.react(d > 0 ? HOME : AWAY, 40, { stand: 0.95, cheer: 0.8 }); this.react(d > 0 ? AWAY : HOME, 12, { sad: 0.4, stand: 0.25 }); } }
    }
    const target = [calm(), calm(), calm()], { phase, clock, teams } = frame;
    const tight = Math.abs(teams[0].score - teams[1].score) <= 2, late = clock.period >= 2 && clock.seconds > 1620 && phase !== Phase.HalfTime;
    let presence = 1, phones = 0;
    if (phase === Phase.Intro) {
      phones = 0.16;
      target.forEach((g, i) => { g.stand = i === NEUTRAL ? 0.3 : 0.55; g.clap = 0.7; g.cheer = i === HOME ? 0.18 : 0.08; });
      this.flashes = Math.max(this.flashes, 0.02);
    } else if (phase === Phase.HalfTime) { presence = 0.56; target.forEach((g) => { g.stand = 0.2; g.clap = 0; }); }
    else if (phase === Phase.Timeout) { target.forEach((g) => { g.stand = 0.12; g.clap = 0.22; }); target[HOME].clap = 0.45; }
    else if (phase === Phase.FullTime) { target.forEach((g) => { g.stand = 0.55; g.clap = 0.6; }); presence = 1; }
    else {
      const attack = frame.possession;
      if (attack !== -1) {
        // the supporters push their team when it comes close to the goal, and the whole hall at the end of a tight match
        const near = Math.max(0, Math.min(1, (frame.ball.x * teams[attack].dir - 4) / 7));
        target[attack].clap += 0.32 * near; target[attack].stand += 0.05 * near;
        if (attack === HOME) target[NEUTRAL].clap += 0.1 * near;
      }
      if (frame.passive) target[HOME].clap += 0.15;
      if (phase === Phase.SevenMetre) target.forEach((g) => { g.stand += 0.14; g.clap += 0.1; });
      if (late && tight) target.forEach((g, i) => { g.stand += i === NEUTRAL ? 0.16 : 0.34; g.clap += i === NEUTRAL ? 0.2 : 0.38; });
      if (frame.ball.shot) target.forEach((g) => { g.stand += 0.08; });
    }
    for (let i = this.reactions.length - 1; i >= 0; i--) {
      const r = this.reactions[i];
      r.age += dt;
      if (r.age > r.length) { this.reactions.splice(i, 1); continue; }
      if (r.age < 0) continue;
      // full strength at once, then the last third fades
      const k = Math.min(1, (1 - r.age / r.length) * 3), g = target[r.group];
      for (const key of Object.keys(r.to) as (keyof GroupMood)[]) { const v = r.to[key]!; g[key] = v < g[key] ? g[key] + (v - g[key]) * k : Math.max(g[key], v * k); }
    }
    // a hall rises in half a second and sits down slowly
    const ease = (a: number, b: number, up: number, down: number) => a + (b - a) * (1 - Math.exp(-dt * (b > a ? up : down)));
    this.groups.forEach((g, i) => {
      const t = target[i];
      g.stand = ease(g.stand, t.stand, 4.2, 1.1); g.cheer = ease(g.cheer, t.cheer, 6, 1.7); g.clap = ease(g.clap, t.clap, 2.6, 1.2); g.sad = ease(g.sad, t.sad, 2.8, 1.3);
    });
    this.presence = ease(this.presence, presence, 0.12, 0.06);
    this.phones = ease(this.phones, phones, 1.2, 0.8);
    this.flashes = ease(this.flashes, phase === Phase.Intro ? 0.02 : 0.0012, 1, 0.7);
    this.energy = Math.max(...this.groups.map((g) => Math.min(1, g.cheer + g.stand * 0.5)));
    if (this.olaTime >= 0) { this.olaTime += dt; const angle = (this.olaTime - 6) * 0.62; this.ola = angle > 0 ? angle : -1; if (angle > Math.PI * 4 || phase !== Phase.Timeout) { this.olaTime = -1; this.ola = -1; } }
  }
}
