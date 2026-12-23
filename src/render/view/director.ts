/**
 * The television director: decides at every image what is on the screen. Most of the time the game camera; and, like in a broadcast, the
 * entrance of the teams, a short cut to the scorer, the benches during a time-out, and the replay of the beautiful goals and saves.
 *
 * Two kinds of pictures leave the game camera:
 *  - live shots (entrance, celebration, benches, half-time, end): the match goes on under them, `cinematic` stays false;
 *  - replays: the match has to wait, `cinematic` is true between the middles of the two wipes.
 */
import { Act } from '../../shared/actions';
import { RULES } from '../../shared/constants';
import { createFrame } from '../../shared/frame';
import { clamp, clamp01, lerp, smooth } from '../../shared/math';
import { hash } from '../../shared/rng';
import { Phase } from '../../shared/types';
import type { FrameState, GoalInfo, MatchConfig, MatchEvent, ShotInfo, Side } from '../../shared/types';
import type { CameraPose } from './framing';
import type { Recorder } from './recorder';
import { anglesFor, CloseUp, Crane, GroupShot, LineUp, ReplayAngle } from './shots';
import type { Action, AngleContext, Cast, Shot } from './shots';

/** what the view has to draw now */
export interface Picture {
  frame: FrameState;
  events: readonly MatchEvent[];
  /** time of the game since the last image: smaller than the real time in slow motion */
  dt: number;
  replay: boolean;
  /** another camera: nothing may glide or fade between the previous picture and this one */
  cut: boolean;
  /** another instant of the match: the bodies and the ball have no past */
  jump: boolean;
  /** null = game camera */
  pose: CameraPose | null;
  /** 0 = lights of the match, 1 = hall in the dark for the entrance of the teams */
  dark: number;
  /** speed of the pictures: 1 = real time */
  speed: number;
}

/** from the first image of a wipe to the last one, in seconds; the picture changes in the middle, while it is covered */
const WIPE = 0.7;
/** seconds of play without replay after a replay */
const LEAST_GAP = 32;
/** entrance: total length of the shots; the engine stops the phase when it wants, the last shot just goes on */
const ENTRANCE = 6.8;
/** a save is interesting only during these seconds */
const SAVE_LIFE = 6;

interface Candidate { action: Action; value: number; since: number; }

interface Segment { angle: ReplayAngle; from: number; to: number; speed: (time: number) => number; }

interface Running { action: Action; segments: Segment[]; index: number; time: number; leaving: boolean; }

interface LiveShot { shot: Shot; t: number; length: number; }

export interface Situation {
  /** seconds of match clock before the end of the period */
  left: number;
  /** goals between the two teams */
  margin: number;
  human: boolean;
  lastPeriod: boolean;
}

/** last seconds of a period, or a close score at the end of the match */
function decisive(o: Situation): number {
  let v = o.left < 20 ? 0.4 : 0;
  if (o.lastPeriod && o.margin <= 1) v += clamp01((240 - o.left) / 200) * 0.7;
  return v;
}

/** how much a goal deserves to be seen again: about 0.3 for an ordinary goal, more than 1 for a goal to remember */
export function goalValue(info: Partial<GoalInfo> | null, speed: number, o: Situation): number {
  let v = (1 - (info?.xg ?? 0.55)) * 0.72 + clamp((speed - 96) / 48, 0, 0.55);
  if (info?.act === Act.ShotKempa) v += 0.65;
  if (info?.act === Act.ShotDive) v += 0.3;
  if (info?.act === Act.ShotHip) v += 0.22;
  if (info?.act === Act.ShotWing) v += 0.12;
  if (info?.spin) v += 0.45;
  if (info?.lob) v += 0.4;
  if (info?.zone === 'sept') v -= 0.45;
  if (info?.zone === 'loin' && !info.emptyGoal) v += 0.5;
  if ((info?.count ?? 0) >= 10) v += 0.15;
  return v + (o.human ? 0.14 : 0) + decisive(o);
}

/** the same for a save: a clear chance stopped at close range is worth more than a shot in the hands of the goalkeeper */
export function saveValue(info: Partial<ShotInfo> | null, speed: number, o: Situation): number {
  let v = 0.08 + (info?.xg ?? 0.45) * 0.85 + clamp((speed - 100) / 60, 0, 0.35);
  if (info?.zone === 'sept') v += 0.35;
  if (info?.zone === 'contre') v += 0.15;
  return v + (o.human ? 0.12 : 0) + decisive(o);
}

