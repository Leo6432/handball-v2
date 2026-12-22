/** Composition and tactics before a match. Every change is kept for the team, for all the modes. */
import { useState } from 'preact/hooks';
import type { Side, SquadPlayer, TeamSetup } from '../../shared/types';
import { buildTeam, buildTeams, checkLineup, levelOf, rosterOf, type TeamChoice } from '../../modes/lineup';
import { Button, Icon, Tabs, toast } from '../kit';
import { callUp, swapPlayers } from '../lib/squad';
import { LineupEditor } from '../lineup';
import { lobby, lobbyState, withTeam } from '../lobby';
import { useDb, useStore } from '../context';
import { go, route, setParams } from '../router';
import { Screen } from './frame';

export function LineupScreen() {
  const { db } = useDb();
  const store = useStore();
  const [side, setSide] = useState<Side>(route.peek().params.side === '1' ? 1 : 0);
  // online: only my team, and the others receive every change
  const online = route.peek().params.online === '1' ? lobbyState.value : null;
  // opened from the page of a team: there is no opponent
  const single = route.peek().params.team;
  const setups: readonly TeamSetup[] = single ? [buildTeam(db, single, store.lineups.value[single])]
    : online ? buildTeams(db, online.setup.teams[0] as TeamChoice, online.setup.teams[1] as TeamChoice) : store.teams();
  const setup = setups[side];
  const send = () => {
    if (online) lobby.peek()?.setSetup({ teams: withTeam(db, online.setup.teams, side, store.choice(setup.team.id), online.members.some((m) => m.host && m.id === online.you)) });
  };
  const save = (next: TeamSetup) => { store.saveLineup(next); send(); };
  const inSquad = new Set(setup.squad.map((p) => p.pid));
  // a player of a club who is already in the national team on the other side stays there
  const taken = new Set(setups[1 - side]?.squad.map((p) => p.pid));
  const reserves: SquadPlayer[] = rosterOf(db, setup.team).filter((p) => !inSquad.has(p.pid) && !taken.has(p.pid)).sort((a, b) => b.data.ovr - a.data.ovr);
  const issues = checkLineup(db, setup.team, { lineup: setup.lineup, squad: setup.squad.map((p) => p.pid), captain: setup.captain });
  const level = levelOf(db, setup);
  const custom = !!store.lineups.value[setup.team.id];
  return (
    <Screen title="Composition" fixed class="m-lineup"
      aside={online || single ? <p class="t-label t-soft">{setup.team.name}</p> : <Tabs compact label="Équipe" value={String(side)} onChange={(s) => { setSide(Number(s) as Side); setParams({ side: s }); }} items={setups.map((s, i) => ({ id: String(i), label: s.team.short }))} />}
      hints={[['move', 'Se déplacer'], ['ok', 'Choisir, puis échanger'], ['back', 'Retour']]}
      actions={<>
        <p class="m-lineup-level">
          {issues.length > 0 && <span class="m-lineup-issue t-fine"><Icon name="warning" size="1.125rem" />{issues[0].text}{issues.length > 1 && ` (+${issues.length - 1})`}</span>}
          <span class="t-label t-soft">Général</span> <b class="t-num">{Math.round(level.ovr)}</b>
        </p>
        <Button icon="reset" disabled={!custom} navKey="reset" onPress={() => { store.forgetLineup(setup.team.id); send(); toast('Composition habituelle rétablie.', 'good'); }}>Meilleure équipe</Button>
      </>}>
      <LineupEditor key={setup.team.id} setup={setup} reserves={reserves}
        onSwap={(a, b) => save(swapPlayers(setup, a, b))}
        onCallUp={(a, p) => save(callUp(setup, a, p))}
        onTactics={(patch) => save({ ...setup, tactics: { ...setup.tactics, ...patch } })}
        onCaptain={(pid) => save({ ...setup, captain: pid })}
        onSevenShooter={(pid) => save({ ...setup, sevenShooter: pid })}
        onPlayer={(pid) => go('player', { pid })} />
    </Screen>
  );
}
