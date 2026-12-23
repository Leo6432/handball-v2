/** Score, clock and everything the table knows: time-outs, suspensions, passive play. The ball rolls under the team that has it. */
import { useLayoutEffect, useRef } from 'preact/hooks';
import type { MatchConfig, Side } from '../../shared/types';
import { Ball, cx, stillness } from '../kit';
import { contrast, inkOn } from '../lib/color';
import { NB } from '../lib/format';
import type { HudState } from './state';
import { countdown, periodLong, periodShort } from './texts';

/** shirt colour, letters that read on it, second colour */
export function teamColours(config: MatchConfig, side: Side) {
  const { kit } = config.teams[side];
  const text = contrast(kit.number, kit.shirt) >= 4 ? kit.number : inkOn(kit.shirt);
  return { '--shirt': kit.shirt, '--shirt-text': text, '--shirt-2': contrast(kit.accent, kit.shirt) >= 1.6 ? kit.accent : kit.shirt2 };
}

function Team({ config, side }: { config: MatchConfig; side: Side }) {
  const { team } = config.teams[side];
  return <span class={`h-team h-team--${side}`} style={teamColours(config, side)}><abbr class="t-name" title={team.name}>{team.abbr}</abbr></span>;
}

/** the figure that changes jumps like a scoreboard flap */
function Goals({ value }: { value: number }) {
  return <b class="h-goals t-num"><span key={value} class={value ? 'h-flap' : undefined}>{value}</span></b>;
}

const Dashes = ({ left, side }: { left: number; side: Side }) => (
  <span class={`h-outs h-outs--${side}`} role="img" aria-label={`Temps morts restants${NB}: ${left}`}>{[1, 2, 3].map((n) => <i key={n} class={n <= left ? 'is-on' : undefined} />)}</span>
);

/** the painted line under the names, and the ball that goes to the team in possession */
function Possession({ state }: { state: HudState }) {
  const ball = useRef<HTMLSpanElement>(null);
  const side = state.possession.value;
  const before = useRef(side);
  useLayoutEffect(() => {
    const b = ball.current, from = before.current;
    before.current = side;
    if (!b || side === -1 || from === -1 || from === side || stillness()) return;
    const way = side === 1 ? 1 : -1;
    // from one end of the line to the other, like the pass that has just changed hands
    b.animate([{ transform: `translateX(${-way * 100}cqw) rotate(${-way * 540}deg)` }, { transform: 'none' }], { duration: 320, easing: 'cubic-bezier(.3,.1,.2,1)' });
  }, [side]);
  return (
    <span class={cx('h-line', side === -1 && 'is-free')} data-side={side}>
      <Dashes left={state.timeouts[0].value} side={0} />
      <span class="h-line-run"><span class="h-line-ball" ref={ball}><Ball size="100%" /></span></span>
      <Dashes left={state.timeouts[1].value} side={1} />
    </span>
  );
}

/**
 * Hidden button: a press on the clock takes out the toy cannon and throws, like the C key. Nothing shows it, on purpose. At the press and not at the
 * click: with a thumb already on the stick, a phone sends no click for the second finger. data-solid: the mouse does not throw the ball there.
 */
const secret = (press: () => void) => ({ 'data-solid': '', onPointerDown: (e: PointerEvent) => { if (e.button === 0) press(); } });

function Clock({ state, onSecret }: { state: HudState; onSecret: () => void }) {
  const period = state.period.value;
  return (
    <span class={cx('h-clock', state.stopped.value && 'is-stopped')} {...secret(onSecret)} aria-label={periodLong(period)}>
      {period >= 5 ? <b class="t-num">7<small>{NB}m</small></b> : <b class="t-num t-tab">{state.clock}</b>}
      <small>{period >= 5 ? 'Jets' : periodShort(period)}</small>
    </span>
  );
}

/** the arm of the referee is up: how many passes before the whistle */
function Passive({ state }: { state: HudState }) {
  const n = state.passive.value;
  if (n < 0) return null;
  return (
    <p class="h-passive" role="status" aria-label={`Jeu passif, ${n} passe${n >= 2 ? 's' : ''} restante${n >= 2 ? 's' : ''}`}>
      Jeu passif<span class="h-passes">{[1, 2, 3, 4].map((i) => <i key={i} class={i <= n ? 'is-on' : undefined} />)}</span>
    </p>
  );
}

function Under({ state, side }: { state: HudState; side: Side }) {
  const out = state.suspensions.value.filter((s) => s.side === side);
  const throws = state.series.value[side];
  return (
    <div class={`h-under h-under--${side}`}>
      {out.map((s) => (
        <p class="h-out" key={s.pid} title={s.name} style={{ '--left': s.left / 120 }}>
          <b class="t-num">{s.num}</b><span class="t-num t-tab">{countdown(s.left)}</span><i />
        </p>
      ))}
      {throws.length > 0 && <p class="h-series">{throws.slice(-8).map((t, i) => <i key={i} class={t === null ? 'is-now' : t ? 'is-in' : 'is-missed'} />)}</p>}
    </div>
  );
}

export function Scoreboard({ config, state, onSecret }: { config: MatchConfig; state: HudState; onSecret: () => void }) {
  return (
    <section class={cx('h-score', state.passive.value >= 0 && 'has-passive')} aria-label="Score">
      <div class="h-bar">
        <Team config={config} side={0} />
        <Goals value={state.score[0].value} />
        <Goals value={state.score[1].value} />
        <Team config={config} side={1} />
        <Possession state={state} />
        <Clock state={state} onSecret={onSecret} />
      </div>
      <Passive state={state} />
      <Under state={state} side={0} />
      <Under state={state} side={1} />
    </section>
  );
}

/** training: no opponent, only what goes in */
export function TrainingBoard({ state, keeper, onSecret }: { state: HudState; keeper: boolean; onSecret: () => void }) {
  const { tries, good } = state.practice.value;
  return (
    <section class="h-score h-practice" aria-label="Entraînement">
      <div class="h-bar">
        <span class="h-practice-title t-label">{keeper ? 'Entraînement du gardien' : 'Entraînement au tir'}</span>
        <b class="h-goals t-num"><span key={good} class={good ? 'h-flap' : undefined}>{good}</span></b>
        <span class="h-clock" {...secret(onSecret)}><b class="t-num t-tab">{tries ? `${Math.round((good / tries) * 100)}${NB}%` : '–'}</b><small>{`${tries}${NB}tir${tries >= 2 ? 's' : ''}`}</small></span>
      </div>
    </section>
  );
}
