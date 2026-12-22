/** Compétitions: the saved ones, a new one, and the page of a competition with the next match, tables, calendar and best players. */
import { useMemo, useState } from 'preact/hooks';
import type { CSSProperties } from 'preact';
import { HALF_CHOICES, DIFFICULTIES, type Difficulty } from '../../modes/config';
import {
  RANKINGS, bracketView, calendarView, competitionMatch, createCompetition, groupsView, isOver, listCompetitions, nextEdition, nextMatch, ordinal, outcomeOf, podium, ranking,
  recordResult, roundName, saveRate, simulateAll, simulateMatch, simulateToNext, type Competition, type CompetitionInfo, type Fixture, type RankingKey, type TableRow,
} from '../../modes/competition';
import { openSaves } from '../../modes/save';
import { Button, Confirm, Empty, Icon, Select, Table, Tabs, TeamCrest, activeDevice, cx, toast, type Column } from '../kit';
import { teamGround } from '../lib/color';
import { longDate, plural } from '../lib/format';
import { useDb, useServices, useStore } from '../context';
import { back, go, route, setParams } from '../router';
import { Screen } from './frame';
import { TeamTile, teamsOfLeague } from './teams';

const saves = openSaves();

export function CompetitionsScreen() {
  const { slot, league } = route.value.params;
  if (slot) return <Hub slot={Number(slot)} key={slot} />;
  return league ? <Create league={league} /> : <List />;
}

/* ---------------- list ---------------- */

function List() {
  const { db, index } = useDb();
  const [list, setList] = useState(() => saves.list());
  const [doomed, setDoomed] = useState<number | null>(null);
  const kinds = useMemo(() => listCompetitions(db), [db]);
  const full = saves.free() === null;
  return (
    <Screen title="Compétitions" class="m-comp">
      <div class="m-comp-page">
        {list.length > 0 && (
          <section>
            <h2 class="t-title m-comp-h">En cours</h2>
            <div class="m-comp-saves">
              {list.map((s, i) => {
                const team = index.team(s.users[0]?.team ?? '');
                return (
                  <div class="m-comp-save on-deep" key={s.slot}>
                    <button type="button" class="m-comp-open" data-key={`save-${s.slot}`} data-autofocus={!i ? '' : undefined} onClick={() => go('competitions', { slot: String(s.slot) })}>
                      {team && <TeamCrest team={team} size="3rem" />}
                      <span><b class="t-name">{team?.name ?? s.name}</b><span class="t-soft">{s.name} {s.season}</span><span class="t-soft">{s.progress}</span></span>
                      <Icon name="next" />
                    </button>
                    <Button kind="quiet" icon="close" label={`Supprimer ${s.name}`} navKey={`remove-${s.slot}`} onPress={() => setDoomed(s.slot)} />
                  </div>
                );
              })}
            </div>
          </section>
        )}
        <section>
          <h2 class="t-title m-comp-h">Commencer</h2>
          {full && <p class="t-soft">Toutes les places de sauvegarde sont prises : supprimez une compétition pour en commencer une autre.</p>}
          <div class="m-comp-kinds">
            {kinds.map((c, i) => (
              <button type="button" key={c.league} class={cx('m-comp-kind', i % 3 === 0 ? 'on-area' : i % 3 === 1 ? 'on-line' : 'on-deep')} disabled={full} data-key={`league-${c.league}`} data-autofocus={!list.length && !i ? '' : undefined}
                onClick={() => go('competitions', { league: c.league })}>
                <span class="t-title">{c.name}</span><b class="t-num">{c.season}</b><span>{c.text}</span>
              </button>
            ))}
          </div>
        </section>
      </div>
      {doomed !== null && <Confirm title="Supprimer cette compétition ?" text="Les résultats seront perdus." yes="Supprimer" onNo={() => setDoomed(null)} onYes={() => { saves.remove(doomed); setDoomed(null); setList(saves.list()); }} />}
    </Screen>
  );
}

/* ---------------- creation ---------------- */

