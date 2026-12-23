/**
 * Reads the frames and the events of the match and decides what the HUD shows: score, clock, warnings, messages. No DOM here, see
 * tests/hud/reader.test.ts.
 */
import { Phase } from '../../shared/types';
import type { FrameState, GoalInfo, MatchConfig, MatchEvent, MatchStats, Side, Tactics } from '../../shared/types';
import { DEFENCES, NB, PLAYS } from '../lib/format';
import { BannerQueue } from './banners';
import { percent } from './figures';
import { peopleOf } from './state';
import type { HudState, Note, Person, Scene, Suspension, Throw } from './state';
import { clockText, faultText, isCalled, matchSeconds, of, ordinal, periodLong, sanctionReason, SANCTION_LABEL, shotName } from './texts';
import type { SanctionType } from './texts';

const PRIORITY = { goal: 100, red: 95, twoMin: 90, seven: 84, yellow: 70, period: 66, save: 60, call: 40, back: 30, sub: 15 } as const;
/** seconds of a note, seconds between two messages about substitutions */
const NOTE_TIME = 2.4, SUB_GAP = 25;
/** the presentation follows the pictures of the television director (src/render/view/director.ts): the hall, then each team in line */
const TEAMS_AT = [1.7, 4.35] as const;
/** real seconds of a team time-out in the engine (TUNING.flow.timeout); the panel shows the minute of the rules */
const TIMEOUT = 12;

const SCENES: Partial<Record<Phase, Scene>> = { [Phase.Intro]: 'intro', [Phase.Timeout]: 'timeout', [Phase.HalfTime]: 'half', [Phase.FullTime]: 'end' };

export class MatchReader {
  readonly people: Map<string, Person>;
  readonly queue = new BannerQueue();
  private second = -1;
  private readonly left: number[] = [];
  private foul: MatchEvent | null = null;
  private period = 0;
  private noteTime = 0;
  private noteKey = 1;
  private sinceSub = SUB_GAP;
  private readonly entered = new Set<string>();
  private tactics: [string, string] | null = null;
  private readonly playSides: ReadonlySet<Side>;

  constructor(private readonly config: MatchConfig, private readonly state: HudState, private readonly stats: () => MatchStats, humanSides: Iterable<Side>) {
    this.people = peopleOf(config);
    this.playSides = new Set(humanSides);
  }

  /** `dt` = 0 while a panel stops the game: the messages wait too */
  read(frame: FrameState, events: readonly MatchEvent[], dt: number, replay: boolean): void {
    const s = this.state;
    s.scene.value = replay ? 'replay' : SCENES[frame.phase] ?? 'play';
    if (frame.phase === Phase.Intro) s.entrance.value = frame.phaseT < TEAMS_AT[0] ? 0 : frame.phaseT < TEAMS_AT[1] ? 1 : 2;
    if (frame.phase === Phase.Timeout) s.timeoutLeft.value = Math.max(0, Math.ceil(60 - (frame.phaseT / TIMEOUT) * 60));
    s.period.value = frame.clock.period;
    s.stopped.value = !frame.clock.running;
    const second = Math.floor(matchSeconds(frame.clock));
    if (second !== this.second) { this.second = second; s.clock.value = clockText(second); }
    s.possession.value = frame.possession;
    s.passive.value = frame.passive > 0 ? frame.passive - 1 : -1;
    for (const i of [0, 1] as const) {
      s.score[i].value = frame.teams[i].score;
      s.timeouts[i].value = frame.teams[i].timeoutsLeft;
    }
    this.readSuspensions(frame);
    this.sinceSub += dt;
    for (const e of events) this.event(e, frame);
    if (events.length) this.count(events, frame);
    this.readTactics(frame);
    this.readPeriod(frame);
    s.banner.value = this.queue.update(dt);
    if (s.note.value && (this.noteTime -= dt) <= 0) s.note.value = null;
  }

  /** shoot-out and training: the result of each throw */
  private count(events: readonly MatchEvent[], frame: FrameState): void {
    const { mode } = this.config, s = this.state;
    if (mode === 'trainingShoot' || mode === 'trainingKeeper') {
      if (!events.some((e) => e.type === 'shot' || e.type === 'goal' || e.type === 'save' || e.type === 'miss')) return;
      const me: Side = this.config.controllers[0]?.side ?? 0, t = this.stats().teams;
      s.practice.value = mode === 'trainingShoot' ? { tries: t[me].shots, good: t[me].goals } : { tries: t[me === 0 ? 1 : 0].shots, good: t[me].saves };
      return;
    }
    if (frame.clock.period < 5 && mode !== 'shootout') return;
    let next: [Throw[], Throw[]] | null = null;
    const open = () => (next ??= [[...s.series.value[0]], [...s.series.value[1]]]);
    const settle = (side: Side, value: boolean) => { const l = open()[side]; if (l.length && l[l.length - 1] === null) l[l.length - 1] = value; };
    for (const e of events) {
      if (e.side === undefined) continue;
      const foe: Side = e.side === 0 ? 1 : 0;
      if (e.type === 'shot') { settle(0, false); settle(1, false); open()[e.side].push(null); }
      else if (e.type === 'goal') { const l = open()[e.side]; if (l.length && l[l.length - 1] === null) l[l.length - 1] = true; else l.push(true); }
      else if (e.type === 'miss') settle(e.side, false);
      else if (e.type === 'save') settle(foe, false);
    }
    if (next) s.series.value = next;
  }

