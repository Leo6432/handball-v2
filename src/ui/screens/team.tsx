/** One team: its shirts, its ratings, its players as a list or as cards. */
import type { CSSProperties } from 'preact';
import { POSITIONS, POS_LABEL } from '../../shared/court';
import type { Pos, SquadPlayer, TeamData } from '../../shared/types';
import { rosterOf } from '../../modes/lineup';
import { Button, Empty, Flag, PlayerCard, RatingBadge, Segmented, Shirt, Stars, Table, TeamCrest, TeamRatings, countryName, type Column } from '../kit';
import { teamGround } from '../lib/color';
import { HAND_LABEL, NB, ageOf, cardLabels, cardNames, integer, metres, plural, starsOf } from '../lib/format';
import { withSavedLook } from '../looks';
import { useDb, useServices, useStore } from '../context';
import { go, route, setParams } from '../router';
import { Screen } from './frame';
import { kitOf } from './people-list';

/** the lines of a team, as a French coach names them */
const LINES: readonly { name: string; pos: readonly Pos[] }[] = [
  { name: 'Gardiens', pos: ['GK'] }, { name: 'Ailiers', pos: ['LW', 'RW'] }, { name: 'Base arrière', pos: ['LB', 'CB', 'RB'] }, { name: 'Pivots', pos: ['PV'] },
];

const byLevel = (a: SquadPlayer, b: SquadPlayer) => b.data.ovr - a.data.ovr;
/** value of a column, for the sort: the biggest first, except the numbers, the names and the positions */
const VALUES: Record<string, (p: SquadPlayer) => number | string> = {
  num: (p) => p.num, name: (p) => p.data.last, pos: (p) => POSITIONS.indexOf(p.data.pos), age: (p) => ageOf(p.data.born) ?? 0, height: (p) => p.data.height, ovr: (p) => p.data.ovr,
};
const RISING = new Set(['num', 'name', 'pos', 'age']);

export function sortSquad(list: readonly SquadPlayer[], by: string, desc: boolean): SquadPlayer[] {
  const value = VALUES[by] ?? ((p: SquadPlayer) => p.data.card[Number(by)] ?? 0);
  const compare = (a: SquadPlayer, b: SquadPlayer) => {
    const x = value(a), y = value(b);
    return typeof x === 'string' ? x.localeCompare(String(y), 'fr') : x - Number(y);
  };
  return [...list].sort((a, b) => compare(a, b) * (desc ? -1 : 1) || byLevel(a, b));
}

function columns(keepers: boolean): Column<SquadPlayer>[] {
  const pos: Pos = keepers ? 'GK' : 'CB';
  const names = cardNames(pos);
  const sortable = !keepers;
  return [
    { id: 'num', label: 'N°', title: 'Numéro', align: 'right', width: '3.25rem', sortable, render: (p) => <span class="m-num t-num">{p.num}</span> },
    { id: 'name', label: 'Joueur', main: true, sortable, render: (p) => <span class="m-who"><b>{p.data.label}</b><small>{POS_LABEL[p.data.pos].name}</small></span> },
    { id: 'pos', label: 'Poste', hide: 'm', sortable, render: (p) => POS_LABEL[p.data.pos].name },
    { id: 'nat', label: '', render: (p) => <span class="m-nat"><Flag code={p.data.nat} size=".875rem" /><span>{countryName(p.data.nat)}</span></span> },
    { id: 'hand', label: 'Main', hide: 'm', render: (p) => HAND_LABEL[p.data.hand] },
    { id: 'age', label: 'Âge', align: 'right', hide: 'm', sortable, render: (p) => ageOf(p.data.born) ?? '' },
    { id: 'height', label: 'Taille', align: 'right', hide: 'm', sortable, render: (p) => metres(p.data.height) },
    ...cardLabels(pos).map((label, i): Column<SquadPlayer> => ({ id: String(i), label, title: names[i], align: 'right', hide: 'm', sortable, render: (p) => p.data.card[i] })),
    { id: 'ovr', label: 'Note', align: 'right', sortable, render: (p) => <RatingBadge value={p.data.ovr} size="s" /> },
  ];
}

function facts(team: TeamData, leagues: string[]): [string, string][] {
  const { arena, coach } = team;
  return [
    ...(leagues.length ? [['Compétitions', leagues.join(', ')] as [string, string]] : []),
    ...(coach ? [['Entraîneur', coach] as [string, string]] : []),
    ...(arena ? [['Salle', arena.capacity ? `${arena.name}, ${integer(arena.capacity)}${NB}places` : arena.name] as [string, string]] : []),
    ...(team.kind === 'club' ? [['Ville', [team.city, countryName(team.country)].filter(Boolean).join(', ')] as [string, string]] : []),
  ];
}

