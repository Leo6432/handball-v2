/**
 * The floor of the court seen from above, drawn in metres with the real geometry (IHF): the main shape of the interface.
 * x = metres to the right of the attackers, y = depth from the goal line. The goal is at the top.
 */
import type { ComponentChildren } from 'preact';
import type { DefenceSystem, Pos } from '../../shared/types';

/** line at `r` metres of the goal: 3 m straight, then a quarter circle around each post */
export const arcPath = (r: number) => `M${-1.5 - r} 0A${r} ${r} 0 0 0 -1.5 ${r}H1.5A${r} ${r} 0 0 0 ${1.5 + r} 0`;
/** depth where the 9 m line meets the side line */
const FREE_END = Math.sqrt(81 - 8.5 * 8.5);
export const freeThrowPath = `M-10 ${FREE_END.toFixed(3)}A9 9 0 0 0 -1.5 9H1.5A9 9 0 0 0 10 ${FREE_END.toFixed(3)}`;

/** place on the line at `r` metres of the goal for a lateral position x (metres from the axis of the goal) */
export function depthOnArc(r: number, x: number): number {
  const side = Math.max(0, Math.abs(x) - 1.5);
  return side >= r ? 0 : Math.sqrt(r * r - side * side);
}

/** usual places of the attack on the board: slightly opened compared to a real match, so that the labels breathe */
export const BOARD_SPOTS: Record<Exclude<Pos, 'GK'>, [number, number]> = {
  LW: [-8.7, 2.9], LB: [-5.4, 9.6], CB: [0, 10.3], RB: [5.4, 9.6], RW: [8.7, 2.9], PV: [1.3, 6.7],
};

/** places of the six defenders for each system, [x, depth], the ball in front of the goal */
export const DEFENCE_SPOTS: Record<DefenceSystem, [number, number][]> = {
  '6-0': [[-6.3, 3.9], [-3.9, 6.1], [-1.3, 6.9], [1.3, 6.9], [3.9, 6.1], [6.3, 3.9]],
  '5-1': [[-6.1, 4.1], [-3.2, 6.3], [0, 6.8], [3.2, 6.3], [6.1, 4.1], [0, 9.4]],
  '3-2-1': [[-5.6, 4.8], [0, 6.8], [5.6, 4.8], [-3.3, 8.1], [3.3, 8.1], [0, 10.1]],
  '4-2': [[-5.4, 4.9], [-1.9, 6.7], [1.9, 6.7], [5.4, 4.9], [-3, 9.5], [3, 9.5]],
  man: [[-7.6, 3.9], [-4.7, 8.5], [0, 9.2], [4.7, 8.5], [7.6, 3.9], [1.3, 5.7]],
};

export interface CourtProps {
  /** thickness of the lines in metres (real: 0.05); small drawings need more */
  line?: number;
  /** length of the dashes of the 9 m line in metres (real: 0.15) */
  dash?: number;
  /** metres drawn below the goal line */
  depth?: number;
  goal?: boolean;
  /** joints between the strips of the floor */
  seams?: boolean;
  /** 4 m line of the goalkeeper */
  keeperLine?: boolean;
  /** 7 m line */
  sevenLine?: boolean;
  areaFill?: string;
  lineColor?: string;
}

/** half court to place inside an <svg> whose unit is the metre */
export function HalfCourt({ line = 0.05, dash = 0.15, depth = 20, goal = true, seams = false, keeperLine = true, sevenLine = true, areaFill = 'var(--area)', lineColor = 'var(--line)' }: CourtProps) {
  return (
    <g fill="none" stroke={lineColor} stroke-width={line}>
      {seams && <path d={[-8, -6, -4, -2, 0, 2, 4, 6, 8].map((x) => `M${x} 0V${depth}`).join('')} stroke="var(--floor-low)" stroke-width={0.025} opacity={0.75} />}
      <path d={`${arcPath(6)}Z`} fill={areaFill} stroke="none" />
      {goal && <GoalFromAbove line={line} />}
      <path d={`M-10 0H10M-10 0V${depth}M10 0V${depth}`} />
      <path d={arcPath(6)} />
      <path d={freeThrowPath} stroke-dasharray={`${dash} ${dash}`} />
      {sevenLine && <path d="M-.5 7H.5" stroke-width={line * 1.2} />}
      {keeperLine && <path d="M-.075 4H.075" />}
      <path d="M-1.5 0H1.5" stroke-width={line * 1.6} />
    </g>
  );
}

/** net seen from above, behind the goal line */
export function GoalFromAbove({ line = 0.05 }: { line?: number }) {
  const mesh: string[] = [];
  for (let i = 1; i < 10; i++) mesh.push(`M${(-1.5 + i * 0.3).toFixed(2)} 0V-1`);
  for (let i = 1; i < 4; i++) mesh.push(`M-1.5 ${-i * 0.25}H1.5`);
  return (
    <g>
      <path d={mesh.join('')} stroke-width={line * 0.4} opacity={0.55} />
      <path d="M-1.5 0V-1H1.5V0" stroke-width={line} />
      <path d="M-1.62 -.06H-1.5M1.5 -.06H1.62" stroke-width={line * 2.4} />
    </g>
  );
}

/** ready made drawing: `view` = [x, y, width, height] in metres */
export function CourtBoard({ view = [-10.2, -1.2, 20.4, 13], children, class: cls, label, ...court }: CourtProps & { view?: [number, number, number, number]; children?: ComponentChildren; class?: string; label?: string }) {
  return (
    <svg class={cls} viewBox={view.join(' ')} role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : 'true'}>
      <HalfCourt depth={view[1] + view[3] + 1} {...court} />
      {children}
    </svg>
  );
}

