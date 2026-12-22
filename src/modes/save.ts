/**
 * Saved competitions: several slots on the device, and a text to carry a competition to another device or to send it to a friend.
 *
 * localStorage may be missing or throw (private window, sandboxed frame, full disk): nothing here ever throws, the functions answer
 * with a French sentence for the screen instead. Whatever is read is checked completely before it reaches the game.
 */
import { hash } from '../shared/rng';
import type { Database } from '../shared/types';
import { bracketView, calendarView, groupsView, isOver, nextMatch } from './competition';
import type { Competition, CompetitionUser, FormatId } from './competition';
import { packText, unpackText } from './pack';

/** same family of keys as src/ui/lib/storage.ts */
const PREFIX = 'sept-metres.save.';
export const SAVE_SLOTS = 8;
/** number written in front of every saved text; it changes when an old game could not read the new texts any more */
const VERSION = 1;
/** a season of thirty-four rounds takes 0.2 MB: a longer text is damaged, or was made to block the page */
const MAX_LENGTH = 2_000_000;

/** what a menu shows about a slot, without reading the whole competition */
export interface SaveInfo {
  slot: number;
  /** ms since 1970 */
  savedAt: number;
  league: string;
  format: FormatId;
  name: string;
  season: string;
  edition: number;
  users: CompetitionUser[];
  /** match days already played, out of `days` */
  day: number;
  days: number;
  /** « Journée 12 », « Demi-finales », « Terminée » */
  progress: string;
}

export type Loaded = { ok: true; competition: Competition } | { ok: false; error: string };

export interface Saves {
  /** false: the device keeps nothing, the saves disappear with the page; offer the export */
  readonly persistent: boolean;
  /** used slots, in order */
  list(): SaveInfo[];
  read(slot: number, db: Database): Loaded;
  /** null when it worked, otherwise the reason in French (the previous content of the slot is kept) */
  write(slot: number, competition: Competition, now?: number): string | null;
  remove(slot: number): void;
  /** first empty slot, null when all of them are used */
  free(): number | null;
}

type TextStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/* ---------------- text ---------------- */

const DAMAGED = 'Ce code de sauvegarde est incomplet ou abîmé.';
const NEWER = 'Cette sauvegarde vient d’une version plus récente du jeu.';
const OTHER_TEAMS = 'Cette sauvegarde contient des équipes qui ne sont plus dans le jeu.';

/** the whole competition as one word of letters and digits: 7 000 characters at the start, up to 65 000 at the end of a season */
export function exportText(competition: Competition): string {
  const json = JSON.stringify(competition), { data, length } = packText(json);
  return `SEPTM${VERSION}.${length.toString(36)}.${hash(json).toString(36)}.${data}`;
}

/** reads an exported text, even with spaces, line breaks or a few words around it */
export function importText(text: string, db: Database): Loaded {
  const found = /SEPTM(\d+)\.([0-9a-z]+)\.([0-9a-z]+)\.([\w-]+)/.exec(text.replace(/\s+/g, ''));
  if (!found) return { ok: false, error: /SEPTM/.test(text) ? DAMAGED : 'Ce texte n’est pas une sauvegarde de Sept Mètres.' };
  if (Number(found[1]) > VERSION) return { ok: false, error: NEWER };
  const length = parseInt(found[2], 36);
  if (!(length > 0 && length <= MAX_LENGTH)) return { ok: false, error: DAMAGED };
  const json = unpackText(found[4], length);
  if (hash(json).toString(36) !== found[3]) return { ok: false, error: DAMAGED };
  try {
    return check(JSON.parse(json), db);
  } catch {
    return { ok: false, error: DAMAGED };
  }
}

/* ---------------- slots ---------------- */

function deviceStorage(): TextStorage | null {
  try {
    const storage = globalThis.localStorage;
    storage.getItem(PREFIX);
    return storage;
  } catch {
    return null;
  }
}

function memoryStorage(): TextStorage {
  const texts = new Map<string, string>();
  return { getItem: (k) => texts.get(k) ?? null, setItem: (k, v) => { texts.set(k, v); }, removeItem: (k) => { texts.delete(k); } };
}

/** slots of this device; `storage` only changes in the tests */
export function openSaves(storage: TextStorage | null = deviceStorage()): Saves {
  const persistent = storage !== null, store = storage ?? memoryStorage();
  const key = (slot: number) => PREFIX + slot;
  const get = (slot: number): string | null => {
    try { return store.getItem(key(slot)); } catch { return null; }
  };
  // first line: what the menu shows; second line: the competition
  const infoOf = (slot: number): SaveInfo | null => {
    const text = get(slot);
    if (!text) return null;
    try {
      const info = JSON.parse(text.slice(0, text.indexOf('\n'))) as unknown;
      return isInfo(info) ? { ...info, slot } : null;
    } catch {
      return null;
    }
  };
  const slots = Array.from({ length: SAVE_SLOTS }, (_, i) => i + 1);
  return {
    persistent,
    list: () => slots.flatMap((slot) => infoOf(slot) ?? []),
    read(slot, db) {
      const text = get(slot);
      return text ? importText(text.slice(text.indexOf('\n') + 1), db) : { ok: false, error: 'Cet emplacement est vide.' };
    },
    write(slot, competition, now = Date.now()) {
      if (!slots.includes(slot)) return `Il n’y a que ${SAVE_SLOTS} emplacements.`;
      try {
        store.setItem(key(slot), `${JSON.stringify(summary(competition, slot, now))}\n${exportText(competition)}`);
        return null;
      } catch {
        return 'La sauvegarde n’a pas pu être enregistrée sur cet appareil. Exportez la partie pour la garder.';
      }
    },
    remove(slot) {
      try { store.removeItem(key(slot)); } catch { /* the slot could not be written either: nothing to remove */ }
    },
    // a slot that cannot be read any more may be used again
    free: () => slots.find((slot) => infoOf(slot) === null) ?? null,
  };
}