function Create({ league }: { league: string }) {
  const { db, index } = useDb();
  const store = useStore();
  const info = listCompetitions(db).find((c) => c.league === league) as CompetitionInfo;
  const data = db.leagues.find((l) => l.id === league)!;
  const teams = useMemo(() => teamsOfLeague(data, index.team).sort((a, b) => b.ratings.ovr - a.ratings.ovr), [data]);
  const [difficulty, setDifficulty] = useState<Difficulty>(store.match.value.difficulty);
  const [half, setHalf] = useState(store.match.value.half);
  const start = (team: string) => {
    const slot = saves.free();
    if (slot === null) return;
    const made = createCompetition(db, { league, users: [{ name: store.name.value || 'Vous', team }], options: { difficulty, halfSeconds: half } });
    const problem = saves.write(slot, made);
    if (problem) { toast(problem, 'bad', 6000); return; }
    // going back from the competition leads to the list
    back();
    go('competitions', { slot: String(slot) });
  };
  return (
    <Screen title={`${info.name} ${info.season}`} class="m-comp">
      <div class="m-comp-page">
        <p class="t-soft">{info.text}</p>
        <div class="m-comp-options">
          <Select label="Niveau" value={difficulty} onChange={setDifficulty} options={DIFFICULTIES.map((d) => ({ value: d.value, label: d.label, hint: d.text }))} />
          <Select label="Durée des matchs" value={half} onChange={setHalf} options={HALF_CHOICES} />
        </div>
        <h2 class="t-title m-comp-h">Choisissez votre équipe</h2>
        <div class="m-wall">{teams.map((t, i) => <TeamTile key={t.id} team={t} autofocus={!i} onPress={() => start(t.id)} />)}</div>
      </div>
    </Screen>
  );
}

/* ---------------- a competition ---------------- */

type Tab = 'table' | 'bracket' | 'calendar' | 'players';

function Hub({ slot }: { slot: number }) {
  const { db, index } = useDb();
  const services = useServices();
  const [loaded] = useState(() => saves.read(slot, db));
  const [state, setState] = useState<Competition | null>(loaded.ok ? loaded.competition : null);
  const [ending, setEnding] = useState(false);
  const tab = (route.value.params.tab ?? 'table') as Tab;
  if (!state) return <Screen title="Compétition"><Empty title="Cette sauvegarde ne s’ouvre pas" text={loaded.ok ? '' : loaded.error} /></Screen>;
  const keep = (next: Competition) => {
    setState(next);
    const problem = saves.write(slot, next);
    if (problem) toast(problem, 'bad', 6000);
  };
  const mine = state.users[0]?.team ?? '', team = index.team(mine), next = nextMatch(state), over = isOver(state), outcome = outcomeOf(state, mine);
  const play = async () => {
    if (!next) return;
    // the other matches come first: the tables are right before the match
    const ready = simulateToNext(db, state), now = nextMatch(ready);
    if (!now) { keep(ready); return; }
    const result = await services.play({ config: competitionMatch(db, ready, now), devices: [activeDevice()] });
    if (result) keep(recordResult(db, ready, now.fixture.id, result)); else if (ready !== state) keep(ready);
  };
  const simulate = () => { if (next) keep(simulateMatch(db, simulateToNext(db, state), next.fixture.id)); };
  const brackets = bracketView(state);
  const tabs: { id: Tab; label: string }[] = [{ id: 'table', label: 'Classement' }, ...(brackets.length ? [{ id: 'bracket' as const, label: 'Tableau final' }] : []), { id: 'calendar', label: 'Calendrier' }, { id: 'players', label: 'Joueurs' }];
  return (
    <Screen title={`${state.name} ${state.season}`} class="m-comp"
      actions={<>
        {next && <Button navKey="simulate" onPress={simulate}>Simuler ce match</Button>}
        {next && <Button kind="primary" size="l" navKey="play" autofocus onPress={() => void play()}>{next.kind === 'shootout' ? 'Tirer les jets de 7 m' : 'Jouer'}</Button>}
        {!next && !over && <Button kind="primary" size="l" navKey="finish" autofocus onPress={() => keep(simulateAll(db, simulateToNext(db, state)))}>Voir la fin</Button>}
        {over && <Button kind="primary" size="l" navKey="again" autofocus onPress={() => setEnding(true)}>Édition suivante</Button>}
      </>}>
      <div class="m-comp-page">
        <section class="m-comp-next" style={team && (teamGround(team.kits.home) as CSSProperties)}>
          {next ? <Poster f={next.fixture} state={state} title={roundName(state, next.fixture)} />
            : over ? <Podium state={state} text={outcome.text} /> : <div class="m-comp-mine"><p class="t-title">{outcome.text}</p><p>Votre parcours est terminé, la compétition continue.</p></div>}
        </section>
        <Tabs label="Pages de la compétition" value={tab} items={tabs} onChange={(id) => setParams({ tab: id })} />
        {tab === 'table' && <Groups state={state} mine={mine} />}
        {tab === 'bracket' && <Knockout state={state} mine={mine} />}
        {tab === 'calendar' && <Calendar state={state} mine={mine} />}
        {tab === 'players' && <Players state={state} mine={mine} />}
      </div>
      {ending && <Confirm title="Commencer l’édition suivante ?" text="Le palmarès est gardé, un nouveau calendrier est créé avec la même équipe." yes="Commencer" onNo={() => setEnding(false)} onYes={() => { setEnding(false); keep(nextEdition(db, state)); }} />}
    </Screen>
  );
}

