/** Stand-in for the online play: a friend answers by himself. `?net=empty` no transport, `?net=fail` every connection fails, `?net=real` the real module. */
import type { Lobby, LobbyState, NetService, OnlineSetup } from '../src/shared/contracts';
import { NetError } from '../src/net/errors';

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function room(host: boolean, name: string, setup: OnlineSetup): Lobby {
  const state: LobbyState = {
    code: 'K7PXD', you: 'a', phase: 'lobby', setup, kind: 'peer',
    members: host ? [{ id: 'a', name: name || 'Joueur', side: 0, ready: false, host: true, ping: 0 }]
      : [{ id: 'h', name: 'Camille', side: 0, ready: false, host: true, ping: 0 }, { id: 'a', name: name || 'Joueur', side: 1, ready: false, host: false, ping: 41 }],
  };
  const listeners = new Set<(s: LobbyState) => void>();
  const change = () => { for (const cb of [...listeners]) cb(state); };
  const me = () => state.members.find((m) => m.id === 'a')!;
  if (host) {
    void wait(500).then(() => { state.members.push({ id: 'b', name: 'Marie-Christine', side: 1, ready: false, host: false, ping: 38 }); change(); })
      .then(() => wait(400)).then(() => { state.members.push({ id: 'c', name: 'Noé', side: null, ready: false, host: false, ping: 112, away: true }); state.members.find((m) => m.id === 'b')!.ready = true; change(); });
  }
  return {
    state,
    onChange(cb) { listeners.add(cb); return () => listeners.delete(cb); },
    setSide(side) { me().side = side; me().ready = false; change(); },
    setReady(ready) { me().ready = ready; change(); },
    setSetup(patch) { state.setup = { ...state.setup, ...patch }; change(); },
    start() { state.countdown = 3; change(); const t = setInterval(() => { state.countdown!--; if (state.countdown! < 0) { delete state.countdown; clearInterval(t); } change(); }, 1000); },
    onStart: () => () => undefined,
    kick(id) { state.members = state.members.filter((m) => m.id !== id); change(); },
    leave() { state.phase = 'closed'; },
  };
}

export function fakeNet(mode: string | null, setup: OnlineSetup): NetService {
  return {
    available: async () => { await wait(120); return mode === 'empty' ? [] : ['peer', 'local']; },
    async host(name, s) { await wait(400); if (mode === 'fail') throw new NetError('broker'); return room(true, name, s); },
    async join(_code, name) { await wait(400); if (mode === 'fail') throw new NetError('unknownCode'); return room(false, name, setup); },
  };
}
