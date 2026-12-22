/** Effectifs: every team, the best players of each position, two players compared. */
import { useEffect, useMemo, useState } from 'preact/hooks';
import { POSITIONS, POS_LABEL } from '../../shared/court';
import type { Pos } from '../../shared/types';
import { Button, Empty, Flag, PlayerCard, Radar, RatingBadge, Select, StatBar, Table, Tabs, TeamCard, TeamCrest, TextField, type Column } from '../kit';
import { NB, ageOf, attrOf, cardNames, familiesOf, fullName } from '../lib/format';
import { listPlayers, plays, searchPlayers, sevenOf, sortPlayers, valueOf, type Listed, type SortKey } from '../lib/ranking';
import { withSavedLook } from '../looks';
import { useDb, useServices } from '../context';
import { go, route, setParams } from '../router';
import { Screen } from './frame';
import { PlayerPicker, SevenBoard, factsOf, kitOf } from './people-list';
import { TeamTile, groupsOf, searchTeams } from './teams';

type Tab = 'teams' | 'best' | 'compare';
const TABS: { id: Tab; label: string }[] = [{ id: 'teams', label: 'Équipes' }, { id: 'best', label: 'Meilleurs joueurs' }, { id: 'compare', label: 'Comparer' }];
const toPlayer = (pid: string) => go('player', { pid });

export function SquadsScreen() {
  const tab = (route.value.params.tab ?? 'teams') as Tab;
  return (
    <Screen title="Effectifs" class="m-tabbed m-squads" aside={<Tabs compact label="Effectifs" value={tab} onChange={(t) => setParams({ tab: t })} items={TABS} />}
      hints={[['move', 'Se déplacer'], ['ok', 'Ouvrir'], ['tabs', 'Changer d’onglet'], ['back', 'Retour']]}>
      {tab === 'teams' ? <TeamsTab /> : tab === 'best' ? <BestTab /> : <CompareTab />}
    </Screen>
  );
}

/* ---------------- teams ---------------- */

function TeamsTab() {
  const { db, index } = useDb();
  const { portrait } = useServices();
  const { league: leagueId, q = '' } = route.value.params;
  const league = db.leagues.find((l) => l.id === leagueId) ?? db.leagues[0];
  const text = q.trim();
  const teams = useMemo(() => searchTeams(db.teams, text), [text]);
  const players = useMemo(() => (text.length > 1 ? searchPlayers(listPlayers(db, null), text).slice(0, 24) : []), [text]);
  const open = (id: string) => go('team', { id });
  return (
    <>
      <div class="m-find">
        <TextField label="Chercher une équipe ou un joueur" hideLabel icon="search" value={q} onChange={(v) => setParams({ q: v })} placeholder="Équipe ou joueur" navKey="search" />
        <div class="m-pills k-scroll-x" role="group" aria-label="Compétitions" data-group>
          {db.leagues.map((l) => <Button key={l.id} kind="pick" size="s" pressed={!text && l.id === league?.id} navKey={`league-${l.id}`} sound="move" onPress={() => setParams({ league: l.id, q: '' })}>{l.name}</Button>)}
        </div>
      </div>
      {text ? (
        <>
          {teams.length > 0 && <section class="m-group"><h2 class="t-label t-soft">Équipes</h2><div class="m-team-grid">{teams.map((t) => <TeamCard key={t.id} team={t} onPress={() => open(t.id)} />)}</div></section>}
          {players.length > 0 && (
            <section class="m-group">
              <h2 class="t-label t-soft">Joueurs</h2>
              <div class="m-team-grid">{players.map((x) => <PlayerCard key={x.pid} size="s" pid={x.pid} player={withSavedLook(x.pid, x.data)} num={x.num} kit={kitOf(x.team, x.data)} source={portrait} detail={`${POS_LABEL[x.data.pos].name}, ${x.team.short}`} onPress={() => toPlayer(x.pid)} />)}</div>
            </section>
          )}
          {!teams.length && !players.length && <Empty title="Rien trouvé" text="Essayez avec un nom plus court, une ville ou les trois lettres d’un club." action={<Button onPress={() => setParams({ q: '' })}>Effacer la recherche</Button>} />}
        </>
      ) : league ? groupsOf(league, index.team).map(([name, list], g) => (
        <section class="m-group" key={name}>
          {name && <h2 class="t-head">{name}</h2>}
          <div class="m-wall">{list.map((t, i) => <TeamTile key={t.id} team={t} onPress={() => open(t.id)} autofocus={!g && !i} />)}</div>
        </section>
      )) : <Empty title="Aucune équipe" text="La base de données est vide. Rechargez la page." />}
    </>
  );
}

