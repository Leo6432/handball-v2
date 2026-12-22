/** Everything that can go wrong online, with the sentence shown to the player (`message` is ready to display). */

const N = '\u00a0'; // non-breaking space, before : ; ! ? and inside « »

export const TEXTS = {
  badCode: `Ce code n’est pas valable${N}: il compte 5 lettres ou chiffres, par exemple K7PXD.`,
  unknownCode: `Aucune partie ne porte ce code. Vérifiez-le avec la personne qui vous invite${N}: il change à chaque partie.`,
  noAnswer: `La partie ne répond pas. L’hôte doit garder sa page ouverte${N}; réessayez dans un instant.`,
  blocked: `Ce réseau bloque la liaison directe entre les joueurs. Essayez un autre wifi ou le partage de connexion d’un téléphone.`,
  broker: `Le service de mise en relation est injoignable. Vérifiez votre connexion à Internet, puis réessayez.`,
  offline: `Cet appareil n’est pas connecté à Internet.`,
  unsupported: `Ce navigateur ne permet pas de jouer en ligne ici.`,
  full: `Cette partie est complète${N}: quatre joueurs au maximum.`,
  version: `Vos versions du jeu sont différentes. Rechargez la page sur tous les appareils, puis recommencez.`,
  refused: `L’hôte n’a pas accepté la connexion.`,
  removed: `L’hôte a mis fin à votre participation.`,
  replaced: `Votre place est maintenant utilisée dans un autre onglet.`,
  hostLeft: `L’hôte a quitté la partie.`,
  lost: `La connexion est perdue.`,
  roomClosed: `Le salon en ligne ne répond plus. Rechargez la page, puis recommencez.`,
  notAllowed: `Le jeu en ligne n’est pas ouvert à votre compte sur cette page.`,
  engine: `Le match n’a pas pu être préparé. Rechargez la page, puis recommencez.`,
} as const;

export type NetErrorCode = keyof typeof TEXTS;

export class NetError extends Error {
  override readonly name = 'NetError';
  constructor(readonly code: NetErrorCode) { super(TEXTS[code]); }
}

export const asNetError = (e: unknown, fallback: NetErrorCode): NetError => (e instanceof NetError ? e : new NetError(fallback));

/** sentences shown during the lobby and the match */
export const SAY = {
  waitingFor: (names: string[]) => `En attente de ${list(names)}…`,
  retrying: 'Connexion perdue. Nouvel essai en cours…',
  hostSilent: 'L’hôte ne répond plus. On attend son retour…',
  hostGone: `L’hôte a quitté la partie${N}: voici le score et les statistiques à cet instant.`,
  connectionGone: `La connexion avec l’hôte est perdue${N}: voici le score et les statistiques à cet instant.`,
  playerGone: (name: string) => `${name} n’est plus là${N}: l’ordinateur joue à sa place.`,
  playerBack: (name: string) => `${name} est de retour.`,
  notReady: 'Tout le monde n’est pas encore prêt.',
  alone: `Il faut au moins deux joueurs${N}: donnez le code à un ami.`,
  nobodyPlays: 'Choisissez au moins un joueur pour une des deux équipes.',
  matchStopped: `L’hôte a arrêté le match${N}: voici le score et les statistiques à cet instant.`,
} as const;

function list(names: string[]): string {
  return names.length < 2 ? names[0] ?? '' : `${names.slice(0, -1).join(', ')} et ${names[names.length - 1]}`;
}
