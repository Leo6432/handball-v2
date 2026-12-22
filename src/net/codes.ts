/** Codes of the rooms, names of the people, secret keys of the seats. */

/** no vowel (a code never spells a word), and nothing that looks like something else: 0 O, 1 I L, 2 Z, 5 S, 8 B, U V */
export const CODE_LETTERS = 'CDFGHJKMNPQRTVWXY34679';
export const CODE_LENGTH = 5;
export const NAME_LENGTH = 16;

const randomInt = (n: number): number => {
  // the rest of the division would favour the first letters: these draws are thrown away
  const limit = Math.floor(0x100000000 / n) * n, box = new Uint32Array(1);
  do crypto.getRandomValues(box); while (box[0] >= limit);
  return box[0] % n;
};

export function newCode(): string {
  let code = '';
  while (code.length < CODE_LENGTH) code += CODE_LETTERS[randomInt(CODE_LETTERS.length)];
  return code;
}

/** what somebody typed or pasted: "k7 pxd" gives "K7PXD"; null when it cannot be a code */
export function cleanCode(text: unknown): string | null {
  if (typeof text !== 'string' || text.length > 40) return null;
  const code = text.toUpperCase().replace(/[\s\-_.·]/g, '');
  return code.length === CODE_LENGTH && [...code].every((c) => CODE_LETTERS.includes(c)) ? code : null;
}

/** 128 bits that only the host and one guest know: gives his seat back after a lost connection */
export function newToken(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
}
export const isToken = (t: unknown): t is string => typeof t === 'string' && /^[0-9a-f]{32}$/.test(t);

/**
 * Names come from other people and are written in many places (menus, picture, speech): only letters, digits, spaces and
 * a few signs stay, so that no name can be a tag, an attribute or an invisible trick, wherever it is inserted.
 */
export function cleanName(text: unknown, fallback = 'Joueur'): string {
  if (typeof text !== 'string') return fallback;
  const name = [...text.slice(0, 200).normalize('NFC').replace(/['`´‘]/g, '’').replace(/[^\p{L}\p{M}\p{N} .\-_’!?]/gu, ' ').replace(/\s+/g, ' ').trim()]
    .slice(0, NAME_LENGTH).join('').replace(/\p{M}{3,}/gu, '').trim();
  return /[\p{L}\p{N}]/u.test(name) ? name : fallback;
}

/** two people with the same name in a room: the second one gets a number */
export function uniqueName(name: string, taken: readonly string[]): string {
  const same = (a: string) => taken.some((b) => b.toLocaleLowerCase('fr') === a.toLocaleLowerCase('fr'));
  if (!same(name)) return name;
  for (let n = 2; ; n++) {
    const other = `${[...name].slice(0, NAME_LENGTH - 2).join('').trim()} ${n}`;
    if (!same(other)) return other;
  }
}