/** the ball: a disc of resin with the seams of a handball. Unit circle: place it with a transform or give a size */
export function BallShape({ fill = 'var(--resin)', seam = 'var(--ink)' }: { fill?: string; seam?: string }) {
  return (
    <g>
      <circle r="1" fill={fill} />
      <path
        d="M0 -.4L.38 -.124L.235 .324H-.235L-.38 -.124ZM0 -.4V-.72M.38 -.124L.685 -.222M.235 .324L.423 .582M-.235 .324L-.423 .582M-.38 -.124L-.685 -.222M0 -.72L-.43 -.86M0 -.72L.43 -.86M.685 -.222L.68 -.66M.685 -.222L.95 .15M.423 .582L.82 .5M.423 .582L.15 .94M-.423 .582L-.15 .94M-.423 .582L-.82 .5M-.685 -.222L-.95 .15M-.685 -.222L-.68 -.66"
        fill="none" stroke={seam} stroke-width=".105" stroke-linejoin="round"
      />
    </g>
  );
}

export function Ball({ size = '1.25rem', class: cls, spin }: { size?: string | number; class?: string; spin?: number }) {
  return (
    <svg class={cls} width={size} height={size} viewBox="-1.05 -1.05 2.1 2.1" aria-hidden="true" style={spin === undefined ? undefined : { transform: `rotate(${spin}deg)` }}>
      <BallShape />
    </svg>
  );
}

/** progress drawn on the 6 m line: the ball runs along the arc from the left to the right. `value` 0..1 */
export function ArcProgress({ value, class: cls, label }: { value: number; class?: string; label?: string }) {
  const r = 6;
  const quarter = (Math.PI / 2) * r;
  const total = quarter * 2 + 3;
  const s = Math.max(0, Math.min(1, value)) * total;
  let x: number, y: number;
  if (s < quarter) { const a = s / r; x = -1.5 - r * Math.cos(a); y = r * Math.sin(a); }
  else if (s < quarter + 3) { x = -1.5 + (s - quarter); y = r; }
  else { const a = (s - quarter - 3) / r; x = 1.5 + r * Math.sin(a); y = r * Math.cos(a); }
  return (
    <svg class={cls} viewBox="-8.1 -.5 16.2 7.2" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(value * 100)} aria-label={label}>
      <path d={arcPath(6)} fill="none" stroke="currentColor" stroke-opacity=".28" stroke-width=".14" stroke-dasharray=".3 .3" />
      <path d={arcPath(6)} fill="none" stroke="currentColor" stroke-width=".14" stroke-dasharray={`${s} ${total + 1}`} />
      <g transform={`translate(${x.toFixed(3)} ${y.toFixed(3)}) scale(.46) rotate(${(s * 60).toFixed(0)})`}><BallShape /></g>
    </svg>
  );
}

/** small drawing of a defence system */
export function DefenceDrawing({ system, class: cls }: { system: DefenceSystem; class?: string }) {
  return (
    <svg class={cls} viewBox="-8.6 -.5 17.2 11.6" aria-hidden="true">
      <path d={`${arcPath(6)}Z`} fill="currentColor" opacity=".16" />
      <g fill="none" stroke="currentColor" stroke-width=".16">
        <path d="M-8.6 0H8.6" />
        <path d={arcPath(6)} />
        <path d={freeThrowPath} stroke-dasharray=".5 .5" opacity=".6" />
      </g>
      {DEFENCE_SPOTS[system].map(([x, y]) => <circle cx={x} cy={y} r=".72" fill="currentColor" />)}
    </svg>
  );
}

/** the goal seen from the front, in metres: 3 m by 2 m, posts of 8 cm with their stripes. `children` stand in front of the net */
export function GoalFront({ stripe = 'var(--area)', post = 'var(--line)', net = 'currentColor', class: cls, children }: { stripe?: string; post?: string; net?: string; class?: string; children?: ComponentChildren }) {
  const mesh: string[] = [];
  for (let i = 1; i < 24; i++) mesh.push(`M${(-1.5 + i * 0.125).toFixed(3)} 0V2`);
  for (let i = 1; i < 16; i++) mesh.push(`M-1.5 ${(i * 0.125).toFixed(3)}H1.5`);
  const frame = 'M-1.54 2V-.04H1.54V2';
  return (
    <svg class={cls} viewBox="-2.1 -.35 4.2 2.5" aria-hidden="true">
      <path d={mesh.join('')} fill="none" stroke={net} stroke-width=".012" opacity=".45" />
      {children}
      <path d={frame} fill="none" stroke={post} stroke-width=".09" />
      <path d={frame} fill="none" stroke={stripe} stroke-width=".09" stroke-dasharray=".2 .2" stroke-dashoffset=".1" />
      <path d="M-2.1 2.03H2.1" stroke="currentColor" stroke-width=".05" />
    </svg>
  );
}

/** goalkeeper with arms and legs open, drawn with tape */
export const KeeperFigure = ({ color = 'currentColor' }: { color?: string }) => (
  <g fill="none" stroke={color} stroke-width=".17" stroke-linejoin="round">
    <path d="M-1 .3L-.36 .74H.36L1 .3M-.2 .74V1.2L-.62 1.62L-.78 2M.2 .74V1.2L.62 1.62L.78 2M0 .74V1.22" />
    <path d="M-.12 .74H.12V1.24H-.12Z" stroke-width=".2" />
    <circle cy=".42" r=".145" fill={color} stroke="none" />
  </g>
);