  /** a line about something the player asked */
  tell(icon: Note['icon'], label: string, text: string, side: Side | -1 = -1): void {
    this.noteTime = NOTE_TIME;
    this.state.note.value = { key: this.noteKey++, icon, label, text, side };
  }

  private readSuspensions(frame: FrameState): void {
    let n = 0, same = true;
    for (const side of [0, 1] as const) for (const x of frame.teams[side].suspensions) {
      const left = Math.max(0, Math.ceil(x.left));
      if (this.left[n] !== left * 200 + x.num + side * 0.5) { this.left[n] = left * 200 + x.num + side * 0.5; same = false; }
      n++;
    }
    if (same && n === this.left.length) return;
    this.left.length = n;
    const list: Suspension[] = [];
    for (const side of [0, 1] as const) for (const x of frame.teams[side].suspensions) list.push({ side, pid: x.pid, num: x.num, name: this.people.get(x.pid)?.name ?? '', left: Math.max(0, Math.ceil(x.left)) });
    this.state.suspensions.value = list;
  }

  /** the teams played on this device: every change of tactic is confirmed, whoever asked for it */
  private readTactics(frame: FrameState): void {
    const key = (t: Tactics) => `${t.play}|${t.defence}|${t.sevenVsSix}`;
    const now: [string, string] = [key(frame.teams[0].tactics), key(frame.teams[1].tactics)];
    const before = this.tactics;
    this.tactics = now;
    if (!before) return;
    for (const side of this.playSides) {
      if (before[side] === now[side]) continue;
      const [play, defence, seven] = before[side].split('|');
      const t = frame.teams[side].tactics;
      if (t.play !== play) this.tell('bolt', 'Attaque', PLAYS.find((p) => p.value === t.play)?.label ?? t.play, side);
      else if (t.defence !== defence) this.tell('shield', 'Défense', DEFENCES.find((d) => d.value === t.defence)?.label ?? t.defence, side);
      else if (String(t.sevenVsSix) !== seven) this.tell('bolt', '7 contre 6', t.sevenVsSix ? 'Gardien remplacé en attaque' : 'Le gardien reste dans le but', side);
    }
  }

  private readPeriod(frame: FrameState): void {
    const { period } = frame.clock;
    if (frame.phase === Phase.Intro || frame.phase === Phase.HalfTime || period === this.period) return;
    const first = this.period === 0;
    this.period = period;
    if (this.config.mode !== 'match' && first) return;
    this.queue.push({ kind: 'period', side: -1, label: '', title: periodLong(period), detail: '', priority: PRIORITY.period, time: 2.2, least: 1 });
  }

