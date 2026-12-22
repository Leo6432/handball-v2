/** Lists of players: everybody of a competition, search, filters, best seven. Pure functions. */
import { POSITIONS } from '../../shared/court';
import type { Database, PlayerData, Pos, TeamData } from '../../shared/types';
import { fold } from './format';

export interface Listed { pid: string; data: PlayerData; team: TeamData; num: number; }

/** players of a competition with the team they play it for; without competition everybody once, with his club first */
export function listPlayers(db: Database, leagueId: string | null): Listed[] {
  const wanted = leagueId ? new Set(db.leagues.find((l) => l.id === leagueId)?.teams) : null;
  const teams = db.teams.filter((t) => !wanted || wanted.has(t.id)).sort((a, b) => Number(b.kind === 'club') - Number(a.kind === 'club'));
  const seen = new Set<string>();
  const out: Listed[] = [];
  for (const team of teams) {
    for (const r of team.roster) {
      const data = db.players[r.p];
      if (!data || seen.has(r.p)) continue;
      seen.add(r.p);
      out.push({ pid: r.p, data, team, num: r.num });
    }
  }
  return out;
}

export const plays = (p: PlayerData, pos: Pos) => p.pos === pos || !!p.pos2?.includes(pos);

/** what a list can be sorted by: the general rating, one of the six values of the card, the age */
export type SortKey = 'ovr' | 0 | 1 | 2 | 3 | 4 | 5 | 'young';
export const valueOf = (p: PlayerData, key: SortKey): number => (key === 'ovr' ? p.ovr : key === 'young' ? Number(p.born.slice(0, 4)) + Number(p.born.slice(5, 7)) / 13 || 0 : p.card[key]);

/** best first; two equal players: the better general rating, then the name */
export function sortPlayers(list: readonly Listed[], key: SortKey): Listed[] {
  return [...list].sort((a, b) => valueOf(b.data, key) - valueOf(a.data, key) || b.data.ovr - a.data.ovr || a.data.last.localeCompare(b.data.last, 'fr'));
}

/** « remili », « nikola kar », « gidsel dan » */
export function searchPlayers(list: readonly Listed[], text: string): Listed[] {
  const words = fold(text).split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const rank = (p: PlayerData) => (fold(p.last).startsWith(words[0]) || fold(p.label).startsWith(words[0]) ? 0 : 1);
  return list.filter((x) => { const all = fold(`${x.data.first} ${x.data.last} ${x.data.label}`); return words.every((w) => all.includes(w)); })
    .sort((a, b) => rank(a.data) - rank(b.data) || b.data.ovr - a.data.ovr);
}

/** best player of each position; the main position counts, a second one only when nobody else is left */
export function sevenOf(list: readonly Listed[]): Partial<Record<Pos, Listed>> {
  const sorted = sortPlayers(list, 'ovr');
  const seven: Partial<Record<Pos, Listed>> = {};
  const used = new Set<string>();
  const take = (pos: Pos, ok: (p: Listed) => boolean) => {
    if (seven[pos]) return;
    const p = sorted.find((x) => !used.has(x.pid) && ok(x));
    if (p) { seven[pos] = p; used.add(p.pid); }
  };
  for (const pos of POSITIONS) take(pos, (x) => x.data.pos === pos);
  for (const pos of POSITIONS) take(pos, (x) => plays(x.data, pos));
  return seven;
}
