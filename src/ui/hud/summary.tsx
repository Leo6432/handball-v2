/** Contents of the half-time and full-time panels, also shown in the pause: story of the match, statistics, players. */
import { useMemo, useState } from 'preact/hooks';
import type { GameView } from '../../shared/contracts';
import type { MatchConfig, MatchStats, Side } from '../../shared/types';
import { cx, Portrait, Segmented, Table } from '../kit';
import type { Column } from '../kit';
import { NB, plural } from '../lib/format';
import { Duels, LeadChart, Legend, ZoneCourt } from './charts';
import { bestRun, deeds, mark, percent, performers } from './figures';
import type { Performer } from './figures';
import { ShirtNumber } from './lower';
import { kitOf } from './state';

export interface SummaryProps {
  config: MatchConfig;
  stats: MatchStats;
  view: GameView;
  period: number;
  now: number;
}

const portraitOf = (config: MatchConfig, view: GameView, p: Performer) => {
  const person = config.teams[p.side].squad.find((s) => s.pid === p.pid)!;
  return { player: person.data, source: () => view.portrait(person.data, kitOf(config, p.side, p.keeper), p.num, p.keeper) };
};

/** the player of the match, with his face */
function Best({ config, view, p, label }: { config: MatchConfig; view: GameView; p: Performer; label: string }) {
  const { player, source } = useMemo(() => portraitOf(config, view, p), [p.pid]);
  const kit = kitOf(config, p.side, p.keeper);
  return (
    <section class="h-best on-deep k-arc-br">
      <Portrait pid={p.pid} player={player} kit={kit} num={p.num} source={source} />
      <div>
        <p class="t-label t-soft">{label}</p>
        <h2 class="t-title">{p.name}</h2>
        <p class="t-label">{config.teams[p.side].team.name}, n°{NB}{p.num}</p>
        <p class="t-lead">{deeds(p.stats, p.keeper)}</p>
      </div>
      <Mark value={p.stats.note} big />
    </section>
  );
}

/** mark out of ten in a small goal area */
const Mark = ({ value, big }: { value: number; big?: boolean }) => <span class={cx('h-mark t-num', big && 'h-mark--big', value >= 8 && 'is-high')} aria-label={`Note${NB}: ${mark(value)} sur 10`}>{mark(value)}</span>;

function Line({ config, p }: { config: MatchConfig; p: Performer }) {
  return (
    <li>
      <ShirtNumber kit={kitOf(config, p.side, p.keeper)} num={p.num} />
      <span><b class="t-name t-cut">{p.name}</b><small class="t-fine t-soft t-cut">{deeds(p.stats, p.keeper)}</small></span>
      <Mark value={p.stats.note} />
    </li>
  );
}

export function Story({ config, stats, view, period, now, mvp }: SummaryProps & { mvp?: string }) {
  const all = performers(config, stats);
  const best = all.find((p) => p.pid === mvp) ?? all[0];
  const run = bestRun(stats);
  const three = (side: Side) => all.filter((p) => p.side === side && p.pid !== best?.pid).slice(0, 3);
  return (
    <div class="h-story">
      {best && <Best config={config} view={view} p={best} label={mvp ? 'Joueur du match' : 'Meilleur joueur pour l’instant'} />}
      <div class="h-story-chart">
        <LeadChart config={config} stats={stats} period={period} now={now} />
        {run && <p class="t-label t-soft">Plus longue série{NB}: {plural(run.goals, 'but')} de suite pour {config.teams[run.side].team.short}.</p>}
      </div>
      {([0, 1] as const).map((side) => (
        <section key={side} class="h-three"><h3 class="t-head">{config.teams[side].team.short}</h3><ul>{three(side).map((p) => <Line key={p.pid} config={config} p={p} />)}</ul></section>
      ))}
    </div>
  );
}

export function TeamsView({ config, stats }: { config: MatchConfig; stats: MatchStats }) {
  return (
    <div class="h-teams">
      <Duels config={config} stats={stats} />
      <section>
        <h3 class="t-head">Buts et tirs par zone</h3>
        <div class="h-zones-pair">{([0, 1] as const).map((side) => <ZoneCourt key={side} stats={stats} side={side} label={config.teams[side].team.short} />)}</div>
        <Legend config={config} />
      </section>
    </div>
  );
}

const COLUMNS = (config: MatchConfig): Column<Performer>[] => [
  { id: 'num', label: 'N°', title: 'Numéro', align: 'right', width: '3rem', render: (p) => <ShirtNumber kit={kitOf(config, p.side, p.keeper)} num={p.num} /> },
  { id: 'name', label: 'Joueur', main: true, render: (p) => p.name },
  { id: 'goals', label: 'Buts', align: 'right', sortable: true, render: (p) => (p.keeper && !p.stats.shots ? '–' : `${p.stats.goals}/${p.stats.shots}`) },
  { id: 'assists', label: 'Passes', title: 'Passes décisives', align: 'right', sortable: true, hide: 's', render: (p) => p.stats.assists || '–' },
  { id: 'saves', label: 'Arrêts', align: 'right', sortable: true, render: (p) => (p.stats.faced ? `${p.stats.saves} (${percent(p.stats.saves, p.stats.faced)}${NB}%)` : '–') },
  { id: 'lost', label: 'Pertes', title: 'Ballons perdus', align: 'right', sortable: true, hide: 's', render: (p) => p.stats.turnovers || '–' },
  { id: 'two', label: `2${NB}min`, title: 'Exclusions de deux minutes', align: 'right', sortable: true, hide: 's', render: (p) => p.stats.twoMin || '–' },
  { id: 'time', label: 'Temps', title: 'Temps de jeu', align: 'right', sortable: true, hide: 's', render: (p) => `${Math.round(p.stats.time / 60)}${NB}min` },
  { id: 'note', label: 'Note', align: 'right', sortable: true, render: (p) => <Mark value={p.stats.note} /> },
];
const VALUES: Record<string, (p: Performer) => number> = {
  goals: (p) => p.stats.goals, assists: (p) => p.stats.assists, saves: (p) => p.stats.saves, lost: (p) => p.stats.turnovers, two: (p) => p.stats.twoMin, time: (p) => p.stats.time, note: (p) => p.stats.note,
};

export function PlayersView({ config, stats }: { config: MatchConfig; stats: MatchStats }) {
  const [side, setSide] = useState<-1 | Side>(-1);
  const [sort, setSort] = useState({ id: 'note', desc: true });
  const rows = performers(config, stats).filter((p) => side === -1 || p.side === side).sort((a, b) => (VALUES[sort.id](b) - VALUES[sort.id](a)) * (sort.desc ? 1 : -1));
  return (
    <div class="h-players">
      <Segmented label="Équipe" hideLabel fill={false} value={side} onChange={setSide} options={[{ value: -1 as const, label: 'Les deux' }, { value: 0 as const, label: config.teams[0].team.short }, { value: 1 as const, label: config.teams[1].team.short }]} />
      <Table caption="Statistiques des joueurs" columns={COLUMNS(config)} rows={rows} rowKey={(p) => p.pid} sort={sort} onSort={(id) => setSort((s) => ({ id, desc: s.id === id ? !s.desc : true }))} />
    </div>
  );
}
