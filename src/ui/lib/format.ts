/** French formats and the names shown for the data. A non-breaking space comes before « : ; ! ? », see NB. */
import type { AttackPlay, DefenceSystem, FieldAttrs, Hand, KeeperAttrs, PlayerData, Pos } from '../../shared/types';

/** non-breaking space */
export const NB = '\u00a0';

/** 1.88 m, written the French way: « 1,88 m » */
export const metres = (cm: number) => `${(cm / 100).toFixed(2).replace('.', ',')}${NB}m`;
export const kilos = (kg: number) => `${kg}${NB}kg`;
export const integer = (n: number) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, NB);
export const plural = (n: number, one: string, many = `${one}s`) => `${integer(n)}${NB}${Math.abs(n) >= 2 ? many : one}`;

const MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];

/** '1999-02-08' to « 8 février 1999 »; an incomplete or wrong date gives an empty text */
export function longDate(iso: string | null | undefined): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso ?? '');
  if (!m || +m[2] < 1 || +m[2] > 12) return '';
  return `${+m[3] === 1 ? '1er' : +m[3]} ${MONTHS[+m[2] - 1]} ${m[1]}`;
}

/** age at a given day; null when the birth date is unknown */
export function ageOf(born: string | null | undefined, today = new Date()): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(born ?? '');
  if (!m) return null;
  const past = today.getMonth() + 1 > +m[2] || (today.getMonth() + 1 === +m[2] && today.getDate() >= +m[3]);
  return today.getFullYear() - +m[1] - (past ? 0 : 1);
}

export const HAND_LABEL: Record<Hand, string> = { L: 'Gaucher', R: 'Droitier' };

/** « Mathias Gidsel » */
export const fullName = (p: Pick<PlayerData, 'first' | 'last'>) => `${p.first} ${p.last}`.trim();

/** text without accents and in lower case, to search « pivot » or « Remili » whatever the keyboard */
export const fold = (s: string) =>
  s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/ø/g, 'o').replace(/æ/g, 'ae').replace(/œ/g, 'oe').replace(/ß/g, 'ss').replace(/đ|ð/g, 'd').replace(/ł/g, 'l').replace(/þ/g, 'th').replace(/ı/g, 'i');

/* ---------------- ratings ---------------- */

export const CARD_LABELS_FIELD = ['VIT', 'TIR', 'PAS', 'TEC', 'DEF', 'PHY'] as const;
export const CARD_LABELS_KEEPER = ['RÉF', 'PLA', 'DÉT', 'DUE', '7M', 'REL'] as const;
export const CARD_NAMES_FIELD = ['Vitesse', 'Tir', 'Passe', 'Technique', 'Défense', 'Physique'] as const;
export const CARD_NAMES_KEEPER = ['Réflexes', 'Placement', 'Détente', 'Duels', 'Jets de 7 m', 'Relance'] as const;
export const cardLabels = (pos: Pos) => (pos === 'GK' ? CARD_LABELS_KEEPER : CARD_LABELS_FIELD);
export const cardNames = (pos: Pos) => (pos === 'GK' ? CARD_NAMES_KEEPER : CARD_NAMES_FIELD);

export interface AttrFamily { name: string; items: [key: string, name: string][]; }

