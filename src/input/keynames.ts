/**
 * Name printed on a key, from its physical place (KeyboardEvent.code).
 *
 * Best source first: what the player really typed, then navigator.keyboard.getLayoutMap() (Chrome, Edge), then the usual keyboard of
 * the language of the browser (French: AZERTY, German: QWERTZ, others: QWERTY).
 */
export type Layout = 'azerty' | 'qwerty' | 'qwertz';

const QWERTY: Record<string, string> = {
  Semicolon: ';', Quote: '\'', Backslash: '\\', BracketLeft: '[', BracketRight: ']', Comma: ',', Period: '.', Slash: '/', Minus: '-', Equal: '=',
};
const AZERTY: Record<string, string> = {
  KeyQ: 'a', KeyW: 'z', KeyA: 'q', KeyZ: 'w', KeyM: ',', Semicolon: 'm', Quote: 'ù', Backslash: '*', BracketLeft: '^', BracketRight: '$',
  Comma: ';', Period: ':', Slash: '!', Minus: ')', Equal: '=',
};
const QWERTZ: Record<string, string> = {
  KeyY: 'z', KeyZ: 'y', Semicolon: 'ö', Quote: 'ä', Backslash: '#', BracketLeft: 'ü', BracketRight: '+', Comma: ',', Period: '.', Slash: '-', Minus: 'ß', Equal: '´',
};
const TABLE: Record<Layout, Record<string, string>> = { azerty: AZERTY, qwerty: QWERTY, qwertz: QWERTZ };

/** keys that do not print a character: French names of a French keyboard */
const NAMED: Record<string, string> = {
  Space: 'Espace', ShiftLeft: 'Maj', ShiftRight: 'Maj droite', Enter: 'Entrée', Escape: 'Échap', Backspace: 'Retour arrière', Tab: 'Tab',
  ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', PageUp: 'Page préc.', PageDown: 'Page suiv.',
  NumpadEnter: 'Num Entrée', NumpadAdd: 'Num +', NumpadSubtract: 'Num −', NumpadMultiply: 'Num *', NumpadDivide: 'Num /', NumpadDecimal: 'Num .',
};

/** usual keyboard of a language (BCP 47 tag) */
export function layoutOfLanguage(language: string): Layout {
  const l = language.toLowerCase();
  if (l === 'fr' || l === 'fr-fr' || l === 'fr-be' || l === 'nl-be') return 'azerty';
  if (l.startsWith('de') || l === 'fr-ch' || l.startsWith('cs') || l.startsWith('hu') || l.startsWith('sl') || l.startsWith('hr')) return 'qwertz';
  return 'qwerty';
}

const pretty = (c: string) => (c === 'ù' ? c : c.toLocaleUpperCase('fr-FR'));

export class KeyNames {
  private readonly known = new Map<string, string>();
  constructor(private layout: Layout = 'azerty') {}

  /** real characters of the keyboard given by the browser */
  learnMap(map: Iterable<[string, string]>): void {
    for (const [code, char] of map) this.known.set(code, char);
  }

  /** character typed by the player without Shift, Alt, Ctrl: the surest source */
  learn(code: string, char: string): void {
    if (char.length !== 1 || char === ' ' || !code || code.startsWith('Numpad')) return;
    this.known.set(code, char.toLowerCase());
    // three keys are enough to recognise the family of the keyboard, for the keys not typed yet
    if (code === 'KeyQ' || code === 'KeyA' || code === 'KeyW') {
      const c = char.toLowerCase();
      if ((code === 'KeyQ' && c === 'a') || (code === 'KeyA' && c === 'q') || (code === 'KeyW' && c === 'z')) this.layout = 'azerty';
      else if (this.layout === 'azerty') this.layout = 'qwerty';
    } else if (code === 'KeyY' && char.toLowerCase() === 'z') this.layout = 'qwertz';
  }

  name(code: string): string {
    const named = NAMED[code];
    if (named) return named;
    if (/^Numpad\d$/.test(code)) return `Num ${code.slice(6)}`;
    const char = this.known.get(code) ?? TABLE[this.layout][code] ?? (/^Key[A-Z]$/.test(code) ? code.slice(3) : /^Digit\d$/.test(code) ? code.slice(5) : code);
    return pretty(char);
  }
}
