/** Changes of a composition, without side effect: the editor of the menus and the pause menu of a match share them. */
import { POSITIONS } from '../../shared/court';
import type { Pos, TeamSetup } from '../../shared/types';

/** position of a starter, null for a player of the bench */
export const placeOf = (s: TeamSetup, pid: string): Pos | null => POSITIONS.find((pos) => s.lineup[pos] === pid) ?? null;

export const benchOf = (s: TeamSetup) => s.squad.filter((p) => !placeOf(s, p.pid));

/** two players change places: two starters, or a starter and a player of the bench. Same object when nothing changes */
export function swapPlayers(s: TeamSetup, a: string, b: string): TeamSetup {
  const pa = placeOf(s, a), pb = placeOf(s, b);
  if (a === b || (!pa && !pb)) return s;
  const lineup = { ...s.lineup };
  if (pa) lineup[pa] = b;
  if (pb) lineup[pb] = a;
  return { ...s, lineup };
}

/** a player of the roster who is not on the match sheet takes the place of somebody */
export function callUp(s: TeamSetup, out: string, player: TeamSetup['squad'][number]): TeamSetup {
  if (s.squad.some((p) => p.pid === player.pid)) return swapPlayers(s, out, player.pid);
  const place = placeOf(s, out);
  return {
    ...s,
    squad: s.squad.map((p) => (p.pid === out ? player : p)),
    lineup: place ? { ...s.lineup, [place]: player.pid } : s.lineup,
    captain: s.captain === out ? undefined : s.captain,
    sevenShooter: s.sevenShooter === out ? undefined : s.sevenShooter,
  };
}

/** goalkeepers and court players cannot replace each other */
export const canSwap = (s: TeamSetup, a: string, b: string) => {
  const keeper = (pid: string) => s.squad.find((p) => p.pid === pid)?.data.pos === 'GK';
  return a !== b && keeper(a) === keeper(b) && !!(placeOf(s, a) || placeOf(s, b));
};