function Poster({ f, state, title }: { f: Fixture; state: Competition; title: string }) {
  const { index } = useDb();
  const [home, away] = [index.team(f.home!)!, index.team(f.away!)!];
  const place = (id: string) => { const r = groupsView(state).flatMap((g) => g.rows).find((x) => x.team === id); return r && r.played ? `${ordinal(r.rank)}, ${plural(r.points, 'point')}` : `Note ${Math.round(index.team(id)!.ratings.ovr)}`; };
  return (
    <>
      <p class="t-label">{title}{longDate(f.date) && `, ${longDate(f.date)}`}</p>
      <div class="m-comp-duel">
        {[home, away].map((t, i) => <div key={t.id} class={cx(i === 1 && 'is-away')}><TeamCrest team={t} size="4rem" /><span><b class="t-title">{t.short}</b><span>{place(t.id)}</span></span></div>)}
      </div>
    </>
  );
}

function Podium({ state, text }: { state: Competition; text: string }) {
  const { index } = useDb();
  return (
    <>
      <p class="t-title">{text}</p>
      <ol class="m-comp-podium">{podium(state).slice(0, 3).map((id, i) => { const t = index.team(id); return t && <li key={id}><b class="t-num">{i + 1}</b><TeamCrest team={t} size="2.5rem" /><span class="t-name">{t.name}</span></li>; })}</ol>
    </>
  );
}

function Groups({ state, mine }: { state: Competition; mine: string }) {
  const { index } = useDb();
  const stages = state.stages.filter((s) => s.kind === 'groups');
  const playing = stages.find((s) => s.id === state.days[Math.min(state.day, state.days.length - 1)].stage) ?? stages[stages.length - 1];
  const [stage, setStage] = useState(playing?.id);
  const columns: Column<TableRow>[] = [
    { id: 'rank', label: '', title: 'Place', align: 'right', width: '2.5rem', render: (r) => <b class="t-num">{r.rank}</b> },
    { id: 'team', label: 'Équipe', main: true, render: (r) => { const t = index.team(r.team)!; return <span class="m-comp-team"><TeamCrest team={t} size="1.5rem" /><span class="t-cut">{t.name}</span></span>; } },
    { id: 'pts', label: 'Pts', title: 'Points', align: 'right', render: (r) => <b class="t-tab">{r.points}</b> },
    { id: 'j', label: 'J', title: 'Matchs joués', align: 'right', render: (r) => r.played },
    { id: 'g', label: 'G', title: 'Gagnés', align: 'right', hide: 's', render: (r) => r.won },
    { id: 'n', label: 'N', title: 'Nuls', align: 'right', hide: 's', render: (r) => r.drawn },
    { id: 'p', label: 'P', title: 'Perdus', align: 'right', hide: 's', render: (r) => r.lost },
    { id: 'diff', label: 'Diff.', title: 'Différence de buts', align: 'right', render: (r) => (r.diff > 0 ? `+${r.diff}` : r.diff) },
  ];
  const groups = groupsView(state, stage);
  return (
    <>
      {stages.length > 1 && <div class="m-comp-options"><Select label="Phase" value={stage ?? ''} onChange={setStage} options={stages.map((s) => ({ value: s.id, label: s.name }))} /></div>}
      <div class={cx('m-comp-groups', groups.length > 1 && 'is-many')}>
        {groups.map((g) => (
          <section key={g.id}>
            {g.name && <h3 class="t-title m-comp-h">{g.name}</h3>}
            {g.rows.length ? <Table caption={g.name || 'Classement'} columns={columns} rows={g.rows} rowKey={(r) => r.team} selected={(r) => r.team === mine} onRow={(r) => go('team', { id: r.team })}
              mark={(r) => (r.zone?.tone === 'title' ? 'good' : r.zone?.tone === 'good' ? 'warn' : r.zone?.tone === 'out' ? 'bad' : undefined)} />
              : <p class="t-soft">{g.waiting.join(', ')}</p>}
          </section>
        ))}
      </div>
    </>
  );
}

