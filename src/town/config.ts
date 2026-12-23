/** Who walks in the town: the player chosen by the user, and well-known players of the clubs around him. */
import { sparringPartner } from '../modes/config';
import { buildTeams } from '../modes/lineup';
import { POSITIONS } from '../shared/court';
import type { Database, Kit, MatchConfig, Pos, SquadPlayer, TeamData, TeamSetup } from '../shared/types';
import { makeRng } from './chance';

export interface Outfit { id: string; name: string; price: number; /** null: the shirt of his club */ kit: Kit | null; }
const kit = (shirt: string, shirt2: string, accent: string, shorts: string, socks: string, number: string, pattern: Kit['pattern']): Kit => ({ shirt, shirt2, accent, shorts, socks, number, pattern });
export const OUTFITS: readonly Outfit[] = [
  { id: 'club', name: 'Maillot du club', price: 0, kit: null },
  { id: 'coral', name: 'Corail', price: 300, kit: kit('#f4683d', '#0b4d5b', '#fff8ec', '#0b4d5b', '#f4683d', '#fff8ec', 'shoulders') },
  { id: 'night', name: 'Nuit', price: 500, kit: kit('#11161d', '#2b3644', '#7fe0c4', '#11161d', '#11161d', '#7fe0c4', 'gradient') },
  { id: 'harbour', name: 'Marin', price: 700, kit: kit('#f5f1e6', '#17365f', '#c4342c', '#17365f', '#f5f1e6', '#c4342c', 'hoops') },
  { id: 'garden', name: 'Jardin', price: 900, kit: kit('#2f6b45', '#e9dfb8', '#e9dfb8', '#e9dfb8', '#2f6b45', '#fff8ec', 'halves') },
  { id: 'violet', name: 'Ultraviolet', price: 1200, kit: kit('#5b2bd6', '#ff4fa3', '#ffffff', '#1a1038', '#ff4fa3', '#ffffff', 'chevron') },
  { id: 'gold', name: 'Ballon d’or', price: 3000, kit: kit('#d9a32a', '#7c4a0e', '#fff0b8', '#14110a', '#d9a32a', '#14110a', 'sash') },
];

export interface Avatar { team: string; pid: string; outfit: string; }
export const outfitOf = (id: string) => OUTFITS.find((o) => o.id === id) ?? OUTFITS[0];

/** field players of a team, the best ones first */
export const fieldPlayers = (db: Database, team: TeamData) => team.roster.filter((r) => db.players[r.p] && db.players[r.p].pos !== 'GK').sort((a, b) => db.players[b.p].ovr - db.players[a.p].ovr);

export function cleanAvatar(db: Database, raw: Partial<Avatar> | null, teamId: string): Avatar {
  const team = db.teams.find((t) => t.id === raw?.team) ?? db.teams.find((t) => t.id === teamId) ?? db.teams[0], list = fieldPlayers(db, team);
  return { team: team.id, pid: list.some((r) => r.p === raw?.pid) ? raw!.pid! : list[0].p, outfit: outfitOf(raw?.outfit ?? 'club').id };
}

/** team where a player of the town plays */
export const clubOf = (db: Database, pid: string, not = ''): TeamData | undefined =>
  db.teams.find((t) => t.kind === 'club' && t.id !== not && t.roster.some((r) => r.p === pid)) ?? db.teams.find((t) => t.roster.some((r) => r.p === pid));

export function townConfig(db: Database, me: Avatar, seed: number): MatchConfig {
  const rng = makeRng(seed), mine = db.teams.find((t) => t.id === me.team)!, taken = new Set([me.pid]);
  const member = (team: TeamData, pid: string, shirt: Kit): SquadPlayer => ({ pid, num: team.roster.find((r) => r.p === pid)?.num ?? 0, data: db.players[pid], kit: shirt });
  // one or two mates, then the leaders of other clubs, not always the same ones
  const guests: SquadPlayer[] = [], keepers: SquadPlayer[] = [];
  const invite = (team: TeamData, keeper: boolean, among: number) => {
    const list = team.roster.filter((r) => db.players[r.p] && (db.players[r.p].pos === 'GK') === keeper && !taken.has(r.p)).sort((a, b) => db.players[b.p].ovr - db.players[a.p].ovr);
    const r = list[Math.floor(rng() * Math.min(among, list.length))];
    if (!r) return;
    taken.add(r.p); (keeper ? keepers : guests).push(member(team, r.p, keeper ? team.kits.gk : team.kits.home));
  };
  invite(mine, false, 3);
  const clubs = db.teams.filter((t) => t.kind === 'club' && t.id !== mine.id).sort((a, b) => b.ratings.ovr - a.ratings.ovr).slice(0, 26).map((t) => ({ t, k: rng() })).sort((a, b) => a.k - b.k).map((c) => c.t);
  for (const t of clubs) { if (keepers.length < 2) invite(t, true, 1); else if (guests.length < 11) invite(t, false, 2); }
  const squads: [SquadPlayer[], SquadPlayer[]] = [[keepers[0], member(mine, me.pid, outfitOf(me.outfit).kit ?? mine.kits.home), ...guests.slice(0, 5)], [keepers[1], ...guests.slice(5, 11)]];
  const teams = buildTeams(db, { id: mine.id }, { id: sparringPartner(db, mine.id) }).map((t, i): TeamSetup => ({
    ...t, squad: squads[i], lineup: Object.fromEntries(POSITIONS.map((p, k) => [p, squads[i][Math.min(k, squads[i].length - 1)].pid])) as Record<Pos, string>, captain: undefined, sevenShooter: undefined,
  })) as [TeamSetup, TeamSetup];
  return { seed, mode: 'town', teams, controllers: [{ id: 0, side: 0, name: 'Vous', assist: 2 }], halfSeconds: 300, difficulty: 1, knockout: false, info: { round: 'La Ville' } };
}