/** value needed now: nothing passes just after a replay, then less and less */
export const neededValue = (sinceLast: number): number => (sinceLast < LEAST_GAP ? Infinity : 0.6 + 0.75 * Math.exp(-(sinceLast - LEAST_GAP) / 42));

const sideOf = (n: number): Side => (n === 1 ? 1 : 0);

export class Director {
  /** two minutes: the player who leaves, to be shown */
  private punished = '';
  /** the game must wait */
  cinematic = false;
  /** progress of the wipe 0..1 for the overlay, null = none; `fade` replaces it for people who are sensitive to motion */
  wipe: number | null = null;
  fade = 0;
  replaysAllowed = true;
  canPause = true;
  calm = false;
  aspect = 16 / 9;
  /** what happened, for the tests and the dev page */
  readonly log: { time: number; what: string }[] = [];

  private config: MatchConfig | null = null;
  private readonly picture: Picture = { frame: createFrame(), events: [], dt: 0, replay: false, cut: true, jump: true, pose: null, dark: 0, speed: 1 };
  private readonly past = createFrame();
  private readonly pastEvents: MatchEvent[] = [];
  private readonly angleContext: AngleContext;
  private clock = 0;

  private phase = -1;
  private live: LiveShot | null = null;
  private readonly sequence: LiveShot[] = [];
  /** seconds of game camera left before the first shot of the sequence */
  private wait = 0;
  private celebrated = false;
  private scorer: { pid: string; value: number } | null = null;
  private introSkipped = false;
  private dark = 0;

  private candidate: Candidate | null = null;
  private running: Running | null = null;
  private transition: { t: number; swap: (() => void) | null } | null = null;
  private sinceReplay = 0;
  /** the match has to stand still during a replay: tick of the last image, number of images where it moved */
  private frozenTick = 0;
  private moved = 0;
  private wantsCut = true;
  private wantsJump = true;

  constructor(private readonly recorder: Recorder, cast: Cast) {
    this.angleContext = { frame: this.past, cast, aspect: 1, calm: false, now: 0 };
  }

  /** new match */
  begin(cfg: MatchConfig): void {
    this.config = cfg;
    this.recorder.clear();
    this.candidate = null; this.running = null; this.live = null; this.sequence.length = 0; this.transition = null; this.wipe = null; this.fade = 0;
    this.cinematic = false; this.canPause = true; this.sinceReplay = 14; this.phase = -1; this.wait = 0; this.wantsCut = this.wantsJump = true;
    this.introSkipped = false; this.scorer = null; this.celebrated = false; this.dark = 0; this.log.length = 0; this.clock = 0;
  }

  get replaying(): boolean { return this.running !== null; }

  private note(what: string): void { this.log.push({ time: this.clock, what }); if (this.log.length > 400) this.log.shift(); }

  private context(frame: FrameState, now = 0): AngleContext {
    const c = this.angleContext;
    c.frame = frame; c.aspect = this.aspect; c.calm = this.calm; c.now = now;
    return c;
  }

  /* ---------------- one image ---------------- */

  /** `dt` = 0 while the pause menu is open: draws the same instant again */
  update(live: FrameState, events: readonly MatchEvent[], dt: number): Picture {
    const p = this.picture;
    this.clock += dt;
    if (!this.running) this.follow(live, events, dt);
    else if (live.tick !== this.frozenTick) {
      // the match did not wait (online, or a caller that ignores `cinematic`): back to it at once, and no more replays
      this.frozenTick = live.tick;
      if (++this.moved > 2) { this.canPause = false; this.endReplay(); this.note('the match does not wait'); }
    }
    this.moveTransition(dt);
    const entering = live.phase === Phase.Intro && !this.introSkipped && this.config?.mode === 'match';
    this.dark = entering ? 1 - smooth(clamp01((live.phaseT - ENTRANCE + 1.5) / 1.4)) : Math.max(0, this.dark - dt / 0.9);
    p.dark = this.dark;
    if (this.running) this.showReplay(this.running, dt); else this.showLive(live, events, dt);
    p.cut = this.wantsCut; p.jump = this.wantsJump;
    if (p.jump) p.dt = 0;
    this.wantsCut = this.wantsJump = false;
    return p;
  }

