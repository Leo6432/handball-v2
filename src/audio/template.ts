/**
 * The small language of the sentences (phrases.ts).
 *
 *   {e}          noun of the context (team, player, position...) or a ready text ({score}, {minute})
 *   {de e}       with a preposition: de Paris, d'Aix, du Barça, des Bleus; also {à e}, {que j}, {pour e}...
 *   {#n but}     number and noun: "un but", "trois buts", "24 buts"
 *   {n:e} {n:re} ordinal: "troisième", "première"
 *   [prend|prennent]   singular or plural, according to the last team named
 *   revenu~      agreement of the participle or adjective with the last team named: revenu, revenue, revenus
 *   <a|b|c>      one of the variants, chosen at random
 *
 * A pattern may start with conditions: `corner n>=3 !vide :: text`. The same choices (variants, name of a team) are used for the
 * caption and for the voice; only numbers, scores and foreign names are written differently for the voice.
 */
import type { Rng } from '../shared/rng';
import { count, group, inLetters, ordinal } from './french';
import type { Noun } from './french';

/** text for the captions and, when it differs, for the voice */
export interface Text { text: string; say?: string; }
/** several ways to name the same thing: one is chosen for the whole sentence */
export interface Choice { any: Noun[]; }
export type Value = Noun | Choice | Text | number | boolean | undefined;
export type Context = Record<string, Value>;

interface Condition { key: string; not: boolean; op?: '>=' | '<=' | '='; value: number; }
export interface Pattern { id: number; text: string; when: Condition[]; }

let nextId = 0;

/** one line of phrases.ts */
export function readPattern(line: string): Pattern {
  const cut = line.indexOf(' :: ');
  const when: Condition[] = cut < 0 ? [] : line.slice(0, cut).trim().split(/\s+/).map((c) => {
    const m = /^(!?)([\p{L}\d]+)(?:(>=|<=|=)(-?\d+))?$/u.exec(c);
    if (!m) throw new Error(`condition "${c}" in: ${line}`);
    return { not: m[1] === '!', key: m[2], op: m[3] as Condition['op'], value: Number(m[4] ?? 0) };
  });
  return { id: nextId++, text: (cut < 0 ? line : line.slice(cut + 4)).trim(), when };
}

export function matches(p: Pattern, c: Context): boolean {
  for (const w of p.when) {
    const v = c[w.key];
    let ok: boolean;
    if (w.op) {
      if (typeof v !== 'number') return false;
      ok = w.op === '>=' ? v >= w.value : w.op === '<=' ? v <= w.value : v === w.value;
    } else ok = v !== undefined && v !== false && v !== 0;
    if (ok === w.not) return false;
  }
  return true;
}

/** names of the context used by a pattern: it can only be chosen when all of them exist */
export function needs(text: string): string[] {
  const out = new Set<string>();
  for (const m of text.matchAll(/\{([^}]+)\}/g)) out.add(keyOf(m[1]));
  return [...out];
}

function keyOf(token: string): string {
  if (token.startsWith('#')) return token.slice(1).split(' ')[0];
  const words = token.split(' ');
  return words[words.length - 1].split(':')[0];
}

const isNoun = (v: Value): v is Noun => typeof v === 'object' && v !== null && 'name' in v;
const isChoice = (v: Value): v is Choice => typeof v === 'object' && v !== null && 'any' in v;

export interface Rendered { text: string; say: string; }

/** fills a pattern; throws when a name is missing (tests render every pattern) */
export function render(text: string, c: Context, rng: Rng): Rendered {
  // variants first, so that both versions of the sentence make the same choices; the innermost ones are opened first
  let chosen = text;
  while (/<[^<>]*>/.test(chosen)) chosen = chosen.replace(/<([^<>]*)>/g, (_, list: string) => rng.pick(list.split('|')));
  const picked = new Map<string, Noun>();
  const one = (spoken: boolean): string => {
    let last: Noun | null = null; // last team named: agreement of what follows
    return chosen.replace(/\{([^}]+)\}|\[([^\]|]*)\|([^\]]*)\]|~/g, (whole, token: string | undefined, singular: string, many: string) => {
      if (whole === '~') return `${last?.feminine ? 'e' : ''}${last?.plural ? 's' : ''}`;
      if (token === undefined) return last?.plural ? many : singular;
      const key = keyOf(token);
      const v = c[key];
      if (v === undefined || typeof v === 'boolean') throw new Error(`"${key}" is missing for: ${text}`);
      if (token.startsWith('#')) {
        if (typeof v !== 'number') throw new Error(`"${key}" is not a number: ${text}`);
        return count(v, token.slice(token.indexOf(' ') + 1), spoken);
      }
      if (typeof v === 'number') {
        const style = token.split(':')[1];
        if (style) return ordinal(v, style === 're');
        return spoken || v <= 16 ? inLetters(v) : String(v);
      }
      const space = token.lastIndexOf(' ');
      const prep = space < 0 ? '' : token.slice(0, space);
      if (isNoun(v) || isChoice(v)) {
        let n: Noun;
        if (isNoun(v)) n = v;
        else {
          n = picked.get(key) ?? rng.pick(v.any);
          picked.set(key, n);
        }
        if (!n.person) last = n;
        return group(prep, n, spoken);
      }
      return `${prep}${prep ? ' ' : ''}${spoken ? v.say ?? v.text : v.text}`;
    });
  };
  return { text: one(false), say: one(true) };
}
