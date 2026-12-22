/** French grammar needed by the commentary: articles, contractions, elisions, agreement, numbers in letters, typography. */

/** a group of words that can follow a preposition: a team, a player, a position */
export interface Noun {
  article: '' | 'le' | 'la' | "l'" | 'les';
  name: string;
  /** spelling for the voice when it differs from the one of the captions */
  say?: string;
  plural?: boolean;
  feminine?: boolean;
  /** first name or family name: 'h' is mute only in French first names */
  person?: boolean;
}

/** French first names whose 'h' is mute; everywhere else (Hansen, Hambourg, Handball) nothing is elided */
const MUTE_H = /^(hugo|henri|herve|hubert|hector|hippolyte|honore|hadrien|hilaire|horace)\b/;

const plain = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[øØ]/g, 'o').replace(/[æÆåÅ]/g, 'a').replace(/[œŒ]/g, 'o').toLowerCase();

/** de + Aix = d'Aix, que + Abalo = qu'Abalo, but de Hansen, de Yanis */
export function elides(word: string): boolean {
  const w = plain(word);
  if (/^[aeiou]/.test(w)) return true;
  if (/^y[^aeiou]/.test(w)) return true;
  return MUTE_H.test(w);
}

/** noun with its preposition: 'de' + le Barça = du Barça, 'à' + les Bleus = aux Bleus, 'de' + Aix = d'Aix */
export function group(prep: string, n: Noun, spoken = false): string {
  const name = spoken ? n.say ?? n.name : n.name;
  const full = n.article === '' ? name : n.article === "l'" ? `l'${name}` : `${n.article} ${name}`;
  switch (prep) {
    case '': return full;
    case 'de':
      if (n.article === 'le') return `du ${name}`;
      if (n.article === 'les') return `des ${name}`;
      return n.article === '' && elides(n.name) ? `d'${name}` : `de ${full}`;
    case 'à':
      if (n.article === 'le') return `au ${name}`;
      if (n.article === 'les') return `aux ${name}`;
      return `à ${full}`;
    case 'que': return n.article === '' && elides(n.name) ? `qu'${name}` : `que ${full}`;
    default: return `${prep} ${full}`;
  }
}

/* ---------------- numbers ---------------- */

const UNITS = ['zéro', 'un', 'deux', 'trois', 'quatre', 'cinq', 'six', 'sept', 'huit', 'neuf', 'dix', 'onze', 'douze', 'treize', 'quatorze', 'quinze', 'seize', 'dix-sept', 'dix-huit', 'dix-neuf'];
const TENS = ['', '', 'vingt', 'trente', 'quarante', 'cinquante', 'soixante', 'soixante', 'quatre-vingt', 'quatre-vingt'];

/** whole number in letters, 0 to 999 */
export function inLetters(n: number, feminine = false): string {
  n = Math.max(0, Math.min(999, Math.round(n)));
  if (n >= 100) {
    const h = Math.floor(n / 100), r = n % 100;
    const head = h === 1 ? 'cent' : `${UNITS[h]} cent${r ? '' : 's'}`;
    return r ? `${head} ${inLetters(r, feminine)}` : head;
  }
  if (n < 20) return n === 1 && feminine ? 'une' : UNITS[n];
  const t = Math.floor(n / 10);
  let u = n % 10;
  if (t === 7 || t === 9) u += 10;
  if (u === 0) return t === 8 ? 'quatre-vingts' : TENS[t];
  const unit = u === 1 && feminine ? 'une' : UNITS[u];
  if ((u === 1 || u === 11) && t < 8) return `${TENS[t]} et ${unit}`;
  return `${TENS[t]}-${unit}`;
}

/** premier, deuxième, vingt et unième */
export function ordinal(n: number, feminine = false): string {
  if (n === 1) return feminine ? 'première' : 'premier';
  const w = inLetters(n);
  if (w.endsWith('cinq')) return `${w}uième`;
  if (w.endsWith('neuf')) return `${w.slice(0, -1)}vième`;
  return `${w.replace(/s$/, (s) => (w.endsWith('vingts') || w.endsWith('cents') ? '' : s)).replace(/e$/, '')}ième`;
}

/** nouns of the commentary that are feminine: 'une parade', 'une minute' */
const FEMININE = new Set(['parade', 'minute', 'seconde', 'passe', 'exclusion', 'longueur', 'tentative', 'interception', 'perte', 'unité', 'possession', 'fois', 'balle', 'égalité']);

/** "un but", "trois parades", "24 buts": small numbers in letters, as in a newspaper; always in letters for the voice */
export function count(n: number, noun: string, spoken = false): string {
  const first = noun.split(' ')[0];
  const number = spoken || n <= 16 ? inLetters(n, FEMININE.has(first)) : String(n);
  if (n < 2) return `${number} ${noun}`;
  // "perte de balle" -> "pertes de balle", "arrêt décisif" -> "arrêts décisifs"
  const [head, ...rest] = noun.split(' ');
  const many = (w: string) => (/[sxz]$/.test(w) ? w : `${w}s`);
  return [number, many(head), ...rest.map((w, i) => (i === 0 && !/^(de|d'|à|en|sur)/.test(w) ? many(w) : w))].join(' ');
}

/* ---------------- adjectives of a town ---------------- */

/** parisien -> parisienne, nantais -> nantaise, turc -> turque */
export function feminineOf(adjective: string): string {
  if (/e$/.test(adjective)) return adjective;
  if (/(ien|éen|on)$/.test(adjective)) return `${adjective}ne`;
  if (adjective === 'grec') return 'grecque';
  if (/c$/.test(adjective)) return `${adjective.slice(0, -1)}que`;
  return `${adjective}e`;
}

/** Parisiens -> parisien, Nantais -> nantais */
export function adjectiveOf(people: string): string {
  const w = people.charAt(0).toLowerCase() + people.slice(1);
  return /(ais|ois)$/.test(w) ? w : w.replace(/(eau)x$/, '$1').replace(/s$/, '');
}

/* ---------------- typography ---------------- */

const NBSP = '\u00a0';

/** capital letters at the start of the sentences, typographic apostrophes, non-breaking spaces before : ; ! ? and inside « » */
export function polish(text: string): string {
  return capitals(text)
    .replace(/'/g, '’')
    .replace(/\.\.\./g, '…')
    .replace(/ ?([:;!?])/g, (_, c: string) => `${NBSP}${c}`)
    .replace(/([!?])\u00a0(?=[!?])/g, '$1')
    .replace(/« ?/g, `«${NBSP}`).replace(/ ?»/g, `${NBSP}»`)
    .replace(/(\d) (km\/h|%|m\b|mètres|buts|minutes|secondes|partout)/g, `$1${NBSP}$2`)
    .trim();
}

export function capitals(text: string): string {
  const s = text.replace(/\s+/g, ' ').trim();
  return s.replace(/(^|[.!?…] )(«\s?)?([a-zàâäçéèêëîïôöùûüœæ])/g, (_, a: string, q: string | undefined, c: string) => `${a}${q ?? ''}${c.toUpperCase()}`);
}
