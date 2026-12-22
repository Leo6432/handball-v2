/** Choosing a team: browser with the competitions and a search, and the court shared by two teams. */
import type { ComponentChildren, CSSProperties } from 'preact';
import { useMemo, useState } from 'preact/hooks';
import type { LeagueData, Side, TeamData, TeamSetup } from '../../shared/types';
import { Button, Dialog, Empty, TeamCard, TextField, cx } from '../kit';
import { teamGround } from '../lib/color';
import { fold } from '../lib/format';
import { useDb } from '../context';

const collator = new Intl.Collator('fr', { sensitivity: 'base' });
export const byName = (a: TeamData, b: TeamData) => collator.compare(a.name, b.name);

/** teams of a competition in alphabetical order */
export const teamsOfLeague = (league: LeagueData, team: (id: string) => TeamData | undefined) =>
  league.teams.map(team).filter((t): t is TeamData => !!t).sort(byName);

/** search by name, city, three letters: « montpellier », « thw », « Zagreb » */
export function searchTeams(teams: readonly TeamData[], text: string): TeamData[] {
  const words = fold(text).split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  return teams.filter((t) => { const all = fold(`${t.name} ${t.short} ${t.abbr} ${t.city ?? ''}`); return words.every((w) => all.includes(w)); }).sort(byName);
}

export function TeamPicker({ title, value, except, onPick, onClose }: { title: string; value: string; /** team that cannot be chosen */ except?: string; onPick: (id: string) => void; onClose: () => void }) {
  const { db, index } = useDb();
  const [leagueId, setLeague] = useState(() => (index.leaguesOf(value)[0] ?? db.leagues[0]).id);
  const [text, setText] = useState('');
  const league = db.leagues.find((l) => l.id === leagueId) ?? db.leagues[0];
  const found = useMemo(() => searchTeams(db.teams, text), [text]);
  const groups: [string, TeamData[]][] = text.trim() ? [['', found]]
    : league.format === 'groups' && league.groups
      ? Object.entries(league.groups).map(([g, ids]) => [`Groupe ${g}`, ids.map(index.team).filter((t): t is TeamData => !!t)])
      : [['', teamsOfLeague(league, index.team)]];
  return (
    <Dialog title={title} onClose={onClose} wide flush class="m-picker">
      <div class="m-picker-tools">
        <TextField label="Chercher une équipe" hideLabel icon="search" value={text} onChange={setText} placeholder="Nom, ville ou sigle" />
        <div class="m-picker-leagues k-scroll-x" role="tablist" aria-label="Compétitions" data-group>
          {db.leagues.map((l) => (
            <Button key={l.id} kind="pick" size="s" pressed={!text.trim() && l.id === league.id} navKey={`league-${l.id}`} sound="move" onPress={() => { setLeague(l.id); setText(''); }}>{l.name}</Button>
          ))}
        </div>
      </div>
      {groups.map(([name, teams]) => (
        <section key={name} class="m-picker-group">
          {name && <h3 class="t-label t-soft">{name}</h3>}
          <div class="m-picker-teams">
            {teams.filter((t) => t.id !== except).map((t) => <TeamCard key={t.id} team={t} selected={t.id === value} navKey={`pick-${t.id}`} onPress={() => { onPick(t.id); onClose(); }} autofocus={t.id === value && !text} />)}
          </div>
        </section>
      ))}
      {text.trim() && !found.length && <Empty title="Aucune équipe trouvée" text="Vérifiez l’orthographe, ou cherchez par ville." />}
    </Dialog>
  );
}

/** the court seen from above, one team in each half with the colours of its shirt */
export function Duel({ setups, left, right, middle, class: cls }: { setups: readonly [TeamSetup, TeamSetup]; left: ComponentChildren; right: ComponentChildren; middle?: ComponentChildren; class?: string }) {
  return (
    <div class={cx('m-duel', cls)}>
      {([left, right] as const).map((content, i) => {
        const { kit } = setups[i as Side];
        return <section key={i} class={cx('m-half', i ? 'm-half--away' : 'm-half--home')} style={teamGround(kit) as CSSProperties} aria-label={setups[i as Side].team.name}>{content}</section>;
      })}
      <div class="m-middle">{middle}</div>
    </div>
  );
}
