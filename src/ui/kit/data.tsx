/** Ratings, bars, radar, tables. */
import type { ComponentChildren } from 'preact';
import { useRef } from 'preact/hooks';
import { tierOf } from '../lib/format';
import { cx } from './controls';
import { useUid } from './uid';

/* ---------------- stars and ratings ---------------- */

const STAR = 'M10 1l2.7 5.7 6.3.8-4.6 4.3 1.2 6.2L10 15l-5.6 3 1.2-6.2L1 7.5l6.3-.8z';

/** 0 to 5 by half */
export function Stars({ value, size = '1rem', class: cls }: { value: number; size?: string; class?: string }) {
  const id = useUid();
  return (
    <span class={cx('k-stars', cls)} role="img" aria-label={`${String(value).replace('.', ',')} étoiles sur 5`}>
      <svg viewBox="0 0 108 20" style={{ height: size, width: 'auto' }} aria-hidden="true">
        <clipPath id={id}><rect width={Math.floor(value) * 22 + (value % 1 ? 10 : 0)} height="20" /></clipPath>
        {[0, 1, 2, 3, 4].map((i) => <path key={i} d={STAR} transform={`translate(${i * 22} 0)`} fill="currentColor" opacity=".25" />)}
        <g clip-path={`url(#${id})`}>{[0, 1, 2, 3, 4].map((i) => <path key={i} d={STAR} transform={`translate(${i * 22} 0)`} fill="currentColor" />)}</g>
      </svg>
    </span>
  );
}

/** rating in a small goal area. The material tells the level: goal area 88+, line 80+, floor 72+, outline under */
export function RatingBadge({ value, size = 'm', class: cls, label = 'Note générale' }: { value: number; size?: 's' | 'm' | 'l'; class?: string; label?: string }) {
  return <span class={cx('k-rating', `k-rating--${size}`, `k-rating--${tierOf(value)}`, cls)} aria-label={`${label} : ${value}`}>{value}</span>;
}

/** value from 0 to 99 as a thin bar; `versus` adds the second player under the first one */
export function StatBar({ label, value, versus, max = 99, class: cls }: { label: string; value: number; versus?: number; max?: number; class?: string }) {
  const w = (v: number) => `${Math.max(0, Math.min(100, (v / max) * 100))}%`;
  if (versus !== undefined) {
    return (
      <div class={cx('k-bar k-bar--duo', cls)}>
        <span class={cx('k-bar-value t-num t-tab', value > versus && 'is-best')}>{Math.round(value)}</span>
        <span class="k-bar-label t-label">{label}</span>
        <span class={cx('k-bar-value t-num t-tab', versus > value && 'is-best')}>{Math.round(versus)}</span>
        <span class="k-bar-track k-bar-track--a"><i style={{ width: w(value) }} /></span>
        <span class="k-bar-track k-bar-track--b"><i style={{ width: w(versus) }} /></span>
      </div>
    );
  }
  return (
    <div class={cx('k-bar', value >= 85 && 'k-bar--top', cls)}>
      <span class="k-bar-label t-label">{label}</span>
      <span class="k-bar-value t-num t-tab">{Math.round(value)}</span>
      <span class="k-bar-track"><i style={{ width: w(value) }} /></span>
    </div>
  );
}

/* ---------------- radar ---------------- */

export interface RadarSeries { name: string; values: readonly number[]; }

/**
 * Six values around a centre. The scale starts at 30, not at 0: nobody plays at this level under 30, and the shapes
 * stay different. One series shows its values at the axes; for two series only the names are written, the exact values
 * belong to the bars or to the table next to the drawing.
 */
