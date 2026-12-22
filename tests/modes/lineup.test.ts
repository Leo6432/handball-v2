import { describe, expect, it } from 'vitest';
import {
  FIELD_POSITIONS, bestSeven, bestSquad, buildTeam, buildTeams, checkLineup, chooseCaptain, chooseSevenShooter, levelOf, positionPenalty, ratingAt, rosterOf, teamOf,
} from '../../src/modes/lineup';
import { POSITIONS } from '../../src/shared/court';
import { Rng } from '../../src/shared/rng';
import type { Database, PlayerData, Pos, SquadPlayer, TeamSetup } from '../../src/shared/types';
import { sampleDatabase, samplePlayer } from '../fixtures/sample';
import { fullDatabase } from './helpers';

const db = fullDatabase();
const names = (s: TeamSetup) => s.squad.map((p) => p.pid);

/** a roster with random positions, often badly balanced */
function randomPlayers(rng: Rng, count: number, positions: readonly Pos[] = POSITIONS): SquadPlayer[] {
  return Array.from({ length: count }, (_, i) => {
    const data: PlayerData = samplePlayer(`p${i}`, rng.pick(positions), 60 + rng.int(35), rng);
    if (rng.chance(0.3)) data.pos2 = [rng.pick(FIELD_POSITIONS)].filter((p) => p !== data.pos);
    return { pid: `p${i}`, num: i + 1, data };
  });
}

describe('players out of position', () => {
  const p = (pos: Pos, hand: 'L' | 'R' = 'R', pos2?: Pos[]) => ({ pos, hand, pos2 });

  it('costs nothing at home, a little at a second position, a lot between goal and court', () => {
    expect(positionPenalty(p('LB'), 'LB')).toBe(0);
    expect(positionPenalty(p('LB', 'R', ['CB', 'RB']), 'CB')).toBe(2);
    expect(positionPenalty(p('LB', 'R', ['CB', 'RB']), 'RB')).toBe(3);
    expect(positionPenalty(p('LB'), 'CB')).toBeLessThan(positionPenalty(p('LB'), 'PV'));
    expect(positionPenalty(p('GK'), 'LB')).toBeGreaterThanOrEqual(38);
    expect(positionPenalty(p('PV'), 'GK')).toBeGreaterThanOrEqual(40);
  });

  it('takes the hand into account', () => {
    expect(positionPenalty(p('CB', 'R'), 'RB')).toBeGreaterThan(positionPenalty(p('CB', 'L'), 'RB'));
    expect(positionPenalty(p('RW', 'L'), 'LW')).toBeGreaterThan(positionPenalty(p('RW', 'R'), 'LW'));
  });
});

describe('best seven', () => {
  it('is the best combination, compared with every other one', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const players = randomPlayers(new Rng(seed), 9, FIELD_POSITIONS), keeper = randomPlayers(new Rng(seed), 1, ['GK'])[0];
      const all = [...players, { ...keeper, pid: 'gk' }];
      const seven = bestSeven(all);
      const data = new Map(all.map((q) => [q.pid, q.data]));
      const sum = FIELD_POSITIONS.reduce((s, pos) => s + ratingAt(data.get(seven[pos])!, pos), 0);
      // brute force, position after position
      const search = (i: number, used: Set<string>): number => (i === FIELD_POSITIONS.length ? 0
        : Math.max(...players.filter((q) => !used.has(q.pid)).map((q) => ratingAt(q.data, FIELD_POSITIONS[i]) + search(i + 1, new Set([...used, q.pid])))));
      if (seed <= 6) expect(sum).toBe(search(0, new Set()));
      expect(new Set(Object.values(seven)).size).toBe(7);
      expect(seven.GK).toBe('gk');
    }
  });

  it('always finds seven different players, even without a goalkeeper or without a wing', () => {
    for (let seed = 1; seed <= 200; seed++) {
      const rng = new Rng(seed);
      const players = randomPlayers(rng, 7 + rng.int(14), seed % 4 === 0 ? ['LB', 'CB', 'PV'] : seed % 7 === 0 ? ['GK', 'LB'] : POSITIONS);
      const seven = bestSeven(players), squad = bestSquad(players, seven);
      expect(new Set(Object.values(seven)).size).toBe(7);
      // a third goalkeeper stays at home
      const keepers = players.filter((q) => q.data.pos === 'GK').length;
      expect(squad.length).toBeGreaterThanOrEqual(Math.min(16, players.length - Math.max(0, keepers - 2)));
      expect(squad.length).toBeLessThanOrEqual(16);
      expect(new Set(squad.map((q) => q.pid)).size).toBe(squad.length);
      for (const pid of Object.values(seven)) expect(squad.some((q) => q.pid === pid)).toBe(true);
      expect(squad.filter((q) => q.data.pos === 'GK').length).toBeGreaterThanOrEqual(Math.min(2, keepers));
    }
  });

  it('keeps the positions already decided', () => {
    const roster = rosterOf(db, teamOf(db, 'psg'));
    const seven = bestSeven(roster, { LW: 'psg-6' });
    expect(seven.LW).toBe('psg-6');
    expect(seven.PV).not.toBe('psg-6');
  });
});