  /** ends what is on the screen at once and gives the game back */
  skip(): void {
    if (this.running) { this.endReplay(); this.note('skipped'); }
    this.candidate = null;
    this.transition = null; this.wipe = null; this.fade = 0;
    if (this.phase === Phase.Intro) this.introSkipped = true;
    this.clearLive();
  }

  private moveTransition(dt: number): void {
    const t = this.transition;
    if (t) {
      const before = t.t;
      t.t += dt / WIPE;
      if (before < 0.5 && t.t >= 0.5) { const swap = t.swap; t.swap = null; swap?.(); }
      if (t.t >= 1) this.transition = null;
    }
    const k = this.transition?.t ?? null;
    this.wipe = this.calm ? null : k;
    this.fade = this.calm && k !== null ? clamp01((0.5 - Math.abs(k - 0.5)) * 2.6) : 0;
  }

  /** `swap` changes the picture while the screen is covered */
  private cover(swap: () => void): void { this.transition = { t: 0, swap }; }

  /* ---------------- live pictures ---------------- */

  /** the match runs: memory, events, phases */
  private follow(live: FrameState, events: readonly MatchEvent[], dt: number): void {
    if (dt > 0 || events.length) {
      this.recorder.push(live, events, dt);
      this.sinceReplay += live.phase === Phase.Play ? dt : dt * 0.4;
    }
    for (const e of events) this.watch(e, live);
    if (live.phase !== this.phase) this.enterPhase(live);
    if (dt > 0) this.consider(live, dt);
  }

  private showLive(live: FrameState, events: readonly MatchEvent[], dt: number): void {
    const p = this.picture;
    p.frame = live; p.events = events; p.dt = dt; p.replay = false; p.speed = 1; p.pose = null;
    if (this.wait > 0) { this.wait -= dt; if (this.wait <= 0) this.nextShot(live); }
    const shot = this.live;
    if (shot) {
      shot.t += dt;
      if (shot.t >= shot.length || (shot.shot.spoiled && shot.t > 0.6)) this.nextShot(live);
    }
    if (this.live) p.pose = this.live.shot.update(this.context(live), this.live.t, dt);
  }

  /** `delay` = seconds of game camera before the first shot */
  private play(delay: number, shots: readonly (readonly [Shot, number])[], frame: FrameState): void {
    this.sequence.length = 0;
    for (const [shot, length] of shots) this.sequence.push({ shot, t: 0, length });
    this.wait = delay;
    if (delay <= 0) this.nextShot(frame);
  }

  private nextShot(frame: FrameState): void {
    this.live = this.sequence.shift() ?? null;
    this.wantsCut = true;
    if (!this.live) return;
    this.live.shot.start(this.context(frame));
    this.note(`shot ${this.live.shot.name}`);
  }

  private clearLive(): void {
    if (this.live) this.wantsCut = true;
    this.live = null; this.sequence.length = 0; this.wait = 0;
  }

  private enterPhase(frame: FrameState): void {
    const before = this.phase;
    this.phase = frame.phase;
    // no live shot survives the restart of the play; the entrance ends with the wipe of the game
    if (before === Phase.Intro && this.live) { this.live.length = Infinity; this.cover(() => this.clearLive()); }
    else this.clearLive();
    if (this.config?.mode !== 'match') return;
    switch (frame.phase) {
      case Phase.Intro: this.entrance(frame); break;
      case Phase.Goal: this.celebrated = false; break;
      case Phase.Timeout: this.timeout(frame); break;
      case Phase.HalfTime: this.halfTime(frame); break;
      case Phase.FullTime: this.fullTime(frame); break;
    }
  }

  /** the best athlete of a side on the court; a goalkeeper only when he is really above the others */
  private star(frame: FrameState, side: Side): number {
    const squad = this.config?.teams[side].squad ?? [];
    let best = side * 7 + 3, note = -1;
    for (const p of frame.players) {
      if (!p.on || p.side !== side) continue;
      const value = (squad.find((s) => s.pid === p.pid)?.data.ovr ?? 60) - (p.slot % 7 === 0 ? 4 : 0);
      if (value > note) { note = value; best = p.slot; }
    }
    return best;
  }