function summary(c: Competition, slot: number, savedAt: number): SaveInfo {
  return {
    slot, savedAt, league: c.league, format: c.format, name: c.name, season: c.season, edition: c.edition, users: c.users, day: c.day, days: c.days.length,
    progress: isOver(c) ? 'Terminée' : c.days[c.day].name,
  };
}

/* ---------------- check of what was read ---------------- */

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
const isText = (v: unknown): v is string => typeof v === 'string' && v.length <= 400;
const isCount = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0;
const isDate = (v: unknown) => typeof v === 'string' && /^\d{4}-\d\d-\d\d$/.test(v);
const isList = <T>(v: unknown, test: (item: unknown) => item is T): v is T[] => Array.isArray(v) && v.every(test);
const isScore = (v: unknown) => isList(v, isCount) && v.length === 2;
const maybe = (v: unknown, test: (v: unknown) => boolean) => v === undefined || test(v);
const FORMATS: readonly unknown[] = ['league', 'starligue', 'ehfcl', 'worlds'] satisfies FormatId[];

const isUser = (u: unknown): u is CompetitionUser => isObject(u) && isText(u.name) && isText(u.team);
const isInfo = (v: unknown): v is SaveInfo => isObject(v) && [v.league, v.name, v.season, v.progress].every(isText) && FORMATS.includes(v.format)
  && [v.savedAt, v.edition, v.day, v.days].every(isCount) && isList(v.users, isUser);

function check(value: unknown, db: Database): Loaded {
  if (isObject(value) && isCount(value.v) && value.v > VERSION) return { ok: false, error: NEWER };
  if (!isCompetition(value)) return { ok: false, error: DAMAGED };
  const known = new Set(db.teams.map((t) => t.id));
  if (!Object.keys(value.rosters).every((id) => known.has(id)) || !db.leagues.some((l) => l.id === value.league)) return { ok: false, error: OTHER_TEAMS };
  // last proof: everything that the screens need can be computed
  calendarView(value);
  bracketView(value);
  for (const stage of value.stages) groupsView(value, stage.id);
  nextMatch(value);
  return { ok: true, competition: value };
}

function isCompetition(c: unknown): c is Competition {
  if (!isObject(c) || c.v !== VERSION || !FORMATS.includes(c.format) || ![c.league, c.name, c.season].every(isText) || !isCount(c.edition) || !isCount(c.seed)) return false;
  const { rosters, options, stages, days, fixtures, day, users, lineups, history } = c;
  if (!isObject(rosters) || !Object.values(rosters).every((r) => isList(r, isText))) return false;
  const isTeam = (v: unknown): v is string => typeof v === 'string' && Object.hasOwn(rosters, v);
  const isPlace = (v: unknown): v is string | null => v === null || isTeam(v);
  if (!isObject(options) || !isCount(options.difficulty) || options.difficulty > 4 || !isCount(options.halfSeconds)) return false;
  if (!isList(users, isUser) || !users.every((u) => isTeam(u.team))) return false;
  if (!isObject(lineups) || !Object.entries(lineups).every(([id, l]) => isTeam(id) && isObject(l))) return false;
  if (!Array.isArray(history) || !history.every((h) => isObject(h) && isText(h.season) && isText(h.champion) && Array.isArray(h.users))) return false;

  if (!Array.isArray(days) || !days.length || !days.every((d) => isObject(d) && [d.stage, d.name, d.short].every(isText) && isDate(d.from) && isDate(d.to))) return false;
  if (!isCount(day) || day > days.length) return false;

  const parts = new Set<unknown>();
  const isZone = (z: unknown) => isObject(z) && isCount(z.from) && isCount(z.to) && isText(z.name);
  const isGroup = (g: unknown) => isObject(g) && isText(g.id) && isText(g.name) && isList(g.teams, isPlace) && maybe(g.slots, (s) => isList(s, isText))
    && Array.isArray(g.zones) && g.zones.every(isZone) && !!parts.add(g.id);
  const isTie = (t: unknown) => isObject(t) && [t.id, t.name, t.round, t.bracket].every(isText) && isList(t.slots, isText) && t.slots.length === 2
    && isList(t.teams, isPlace) && t.teams.length === 2 && (t.legs === 1 || t.legs === 2) && maybe(t.winner, isTeam) && !!parts.add(t.id);
  if (!Array.isArray(stages) || !stages.every((s) => isObject(s) && isText(s.id) && isText(s.name) && (s.kind === 'groups'
    ? isObject(s.rules) && isList(s.rules.breaks, isText) && Array.isArray(s.groups) && s.groups.every(isGroup)
    : s.kind === 'ties' && maybe(s.draw, (d) => isList(d, isText)) && Array.isArray(s.ties) && s.ties.every(isTie)))) return false;
  if (!days.every((d) => stages.some((s) => s.id === d.stage))) return false;

  const isResult = (r: unknown) => isObject(r) && isScore(r.score) && isScore(r.half) && maybe(r.sixty, isScore) && maybe(r.shootout, isScore)
    && Array.isArray(r.sheet) && r.sheet.length === 2 && r.sheet.every((x) => typeof x === 'string');
  return Array.isArray(fixtures) && fixtures.every((f, i) => isObject(f) && f.id === i && isCount(f.day) && f.day < days.length && parts.has(f.of)
    && isPlace(f.home) && isPlace(f.away) && isDate(f.date) && maybe(f.slots, (s) => isList(s, isText) && s.length === 2) && maybe(f.venue, isText)
    && maybe(f.result, (r) => isResult(r) && f.home !== null && f.away !== null));
}