describe('team of a match', () => {
  it('has 16 players: two goalkeepers and every position doubled', () => {
    for (const team of db.teams) {
      const s = buildTeam(db, team.id);
      expect(s.squad.length).toBe(16);
      expect(s.squad.slice(0, 7).map((p) => p.pid)).toEqual(POSITIONS.map((pos) => s.lineup[pos]));
      expect(s.squad.filter((p) => p.data.pos === 'GK').length).toBe(2);
      for (const pos of FIELD_POSITIONS) expect(s.squad.filter((p) => p.data.pos === pos).length).toBeGreaterThanOrEqual(2);
      expect(new Set(s.squad.map((p) => p.num)).size).toBe(16);
      expect(names(s)).toContain(s.captain);
      expect(names(s)).toContain(s.sevenShooter);
      expect(s.tactics.defence).toBe(team.defence);
      expect(s.tactics.tempo).toBeGreaterThanOrEqual(0.3);
      expect(s.tactics.tempo).toBeLessThanOrEqual(0.8);
    }
  });

  it('is the same every time', () => {
    expect(JSON.stringify(buildTeam(db, 'psg'))).toBe(JSON.stringify(buildTeam(fullDatabase(), 'psg')));
  });

  it('gives a free number to players who have none, and forgets unknown players', () => {
    const small = sampleDatabase(3), team = small.teams[0];
    team.roster[3].num = team.roster[2].num;
    team.roster[4].num = 0;
    team.roster.push({ p: 'nobody', num: 77 }, { ...team.roster[0] });
    const roster = rosterOf(small, team);
    expect(roster.length).toBe(16);
    expect(new Set(roster.map((p) => p.num)).size).toBe(16);
    expect(roster.every((p) => p.num >= 1 && p.num <= 99)).toBe(true);
  });

  it('chooses the captain and the thrower with the tags of the database', () => {
    const small = sampleDatabase(3), team = small.teams[0], players = rosterOf(small, team), seven = bestSeven(players);
    const bench = players.find((p) => !Object.values(seven).includes(p.pid) && p.data.pos !== 'GK')!;
    bench.data.tags = ['captain', 'sevenSpec'];
    (bench.data.a as { m7: number }).m7 = 99;
    expect(chooseCaptain(players, seven)).toBe(bench.pid);
    expect(chooseSevenShooter(players, seven)).toBe(bench.pid);
    expect(players.find((p) => p.pid === chooseSevenShooter(players, bestSeven(players)))!.data.pos).not.toBe('GK');
  });
});