  /** hall in the dark, a crane above the two teams in line, then the faces and the two best players */
  private entrance(frame: FrameState): void {
    if (this.introSkipped) return;
    const line = (side: Side) => frame.players.filter((p) => p.on && p.side === side).map((p) => p.slot);
    const face = (slot: number, turn: number) => new CloseUp(slot, { height: 0.86, near: true, turn, eye: 1.62, push: 0.9, length: 1.5, aperture: 1.2 });
    this.play(0, [
      [new Crane('hall', [-15.5, 9.5, 16.5, 0.5, 1, -1, 44], [-7.5, 3.6, 14.2, 0.3, 1.3, 3, 40], 2.2), 1.7],
      [new LineUp(line(0), 1.9, false), 1.6],
      [face(this.star(frame, 0), 0.34), 1.05],
      [new LineUp(line(1), 1.9, true), 1.45],
      [face(this.star(frame, 1), -0.34), Infinity],
    ], frame);
  }

  /** the team that asked for the time-out first, its coach, then the other bench */
  private timeout(frame: FrameState): void {
    const first = sideOf(frame.possession), other = sideOf(1 - first);
    const team = (side: Side, drift: number): readonly [Shot, number] => [
      new GroupShot([...frame.players.filter((p) => p.on && p.side === side).map((p) => p.slot), `coach-${side}`], { eye: 1.75, margin: 0.95, drift, most: 3.4 }), 3.4];
    const coach = (side: Side): readonly [Shot, number] => [new CloseUp(`coach-${side}`, { height: 1.15, eye: 1.65, push: 0.9 }), 2.3];
    this.play(1.2, [team(first, 0.05), coach(first), team(other, -0.05), coach(other), team(first, -0.05), team(other, 0.05)], frame);
  }

  private halfTime(frame: FrameState): void {
    const leader = sideOf(frame.teams[0].score >= frame.teams[1].score ? 0 : 1);
    this.play(1.1, [
      [new CloseUp(this.star(frame, leader), { height: 1.4, push: 0.86 }), 1.9],
      [new Crane('hallWide', [15, 6.5, 14, -4, 1.5, -2, 40], [9, 9.5, 17, 0, 2.4, -4, 44], 9), 9],
      [new Crane('hallWide', [-20, 9.5, 12, 4, 1.5, -4, 44], [-12, 11, 16, 2, 2, -4, 44], 14), Infinity],
    ], frame);
  }

  /** joy of the winners, the other face of the match, and the hall */
  private fullTime(frame: FrameState): void {
    const winner = sideOf(frame.teams[0].score >= frame.teams[1].score ? 0 : 1);
    const team = frame.players.filter((p) => p.on && p.side === winner && p.slot % 7 !== 0).map((p) => p.slot);
    this.play(0.9, [
      [new GroupShot(team, { eye: 1.55, margin: 1, drift: 0.07, most: 3.4, pick: 3 }), 3.6],
      [new CloseUp(this.star(frame, winner), { height: 1.3, push: 0.86 }), 3],
      [new CloseUp(this.star(frame, sideOf(1 - winner)), { height: 1.3, push: 0.9 }), 2.6],
      [new GroupShot(team, { eye: 2.2, margin: 1.15, drift: -0.05, most: 4.2, pick: 5 }), 4.5],
      [new Crane('hallWide', [10, 4.5, 12, -3, 1.4, -2, 42], [15, 11, 17, 0, 1.4, -2, 44], 14), Infinity],
    ], frame);
  }

  /** two seconds on the scorer while the teams walk back; not after every goal: a broadcast often stays on the wide picture */
  private celebration(frame: FrameState): void {
    const s = this.scorer, p = s && frame.players.find((q) => q.on && q.pid === s.pid);
    if (!s || !p || this.config?.mode !== 'match') return;
    if ((hash(`${s.pid}${frame.teams[0].score}-${frame.teams[1].score}`) % 100) / 100 > (s.value > 0.8 ? 1 : 0.6)) return;
    this.play(0, [[new CloseUp(p.slot, { height: 1.55, push: 0.88, length: 2.4 }), 2.1]], frame);
  }

  /* ---------------- choice of the replays ---------------- */