export function Radar({ axes, series, class: cls, min = 30, max = 99 }: { axes: readonly string[]; series: readonly RadarSeries[]; class?: string; min?: number; max?: number }) {
  const n = axes.length;
  const R = 100;
  const at = (i: number, r: number): [number, number] => { const a = -Math.PI / 2 + (i / n) * 2 * Math.PI; return [Math.cos(a) * r, Math.sin(a) * r]; };
  const text = (p: [number, number]) => `${p[0].toFixed(1)} ${p[1].toFixed(1)}`;
  const ring = (r: number) => `M${Array.from({ length: n }, (_, i) => text(at(i, r))).join('L')}Z`;
  const radius = (v: number) => (R * Math.max(4, Math.min(max, v) - min)) / (max - min);
  const duo = series.length > 1;
  return (
    <figure class={cx('k-radar', duo && 'k-radar--duo', cls)}>
      <svg viewBox={duo ? '-172 -128 344 266' : '-160 -146 320 294'} role="img" aria-label={series.map((s) => `${s.name} : ${axes.map((a, i) => `${a} ${s.values[i]}`).join(', ')}`).join('. ')}>
        <g class="k-radar-grid">
          {[1, 0.75, 0.5, 0.25].map((k) => <path key={k} d={ring(R * k)} />)}
          <path d={Array.from({ length: n }, (_, i) => `M0 0L${text(at(i, R))}`).join('')} />
        </g>
        {series.map((s, k) => (
          <g key={k} class={`k-radar-series k-radar-series--${duo ? (k ? 'b' : 'a') : 'one'}`}>
            <path d={`M${s.values.map((v, i) => text(at(i, radius(v)))).join('L')}Z`} />
            {s.values.map((v, i) => { const [x, y] = at(i, radius(v)); return <circle key={i} cx={x.toFixed(1)} cy={y.toFixed(1)} r="4" />; })}
          </g>
        ))}
        {axes.map((a, i) => {
          const [x, y] = at(i, R + 12);
          const middle = Math.abs(x) < 8;
          // the name on a first line, the value under it; the block hangs under the bottom axis and stands on the top one
          const shift = duo ? (middle ? (y < 0 ? -4 : 14) : 5) : middle ? (y < 0 ? -20 : 14) : -4;
          return (
            <g key={a} transform={`translate(${x.toFixed(1)} ${(y + shift).toFixed(1)})`} text-anchor={middle ? 'middle' : x > 0 ? 'start' : 'end'}>
              <text class="k-radar-axis">{a}</text>
              {!duo && <text class="k-radar-value" y="20">{series[0]?.values[i]}</text>}
            </g>
          );
        })}
      </svg>
      {duo && <figcaption class="k-legend t-label">{series.map((s, k) => <span key={k} class={k ? 'is-b' : 'is-a'}>{s.name}</span>)}</figcaption>}
    </figure>
  );
}

/* ---------------- table ---------------- */

export interface Column<R> {
  id: string;
  label: string;
  /** full name of a short label */
  title?: string;
  align?: 'left' | 'right' | 'center';
  width?: string;
  render: (row: R, index: number) => ComponentChildren;
  /** hidden on small screens: 's' under 600 px, 'm' under 900 px */
  hide?: 's' | 'm';
  /** the column can be sorted */
  sortable?: boolean;
  /** main column: takes the remaining width, text cut with an ellipsis */
  main?: boolean;
}

export function Table<R>({ columns, rows, rowKey, onRow, selected, mark, sort, onSort, caption, class: cls }: {
  columns: readonly Column<R>[];
  rows: readonly R[];
  rowKey: (row: R) => string;
  onRow?: (row: R) => void;
  selected?: (row: R) => boolean;
  /** 'good' | 'warn' | 'bad' draws a mark at the beginning of the row (qualified, play-off, relegated) */
  mark?: (row: R, index: number) => 'good' | 'warn' | 'bad' | undefined;
  sort?: { id: string; desc: boolean };
  onSort?: (id: string) => void;
  caption: string;
  class?: string;
}) {
  const ref = useRef<HTMLTableElement>(null);
  return (
    <table class={cx('k-table', cls)} ref={ref}>
      <caption class="k-sr">{caption}</caption>
      <thead>
        <tr>
          {columns.map((c) => (
            <th key={c.id} scope="col" class={cx(c.align && `is-${c.align}`, c.hide && `hide-${c.hide}`, c.main && 'is-main')} style={c.width ? { width: c.width } : undefined} aria-sort={sort?.id === c.id ? (sort.desc ? 'descending' : 'ascending') : undefined}>
              {c.sortable && onSort
                ? <button type="button" title={c.title} data-sound="move" onClick={() => onSort(c.id)}>{c.label}{sort?.id === c.id && <span aria-hidden="true" class={cx('k-sort', sort.desc && 'is-desc')} />}</button>
                : c.title ? <abbr title={c.title}>{c.label}</abbr> : c.label}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((r, i) => {
          const m = mark?.(r, i);
          return (
            <tr key={rowKey(r)} data-key={onRow ? `row-${rowKey(r)}` : undefined} tabIndex={onRow ? 0 : undefined} class={cx(onRow && 'is-link', selected?.(r) && 'is-pick', m && `mark-${m}`)} onClick={onRow ? () => onRow(r) : undefined}>
              {columns.map((c) => <td key={c.id} class={cx(c.align && `is-${c.align}`, c.hide && `hide-${c.hide}`, c.main && 'is-main')}>{c.render(r, i)}</td>)}
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
