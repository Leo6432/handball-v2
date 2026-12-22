/** Drawings of the statistics: story of the score, duel of the two teams, places of the goals. Colours: series-a = home, series-b = away, everywhere. */
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { MatchConfig, MatchStats, ShotZone, Side } from '../../shared/types';
import { arcPath, cx, freeThrowPath, GoalFromAbove } from '../kit';
import { useNav } from '../focus';
import { NB } from '../lib/format';
import { biggestLeads, duels, leads, zones } from './figures';
import type { Duel, LeadStep, ZoneFigure } from './figures';
import { clockText } from './texts';

/** which colour is which team: always next to a chart */
export function Legend({ config }: { config: MatchConfig }) {
  return <p class="h-legend t-label"><span class="is-a">{config.teams[0].team.short}</span><span class="is-b">{config.teams[1].team.short}</span></p>;
}

/* ---------------- story of the score ---------------- */

/** width of an element in pixels: the drawing is made at its real size, so that the texts stay readable on a phone */
function useWidth(): [{ current: HTMLDivElement | null }, number] {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current!;
    setW(el.clientWidth);
    const o = new ResizeObserver(() => setW(el.clientWidth));
    o.observe(el);
    return () => o.disconnect();
  }, []);
  return [ref, w];
}

const PAD = { left: 34, right: 40, top: 12, bottom: 24 };