  private watch(e: MatchEvent, frame: FrameState): void {
    if (e.type === 'twoMin' && e.pid) this.punished = e.pid;
    if ((e.type !== 'goal' && e.type !== 'save') || e.side === undefined || !e.pid) return;
    if ((e.data as GoalInfo | undefined)?.bomb) return; // the cloud is the picture
    const period = frame.clock.period, humans = this.config?.controllers ?? [];
    const o: Situation = {
      left: (period <= 2 ? RULES.half : RULES.extraHalf) - frame.clock.seconds, margin: Math.abs(frame.teams[0].score - frame.teams[1].score),
      human: humans.some((_, i) => frame.players[frame.controlled[i]]?.pid === e.pid), lastPeriod: period % 2 === 0,
    };
    const found = this.describe(e, this.recorder.now);
    const speed = e.value ?? found?.speed ?? 90;
    const value = e.type === 'goal' ? goalValue((e.data as GoalInfo | undefined) ?? found?.info ?? null, speed, o) : saveValue(found?.info ?? null, speed, o);
    if (e.type === 'goal') this.scorer = { pid: e.pid, value };
    if (found && (!this.candidate || e.type === 'goal' || value >= this.candidate.value)) this.candidate = { action: found.action, value, since: 0 };
    this.note(`${e.type} ${value.toFixed(2)}, needs ${neededValue(this.sinceReplay).toFixed(2)}`);
  }

  /** finds the shot of a goal or of a save in the memory */
  private describe(e: MatchEvent, key: number): { action: Action; info: Partial<ShotInfo> | null; speed: number } | null {
    const shooter = e.type === 'goal' ? e.pid : e.other;
    const shot = this.recorder.lastEvent((q) => q.type === 'shot' && (!shooter || q.pid === shooter));
    if (!shot || shot.time > key + 0.05 || shot.time < key - 4 || shot.time - 0.5 < this.recorder.start) return null;
    const info = (shot.event.data as Partial<ShotInfo> | undefined) ?? null, release = shot.time;
    const f = this.recorder.sample(release, createFrame()), at = f.players.find((p) => p.on && p.pid === shot.event.pid);
    if (!at) return null;
    const b = this.recorder.sample(key, createFrame()).ball;
    return {
      info, speed: shot.event.value ?? 90,
      action: {
        kind: e.type === 'goal' ? 'goal' : 'save', release, key: Math.max(key, release + 0.1), shooter: at.slot, keeper: at.side === 0 ? 7 : 0, out: f.teams[at.side].dir,
        sx: at.x, sz: at.z, bx: clamp(e.x ?? b.x, -21, 21), by: clamp(e.y ?? b.y, 0.1, 2.2), bz: clamp(e.z ?? b.z, -2, 2),
        zone: info?.zone ?? 'neuf', lob: !!info?.lob, kempa: info?.act === Act.ShotKempa,
      },
    };
  }

  /** has the moment come for the close-up of the scorer or for a replay? */
  private consider(frame: FrameState, dt: number): void {
    if (this.punished) { // the play waits until he has left the court: the picture stays with him
      if (this.config?.mode === 'match' && frame.phase !== Phase.Play && !this.live) this.play(0.7, [[new CloseUp(this.punished, { height: 2.9, push: 0.94, length: 3 }), 2.8]], frame);
      this.punished = '';
    }
    if (this.transition) return;
    const c = this.candidate, phase = frame.phase;
    if (phase === Phase.Goal && !this.celebrated && frame.phaseT > 0.95) { this.celebrated = true; this.celebration(frame); }
    if (!c) return;
    c.since += dt;
    const over = phase === Phase.HalfTime || phase === Phase.FullTime;
    let moment: boolean, value = c.value;
    if (c.action.kind === 'goal') {
      // the shot into the net stays on the main camera; the replay comes after the close-up, or when the teams are ready again
      moment = over || phase === Phase.ThrowOff || phase === Phase.Shootout || (phase === Phase.Goal && frame.phaseT > 1.5 && !this.live);
      if (phase === Phase.Play && c.since > 1) { this.candidate = null; return; }
    } else {
      moment = c.since > 0.7 && (over || phase === Phase.GoalThrow || phase === Phase.ThrowIn || phase === Phase.Timeout || phase === Phase.Shootout);
      // a human whose goalkeeper has the ball wants to launch the fast break: only a great save stops the game there
      const saver: Side = c.action.keeper === 0 ? 0 : 1;
      if (phase === Phase.GoalThrow && this.config?.controllers.some((h) => h.side === saver)) value -= 0.3;
      if (c.since > SAVE_LIFE) { this.candidate = null; return; }
    }
    if (!moment) return;
    this.candidate = null;
    if (this.replaysAllowed && this.canPause && value >= neededValue(this.sinceReplay)) this.startReplay(c.action, c.value);
  }

