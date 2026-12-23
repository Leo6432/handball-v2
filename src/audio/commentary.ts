/** The commentator: chooses what deserves a sentence, writes the caption and reads it with the French voice of the device. */
import type { Settings } from '../shared/contracts';
import { Rng } from '../shared/rng';
import type { FrameState, GoalInfo, MatchConfig, MatchEvent, Side } from '../shared/types';
import { Phase } from '../shared/types';
import { inLetters, type Noun, polish } from './french';
import { pronounce } from './names';
import { PHRASES } from './phrases';
import { teamWords } from './teams';
import { type Context, matches, needs, type Pattern, readPattern, render } from './template';

const BOOK = new Map(Object.entries(PHRASES).map(([k, list]) => [k, list.map(readPattern)] as [string, Pattern[]]));
const GOAL: Record<string, string> = { aile: 'goalWing', neuf: 'goalNine', six: 'goalSix', contre: 'goalBreak', sept: 'goalSeven', loin: 'goalLong' };

export class Commentary {
  caption: { text: string; until: number } | null = null;
  mode: Settings['commentary'] = 'text';
  volume = 0.8;
  private readonly rng: Rng;
  private readonly people = new Map<string, Noun>();
  private readonly teams: [Noun[], Noun[]];
  private readonly used = new Map<string, number>();
  private readonly saves = new Map<string, number>();
  private rank = 0;
  private score: [number, number] = [0, 0];
  private warned = false;
  /** the seven metre throws after a match were announced */
  private throws = false;
  private paused = false;
  private voice: SpeechSynthesisVoice | null = null;

  constructor(private readonly cfg: MatchConfig, private readonly duck: (on: boolean) => void) {
    this.rng = new Rng((cfg.seed ^ 0x5eed) >>> 0);
    const [a, b] = cfg.teams;
    this.teams = [teamWords(a.team, b.team).names, teamWords(b.team, a.team).names];
    for (const t of cfg.teams) for (const s of t.squad) {
      const name = s.data.label, say = pronounce(name, s.data.nat);
      this.people.set(s.pid, { article: '', name, say: say === name ? undefined : say, person: true });
    }
  }

  private who(pid?: string): Noun | undefined { return pid ? this.people.get(pid) : undefined; }
  private team(side: Side) { return { any: this.teams[side] }; }

  private scoreText(first: Side = 0) {
    const [a, b] = [this.score[first], this.score[1 - first]];
    return { text: `${a}-${b}`, say: a === b ? `${inLetters(a)} partout` : `${inLetters(a)} à ${inLetters(b)}` };
  }

  /** `rank`: importance; a more important sentence interrupts the one that is being read */
  private tell(key: string, rank: number, c: Context): void {
    if (this.mode === 'off' || this.paused) return;
    const now = performance.now();
    if (this.caption && now < this.caption.until - 300 && rank <= this.rank) return;
    const list = (BOOK.get(key) ?? []).filter((p) => matches(p, c) && needs(p.text).every((n) => c[n] !== undefined));
    if (!list.length) return;
    const fresh = Math.min(...list.map((p) => this.used.get(`${key}${p.id}`) ?? 0));
    const p = this.rng.pick(list.filter((q) => (this.used.get(`${key}${q.id}`) ?? 0) === fresh));
    this.used.set(`${key}${p.id}`, fresh + 1);
    let out;
    try { out = render(p.text, c, this.rng); } catch { return; }
    const text = polish(out.text);
    this.rank = rank;
    this.caption = { text, until: now + 1400 + text.length * 58 };
    if (this.mode === 'voice') this.speak(polish(out.say), rank);
  }

  private speak(text: string, rank: number): void {
    const s = globalThis.speechSynthesis;
    if (!s) return;
    this.voice ??= s.getVoices().filter((v) => v.lang.toLowerCase().startsWith('fr')).sort((a, b) => Number(/natural|premium|enhanced|google/i.test(b.name)) - Number(/natural|premium|enhanced|google/i.test(a.name)))[0] ?? null;
    if (!this.voice) return; // no French voice on this device: captions only
    s.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.voice = this.voice; u.lang = this.voice.lang; u.volume = Math.min(1, this.volume);
    u.rate = rank >= 3 ? 1.18 : 1.1; u.pitch = rank >= 3 ? 1.12 : 1;
    u.onstart = () => this.duck(true);
    u.onend = u.onerror = () => this.duck(false);
    s.speak(u);
  }

