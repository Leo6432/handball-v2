/** Messages of the broadcast, low on the picture: goals, saves, sanctions, subtitles, presentation of the teams, hints. */
import { useEffect, useId, useRef, useState } from 'preact/hooks';
import type { Kit, MatchConfig, Pos, Side } from '../../shared/types';
import { CourtBoard, BOARD_SPOTS, cx, Icon, KeyCap, PatternShapes, TeamCrest } from '../kit';
import type { IconName } from '../kit';
import { contrast, inkOn } from '../lib/color';
import { longDate } from '../lib/format';
import type { Banner, BannerKind } from './banners';
import { controllerColor } from './live';
import { kitOf } from './state';
import type { HudState, Note } from './state';
import { teamColours } from './scoreboard';

/** number on the back of the shirt: colours and pattern of the kit */
export function ShirtNumber({ kit, num, class: cls }: { kit: Kit; num: number; class?: string }) {
  const id = useId();
  const text = contrast(kit.number, kit.shirt) >= 2.6 ? kit.number : inkOn(kit.shirt);
  return (
    <svg class={cx('h-back', cls)} viewBox="0 0 100 100" aria-hidden="true">
      <clipPath id={id}><rect width="100" height="100" /></clipPath>
      <g clip-path={`url(#${id})`}><rect width="100" height="100" fill={kit.shirt} /><PatternShapes kit={kit} x={0} y={0} w={100} h={100} id={id} /></g>
      <text x="50" y="74" text-anchor="middle" fill={text} stroke={kit.shirt} stroke-width="7" stroke-linejoin="round" paint-order="stroke">{num}</text>
    </svg>
  );
}

/** « 1re mi-temps » with raised letters, in large text only: they would be too small elsewhere */
const ranked = (text: string) => text.split(/(?<=\d)(re|e)\b/).map((part, i) => (i % 2 ? <sup key={i}>{part}</sup> : part));

const SMALL: readonly BannerKind[] = ['call', 'sub', 'period'];

/** the message stays mounted a moment after its end, the time to leave */
function useLeaving<T extends { key: number }>(value: T | null, ms: number): { shown: T | null; leaving: boolean } {
  const [last, setLast] = useState<T | null>(value);
  const timer = useRef(0);
  useEffect(() => {
    clearTimeout(timer.current);
    if (value) setLast(value);
    else timer.current = window.setTimeout(() => setLast(null), ms);
    return () => clearTimeout(timer.current);
  }, [value?.key]);
  return { shown: value ?? last, leaving: !value };
}

function Figure({ banner: b }: { banner: Banner }) {
  if (b.kind === 'yellow' || b.kind === 'red') return <span class={`h-ban-end h-ban-end--card`}><i class={`h-card h-card--${b.kind}`} /></span>;
  if (!b.figure) return null;
  return <span class="h-ban-end"><b class="t-num">{b.figure}</b>{b.unit && <small>{b.unit}</small>}</span>;
}

export function Banners({ config, state }: { config: MatchConfig; state: HudState }) {
  const { shown: b, leaving } = useLeaving(state.banner.value, 170);
  if (!b) return null;
  const side = b.side === -1 ? null : b.side;
  const kit = side === null ? null : kitOf(config, side, !!b.keeper);
  if (SMALL.includes(b.kind)) {
    return (
      <p class={cx('h-call', `h-call--${b.kind}`, leaving && 'is-leaving')} key={b.key} role="status">
        {side !== null && b.num === undefined && <span class="h-call-team t-name" style={teamColours(config, side)}>{config.teams[side].team.abbr}</span>}
        {kit && b.num !== undefined && <ShirtNumber kit={kit} num={b.num} />}
        {b.kind === 'sub' && <Icon name="swap" size="1.25rem" />}
        <b class="t-name">{ranked(b.title)}</b>
        {b.detail && <span class="t-label">{b.detail}</span>}
      </p>
    );
  }
  return (
    <div class={cx('h-ban', `h-ban--${b.kind}`, leaving && 'is-leaving')} key={b.key} role="status">
      {kit && b.num !== undefined ? <ShirtNumber kit={kit} num={b.num} /> : side !== null && <span class="h-ban-team t-name" style={teamColours(config, side)}>{config.teams[side].team.abbr}</span>}
      <span class="h-ban-text">
        <small class="t-label">{b.label}</small>
        <b class="t-name t-cut">{b.title}</b>
        {b.detail && <span class="t-label t-cut">{b.detail}</span>}
      </span>
      <Figure banner={b} />
    </div>
  );
}

