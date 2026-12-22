/**
 * Appearances chosen by the person who plays (« Modifier l'apparence »), saved on the device. The faces of the game are
 * generic: this is the way to make a player look like himself.
 */
import type { Database, Look, PlayerData } from '../shared/types';
import { load, save } from './lib/storage';

export const SKINS = [1, 2, 3, 4, 5, 6] as const;
/** colour of the buttons only: the characters have their own textures */
export const SKIN_COLOURS: Record<number, string> = { 1: '#f3d3bd', 2: '#e4b596', 3: '#cf9a72', 4: '#a87048', 5: '#7a4c2f', 6: '#4c2e1f' };
export const HAIRS: { value: NonNullable<Look['hair']>; label: string }[] = [
  { value: 'bald', label: 'Rasé' }, { value: 'buzz', label: 'Très court' }, { value: 'short', label: 'Court' }, { value: 'medium', label: 'Mi-long' }, { value: 'long', label: 'Long' },
  { value: 'bun', label: 'Chignon' }, { value: 'curly', label: 'Bouclé' }, { value: 'afro', label: 'Afro' }, { value: 'dreads', label: 'Dreads' },
];
export const HAIR_COLOURS: { value: NonNullable<Look['hairColor']>; label: string; colour: string }[] = [
  { value: 'black', label: 'Noir', colour: '#17120f' }, { value: 'darkbrown', label: 'Brun', colour: '#3a261a' }, { value: 'brown', label: 'Châtain', colour: '#63422a' }, { value: 'lightbrown', label: 'Châtain clair', colour: '#8f6a45' },
  { value: 'blond', label: 'Blond', colour: '#d3ae6b' }, { value: 'red', label: 'Roux', colour: '#a4491f' }, { value: 'grey', label: 'Gris', colour: '#9a9a98' },
];
export const BEARDS: { value: NonNullable<Look['beard']>; label: string }[] = [
  { value: 'none', label: 'Aucune' }, { value: 'stubble', label: 'De 3 jours' }, { value: 'short', label: 'Courte' }, { value: 'full', label: 'Fournie' },
];

/** a saved look, cleaned: only known values survive */
export function cleanLook(raw: unknown): Look | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Look;
  const look: Look = {};
  if (SKINS.includes(r.skin as 1)) look.skin = r.skin;
  if (HAIRS.some((h) => h.value === r.hair)) look.hair = r.hair;
  if (HAIR_COLOURS.some((h) => h.value === r.hairColor)) look.hairColor = r.hairColor;
  if (BEARDS.some((b) => b.value === r.beard)) look.beard = r.beard;
  if (typeof r.headband === 'boolean') look.headband = r.headband;
  return Object.keys(look).length ? look : null;
}

let saved: Record<string, Look> | null = null;
function all(): Record<string, Look> {
  if (!saved) {
    saved = {};
    const raw = load<Record<string, unknown>>('looks', {});
    if (raw && typeof raw === 'object') for (const [pid, l] of Object.entries(raw)) { const look = cleanLook(l); if (look) saved[pid] = look; }
  }
  return saved;
}

export const savedLook = (pid: string): Look | null => all()[pid] ?? null;

/** the player as he must be drawn: the chosen look first, then the look of the database */
export function withSavedLook(pid: string, p: PlayerData): PlayerData {
  const look = savedLook(pid);
  return look ? { ...p, look: { ...p.look, ...look } } : p;
}

/** null = back to the look of the database. False when the device refuses to save */
export function saveLook(pid: string, look: Look | null): boolean {
  const looks = all();
  const clean = cleanLook(look);
  if (clean) looks[pid] = clean; else delete looks[pid];
  return save('looks', Object.keys(looks).length ? looks : null);
}

export const changedLooks = () => Object.keys(all()).length;
export function forgetLooks() {
  saved = {};
  save('looks', null);
}

/** true when a player of the database is known by this id: looks of players who left the game are ignored */
export const knownLooks = (db: Database) => Object.keys(all()).filter((pid) => db.players[pid]);