function Knockout({ state, mine }: { state: Competition; mine: string }) {
  const { index } = useDb();
  return (
    <div class="m-comp-brackets">
      {bracketView(state).map((b) => (
        <section key={b.name}>
          {b.name && <h3 class="t-title m-comp-h">{b.name}</h3>}
          <div class="m-comp-rounds">
            {b.rounds.map((r) => (
              <div key={r.name}>
                <h4 class="t-label">{r.name}</h4>
                {r.ties.map((t) => (
                  <div class="m-comp-tie on-deep" key={t.id}>
                    {t.teams.map((x, i) => (
                      <p key={i} class={cx(x.won && 'is-won', x.team === mine && 'is-mine')}>
                        <span class="t-cut">{x.team ? index.team(x.team)?.short : x.label}</span>
                        <span class="t-tab">{x.scores.join(' + ')}{x.throws !== undefined && ` (${x.throws})`}</span>
                      </p>
                    ))}
                  </div>
                ))}
              </div>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

function Calendar({ state, mine }: { state: Competition; mine: string }) {
  const { index } = useDb();
  const days = useMemo(() => calendarView(state), [state]);
  const [day, setDay] = useState(Math.min(state.day, days.length - 1));
  const view = days[Math.min(day, days.length - 1)];
  const name = (id: string | null) => (id ? index.team(id)?.short : 'À déterminer');
  return (
    <>
      <div class="m-comp-options"><Select label="Journée" value={day} onChange={setDay} options={days.map((d) => ({ value: d.index, label: d.name, hint: longDate(d.from) }))} /></div>
      <ul class="m-comp-matches">
        {view.fixtures.map((f) => {
          const r = f.result, wonHome = r && r.score[0] > r.score[1], wonAway = r && r.score[1] > r.score[0];
          return (
            <li key={f.id} class={cx((f.home === mine || f.away === mine) && 'is-mine')}>
              <span class={cx('t-cut', wonHome && 'is-won')}>{name(f.home)}</span>
              <b class="t-tab">{r ? `${r.score[0]} - ${r.score[1]}` : 'à venir'}{r?.shootout && <small> ({r.shootout[0]}-{r.shootout[1]})</small>}</b>
              <span class={cx('t-cut', wonAway && 'is-won')}>{name(f.away)}</span>
            </li>
          );
        })}
      </ul>
    </>
  );
}

function Players({ state, mine }: { state: Competition; mine: string }) {
  const { db, index } = useDb();
  const [key, setKey] = useState<RankingKey>('goals');
  const rows = useMemo(() => ranking(state, key, 20), [state, key]);
  if (!state.fixtures.some((f) => f.result)) return <Empty title="Aucun match joué" text="Les meilleurs joueurs apparaissent après la première journée." />;
  const value = (p: (typeof rows)[number]) => (key === 'saveRate' ? `${Math.round(saveRate(p) * 100)}\u00a0%` : key === 'note' ? p.note.toFixed(1).replace('.', ',') : p[key]);
  const columns: Column<(typeof rows)[number]>[] = [
    { id: 'rank', label: '', title: 'Place', align: 'right', width: '2.5rem', render: (_, i) => <b class="t-num">{i + 1}</b> },
    { id: 'name', label: 'Joueur', main: true, render: (p) => { const d = db.players[p.pid]; return <span class="t-cut">{d ? `${d.first} ${d.last}` : p.pid}</span>; } },
    { id: 'team', label: 'Équipe', hide: 's', render: (p) => index.team(p.team)?.short },
    { id: 'matches', label: 'J', title: 'Matchs joués', align: 'right', render: (p) => p.matches },
    { id: 'value', label: RANKINGS.find((r) => r.key === key)!.label, align: 'right', render: (p) => <b class="t-tab">{value(p)}</b> },
  ];
  return (
    <>
      <div class="m-comp-options"><Select label="Classement des joueurs" value={key} onChange={setKey} options={RANKINGS.map((r) => ({ value: r.key, label: r.label }))} /></div>
      <Table caption="Meilleurs joueurs" columns={columns} rows={rows} rowKey={(p) => `${p.team}-${p.pid}`} selected={(p) => p.team === mine} onRow={(p) => go('player', { pid: p.pid })} />
    </>
  );
}
