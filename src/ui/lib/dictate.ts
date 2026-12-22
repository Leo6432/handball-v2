/** Words of handball to dictate a code on the phone: only the letters used by the codes (src/net/codes.ts). */
const WORDS: Record<string, string> = {
  C: 'Contre', D: 'Demi-centre', F: 'Feinte', G: 'Gardien', H: 'Handball', J: 'Jet franc', K: 'Kempa', M: 'Mi-temps', N: 'Neutraliser', P: 'Pivot', Q: 'Quart de finale',
  R: 'Roucoulette', T: 'Tir', V: 'Victoire', W: 'Week-end', X: 'Xylophone', Y: 'Yo-yo', 3: 'trois', 4: 'quatre', 6: 'six', 7: 'sept', 9: 'neuf',
};
export const dictated = (letter: string): string => WORDS[letter] ?? '';
/** « K comme Kempa, 7, P comme Pivot » for a screen reader */
export const spelled = (code: string): string => [...code].map((c) => (/\d/.test(c) ? c : `${c} comme ${dictated(c)}`)).join(', ');