export function LeadChart({ config, stats, period, now, height = 210 }: { config: MatchConfig; stats: MatchStats; period: number; now: number; height?: number }) {
  const [ref, width] = useWidth();
  const [picked, setPicked] = useState<number | null>(null);
  const steps = leads(stats);
  const end = period <= 1 ? 1800 : period === 2 ? 3600 : 4200;
  const span = Math.max(3, ...steps.map((s) => Math.abs(s.lead)));
  const top = span + 0.6;
  const W = Math.max(0, width - PAD.left - PAD.right), H = height - PAD.top - PAD.bottom;
  const x = (t: number) => PAD.left + (Math.min(t, end) / end) * W;
  const y = (v: number) => PAD.top + H / 2 - (v / top) * (H / 2);
  const last = steps.length ? steps[steps.length - 1] : null;
  const until = Math.max(now, last?.t ?? 0);

  let line = `M${x(0)} ${y(0)}`;
  for (const s of steps) line += `H${x(s.t).toFixed(1)}V${y(s.lead).toFixed(1)}`;
  line += `H${x(until).toFixed(1)}`;
  const area = `${line}V${y(0)}H${x(0)}Z`;
  const step = span <= 4 ? 2 : span <= 10 ? 5 : 10;
  const ticks = Array.from({ length: Math.floor(span / step) }, (_, i) => (i + 1) * step).flatMap((v) => [v, -v]);
  const minutes = end <= 1800 ? [0, 10, 20, 30] : end <= 3600 ? [0, 15, 30, 45, 60] : [0, 15, 30, 45, 60, 70];

  const [leadA, leadB] = biggestLeads(stats);
  const peak = (lead: number, sign: 1 | -1) => (lead > 0 ? steps.find((s) => s.lead * sign === lead) : undefined);
  const peaks = [peak(leadA, 1), peak(leadB, -1)].filter((s): s is LeadStep => !!s);

  const at = picked === null ? null : steps[Math.max(0, Math.min(steps.length - 1, picked))];
  const nearest = (clientX: number) => {
    const box = ref.current!.getBoundingClientRect();
    const t = ((clientX - box.left - PAD.left) / Math.max(1, W)) * end;
    let best = 0;
    steps.forEach((s, i) => { if (Math.abs(s.t - t) < Math.abs(steps[best].t - t)) best = i; });
    setPicked(best);
  };
  useNav(ref, (cmd) => {
    if ((cmd !== 'left' && cmd !== 'right') || !steps.length) return false;
    const next = (picked ?? (cmd === 'left' ? steps.length : -1)) + (cmd === 'left' ? -1 : 1);
    if (next < 0 || next >= steps.length) return false;
    setPicked(next);
    return true;
  });
  // another match state: the old choice means nothing any more
  useEffect(() => setPicked(null), [steps.length]);

  const names = config.teams.map((t) => t.team.short);
  const nameOf = (pid: string) => config.teams.flatMap((t) => t.squad).find((s) => s.pid === pid)?.data.label ?? '';
  return (
    <figure class="h-lead">
      <figcaption>
        <span class="t-label">Écart au score</span>
        <span class="t-label t-soft h-lead-read">
          {at ? <><b class="t-num t-tab">{at.score[0]}–{at.score[1]}</b> {clockText(at.t)}, but de {nameOf(at.pid)}</> : steps.length ? 'Touchez le graphique pour revoir chaque but' : 'Aucun but pour l’instant'}
        </span>
      </figcaption>
      <div class="h-lead-plot" ref={ref} tabIndex={steps.length ? 0 : -1} role="group" aria-label="Évolution de l’écart, flèches gauche et droite pour passer d’un but à l’autre" style={{ height: `${height}px` }}
        onPointerMove={(e) => steps.length && nearest(e.clientX)} onPointerDown={(e) => steps.length && nearest(e.clientX)} onPointerLeave={(e) => e.pointerType === 'mouse' && setPicked(null)}>
        {width > 0 && (
          <svg width={width} height={height} aria-hidden="true">
            <clipPath id="h-lead-up"><rect x="0" y="0" width={width} height={y(0)} /></clipPath>
            <clipPath id="h-lead-down"><rect x="0" y={y(0)} width={width} height={height - y(0)} /></clipPath>
            <g class="h-axis">
              {ticks.map((v) => <g key={v}><path d={`M${PAD.left} ${y(v)}H${width - PAD.right}`} /><text x={PAD.left - 8} y={y(v) + 4} text-anchor="end">+{Math.abs(v)}</text></g>)}
              {minutes.map((m) => <text key={m} x={x(m * 60)} y={height - 5} text-anchor={m === 0 ? 'start' : 'middle'}>{m}{m === minutes[minutes.length - 1] ? `${NB}min` : ''}</text>)}
              {end > 1800 && <path class="is-half" d={`M${x(1800)} ${PAD.top}V${PAD.top + H}`} />}
              {end > 3600 && <path class="is-half" d={`M${x(3600)} ${PAD.top}V${PAD.top + H}`} />}
            </g>
            {([['a', 'h-lead-up'], ['b', 'h-lead-down']] as const).map(([k, clip]) => (
              <g key={k} class={`h-lead-${k}`} clip-path={`url(#${clip})`}><path class="is-area" d={area} /><path class="is-line" d={line} /></g>
            ))}
            <path class="h-lead-zero" d={`M${PAD.left} ${y(0)}H${width - PAD.right}`} />
            <text class="h-lead-side" x={PAD.left + 6} y={PAD.top + 13}>{names[0]} devant</text>
            <text class="h-lead-side" x={PAD.left + 6} y={PAD.top + H - 5}>{names[1]} devant</text>
            {peaks.map((s) => <g key={s.lead} class={s.lead > 0 ? 'h-lead-a' : 'h-lead-b'}><circle cx={x(s.t)} cy={y(s.lead)} r="4.5" /><text class="h-lead-peak" x={x(s.t) + 9} y={y(s.lead) + (s.lead > 0 ? 1 : 9)}>+{Math.abs(s.lead)}</text></g>)}
            {last && <text class="h-lead-last" x={x(until) + 8} y={y(last.lead) + 5}>{last.lead > 0 ? '+' : last.lead < 0 ? '+' : ''}{Math.abs(last.lead)}</text>}
            {at && <g class="h-lead-now"><path d={`M${x(at.t)} ${PAD.top}V${PAD.top + H}`} /><circle cx={x(at.t)} cy={y(at.lead)} r="5.5" /></g>}
          </svg>
        )}
      </div>
      <table class="k-sr"><caption>Score après chaque but</caption><tbody>{steps.map((s, i) => <tr key={i}><td>{clockText(s.t)}</td><td>{s.score[0]}–{s.score[1]}</td><td>{nameOf(s.pid)}</td></tr>)}</tbody></table>
    </figure>
  );
}

/* ---------------- duel ---------------- */

function DuelRow({ d }: { d: Duel }) {
  const most = d.a.includes('%') && d.b.includes('%') && !d.a.includes('(') ? 100 : Math.max(d.va, d.vb, 1);
  const better = d.va === d.vb ? 0 : d.va > d.vb !== !!d.less ? 1 : 2;
  return (
    <tr>
      <td class={cx('t-num t-tab', better === 1 && 'is-best')}>{d.a}</td>
      <th scope="row" class="t-label">
        {d.label}
        <span class="h-duel-bars" aria-hidden="true"><i class="is-a" style={{ width: `${(d.va / most) * 50}%` }} /><i class="is-b" style={{ width: `${(d.vb / most) * 50}%` }} /></span>
      </th>
      <td class={cx('t-num t-tab', better === 2 && 'is-best')}>{d.b}</td>
    </tr>
  );
}