export const FIELD_FAMILIES: AttrFamily[] = [
  { name: 'Vitesse', items: [['vit', 'Vitesse de pointe'], ['acc', 'Accélération'], ['end', 'Endurance']] },
  { name: 'Tir', items: [['pui', 'Puissance'], ['pre', 'Précision'], ['loin', 'Tir de loin'], ['six', 'Tir à 6 m'], ['aile', 'Tir à l’aile'], ['m7', 'Jet de 7 m']] },
  { name: 'Jeu', items: [['pas', 'Passe'], ['vis', 'Vision du jeu'], ['dri', 'Un contre un']] },
  { name: 'Défense', items: [['def', 'Placement et duel'], ['con', 'Contre'], ['int', 'Interception']] },
  { name: 'Physique', items: [['fo', 'Force'], ['det', 'Détente']] },
];
export const KEEPER_FAMILIES: AttrFamily[] = [
  { name: 'Arrêts', items: [['ref', 'Réflexes'], ['pla', 'Placement'], ['det', 'Détente'], ['all', 'Allonge']] },
  { name: 'Selon le tir', items: [['loin', 'Tirs de loin'], ['duel', 'Face-à-face à 6 m'], ['aile', 'Tirs de l’aile'], ['m7', 'Jets de 7 m']] },
  { name: 'Relance', items: [['rel', 'Relance']] },
  { name: 'Physique', items: [['vit', 'Vitesse'], ['acc', 'Appuis'], ['end', 'Endurance'], ['fo', 'Force']] },
];
export const familiesOf = (pos: Pos) => (pos === 'GK' ? KEEPER_FAMILIES : FIELD_FAMILIES);
export const attrOf = (p: PlayerData, key: string): number => (p.a as unknown as Record<keyof FieldAttrs | keyof KeeperAttrs, number>)[key as keyof FieldAttrs] ?? 0;

export const TAG_LABEL: Record<string, string> = {
  shooter9m: 'Tireur de loin', playmaker: 'Meneur de jeu', '1v1': 'Un contre un', spin: 'Roucoulette', lob: 'Lob', fastbreak: 'Contre-attaque',
  defSpec: 'Spécialiste défense', sevenSpec: 'Tireur de 7 m', jumper: 'Suspension', powerful: 'Puissance', captain: 'Capitaine', star: 'Star',
};

/** stars of a team: 0.5 to 5 by half. 84 and more is the top of Europe */
export function starsOf(ovr: number): number {
  const v = 1 + ((ovr - 64) / (84 - 64)) * 4;
  return Math.max(0.5, Math.min(5, Math.round(v * 2) / 2));
}

/** material of a rating: the best players stand in the goal area (coral), then the painted line, then the floor */
export type Tier = 'area' | 'line' | 'petrol' | 'plain';
export const tierOf = (ovr: number): Tier => (ovr >= 88 ? 'area' : ovr >= 80 ? 'line' : ovr >= 72 ? 'petrol' : 'plain');

/* ---------------- tactics ---------------- */

export const DEFENCES: { value: DefenceSystem; label: string; hint: string }[] = [
  { value: '6-0', label: '6-0', hint: 'Bloc à plat devant la zone : solide au centre et au contre.' },
  { value: '5-1', label: '5-1', hint: 'Un joueur avancé gêne le demi-centre.' },
  { value: '3-2-1', label: '3-2-1', hint: 'Défense haute sur trois lignes, pour récupérer des ballons.' },
  { value: '4-2', label: '4-2', hint: 'Deux joueurs avancés sur les meilleurs tireurs.' },
  { value: 'man', label: 'Individuelle', hint: 'Chacun son joueur : très risqué, utile en fin de match.' },
];
export const PLAYS: { value: AttackPlay; label: string; hint: string }[] = [
  { value: 'auto', label: 'Automatique', hint: 'L’équipe choisit selon la défense.' },
  { value: 'circulation', label: 'Circulation', hint: 'Le ballon va d’une aile à l’autre jusqu’au décalage.' },
  { value: 'croise', label: 'Croisé', hint: 'Le demi-centre croise avec un arrière.' },
  { value: 'ecran', label: 'Écran', hint: 'Le pivot bloque un défenseur pour un tir de loin.' },
  { value: 'rentree', label: 'Rentrée d’ailier', hint: 'Un ailier entre en second pivot.' },
  { value: 'isolation', label: 'Isolation', hint: 'Un contre un pour le meilleur joueur.' },
  { value: 'kempa', label: 'Kempa', hint: 'Passe au-dessus de la zone, reprise en l’air.' },
];
export const LEVELS = ['Débutant', 'Amateur', 'Pro', 'Élite', 'Légende'] as const;