export function TeamScreen() {
  const { db, index } = useDb();
  const { portrait } = useServices();
  const store = useStore();
  const { id, view, by = 'pos', desc } = route.value.params;
  const team = index.team(id);
  if (!team) return <Screen title="Équipe"><Empty title="Équipe introuvable" text="Elle ne fait plus partie de la base de données." action={<Button onPress={() => go('squads')}>Voir toutes les équipes</Button>} /></Screen>;
  const squad = rosterOf(db, team);
  const keepers = squad.filter((p) => p.data.pos === 'GK').sort(byLevel);
  const field = sortSquad(squad.filter((p) => p.data.pos !== 'GK'), by, desc === '1');
  const open = (pid: string) => go('player', { pid, team: team.id });
  const ground = teamGround(team.kits.home) as CSSProperties;
  const { home, away, gk } = team.kits;
  return (
    <Screen title={team.name} top={ground} class="m-teampage" hints={[['move', 'Se déplacer'], ['ok', 'Ouvrir la fiche'], ['back', 'Retour']]}
      actions={<>
        <Button icon="users" navKey="lineup" onPress={() => go('lineup', { team: team.id })}>Composition</Button>
        <Button kind="primary" size="l" navKey="play" label={`Jouer avec ${team.name}`} onPress={() => { store.setTeam(0, team.id); go('match'); }}>Jouer</Button>
      </>}>
      <section class="m-banner" style={ground} aria-label="Présentation">
        <TeamCrest team={team} size="100%" class="m-banner-crest" />
        <div class="m-banner-level"><Stars value={starsOf(team.ratings.ovr)} size="1.5rem" /><TeamRatings team={team} /></div>
        <dl class="m-banner-facts">{facts(team, index.leaguesOf(team.id).map((l) => l.name)).map(([label, value]) => <div key={label}><dt class="t-fine">{label}</dt><dd class="t-label">{value}</dd></div>)}</dl>
        <div class="m-banner-shirts">
          <Shirt kit={gk} num={keepers[0]?.num ?? 1} size="100%" label="Maillot des gardiens" />
          <Shirt kit={away} num={field[0]?.num ?? 7} size="100%" label="Maillot à l’extérieur" />
          <Shirt kit={home} num={field[0]?.num ?? 7} size="100%" label="Maillot à domicile" />
        </div>
      </section>
      <div class="m-squad">
        <div class="m-squad-tools">
          <p class="t-label t-soft">{plural(squad.length, 'joueur')}</p>
          <Segmented label="Présentation" hideLabel fill={false} value={view === 'cards' ? 'cards' : 'list'} onChange={(v) => setParams({ view: v })} options={[{ value: 'list', label: 'Liste' }, { value: 'cards', label: 'Cartes' }]} />
        </div>
        {view === 'cards' ? LINES.map((l) => {
          const players = squad.filter((p) => l.pos.includes(p.data.pos)).sort(byLevel);
          return players.length > 0 && (
            <section class="m-group" key={l.name}>
              <h2 class="t-head">{l.name}</h2>
              <div class="m-cards">{players.map((p) => <PlayerCard key={p.pid} pid={p.pid} player={withSavedLook(p.pid, p.data)} num={p.num} kit={kitOf(team, p.data)} source={portrait} onPress={() => open(p.pid)} />)}</div>
            </section>
          );
        }) : (
          <>
            {keepers.length > 0 && <section class="m-group"><h2 class="t-head">Gardiens</h2><Table class="k-table--even" caption="Gardiens" columns={columns(true)} rows={keepers} rowKey={(p) => p.pid} onRow={(p) => open(p.pid)} /></section>}
            <section class="m-group">
              <h2 class="t-head">Joueurs de champ</h2>
              <Table class="k-table--even" caption="Joueurs de champ" columns={columns(false)} rows={field} rowKey={(p) => p.pid} onRow={(p) => open(p.pid)} sort={{ id: by, desc: desc === '1' }}
                onSort={(col) => setParams({ by: col, desc: (col === by ? desc !== '1' : !RISING.has(col)) ? '1' : '0' })} />
            </section>
          </>
        )}
      </div>
    </Screen>
  );
}
