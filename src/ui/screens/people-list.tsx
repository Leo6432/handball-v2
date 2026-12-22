/** Pieces shared by the pages about players: facts, dialog to choose somebody, the seven on the court. */
import type { CSSProperties } from 'preact';
import { useMemo, useState } from 'preact/hooks';
import { POSITIONS, POS_LABEL } from '../../shared/court';
import type { PlayerData, Pos, TeamData } from '../../shared/types';
import { CourtBoard, Dialog, Empty, PlayerCard, RatingBadge, Shirt, TextField, countryName } from '../kit';
import { HAND_LABEL, NB, ageOf, kilos, longDate, metres } from '../lib/format';
import { listPlayers, searchPlayers, sortPlayers, type Listed } from '../lib/ranking';
import { useDb } from '../context';

export const kitOf = (team: TeamData, p: PlayerData) => (p.pos === 'GK' ? team.kits.gk : team.kits.home);

export interface Fact { label: string; value: string; /** an estimate, not a published fact */ est?: boolean; }
export function factsOf(p: PlayerData): Fact[] {
  const est = (key: string) => p.est?.includes(key);
  const age = ageOf(p.born);
  return [
    { label: p.pos2?.length ? 'Postes' : 'Poste', value: [p.pos, ...(p.pos2 ?? [])].map((x, i) => (i ? POS_LABEL[x].name.toLowerCase() : POS_LABEL[x].name)).join(', '), est: est('pos') || est('pos2') },
    { label: 'Âge', value: age === null ? 'Inconnu' : `${age}${NB}ans`, est: est('born') },
    { label: 'Naissance', value: longDate(p.born) || 'Inconnue', est: est('born') },
    { label: 'Taille', value: metres(p.height), est: est('height') },
    { label: 'Poids', value: kilos(p.weight), est: est('weight') },
    { label: 'Main', value: HAND_LABEL[p.hand], est: est('hand') },
    { label: 'Nationalité', value: countryName(p.nat) },
  ];
}

/** choosing a player among everybody: the best ones first, or a search by name */
export function PlayerPicker({ title, keepers, except, onPick, onClose }: { title: string; keepers?: boolean; except?: string; onPick: (pid: string) => void; onClose: () => void }) {
  const { db } = useDb();
  const [text, setText] = useState('');
  const all = useMemo(() => listPlayers(db, null), [db]);
  const list = useMemo(() => (text.trim() ? searchPlayers(all, text) : sortPlayers(all.filter((x) => keepers === undefined || (x.data.pos === 'GK') === keepers), 'ovr')).filter((x) => x.pid !== except).slice(0, 60), [text, all]);
  return (
    <Dialog title={title} onClose={onClose} flush class="m-picker">
      <div class="m-picker-tools"><TextField label="Chercher un joueur" hideLabel icon="search" value={text} onChange={setText} placeholder="Nom du joueur" /></div>
      <div class="m-picker-players">
        {list.map((x, i) => <PlayerCard key={x.pid} size="s" pid={x.pid} player={x.data} num={x.num} kit={kitOf(x.team, x.data)} detail={`${POS_LABEL[x.data.pos].name}, ${x.team.short}`} autofocus={i === 0 && !text} onPress={() => { onPick(x.pid); onClose(); }} />)}
      </div>
      {!list.length && <Empty title="Aucun joueur trouvé" text="Essayez avec le nom de famille seul." />}
    </Dialog>
  );
}

const SPOTS: Record<Pos, [number, number]> = { LW: [-8.1, 2.5], RW: [8.1, 2.5], PV: [0, 6.7], LB: [-5.9, 9.1], RB: [5.9, 9.1], CB: [0, 11], GK: [0, 15.4] };
const VIEW: [number, number, number, number] = [-10.2, -0.6, 20.4, 18];

/** the best seven at their places */
export function SevenBoard({ seven, onPress }: { seven: Partial<Record<Pos, Listed>>; onPress: (pid: string) => void }) {
  return (
    <div class="l-board m-seven" style={{ '--ratio': VIEW[2] / VIEW[3] } as CSSProperties}>
      <CourtBoard view={VIEW} line={0.09} dash={0.36} goal={false} keeperLine={false} sevenLine={false} class="l-court" />
      {POSITIONS.map((pos) => {
        const x = seven[pos];
        if (!x) return null;
        return (
          <button type="button" key={pos} class="l-seat" data-key={`best-${pos}`} aria-label={`${POS_LABEL[pos].name} : ${x.data.label}, ${x.team.name}, note ${x.data.ovr}`} onClick={() => onPress(x.pid)}
            style={{ '--x': ((SPOTS[pos][0] - VIEW[0]) / VIEW[2]).toFixed(4), '--y': ((SPOTS[pos][1] - VIEW[1]) / VIEW[3]).toFixed(4) } as CSSProperties}>
            <span class="l-seat-shirt"><Shirt kit={kitOf(x.team, x.data)} num={x.num} size="100%" /></span>
            <RatingBadge value={x.data.ovr} size="s" />
            <span class="l-seat-name t-name">{x.data.label}</span>
          </button>
        );
      })}
    </div>
  );
}