/* ---------------- best players ---------------- */

const PAGE = 50;

function BestTab() {
  const { db } = useDb();
  const { portrait } = useServices();
  const { params } = route.value;
  const pos = POSITIONS.includes(params.pos as Pos) ? (params.pos as Pos) : null;
  const leagueId = db.leagues.some((l) => l.id === params.in) ? params.in : '';
  const by: SortKey = params.by === 'young' ? 'young' : pos && params.by && /^[0-5]$/.test(params.by) ? (Number(params.by) as SortKey) : 'ovr';
  const [shown, setShown] = useState(PAGE);
  useEffect(() => setShown(PAGE), [pos, leagueId, by]);
  const everybody = useMemo(() => listPlayers(db, leagueId || null), [db, leagueId]);
  const list = useMemo(() => sortPlayers(pos ? everybody.filter((x) => plays(x.data, pos)) : everybody, by), [everybody, pos, by]);
  const seven = useMemo(() => sevenOf(everybody), [everybody]);
  const names = cardNames(pos ?? 'CB');
  const sorts = [{ value: 'ovr', label: 'Note générale' }, ...(pos ? names.map((n, i) => ({ value: String(i), label: n })) : []), { value: 'young', label: 'Les plus jeunes' }];
  const columns: Column<Listed>[] = [
    { id: 'rank', label: '', align: 'right', width: '2.75rem', render: (_, i) => <span class="t-soft">{i + 1}</span> },
    { id: 'name', label: 'Joueur', main: true, render: (x) => <span class="m-who"><b>{x.data.label}</b><small>{POS_LABEL[x.data.pos].name}, {x.team.short}</small></span> },
    { id: 'club', label: '', hide: 's', render: (x) => <TeamCrest team={x.team} size="1.75rem" /> },
    { id: 'nat', label: '', render: (x) => <Flag code={x.data.nat} size=".875rem" /> },
    ...(by === 'ovr' ? [] : [{ id: 'by', label: by === 'young' ? 'Âge' : names[by], align: 'right' as const, render: (x: Listed) => <b>{by === 'young' ? ageOf(x.data.born) ?? '' : valueOf(x.data, by)}</b> }]),
    { id: 'ovr', label: 'Note', align: 'right', render: (x) => <RatingBadge value={x.data.ovr} size="s" /> },
  ];
  return (
    <>
      <div class="m-find m-find--best">
        <div class="m-pills k-scroll-x" role="group" aria-label="Poste" data-group>
          <Button kind="pick" size="s" pressed={!pos} navKey="pos-all" sound="move" onPress={() => setParams({ pos: '', by: 'ovr' })}>Tous</Button>
          {POSITIONS.map((p) => <Button key={p} kind="pick" size="s" pressed={p === pos} navKey={`pos-${p}`} sound="move" onPress={() => setParams({ pos: p, ...((p === 'GK') !== (pos === 'GK') ? { by: 'ovr' } : {}) })}>{POS_LABEL[p].name}</Button>)}
        </div>
        <div class="m-filters">
          <Select label="Compétition" navKey="in" value={leagueId} onChange={(v) => setParams({ in: v })} options={[{ value: '', label: 'Toutes' }, ...db.leagues.map((l) => ({ value: l.id, label: l.name }))]} />
          <Select label="Trier par" navKey="by" value={String(by)} onChange={(v) => setParams({ by: v })} options={sorts} />
        </div>
      </div>
      <div class="m-best">
        {pos ? (
          <div class="m-podium">{list.slice(0, 3).map((x) => <PlayerCard key={x.pid} pid={x.pid} player={withSavedLook(x.pid, x.data)} num={x.num} kit={kitOf(x.team, x.data)} source={portrait} navKey={`top-${x.pid}`} onPress={() => toPlayer(x.pid)} />)}</div>
        ) : <div class="m-best-seven"><SevenBoard seven={seven} onPress={toPlayer} /></div>}
        <div>
          <Table caption="Meilleurs joueurs" columns={columns} rows={list.slice(0, shown)} rowKey={(x) => x.pid} onRow={(x) => toPlayer(x.pid)} />
          {list.length > shown && <Button class="m-more" onPress={() => setShown(shown + PAGE)}>Afficher les suivants</Button>}
        </div>
      </div>
    </>
  );
}

