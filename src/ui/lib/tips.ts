/** Short advice shown while a match is loading: rules of handball and controls of the device in use. */
import type { DeviceId, InputManager } from '../../shared/contracts';
import { NB } from './format';

const RULES = [
  'Un joueur peut faire trois pas avec le ballon et le garder trois secondes.',
  `On peut sauter au-dessus de la zone des 6${NB}m, à condition de lâcher le ballon avant de retomber.`,
  'Seul le gardien peut défendre à l’intérieur de sa zone.',
  `Bras levé de l’arbitre${NB}: jeu passif. Il reste quatre passes au plus pour tirer.`,
  `Deux minutes d’exclusion${NB}: l’équipe joue à un de moins. À la troisième, c’est le carton rouge.`,
  `Le jet de 7${NB}m répare une occasion franche de but, empêchée par une faute.`,
  'Un septième joueur de champ peut remplacer le gardien en attaque. Le but reste vide en cas de perte de balle.',
  'Chaque équipe a trois temps morts par match, deux au plus par mi-temps.',
  `Le kempa${NB}: une passe au-dessus de la zone, reprise en l’air et tirée avant de retomber.`,
  `Une équipe a seize joueurs sur la feuille de match et les remplace aussi souvent qu’elle veut.`,
];

/** sentences for this device; `label` gives the name of the key or of the button */
const controls = (l: (a: Parameters<InputManager['label']>[1]) => string): string[] => [
  `${l('shoot')}${NB}: gardez appuyé pour armer le tir, relâchez pour lâcher le ballon.`,
  'Pendant le tir, la direction choisit le coin du but.',
  `${l('feint')} avec une direction${NB}: la feinte qui efface un défenseur.`,
  `${l('special')} avec ${l('shoot')}${NB}: lob ou roucoulette, quand le gardien avance.`,
  `En défense, ${l('pass')} change de joueur et ${l('shoot')} neutralise le porteur du ballon.`,
  `En défense, ${l('feint')} lève les bras pour contrer un tir de loin.`,
  `${l('tactic')}${NB}: un autre enclenchement en attaque, un autre système en défense.`,
];

/** rules and controls in turn, the order changes with the seed */
export function tipsFor(input: InputManager, device: DeviceId | undefined, seed: number): string[] {
  const own = device ? controls((a) => input.label(device, a)) : [];
  const turn = (list: string[], by: number) => list.map((_, i) => list[(i + by) % list.length]);
  const a = turn(RULES, seed % RULES.length), b = own.length ? turn(own, seed % own.length) : [];
  const out: string[] = [];
  for (let i = 0; i < Math.max(a.length, b.length); i++) { if (b[i]) out.push(b[i]); if (a[i]) out.push(a[i]); }
  return out;
}
