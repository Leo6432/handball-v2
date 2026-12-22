/** Crest and shirt of a team, drawn from its colours: the game has no logo. */
import type { Kit, TeamData } from '../../shared/types';
import { contrast, inkOn, mix } from '../lib/color';
import { useUid } from './uid';

/** shapes of the pattern inside the box [x, y, w, h]; the caller clips them */
export function PatternShapes({ kit, x, y, w, h, id }: { kit: Kit; x: number; y: number; w: number; h: number; id: string }) {
  const b = kit.shirt2;
  const at = (u: number) => (x + u * w).toFixed(1);
  const av = (v: number) => (y + v * h).toFixed(1);
  switch (kit.pattern) {
    case 'center': return <rect x={at(0.34)} y={y} width={w * 0.32} height={h} fill={b} />;
    case 'sides': return <path d={`M${x} ${y}H${at(0.17)}L${at(0.13)} ${av(0.5)}L${at(0.19)} ${av(1)}H${x}ZM${at(1)} ${y}H${at(0.83)}L${at(0.87)} ${av(0.5)}L${at(0.81)} ${av(1)}H${at(1)}Z`} fill={b} />;
    case 'sash': return <path d={`M${at(-0.05)} ${av(0.02)}L${at(0.2)} ${av(-0.12)}L${at(1.05)} ${av(0.72)}L${at(1.05)} ${av(1.02)}Z`} fill={b} />;
    case 'hoops': return <path d={[0.1, 0.42, 0.74].map((v) => `M${x} ${av(v)}h${w}v${(h * 0.16).toFixed(1)}h${-w}Z`).join('')} fill={b} />;
    case 'stripes': return <path d={[0.1, 0.43, 0.76].map((u) => `M${at(u)} ${y}h${(w * 0.14).toFixed(1)}v${h}h${(-w * 0.14).toFixed(1)}Z`).join('')} fill={b} />;
    case 'halves': return <rect x={at(0.5)} y={y} width={w / 2 + 1} height={h} fill={b} />;
    case 'gradient': return (
      <>
        <linearGradient id={`${id}g`} x1="0" y1="0" x2="0" y2="1"><stop offset=".25" stop-color={kit.shirt} /><stop offset="1" stop-color={b} /></linearGradient>
        <rect x={x} y={y} width={w} height={h} fill={`url(#${id}g)`} />
      </>
    );
    case 'chevron': return <path d={`M${x} ${av(0.2)}L${at(0.5)} ${av(0.46)}L${at(1)} ${av(0.2)}V${av(0.4)}L${at(0.5)} ${av(0.66)}L${x} ${av(0.4)}Z`} fill={b} />;
    case 'shoulders': return <path d={`M${x} ${y}H${at(1)}V${av(0.16)}Q${at(0.5)} ${av(0.34)} ${x} ${av(0.16)}Z`} fill={b} />;
    default: return null;
  }
}

/** outline of the crest: the goal area made taller (3 m straight between two quarter circles of 6 m) */
const CREST = 'M6 5H94V68.8A35.2 35.2 0 0 1 58.8 104H41.2A35.2 35.2 0 0 1 6 68.8Z';
const CREST_INNER = 'M14 13H86V68.8A27.2 27.2 0 0 1 58.8 96H41.2A27.2 27.2 0 0 1 14 68.8Z';

export function TeamCrest({ team, size = '3rem', class: cls, decorative = true }: { team: Pick<TeamData, 'abbr' | 'name' | 'kits'>; size?: string | number; class?: string; decorative?: boolean }) {
  const id = useUid();
  const kit = team.kits.home;
  // the letters must read on the shirt and on its pattern
  const letters = contrast(kit.number, kit.shirt) >= 2.6 ? kit.number : inkOn(kit.shirt);
  return (
    <svg class={cls} width={size} viewBox="0 0 100 109" role={decorative ? undefined : 'img'} aria-label={decorative ? undefined : team.name} aria-hidden={decorative ? 'true' : undefined} style={{ flex: 'none' }}>
      <clipPath id={id}><path d={CREST} /></clipPath>
      <g clip-path={`url(#${id})`}>
        <rect width="100" height="109" fill={kit.shirt} />
        <PatternShapes kit={kit} x={6} y={5} w={88} h={99} id={id} />
      </g>
      <path d={CREST_INNER} fill="none" stroke={letters} stroke-width="3" />
      <path d={CREST} fill="none" stroke="var(--ink)" stroke-width="4" />
      <text x="50" y="66" text-anchor="middle" fill={letters} stroke={kit.shirt} stroke-width="7" stroke-linejoin="round" paint-order="stroke" class="k-crest-text"
        textLength={team.abbr.length > 3 ? 62 : undefined} lengthAdjust="spacingAndGlyphs">{team.abbr}</text>
    </svg>
  );
}