  onEvents(events: readonly MatchEvent[], f: FrameState): void {
    for (const e of events) this.onEvent(e, f);
    const { clock } = f, left = 1800 - clock.seconds;
    if (!this.warned && clock.period === 2 && left < 120 && Math.abs(f.teams[0].score - f.teams[1].score) <= 3) {
      this.warned = true;
      this.tell('last', 2, { score: this.scoreText() });
    }
  }

  private onEvent(e: MatchEvent, f: FrameState): void {
    const side = e.side ?? 0, other = (1 - side) as Side;
    this.score = [f.teams[0].score, f.teams[1].score];
    const c: Context = { t: this.team(side), o: this.team(other), j: this.who(e.pid), score: this.scoreText(side) };
    switch (e.type) {
      case 'phase': {
        const phase = e.data as Phase, home: Context = { ...c, t: this.team(0), o: this.team(1), score: this.scoreText() };
        if (phase === Phase.Intro) this.tell('intro', 1, { ...home, neutral: !!this.cfg.info?.neutral, comp: this.cfg.info?.competition ? { text: this.cfg.info.competition } : undefined });
        else if (phase === Phase.HalfTime) this.tell('half', 4, home);
        else if (phase === Phase.Shootout && this.cfg.mode === 'match' && !this.throws) { this.throws = true; this.tell('shootout', 5, home); }
        break;
      }
      case 'throwOff':
        if (f.clock.seconds < 3) this.tell(f.clock.period === 1 ? 'start' : f.clock.period === 2 ? 'half2' : 'extra', 2, c);
        break;
      case 'goal': {
        const g = e.data as GoalInfo;
        if (g?.score) this.score = [...g.score];
        const gap = this.score[side] - this.score[other];
        const full: Context = { ...c, score: this.scoreText(side), p: this.who(g?.assist), pass: !!g?.assist, n: g?.count ?? 1, v: Math.round(e.value ?? 0), gap, draw: gap === 0, lead: gap === 1 };
        if (g?.bomb) { this.tell('bomb', 4, full); break; }
        this.tell(this.rng.next() < 0.62 || g?.emptyGoal ? GOAL[g?.emptyGoal ? 'loin' : g?.zone] ?? 'goalAny' : 'goalAny', 3, full);
        break;
      }
      case 'save': {
        const n = (this.saves.get(e.pid ?? '') ?? 0) + 1;
        this.saves.set(e.pid ?? '', n);
        this.tell(f.phase === Phase.SevenMetre || f.phase === Phase.Shootout ? 'saveSeven' : 'save', 3, { ...c, g: this.who(e.pid), j: this.who(e.other), n });
        break;
      }
      case 'frame': this.tell(e.data === 'bar' ? 'bar' : 'frame', 2, c); break;
      case 'miss': this.tell('miss', 2, c); break;
      case 'block': this.tell('block', 2, c); break;
      case 'steal': this.tell('steal', 2, c); break;
      case 'turnover': if (typeof e.data === 'string' && BOOK.has(e.data)) this.tell(e.data, 1, c); break;
      case 'passiveOn': this.tell('passiveOn', 1, c); break;
      case 'sevenMetre': this.tell('seven', 3, c); break;
      case 'yellow': this.tell('yellow', 2, c); break;
      case 'twoMin': this.tell('twoMin', 4, c); break;
      case 'red': this.tell('red', 5, c); break;
      case 'timeout': this.tell('timeout', 3, c); break;
      case 'bribe': this.tell('bribe', 4, c); break;
      case 'end': {
        const [a, b] = this.score, win: Side = a >= b ? 0 : 1;
        this.tell(a === b ? 'draw' : 'win', 6, { t: this.team(win), o: this.team((1 - win) as Side), score: this.scoreText(win), gap: Math.abs(a - b) });
        break;
      }
      default:
    }
  }

  /** called every image */
  update(): void { if (this.caption && performance.now() > this.caption.until) { this.caption = null; this.rank = 0; } }

  setPaused(on: boolean): void {
    this.paused = on;
    const s = globalThis.speechSynthesis;
    if (s && this.mode === 'voice') { if (on) s.pause(); else s.resume(); }
  }

  stop(): void { globalThis.speechSynthesis?.cancel(); this.duck(false); this.caption = null; }
}