/* ---------------- comparison ---------------- */

function CompareTab() {
  const { db } = useDb();
  const { portrait } = useServices();
  const { params } = route.value;
  const all = useMemo(() => listPlayers(db, null), [db]);
  const [picking, setPicking] = useState<'a' | 'b' | null>(null);
  const find = (pid?: string) => all.find((x) => x.pid === pid);
  // without choice: the two best players of the same position
  const a = find(params.a) ?? sortPlayers(all, 'ovr')[0];
  const b = find(params.b) ?? sortPlayers(all.filter((x) => x.pid !== a?.pid && x.data.pos === a?.data.pos), 'ovr')[0] ?? all.find((x) => x.pid !== a?.pid);
  if (!a || !b) return <Empty title="Aucun joueur" text="La base de données est vide. Rechargez la page." />;
  const same = (a.data.pos === 'GK') === (b.data.pos === 'GK');
  const facts = [factsOf(a.data), factsOf(b.data)] as const;
  const slot = (x: Listed, k: 'a' | 'b') => (
    <div class={`m-slot m-slot--${k}`}>
      <PlayerCard pid={x.pid} player={withSavedLook(x.pid, x.data)} num={x.num} kit={kitOf(x.team, x.data)} source={portrait} navKey={`card-${k}`} onPress={() => toPlayer(x.pid)} />
      <Button icon="swap" size="s" navKey={`change-${k}`} autofocus={k === 'a'} onPress={() => setPicking(k)}>Changer</Button>
    </div>
  );
  return (
    <div class="m-compare">
      {slot(a, 'a')}
      {same ? <Radar class="m-compare-radar" axes={cardNames(a.data.pos)} series={[{ name: a.data.label, values: a.data.card }, { name: b.data.label, values: b.data.card }]} />
        : <p class="m-compare-radar m-compare-no t-soft">Un gardien et un joueur de champ n’ont pas les mêmes qualités{NB}: seule la note générale se compare.</p>}
      {slot(b, 'b')}
      <dl class="m-compare-facts">
        <div class="is-note"><dd class="t-num">{a.data.ovr}</dd><dt class="t-fine t-soft">Note générale</dt><dd class="t-num">{b.data.ovr}</dd></div>
        {facts[0].map((f, i) => f.label !== 'Naissance' && <div key={i}><dd>{f.value}</dd><dt class="t-fine t-soft">{f.label.replace('Postes', 'Poste')}</dt><dd>{facts[1][i].value}</dd></div>)}
      </dl>
      {same && <div class="m-families">{familiesOf(a.data.pos).map((f) => (
        <section key={f.name}><h3 class="t-head">{f.name}</h3>{f.items.map(([key, label]) => <StatBar key={key} label={label} value={attrOf(a.data, key)} versus={attrOf(b.data, key)} />)}</section>
      ))}</div>}
      {picking && <PlayerPicker title={`Comparer ${fullName((picking === 'a' ? b : a).data)} avec`} keepers={(picking === 'a' ? b : a).data.pos === 'GK'} except={(picking === 'a' ? b : a).pid} onClose={() => setPicking(null)} onPick={(pid) => setParams({ a: a.pid, b: b.pid, [picking]: pid })} />}
    </div>
  );
}

