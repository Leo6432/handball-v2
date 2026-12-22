/** Choosing a team: browser with the competitions and a search, and the court shared by two teams. */
import type { ComponentChildren, CSSProperties } from 'preact';
import { useMemo, useRef, useState } from 'preact/hooks';
import type { LeagueData, Side, TeamData, TeamSetup } from '../../shared/types';
import { Button, Dialog, Empty, Icon, Shirt, Stars, TeamCard, TeamCrest, TextField, cx, uiSound, useNav } from '../kit';
import { teamGround } from '../lib/color';
import { fold, starsOf } from '../lib/format';
import { useDb } from '../context';

const collator = new Intl.Collator('fr', { sensitivity: 'base' });
export const byName = (a: TeamData, b: TeamData) => collator.compare(a.name, b.name);

/** teams of a competition in alphabetical order */
export const teamsOfLeague = (league: LeagueData, team: (id: string) => TeamData | undefined) =>
  league.teams.map(team).filter((t): t is TeamData => !!t).sort(byName);

/** a competition cut into its groups; one group without name for a championship */
export const groupsOf = (league: LeagueData, team: (id: string) => TeamData | undefined): [string, TeamData[]][] =>
  league.format === 'groups' && league.groups
    ? Object.entries(league.groups).map(([g, ids]) => [`Groupe ${g}`, ids.map(team).filter((t): t is TeamData => !!t)])
    : [['', teamsOfLeague(league, team)]];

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
  const groups: [string, TeamData[]][] = text.trim() ? [['', found]] : groupsOf(league, index.team);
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

/** a team painted with its own shirt, for the wall of teams */
export function TeamTile({ team, onPress, autofocus }: { team: TeamData; onPress: () => void; autofocus?: boolean }) {
  const kit = team.kits.home, note = Math.round(team.ratings.ovr);
  return (
    <button type="button" class="m-tile" style={teamGround(kit) as CSSProperties} data-key={`team-${team.id}`} data-autofocus={autofocus ? '' : undefined} aria-label={`${team.name}, note ${note}`} onClick={onPress}>
      <Shirt kit={kit} num={7} size="100%" class="m-tile-shirt" />
      <span class="m-tile-name t-name"><span>{team.name}</span><span>{team.short}</span></span>
      <span class="m-tile-note"><b class="t-num">{note}</b><Stars value={starsOf(team.ratings.ovr)} size=".875rem" /></span>
    </button>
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

/** team before or after another one in its competition, by alphabetical order */
export function useNeighbours(id: string, except?: string): (dir: 1 | -1) => string {
  const { db, index } = useDb();
  const league = index.leaguesOf(id)[0];
  const list = league ? teamsOfLeague(league, index.team) : db.teams;
  return (dir) => {
    let i = list.findIndex((t) => t.id === id);
    do i = (i + dir + list.length) % list.length; while (list[i].id === except && list.length > 2);
    return list[i].id;
  };
}

/** a team in a form: arrows for the next one, a press for the whole list */
export function TeamField({ label, value, except, onPick, navKey }: { label: string; value: string; except?: string; onPick: (id: string) => void; navKey?: string }) {
  const { index } = useDb();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLButtonElement>(null);
  const next = useNeighbours(value, except);
  const team = index.team(value);
  useNav(ref, (cmd) => { if (cmd !== 'left' && cmd !== 'right') return false; uiSound('move'); onPick(next(cmd === 'left' ? -1 : 1)); return true; });
  return (
    <div class="k-field m-tf">
      <span class="k-field-label">{label}</span>
      <div class="k-select">
        <button type="button" class="k-select-arrow" tabIndex={-1} aria-label="Équipe précédente" data-sound="move" onClick={() => onPick(next(-1))}><Icon name="prev" /></button>
        <button type="button" class="k-select-value" ref={ref} data-key={navKey} aria-label={`${label} : ${team?.name ?? 'aucune'}. Changer`} onClick={() => setOpen(true)}>
          {team && <TeamCrest team={team} size="1.75rem" />}<span class="t-cut">{team?.name ?? 'Choisir'}</span>
        </button>
        <button type="button" class="k-select-arrow" tabIndex={-1} aria-label="Équipe suivante" data-sound="move" onClick={() => onPick(next(1))}><Icon name="next" /></button>
      </div>
      {open && <TeamPicker title={label} value={value} except={except} onPick={onPick} onClose={() => setOpen(false)} />}
    </div>
  );
}
