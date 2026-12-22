/**
 * The online room of this page. It lives outside the screens: choosing a team, looking at a line-up or playing the match
 * does not close it.
 */
import { signal } from '@preact/signals';
import type { AppServices, Lobby, LobbyState, OnlineSetup, OnlineTeam, TransportKind } from '../shared/contracts';
import type { Database, Side } from '../shared/types';
import { chooseKits } from '../modes/kits';
import { teamOf, type TeamChoice } from '../modes/lineup';
import { NetError, TEXTS } from '../net/errors';
import { activeDevice, toast } from './kit';

/** the room, null when nobody is connected */
export const lobby = signal<Lobby | null>(null);
export const lobbyState = signal<LobbyState | null>(null);
/** what is being done, to show it on the button that was pressed */
export const connecting = signal<'host' | 'join' | null>(null);
/** last problem, shown until the next attempt */
export const problem = signal<string | null>(null);

/** transports of this page; undefined while they are looked for */
export const transports = signal<TransportKind[] | undefined>(undefined);
export async function lookForTransports(services: AppServices) {
  if (transports.peek()?.length) return;
  transports.value = undefined;
  try { transports.value = await services.net.available(); } catch { transports.value = []; }
}

/** a team as the other devices need it: its line-up is the one saved on this device */
const onlineTeam = (choice: TeamChoice, kit: OnlineTeam['kit']): OnlineTeam => ({
  id: choice.id, kit, ...(choice.lineup ? { lineup: { ...choice.lineup } as OnlineTeam['lineup'] } : {}), ...(choice.squad ? { squad: [...choice.squad] } : {}), ...(choice.tactics ? { tactics: { ...choice.tactics } } : {}),
});

/** both teams with shirts that cannot be confused */
export function onlineTeams(db: Database, home: TeamChoice, away: TeamChoice): OnlineSetup['teams'] {
  const { names } = chooseKits(teamOf(db, home.id), teamOf(db, away.id));
  return [onlineTeam(home, names[0] ?? 'home'), onlineTeam(away, names[1] ?? 'away')];
}

/**
 * Both teams after a change on one side. The other team keeps the line-up that its player sent; the host may change its
 * shirt when the two are too close, a guest only decides for himself.
 */
export function withTeam(db: Database, teams: OnlineSetup['teams'], side: Side, choice: TeamChoice, host: boolean): OnlineSetup['teams'] {
  const other = teams[1 - side];
  const [home, away] = side === 0 ? [choice.id, other.id] : [other.id, choice.id];
  const { names } = chooseKits(teamOf(db, home), teamOf(db, away));
  const usual = side ? 'away' : 'home';
  const mine = onlineTeam(choice, names[side] ?? usual);
  const theirs: OnlineTeam = host ? { ...other, kit: names[1 - side] ?? other.kit } : other;
  return side === 0 ? [mine, theirs] : [theirs, mine];
}

let stopListening: (() => void)[] = [];

function enter(next: Lobby, services: AppServices) {
  lobby.value = next;
  lobbyState.value = { ...next.state };
  stopListening = [
    next.onChange((s) => {
      // the object of the network module may be the same one, updated in place
      lobbyState.value = { ...s, members: s.members.map((m) => ({ ...m })) };
      if (s.phase === 'closed') {
        problem.value = s.error ?? TEXTS.lost;
        forget();
      }
    }),
    next.onStart((session) => {
      void services.play({ config: session.config, devices: [activeDevice()], session }).finally(() => { if (lobby.peek() === next) lobbyState.value = { ...next.state }; });
    }),
  ];
}

function forget() {
  for (const stop of stopListening) stop();
  stopListening = [];
  lobby.value = null;
  lobbyState.value = null;
}

const sentence = (e: unknown) => (e instanceof NetError || (e instanceof Error && e.name === 'NetError') ? e.message : 'La connexion a échoué. Vérifiez votre accès à Internet, puis réessayez.');

async function connect(kind: 'host' | 'join', services: AppServices, open: () => Promise<Lobby>) {
  if (connecting.peek() || lobby.peek()) return false;
  connecting.value = kind;
  problem.value = null;
  try {
    enter(await open(), services);
    return true;
  } catch (e) {
    problem.value = sentence(e);
    services.audio.ui('error');
    return false;
  } finally { connecting.value = null; }
}

export const hostRoom = (services: AppServices, name: string, setup: OnlineSetup) => connect('host', services, () => services.net.host(name, setup));
export const joinRoom = (services: AppServices, code: string, name: string) => connect('join', services, () => services.net.join(code, name));

export function leaveRoom() {
  const l = lobby.peek();
  forget();
  problem.value = null;
  l?.leave();
}

/** the code in the clipboard; when the page may not, a message says so */
export async function copyCode(code: string) {
  try {
    await navigator.clipboard.writeText(code);
    toast('Code copié.', 'good');
  } catch { toast('La copie est bloquée ici : dictez le code ou recopiez-le.', 'bad'); }
}

/** address that opens the game on the right screen, when the page has an address of its own */
export function inviteLink(code: string): string | null {
  if (window.top !== window || !/^https?:$/.test(location.protocol)) return null;
  return `${location.origin}${location.pathname}?partie=${code}`;
}

/** short text for a message: with the link when there is one */
export async function shareCode(code: string) {
  const url = inviteLink(code);
  try { await navigator.share({ title: 'Sept mètres', text: `Rejoins ma partie de handball. Code : ${code}`, ...(url ? { url } : {}) }); } catch { /* closed without sending */ }
}

/** side with fewer people, for somebody who arrives */
export const freeSide = (s: LobbyState): Side => (s.members.filter((m) => m.side === 0).length > s.members.filter((m) => m.side === 1).length ? 1 : 0);
