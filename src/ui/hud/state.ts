/** What the HUD shows, as signals: a component redraws only when its own value changes. */
import { signal } from '@preact/signals';
import type { Signal } from '@preact/signals';
import type { NetInfo } from '../../shared/contracts';
import type { Kit, MatchConfig, PlayerData, Side } from '../../shared/types';
import type { Banner } from './banners';
import type { Hint } from './lessons';

export interface Person { pid: string; num: number; name: string; side: Side; keeper: boolean; data: PlayerData; }

export interface Suspension { side: Side; pid: string; num: number; name: string; left: number; }

/** one short line about something the players have just asked: tactic, time-out */
export interface Note { key: number; icon: 'shield' | 'bolt' | 'clock' | 'info'; label: string; text: string; side: Side | -1; }

export interface HintLine { controller: number; hints: { hint: Hint; keys: string }[]; }

/** what is on the picture: it decides which parts of the HUD are visible */
export type Scene = 'play' | 'intro' | 'replay' | 'timeout' | 'half' | 'end';

export type Throw = boolean | null;

export interface HudState {
  /** the hidden toy cannon is out */
  cannon: Signal<boolean>;
  score: [Signal<number>, Signal<number>];
  clock: Signal<string>;
  period: Signal<number>;
  stopped: Signal<boolean>;
  possession: Signal<Side | -1>;
  timeouts: [Signal<number>, Signal<number>];
  /** passes left before the whistle, -1 when there is no warning */
  passive: Signal<number>;
  suspensions: Signal<readonly Suspension[]>;
  /** seven metre shoot-out: true = goal, false = missed, null = the throw of the moment */
  series: Signal<readonly [readonly Throw[], readonly Throw[]]>;
  /** training: throws and what the person succeeded in (goals, or saves for a goalkeeper) */
  practice: Signal<{ tries: number; good: number }>;
  banner: Signal<Banner | null>;
  note: Signal<Note | null>;
  caption: Signal<string>;
  scene: Signal<Scene>;
  /** presentation: 0 = the match, 1 and 2 = the two teams */
  entrance: Signal<0 | 1 | 2>;
  /** time-out: seconds left, on the scale of a real one (one minute) */
  timeoutLeft: Signal<number>;
  /** team that asked for it */
  timeoutSide: Signal<Side | -1>;
  hints: Signal<readonly HintLine[]>;
  net: Signal<{ quality: NetInfo['quality']; ping: number; notice: string } | null>;
}

export function createHudState(): HudState {
  return {
    score: [signal(0), signal(0)], clock: signal('00:00'), period: signal(1), stopped: signal(true), possession: signal<Side | -1>(-1),
    timeouts: [signal(3), signal(3)], passive: signal(-1), suspensions: signal<readonly Suspension[]>([]),
    series: signal<readonly [readonly Throw[], readonly Throw[]]>([[], []]), practice: signal({ tries: 0, good: 0 }), banner: signal<Banner | null>(null), note: signal<Note | null>(null), cannon: signal(false),
    caption: signal(''), scene: signal<Scene>('intro'), entrance: signal<0 | 1 | 2>(0), timeoutLeft: signal(60), timeoutSide: signal<Side | -1>(-1), hints: signal<readonly HintLine[]>([]), net: signal<{ quality: NetInfo['quality']; ping: number; notice: string } | null>(null),
  };
}

/** the squads, by pid */
export function peopleOf(config: MatchConfig): Map<string, Person> {
  const map = new Map<string, Person>();
  config.teams.forEach((t, side) => {
    for (const p of t.squad) map.set(p.pid, { pid: p.pid, num: p.num, name: p.data.label, side: side as Side, keeper: p.data.pos === 'GK', data: p.data });
  });
  return map;
}

/** shirt of a person: goalkeepers have their own */
export const kitOf = (config: MatchConfig, side: Side, keeper: boolean): Kit => (keeper ? config.teams[side].gkKit : config.teams[side].kit);