export function Duels({ config, stats, only }: { config: MatchConfig; stats: MatchStats; only?: readonly string[] }) {
  const rows = duels(stats).filter((d) => !only || only.includes(d.id));
  return (
    <table class="h-duels">
      <caption class="k-sr">Statistiques des deux équipes</caption>
      <thead><tr><th scope="col" class="t-name">{config.teams[0].team.abbr}</th><th aria-hidden="true" /><th scope="col" class="t-name">{config.teams[1].team.abbr}</th></tr></thead>
      <tbody>{rows.map((d) => <DuelRow key={d.id} d={d} />)}</tbody>
    </table>
  );
}

/* ---------------- places of the goals ---------------- */

const at = (r: number, deg: number, right: boolean): [number, number] => { const a = (deg * Math.PI) / 180; const x = 1.5 + r * Math.sin(a); return [right ? x : -x, r * Math.cos(a)]; };
const p2 = ([x, y]: [number, number]) => `${x.toFixed(2)} ${y.toFixed(2)}`;
/** limit between the wing and the backs, seen from the post */
const WING = 50;
const wing = (right: boolean) => {
  const s = right ? 0 : 1, o = right ? 1 : 0;
  // between the 6 m line and the 9 m line, as far as the side line
  const top = Math.sqrt(81 - 8.5 * 8.5);
  return `M${p2(at(6, WING, right))}A6 6 0 0 ${s} ${p2(at(6, 90, right))}H${right ? 10 : -10}V${top.toFixed(2)}A9 9 0 0 ${o} ${p2(at(9, WING, right))}Z`;
};
const SHAPES: Partial<Record<ShotZone, string>> = {
  aile: `${wing(false)}${wing(true)}`,
  six: `M${p2(at(6, WING, false))}A6 6 0 0 0 -1.5 6H1.5A6 6 0 0 0 ${p2(at(6, WING, true))}L${p2(at(9, WING, true))}A9 9 0 0 1 1.5 9H-1.5A9 9 0 0 1 ${p2(at(9, WING, false))}Z`,
  neuf: `M${p2(at(9, WING, false))}A9 9 0 0 0 -1.5 9H1.5A9 9 0 0 0 ${p2(at(9, WING, true))}L10 7.4V13H-10V7.4Z`,
};
const PLACES: Partial<Record<ShotZone, [number, number][]>> = { aile: [[-8.3, 1.95], [8.3, 1.95]], six: [[0, 7.55]], neuf: [[0, 11]], sept: [[0, 3.1]] };

/** goals out of shots at each place. The floor is darker where many goals were scored; the number says it exactly */
export function ZoneCourt({ stats, side, label }: { stats: MatchStats; side: Side; label: string }) {
  const list = zones(stats.teams[side]);
  const most = Math.max(1, ...list.map((z) => z.goals));
  const get = (zone: ShotZone) => list.find((z) => z.zone === zone)!;
  const text = (z: ZoneFigure) => (z.shots ? `${z.goals}/${z.shots}` : '–');
  const fast = get('contre');
  return (
    <figure class={`h-zones h-zones--${side ? 'b' : 'a'}`}>
      <figcaption class="t-label">{label}</figcaption>
      <svg viewBox="-10.2 -1.1 20.4 14.300" role="img" aria-label={list.map((z) => `${z.label}${NB}: ${text(z)}`).join(', ')}>
        {(['neuf', 'six', 'aile'] as const).map((zone) => <path key={zone} class="h-zone" d={SHAPES[zone]} style={{ fillOpacity: get(zone).goals ? 0.16 + 0.62 * (get(zone).goals / most) : 0.05 }} />)}
        <path class="h-zone-area" d={`${arcPath(6)}Z`} />
        <g fill="none" stroke="var(--line)" stroke-width=".1">
          <GoalFromAbove line={0.09} />
          <path d="M-10 0H10M-10 0V13M10 0V13" /><path d={arcPath(6)} /><path d={freeThrowPath} stroke-dasharray=".42 .42" /><path d="M-.5 7H.5" stroke-width=".16" />
        </g>
        {(['aile', 'six', 'neuf', 'sept'] as const).flatMap((zone) => PLACES[zone]!.slice(0, zone === 'aile' ? 2 : 1).map(([x, y], i) => {
          const z = get(zone);
          // the statistics do not separate the two wings: the number is written once
          return zone === 'aile' && i === 1 ? null : <g key={`${zone}${i}`} transform={`translate(${x} ${y})`}><text class="h-zone-num" y=".25">{text(z)}</text><text class="h-zone-name" y="1.35">{z.label}{zone === 'aile' ? 's' : ''}</text></g>;
        }))}
      </svg>
      <p class="t-label"><span class="t-soft">Contre-attaque</span> <b class="t-num">{text(fast)}</b></p>
    </figure>
  );
}