describe('line-up chosen by a player', () => {
  const usual = buildTeam(db, 'psg');

  it('is respected when it is possible', () => {
    const lineup = { ...usual.lineup, LB: usual.lineup.CB, CB: usual.lineup.LB };
    const s = buildTeam(db, 'psg', { lineup, captain: usual.lineup.PV, sevenShooter: usual.lineup.RW, tactics: { tempo: 0.9, play: 'croise' } });
    expect(s.lineup).toEqual(lineup);
    expect(s.captain).toBe(usual.lineup.PV);
    expect(s.sevenShooter).toBe(usual.lineup.RW);
    expect(s.tactics).toMatchObject({ tempo: 0.9, play: 'croise', defence: usual.tactics.defence });
  });

  it('is repaired: unknown, double and missing players', () => {
    const custom = { lineup: { GK: usual.lineup.GK, LW: 'ghost', LB: usual.lineup.LB, CB: usual.lineup.LB, RB: '' }, squad: ['ghost', usual.lineup.LB], captain: 'ghost' };
    const s = buildTeam(db, 'psg', custom);
    expect(new Set(Object.values(s.lineup)).size).toBe(7);
    expect(s.lineup.LB).toBe(usual.lineup.LB);
    expect(s.squad.length).toBe(16);
    expect(names(s)).toContain(s.captain);
    const codes = checkLineup(db, teamOf(db, 'psg'), custom).map((i) => i.code);
    expect(codes).toEqual(expect.arrayContaining(['missing', 'unknown', 'twice']));
  });

  it('keeps the bench of the match sheet', () => {
    const roster = rosterOf(db, teamOf(db, 'psg')).map((p) => p.pid);
    const squad = roster.filter((pid) => pid !== 'psg-8' && pid !== 'psg-9');
    const s = buildTeam(db, 'psg', { squad });
    expect(new Set(names(s))).toEqual(new Set(squad));
  });

  it('never fields a suspended player, unless nobody else is left', () => {
    const out = [usual.lineup.CB, usual.lineup.GK];
    const s = buildTeam(db, 'psg', { lineup: usual.lineup, out });
    for (const pid of out) expect(names(s)).not.toContain(pid);
    expect(checkLineup(db, teamOf(db, 'psg'), { lineup: usual.lineup }, out).filter((i) => i.code === 'absent').length).toBe(2);
    const everybody = rosterOf(db, teamOf(db, 'psg')).map((p) => p.pid);
    expect(buildTeam(db, 'psg', { out: everybody }).squad.length).toBe(16);
  });

  it('says what is wrong in French', () => {
    const swapped = { ...usual.lineup, GK: usual.lineup.LW, LW: usual.lineup.GK };
    const issues = checkLineup(db, teamOf(db, 'psg'), { lineup: swapped });
    expect(issues.map((i) => i.code)).toEqual(['goal', 'goal']);
    expect(issues[0].text).toMatch(/n’est pas gardien\.$/);
    expect(checkLineup(db, teamOf(db, 'psg'), { lineup: usual.lineup, squad: names(usual) })).toEqual([]);
    const far = checkLineup(db, teamOf(db, 'psg'), { lineup: { ...usual.lineup, PV: usual.lineup.LW, LW: usual.lineup.PV } });
    expect(far.map((i) => i.level)).toEqual(['warning', 'warning']);
  });
});

describe('two teams', () => {
  it('cannot be the same one', () => {
    expect(() => buildTeams(db, { id: 'psg' }, { id: 'psg' })).toThrow();
    expect(() => buildTeams(db, { id: 'psg' }, { id: 'nowhere' })).toThrow();
  });

  it('do not share a player: club against national team', () => {
    const mixed: Database = { ...db, teams: db.teams.map((t) => (t.id === 'fra' ? { ...t, roster: [...teamOf(db, 'psg').roster.slice(0, 5), ...t.roster] } : t)) };
    const [a, b] = buildTeams(mixed, { id: 'psg' }, { id: 'fra' });
    expect(names(b).filter((pid) => names(a).includes(pid))).toEqual([]);
    expect(b.squad.length).toBe(16);
  });
});

describe('level of a team', () => {
  it('is the rating of the database for the usual line-up, and falls when players are missing or misplaced', () => {
    const team = teamOf(db, 'psg'), usual = buildTeam(db, 'psg');
    expect(levelOf(db, usual)).toEqual(team.ratings);
    const { LW, PV, GK, CB } = usual.lineup;
    expect(levelOf(db, buildTeam(db, 'psg', { out: [CB, PV] })).ovr).toBeLessThan(team.ratings.ovr);
    expect(levelOf(db, buildTeam(db, 'psg', { lineup: { ...usual.lineup, LW: PV, PV: LW } })).ovr).toBeLessThan(team.ratings.ovr - 1);
    expect(levelOf(db, buildTeam(db, 'psg', { out: [GK] })).gk).toBeLessThan(team.ratings.gk);
  });

  it('falls with tired players', () => {
    const usual = buildTeam(db, 'psg');
    const tired = buildTeam(db, 'psg', { lineup: usual.lineup, tired: Object.fromEntries(names(usual).map((pid) => [pid, 3])) });
    expect(levelOf(db, tired).ovr).toBeCloseTo(teamOf(db, 'psg').ratings.ovr - 3, 1);
    // the database itself never changes
    expect(db.players[usual.lineup.CB].ovr).toBe(usual.squad.find((p) => p.pid === usual.lineup.CB)!.data.ovr);
    expect(tired.squad[1].data.ovr).toBe(usual.squad[1].data.ovr - 3);
  });
});
