/** Match played on this device only: owns the engine, runs it at 60 ticks per second and interpolates the frames. */
import { DT } from '../shared/constants';
import type { Session } from '../shared/contracts';
import { copyFrame, createFrame, lerpFrame } from '../shared/frame';
import type { FrameState, IMatch, MatchConfig, MatchEvent, MatchResult, MatchStats, PlayerInput, Side, Tactics } from '../shared/types';

/** beyond this delay (hidden tab, very slow device) the match slows down instead of catching up */
const MAX_STEPS = 8;

export class LocalSession implements Session {
  readonly kind = 'local' as const;
  readonly canPause = true;
  readonly localControllers: readonly number[];
  readonly frame: FrameState = createFrame();
  paused = false;
  private readonly before = createFrame();
  private late = 0;
  private events: MatchEvent[] = [];

  constructor(private readonly match: IMatch) {
    this.localControllers = match.config.controllers.map((c) => c.id);
    copyFrame(match.frame, this.before);
    copyFrame(match.frame, this.frame);
  }

  get config(): MatchConfig { return this.match.config; }
  get stats(): MatchStats { return this.match.stats; }
  get result(): MatchResult | null { return this.match.result; }

  update(dt: number, inputs: readonly PlayerInput[]): void {
    if (this.paused) return;
    this.late += dt;
    let steps = 0;
    while (this.late >= DT && steps < MAX_STEPS) {
      copyFrame(this.match.frame, this.before);
      this.match.step(inputs);
      this.late -= DT;
      steps++;
    }
    if (steps === MAX_STEPS) this.late = 0;
    if (steps) this.events.push(...this.match.drainEvents());
    lerpFrame(this.before, this.match.frame, this.late / DT, this.frame);
  }

  drainEvents(): MatchEvent[] {
    const list = this.events;
    this.events = [];
    return list;
  }

  skipIntro(): void { this.match.skipIntro(); }
  setTactics(side: Side, tactics: Partial<Tactics>): void { this.match.setTactics(side, tactics); }
  requestTimeout(side: Side): void { this.match.requestTimeout(side); }
  substitute(side: Side, outPid: string, inPid: string): void { this.match.substitute(side, outPid, inPid); }
  fireCannon(index: number): boolean { return this.match.fireCannon?.(index) ?? false; }
  dropBomb(index: number): boolean { return this.match.dropBomb?.(index) ?? false; }
  payReferee(index: number): boolean { return this.match.payReferee?.(index) ?? false; }
  dispose(): void { this.events = []; }
}
