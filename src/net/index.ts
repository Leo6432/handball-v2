/**
 * Online play: creates or joins a room, which then gives the sessions of the matches (see Lobby in src/shared/contracts.ts).
 *
 *   createNet(db) -> host() / join() -> lobby -> onStart(session)
 *
 * Inside: transport/ (three ways to carry packets), protocol.ts and stats.ts (what travels during a match), messages.ts (the rest),
 * lobby-host.ts and lobby-guest.ts (the room), host.ts and client.ts (the sessions).
 */
import type { Lobby, NetService, OnlineSetup, TransportKind } from '../shared/contracts';
import type { Controller, Database } from '../shared/types';
import { cleanCode, cleanName, newCode } from './codes';
import { browserEnv } from './env';
import type { Env } from './env';
import { NetError, asNetError } from './errors';
import type { LobbyContext, MakeMatch } from './lobby';
import { GuestLobby } from './lobby-guest';
import { HostLobby } from './lobby-host';
import { localOpener } from './transport/local';
import { peerOpener, peerSupported } from './transport/peer';
import type { PeerSettings } from './transport/peer';
import { artifactPage, claudeRooms, enterClaudeRoom, roomOpener } from './transport/room';
import { CodeTaken } from './transport/types';
import type { Transport, TransportOpener } from './transport/types';

export { NetError } from './errors';
export { CODE_LENGTH, CODE_LETTERS, NAME_LENGTH, cleanCode, cleanName } from './codes';

/** everything is optional: other parts for the tests and for the development page */
export interface NetOptions {
  env?: Env;
  peer?: PeerSettings;
  /** engine of the host; src/sim/match.ts when absent, loaded as soon as a room is opened */
  engine?: () => Promise<MakeMatch>;
  openers?: Partial<Record<TransportKind, TransportOpener>>;
}

/** time given to the page to tell whether it has a room, ms: it can stay silent for a minute */
const ROOM_ANSWER = 3500;

const realEngine = async (): Promise<MakeMatch> => {
  const { Match } = await import('../sim/match');
  return (config) => new Match(config);
};

/** fingers on a phone get the full help for aiming and passing */
const deviceAssist = (): Controller['assist'] => (typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches ? 2 : 1);

function tabsCanTalk(): boolean {
  try {
    new BroadcastChannel('sept-metres-test').close();
    return true;
  } catch {
    return false;
  }
}

export function createNet(db: Database, options: NetOptions = {}): NetService {
  const env = options.env ?? browserEnv();
  const openers: Partial<Record<TransportKind, TransportOpener>> = { ...options.openers };
  let looking: Promise<void> | null = null;

  /** the room of the artifact page is asked once; when it answers late, the next call finds it */
  const lookForRoom = (): Promise<void> => {
    looking ??= claudeRooms().then((rooms) => { if (rooms) openers.room = roomOpener(env, enterClaudeRoom(rooms, env)); });
    return Promise.race([looking, new Promise<void>((resolve) => { setTimeout(resolve, ROOM_ANSWER); })]);
  };

  const available = async (): Promise<TransportKind[]> => {
    if (!options.openers) {
      if (artifactPage()) await lookForRoom();
      else if (peerSupported()) openers.peer ??= peerOpener(env, options.peer);
      if (!openers.local && tabsCanTalk()) openers.local = localOpener(env);
    }
    return (['room', 'peer', 'local'] as const).filter((k) => openers[k]);
  };

  const context = (transport: Transport, code: string, name: string): LobbyContext => ({ db, env, transport, code, name: cleanName(name), assist: deviceAssist() });

  return {
    available,

    async host(name: string, setup: OnlineSetup, kind?: TransportKind): Promise<Lobby> {
      const kinds = await available(), opener = openers[kind ?? kinds[0]];
      if (!opener) throw new NetError('unsupported');
      const engine = (options.engine ?? realEngine)();
      engine.catch(() => undefined);
      for (let tries = 0; ; tries++) {
        const code = newCode();
        try {
          return new HostLobby(context(await opener.host(code), code, name), setup, engine);
        } catch (e) {
          if (!(e instanceof CodeTaken) || tries >= 4) throw asNetError(e, 'broker');
        }
      }
    },

    async join(text: string, name: string, kind?: TransportKind): Promise<Lobby> {
      const code = cleanCode(text);
      if (!code) throw new NetError('badCode');
      const kinds = await available();
      let first: NetError | null = null;
      // without any wish, every way is tried: the one of this page, then the other tabs of the same browser
      for (const k of kind ? [kind] : kinds) {
        const opener = openers[k];
        if (!opener) continue;
        try {
          const lobby = new GuestLobby(context(await opener.join(code), code, name));
          await lobby.entered;
          return lobby;
        } catch (e) {
          const error = asNetError(e, 'broker');
          first ??= error;
          // the room exists: nothing else to look for
          if (!['unknownCode', 'broker', 'offline', 'unsupported', 'notAllowed', 'roomClosed'].includes(error.code)) break;
        }
      }
      throw first ?? new NetError('unsupported');
    },
  };
}