  /** the dev page: shows the last goal or save of the memory again, whatever its value; false when there is none */
  force(value = 1): boolean {
    const last = this.recorder.lastEvent((e) => e.type === 'goal' || e.type === 'save');
    const found = last && this.describe(last.event, last.time);
    if (!found) return false;
    this.candidate = null;
    this.startReplay(found.action, value);
    return true;
  }

  /* ---------------- replays ---------------- */

  /** angles and speeds of the replay of an action: one angle for a nice goal, up to three for a great one */
  plan(a: Action, value: number): Segment[] {
    const { start, end } = this.recorder;
    const moments = [a.release - 0.9, a.release - 0.45, a.release, (a.release + a.key) / 2, a.key, a.key + 0.4]
      .map((t) => ({ time: t, frame: this.recorder.sample(clamp(t, start, end), createFrame()) }));
    const list = anglesFor(a)
      .map((name, i) => { const angle = new ReplayAngle(name, a); return { angle, cost: angle.prepare(moments) + i * 0.32 }; })
      .sort((x, y) => x.cost - y.cost);
    const count = value > 1.3 ? 3 : value > 0.8 ? 2 : 1;
    const ramp = (t: number, at: number) => smooth(clamp01((t - at) / 0.16));
    // the run-up almost at full speed, slow motion from the jump to the net
    const first = (t: number) => lerp(lerp(0.88, 0.34, ramp(t, a.release - 0.42)), 0.6, ramp(t, a.key + 0.08));
    const again = (t: number) => lerp(0.38, 0.55, ramp(t, a.key + 0.12));
    const from = Math.max(start + 0.4, a.release - 1), to = Math.min(end, a.key + 0.5);
    return list.slice(0, count).map(({ angle }, i) => (i === 0 ? { angle, from, to, speed: first } : { angle, from: Math.max(from, a.release - 0.28), to, speed: again }));
  }

  private startReplay(action: Action, value: number): void {
    this.cover(() => {
      const segments = this.plan(action, value);
      this.clearLive();
      this.running = { action, segments, index: 0, time: segments[0].from, leaving: false };
      this.cinematic = true;
      this.frozenTick = -1; this.moved = -1;
      this.wantsCut = this.wantsJump = true;
      this.note(`replay of a ${action.kind}: ${segments.map((s) => s.angle.name).join(', ')}`);
    });
  }

  private endReplay(): void {
    this.running = null;
    this.cinematic = false;
    this.transition = null; this.wipe = null; this.fade = 0;
    this.wantsCut = this.wantsJump = true;
    this.sinceReplay = 0;
  }

  private showReplay(r: Running, dt: number): void {
    const p = this.picture;
    let s = r.segments[r.index];
    const before = r.time, last = r.index === r.segments.length - 1, speed = s.speed(r.time);
    if (!this.wantsJump) r.time += dt * speed;
    if (!last && r.time >= s.to) {
      s = r.segments[++r.index];
      r.time = s.from;
      this.wantsCut = this.wantsJump = true;
    } else if (last && !r.leaving && r.time >= s.to - speed * WIPE * 0.5) {
      // the wipe begins while the picture still moves, and goes on over the live picture
      r.leaving = true;
      this.cover(() => {
        const t = this.transition;
        this.endReplay();
        this.transition = t;
        this.note('end of the replay');
      });
    }
    r.time = Math.min(r.time, this.recorder.end);
    this.pastEvents.length = 0;
    if (!this.wantsJump) this.recorder.events(before, r.time, (e) => this.pastEvents.push(e));
    this.recorder.sample(r.time, this.past);
    p.frame = this.past; p.events = this.pastEvents; p.dt = Math.max(0, r.time - before); p.replay = true; p.speed = speed;
    p.pose = s.angle.update(this.context(this.past, r.time), dt);
  }

  /** instant of the memory on the screen: the view prepares the poses with the images just before */
  get instant(): number { return this.running ? this.running.time : this.recorder.end; }
}
