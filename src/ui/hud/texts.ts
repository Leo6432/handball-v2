/** French words of the HUD. Pure functions, see tests/hud/texts.test.ts. */
import { Act } from '../../shared/actions';
import type { ClockFrame, ShotInfo } from '../../shared/types';
import { NB } from '../lib/format';

/** « 1er », « 2e », « 1re » */
export const ordinal = (n: number, feminine = false) => (n === 1 ? (feminine ? '1re' : '1er') : `${n}e`);

/** « de Novak », « d’Oliveira » */
export const of = (name: string) => (/^[aeiouyàâäéèêëîïôöùûüœæ]/i.test(name) ? `d’${name}` : `de ${name}`);

const PERIODS: Record<number, { short: string; long: string }> = {
  1: { short: '1re', long: '1re mi-temps' },
  2: { short: '2e', long: '2e mi-temps' },
  3: { short: 'Prol. 1', long: 'Prolongation, 1re période' },
  4: { short: 'Prol. 2', long: 'Prolongation, 2e période' },
  5: { short: `7${NB}m`, long: `Jets de 7${NB}m` },
};
export const periodShort = (p: number) => (PERIODS[p] ?? PERIODS[1]).short;
export const periodLong = (p: number) => (PERIODS[p] ?? PERIODS[1]).long;

/** time shown on television: the second half goes from 30:00 to 60:00, the extra time from 60:00 to 70:00 */
export function matchSeconds(c: Pick<ClockFrame, 'period' | 'seconds'>): number {
  const before = c.period <= 1 ? 0 : c.period === 2 ? 1800 : c.period === 3 ? 3600 : 3900;
  return before + (c.period >= 5 ? 300 : c.seconds);
}

export const clockText = (seconds: number) => {
  const s = Math.max(0, Math.floor(seconds));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
};
/** short countdown: « 1:24 » */
export const countdown = (seconds: number) => {
  const s = Math.max(0, Math.ceil(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

/** how the ball went in: « Tir en suspension à 9 m », « Roucoulette à l’aile », « Contre-attaque » */
export function shotName(s: Partial<ShotInfo>): string {
  if (s.emptyGoal) return 'Dans le but vide';
  const how = s.lob ? 'Lob' : s.spin ? 'Roucoulette' : s.act === Act.ShotKempa ? 'Kempa' : s.act === Act.ShotHip ? 'Tir à la hanche' : s.act === Act.ShotDive ? 'Tir en plongeon' : '';
  switch (s.zone) {
    case 'sept': return how && s.act !== Act.ShotHip ? `${how} sur jet de 7${NB}m` : `Jet de 7${NB}m`;
    case 'contre': return how ? `${how} en contre-attaque` : 'Contre-attaque';
    case 'aile': return how ? (s.act === Act.ShotKempa ? how : `${how} à l’aile`) : 'Tir à l’aile';
    case 'loin': return how || 'Tir de très loin';
    case 'neuf': return how || `${s.act === Act.ShotStand ? 'Tir en appui' : 'Tir en suspension'} à 9${NB}m`;
    default: return how || `Tir à 6${NB}m`;
  }
}

const FAULTS: Record<string, string> = {
  steps: 'Marcher', time: 'Trois secondes', dribble: 'Reprise de dribble', area: 'Pied dans la zone', charge: 'Passage en force', passive: 'Jeu passif', keeper: 'Passe au gardien', out: 'Ballon sorti', pass: 'Ballon perdu',
};
export const faultText = (reason: unknown) => FAULTS[String(reason)] ?? 'Ballon perdu';
/** faults called by the referee, with a whistle: the others are only a ball that changes side */
export const isCalled = (reason: unknown) => reason !== 'pass' && reason !== 'out';

export type SanctionType = 'yellow' | 'twoMin' | 'red';
export const SANCTION_LABEL: Record<SanctionType, string> = { yellow: 'Avertissement', twoMin: 'Exclusion', red: 'Carton rouge' };

const REASONS: Record<string, string> = {
  hold: 'Joueur retenu', push: 'Joueur poussé', hit: 'Coup sur le bras', trip: 'Croche-pied', face: 'Coup au visage', danger: 'Faute dangereuse', area: 'Défense dans la zone',
  distance: 'Distance non respectée', change: 'Mauvais changement', protest: 'Contestation',
};
/** reasons that read well with « sur Moreau » behind them */
const AGAINST = new Set(['trip', 'danger']);

/**
 * Reason of a sanction in one line. The engine may give a code or a sentence in the event; without it, the foul that came just before tells
 * who was touched and how hard.
 */
export function sanctionReason(type: SanctionType, o: { data?: unknown; victim?: string; severity?: number; exclusions?: number }): string {
  if (type === 'red' && (o.exclusions ?? 0) >= 3) return 'Troisième exclusion du match';
  const on = o.victim ? ` sur ${o.victim}` : '';
  if (typeof o.data === 'string' && o.data) {
    const known = REASONS[o.data];
    return known ? `${known}${AGAINST.has(o.data) ? on : ''}` : o.data[0].toUpperCase() + o.data.slice(1);
  }
  const s = o.severity ?? 0;
  if (type === 'red' || s >= 0.85) return `Faute dangereuse${on}`;
  if (type === 'yellow') return o.victim ? `${o.victim} retenu` : 'Adversaire retenu';
  return `Faute${on || ' trop dure'}`;
}
