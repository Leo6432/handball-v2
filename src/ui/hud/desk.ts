/**
 * What a team asks for during the match: systems and changes of players. The engine answers later (next stoppage) and, online, the host answers
 * through the network: the panels show the wish at once. Pure except the session, see tests/hud/desk.test.ts.
 */
import { signal } from '@preact/signals';
import type { Session } from '../../shared/contracts';
import { POSITIONS } from '../../shared/court';
import type { AttackPlay, DefenceSystem, FrameState, MatchStats, Pos, Side, Tactics, TeamSetup } from '../../shared/types';
import { DEFENCES, NB, PLAYS } from '../lib/format';
import { countdown } from './texts';

export type Court = Record<Pos, string>;
export interface Change { out: string; into: string; }

/** who holds each position now; a player who sits for two minutes keeps his */
export const courtOf = (frame: FrameState, side: Side): Court => Object.fromEntries(POSITIONS.map((pos, i) => [pos, frame.players[side * 7 + i].pid])) as Court;

/** changes that lead from a court to another one: going back and forth in the panel leaves nothing */
export const changesBetween = (now: Court, wish: Court): Change[] => POSITIONS.filter((pos) => now[pos] !== wish[pos]).map((pos) => ({ out: now[pos], into: wish[pos] }));

/** freshness of those who play */
export function staminaOf(frame: FrameState, side: Side): Record<string, number> {
  const out: Record<string, number> = {};
  for (let i = side * 7; i < side * 7 + 7; i++) if (frame.players[i].on) out[frame.players[i].pid] = frame.players[i].stamina;
  return out;
}

/** who cannot enter, with the reason */
export function unavailable(frame: FrameState, stats: MatchStats, side: Side): Record<string, string> {
  const out: Record<string, string> = {};
  for (const s of frame.teams[side].suspensions) out[s.pid] = `Exclu, encore ${countdown(s.left)}`;
  for (const [pid, p] of Object.entries(stats.players)) if (p.side === side && p.red > 0) out[pid] = 'Disqualifié';
  return out;
}

const after = <T,>(list: readonly { value: T }[], now: T): T => list[(list.findIndex((x) => x.value === now) + 1) % list.length].value;
/** the button « Tactique »: next play with the ball, next defence without it */
export function nextTactic(frame: FrameState, side: Side): Partial<Tactics> {
  const t = frame.teams[side].tactics;
  return frame.possession === side ? { play: after<AttackPlay>(PLAYS, t.play) } : { defence: after<DefenceSystem>(DEFENCES, t.defence) };
}

export class TeamDesk {
  readonly tactics;
  /** players wanted on the court */
  readonly court;
  /** real court when a panel was last open, and the one that was asked then */
  private before: Court;
  private sent: Court;

  constructor(private readonly session: Pick<Session, 'frame' | 'setTactics' | 'substitute'>, readonly side: Side, private readonly setup: TeamSetup) {
    this.before = this.sent = courtOf(session.frame, side);
    this.court = signal(this.sent);
    this.tactics = signal<Tactics>({ ...session.frame.teams[side].tactics });
  }

  /** a panel opens: what the match really is now, with the changes already asked that wait for a stoppage */
  open(): void {
    const { frame } = this.session, now = courtOf(frame, this.side);
    const waiting = changesBetween(this.before, this.sent).filter((c) => Object.values(now).includes(c.out) && !Object.values(now).includes(c.into));
    this.before = now;
    const court = { ...now };
    for (const pos of POSITIONS) for (const c of waiting) if (court[pos] === c.out) court[pos] = c.into;
    this.sent = court;
    this.court.value = court;
    this.tactics.value = { ...frame.teams[this.side].tactics };
  }

  set(patch: Partial<Tactics>): void {
    this.tactics.value = { ...this.tactics.value, ...patch };
    this.session.setTactics(this.side, patch);
  }

  swap(out: string, into: string): void {
    const court = { ...this.court.value };
    for (const pos of POSITIONS) if (court[pos] === out) court[pos] = into;
    this.court.value = court;
  }

  /** the panel closes: only the result of all the tries is asked. Returns it for the message */
  close(): Change[] {
    const list = changesBetween(this.sent, this.court.value);
    for (const c of list) this.session.substitute(this.side, c.out, c.into);
    this.sent = this.court.value;
    return list;
  }

  /** what the board of the menus shows */
  get board(): TeamSetup { return { ...this.setup, lineup: this.court.value, tactics: this.tactics.value }; }
}

/** « Diallo pour Moreau » or « 3 changements » */
export function changesText(list: readonly Change[], name: (pid: string) => string): string {
  return list.length === 1 ? `${name(list[0].into)} pour ${name(list[0].out)}` : `${list.length}${NB}changements`;
}