const NOTE_ICON: Record<Note['icon'], IconName> = { shield: 'shield', bolt: 'bolt', clock: 'clock', info: 'info' };

/** answer to a key: « Défense 5-1 », « Temps mort demandé » */
export function Notes({ config, state }: { config: MatchConfig; state: HudState }) {
  const n = state.note.value;
  if (!n) return null;
  return (
    <p class="h-note" key={n.key} role="status">
      {n.side === -1 ? <Icon name={NOTE_ICON[n.icon]} size="1.125rem" /> : <span class="h-call-team t-name" style={teamColours(config, n.side)}>{config.teams[n.side].team.abbr}</span>}
      {n.label && <span class="t-label">{n.label}</span>}
      <b class="t-name">{n.text}</b>
    </p>
  );
}

export function Caption({ state }: { state: HudState }) {
  const text = state.caption.value;
  return text ? <p class="h-caption" key={text}><span>{text}</span></p> : null;
}

/** keys that are useful now, one line per person of this device */
export function HintLines({ state, many }: { state: HudState; many: boolean }) {
  const lines = state.hints.value;
  if (!lines.length) return null;
  return (
    <div class="h-hints">
      {lines.map((l) => (
        <p key={l.controller} style={many ? { '--who': controllerColor(l.controller) } : undefined} class={cx('t-label', many && 'is-many')}>
          {l.hints.map(({ hint, keys }) => <span key={hint.lesson}>{keys && <KeyCap>{keys}</KeyCap>}{hint.control === 'shoot' && keys && state.cannon.value ? 'Tirer au canon' : hint.text}</span>)}
        </p>
      ))}
    </div>
  );
}

/* ---------------- presentation of the teams ---------------- */

export function Intro({ config, state }: { config: MatchConfig; state: HudState }) {
  const step = state.entrance.value;
  return step === 0 ? <Title config={config} /> : <Seven key={step} config={config} side={step === 1 ? 0 : 1} />;
}

function Title({ config }: { config: MatchConfig }) {
  const { info } = config;
  const [a, b] = config.teams;
  const above = [info?.competition, info?.round].filter(Boolean).join(', ');
  const below = [info?.venue ?? (a.team.arena ? `${a.team.arena.name}, ${a.team.arena.city}` : ''), longDate(info?.date)].filter(Boolean).join(' · ');
  return (
    <div class="h-title">
      {above && <p class="t-label">{above}</p>}
      <div class="h-title-teams">
        <TeamCrest team={a.team} size="4.5rem" /><b class="t-name">{a.team.name}</b>
        <i aria-hidden="true" />
        <b class="t-name">{b.team.name}</b><TeamCrest team={b.team} size="4.5rem" />
      </div>
      {below && <p class="t-label t-soft">{below}</p>}
    </div>
  );
}

const FIELD: readonly Exclude<Pos, 'GK'>[] = ['LW', 'LB', 'CB', 'RB', 'RW', 'PV'];

/** the seven players at their places around the goal area: the shape of the game itself */
export function Seven({ config, side }: { config: MatchConfig; side: Side }) {
  const t = config.teams[side];
  const person = (pid: string) => t.squad.find((s) => s.pid === pid);
  const keeper = person(t.lineup.GK);
  const dot = teamColours(config, side);
  const mark = (num: number | undefined, name: string | undefined, x: number, y: number, kit: Kit, inArea = false) => (
    <g transform={`translate(${x} ${y})`}>
      <circle r="1.02" fill={kit.shirt} stroke="var(--line)" stroke-width=".14" />
      <text class="h-seven-num" y=".47" fill={contrast(kit.number, kit.shirt) >= 3 ? kit.number : inkOn(kit.shirt)}>{num}</text>
      <text class={cx('h-seven-name', inArea && 'is-ink')} y="2.35">{name}</text>
    </g>
  );
  return (
    <div class={`h-seven h-seven--${side}`}>
      <header><span class="h-call-team t-name" style={dot}>{t.team.abbr}</span><b class="t-name">{t.team.name}</b></header>
      <CourtBoard view={[-10.6, -1.2, 21.2, 14.3]} line={0.12} dash={0.4} label={`Les sept joueurs de départ de ${t.team.name}`}>
        {FIELD.map((pos) => { const p = person(t.lineup[pos]); return mark(p?.num, p?.data.label, BOARD_SPOTS[pos][0] * (pos === 'LW' || pos === 'RW' ? 0.97 : 1), BOARD_SPOTS[pos][1], t.kit); })}
        {mark(keeper?.num, keeper?.data.label, 0, 1.55, t.gkKit, true)}
      </CourtBoard>
    </div>
  );
}