const BODY = 'M78 20Q100 31 122 20L149 31L189 77L163 98L146 78L147 186Q100 194 53 186L54 78L37 98L11 77L51 31Z';

export interface ShirtProps {
  kit: Kit;
  name?: string;
  num?: number | string;
  /** back: name and big number; front: small number on the chest */
  view?: 'back' | 'front';
  /** draws the shorts under the shirt */
  shorts?: boolean;
  size?: string | number;
  class?: string;
  label?: string;
}

export function Shirt({ kit, name, num, view = 'back', shorts = false, size = '8rem', class: cls, label }: ShirtProps) {
  const id = useUid();
  const dark = mix(kit.shirt, '#0a1315', 0.24);
  const text = kit.number;
  // rough width of the name in the tight font, to squeeze only the long ones
  const long = name ? name.length * 8.6 > 82 : false;
  return (
    <svg class={cls} width={size} viewBox={shorts ? '6 12 188 246' : '6 12 188 186'} role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : 'true'} style={{ flex: 'none' }}>
      {shorts && (
        <g>
          <path d="M57 180H143L154 250Q130 256 106 250L100 212L94 250Q70 256 46 250Z" fill={kit.shorts} stroke="var(--ink)" stroke-width="3" stroke-linejoin="round" />
          <path d="M100 196V212" stroke={mix(kit.shorts, '#0a1315', 0.35)} stroke-width="2.5" />
        </g>
      )}
      <clipPath id={id}><path d={BODY} /></clipPath>
      <g clip-path={`url(#${id})`}>
        <rect width="200" height="200" fill={kit.shirt} />
        <PatternShapes kit={kit} x={52} y={18} w={96} h={172} id={id} />
        {/* sleeves: plain, one shade deeper, with a cuff */}
        <path d="M51 31L11 77L37 98L55 76ZM149 31L189 77L163 98L145 76Z" fill={kit.pattern === 'shoulders' ? kit.shirt2 : kit.shirt} />
        <path d="M51 31L11 77L37 98L55 76ZM149 31L189 77L163 98L145 76Z" fill="#0a1315" opacity=".1" />
        <path d="M11 77L37 98L42 92L16.5 71ZM189 77L163 98L158 92L183.5 71Z" fill={kit.accent} />
        {/* two folds from the armpits */}
        <path d="M54 78Q66 104 62 140Q58 116 54 104ZM146 78Q134 104 138 140Q142 116 146 104Z" fill={dark} opacity=".5" />
      </g>
      <path d={view === 'front' ? 'M78 20Q82 44 100 46Q118 44 122 20' : 'M78 20Q100 31 122 20'} fill={view === 'front' ? dark : 'none'} stroke={kit.accent} stroke-width="5" stroke-linejoin="round" />
      <path d={BODY} fill="none" stroke="var(--ink)" stroke-width="3" stroke-linejoin="round" />
      {view === 'back' && name && (
        <text x="100" y="62" text-anchor="middle" class="k-shirt-name" fill={text} stroke={kit.shirt} stroke-width="5" stroke-linejoin="round" paint-order="stroke" textLength={long ? 82 : undefined} lengthAdjust="spacingAndGlyphs">{name}</text>
      )}
      {num !== undefined && (view === 'back'
        ? <text x="100" y="140" text-anchor="middle" class="k-shirt-num" fill={text} stroke={kit.shirt} stroke-width="6" stroke-linejoin="round" paint-order="stroke">{num}</text>
        : <text x="100" y="118" text-anchor="middle" class="k-shirt-num k-shirt-num--front" fill={text} stroke={kit.shirt} stroke-width="5" stroke-linejoin="round" paint-order="stroke">{num}</text>)}
    </svg>
  );
}