  private event(e: MatchEvent, frame: FrameState): void {
    const who = e.pid ? this.people.get(e.pid) : undefined;
    const other = e.other ? this.people.get(e.other) : undefined;
    const side = e.side ?? who?.side ?? -1;
    switch (e.type) {
      case 'bribe': this.tell('info', 'Arbitre acheté', 'Jet de 7\u00a0m\u00a0!', side); break;
      case 'bomb': this.tell('bolt', 'Bombe', 'Tous à terre\u00a0!', side); break;
      case 'goal': {
        const g = (e.data ?? {}) as Partial<GoalInfo>;
        const assist = g.assist ? this.people.get(g.assist) : undefined;
        this.queue.drop();
        if (g.bomb) {
          this.queue.push({ kind: 'goal', side, label: 'Bombe', title: '+1 point', detail: this.config.teams[side === 1 ? 1 : 0].team.short, priority: PRIORITY.goal, time: 3.6, least: 1.6 });
          break;
        }
        this.queue.push({
          kind: 'goal', side, num: who?.num, keeper: who?.keeper, label: g.count ? `${ordinal(g.count)} but` : 'But', title: who?.name ?? this.config.teams[side === 1 ? 1 : 0].team.short,
          detail: shotName(g) + (assist && assist.pid !== e.pid && g.zone !== 'sept' ? `, passe ${of(assist.name)}` : ''),
          ...speed(e.value), priority: PRIORITY.goal, time: 3.6, least: 1.6,
        });
        break;
      }
      case 'save': {
        const p = e.pid ? this.stats().players[e.pid] : undefined;
        const saves = Math.max(1, p?.saves ?? 1), rate = p ? percent(p.saves, p.faced) : null;
        this.queue.drop(PRIORITY.seven);
        this.queue.push({
          kind: 'save', side, num: who?.num, keeper: true, label: `${ordinal(saves)} arrêt`, title: who?.name ?? 'Gardien', detail: other ? `Tir ${of(other.name)}` : '',
          ...(rate !== null && (p?.faced ?? 0) >= 4 ? { figure: `${rate}${NB}%`, unit: 'd’arrêts' } : {}), priority: PRIORITY.save, time: 2.4, least: 1,
        });
        break;
      }
      case 'foul': this.foul = e; break;
      case 'yellow': case 'twoMin': case 'red': this.sanction(e.type, e, who, side); break;
      case 'sevenMetre':
        this.queue.push({
          kind: 'seven', side, num: who?.num, label: who ? `Jet de 7${NB}m obtenu par` : `Jet de 7${NB}m`, title: who?.name ?? this.config.teams[side === 1 ? 1 : 0].team.short,
          detail: other ? `Faute ${of(other.name)}` : 'Occasion franche annulée', figure: '7', unit: 'm', priority: PRIORITY.seven, time: 3, least: 1.4,
        });
        break;
      case 'turnover': {
        if (!isCalled(e.data) && e.data !== 'out') break; // an interception tells the rest
        this.queue.push({ kind: 'call', side, num: who?.num, label: isCalled(e.data) ? 'Faute' : '', title: faultText(e.data), detail: who ? who.name : '', priority: PRIORITY.call, time: 1.9, least: 0.8 });
        break;
      }
      case 'steal': this.queue.push({ kind: 'call', side, num: who?.num, label: '', title: 'Interception', detail: who?.name ?? '', priority: PRIORITY.call, time: 1.7, least: 0.7 }); break;
      case 'block': this.queue.push({ kind: 'call', side, num: who?.num, label: '', title: 'Contre', detail: who?.name ?? '', priority: PRIORITY.call, time: 1.7, least: 0.7 }); break;
      case 'frame': this.queue.push({ kind: 'call', side: -1, label: '', title: e.data === 'bar' ? 'Sur la barre' : 'Sur le poteau', detail: '', priority: PRIORITY.call, time: 1.5, least: 0.6 }); break;
      case 'back': {
        const team = side === -1 ? null : frame.teams[side];
        if (team && !team.suspensions.length) this.queue.push({ kind: 'call', side, label: '', title: 'Au complet', detail: this.config.teams[side as Side].team.short, priority: PRIORITY.back, time: 1.8, least: 0.7 });
        break;
      }
      case 'timeout':
        this.state.timeoutSide.value = side;
        if (side !== -1 && !this.playSides.size) this.queue.push({ kind: 'period', side, label: 'Temps mort', title: this.config.teams[side].team.short, detail: '', priority: PRIORITY.period, time: 3, least: 1.2 });
        break;
      case 'sub': this.substitution(e, who, other, side); break;
      default:
    }
  }

  private sanction(type: SanctionType, e: MatchEvent, who: Person | undefined, side: Side | -1): void {
    const f = this.foul && this.foul.pid === e.pid && Math.abs(this.foul.tick - e.tick) < 240 ? this.foul : null;
    const victim = this.people.get(e.other ?? f?.other ?? '');
    const detail = sanctionReason(type, { data: e.data, victim: victim?.name, severity: f?.value, exclusions: e.pid ? this.stats().players[e.pid]?.twoMin : 0 });
    this.queue.push({
      kind: type, side, num: who?.num, keeper: who?.keeper, label: SANCTION_LABEL[type], title: who?.name ?? '', detail, ...(type === 'yellow' ? {} : { figure: '2', unit: 'min' }),
      priority: PRIORITY[type], time: type === 'yellow' ? 2.6 : 3.2, least: 1.9,
    });
  }

  /** the specialists of the attack and of the defence change at every possession: only a player who enters for the first time is news */
  private substitution(e: MatchEvent, who: Person | undefined, out: Person | undefined, side: Side | -1): void {
    if (!who || side === -1 || this.entered.has(who.pid)) return;
    this.entered.add(who.pid);
    if (this.playSides.size && !this.playSides.has(side)) return;
    if (this.sinceSub < SUB_GAP) return;
    this.sinceSub = 0;
    this.queue.push({ kind: 'sub', side, num: who.num, keeper: who.keeper, label: 'Entrée en jeu', title: who.name, detail: out ? `à la place ${of(out.name)}` : '', priority: PRIORITY.sub, time: 2.4, least: 0.8 });
  }
}

const speed = (v: number | undefined) => (v && v > 20 ? { figure: String(Math.round(v)), unit: 'km/h' } : {});
