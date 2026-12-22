/** Entraînement (shooting or in the goal), and the entrance of the seven metre throws. */
import { useState } from 'preact/hooks';
import { DIFFICULTIES, sparringPartner, trainingConfig } from '../../modes/config';
import { Ball, BallShape, Button, GoalFront, KeeperFigure, Select, activeDevice, cx } from '../kit';
import { load, save } from '../lib/storage';
import { useDb, useServices, useStore } from '../context';
import { go, route } from '../router';
import { Screen } from './frame';
import { MatchScreen } from './match';
import { TeamField } from './teams';

type Drill = 'shoot' | 'keeper';
const DRILLS: { value: Drill; title: string; text: string }[] = [
  { value: 'shoot', title: 'Au tir', text: 'Seul face au gardien, de toutes les places.' },
  { value: 'keeper', title: 'Dans le but', text: 'Vous gardez le but contre les tireurs.' },
];

export function PracticeScreen() {
  return route.peek().params.kind === 'seven' ? <MatchScreen seven /> : <Training />;
}

function Training() {
  const services = useServices();
  const { db, index } = useDb();
  const store = useStore();
  const [drill, setDrill] = useState<Drill>(() => (load<unknown>('drill', 'shoot') === 'keeper' ? 'keeper' : 'shoot'));
  const m = store.match.value;
  const team = m.teams[m.side ?? 0];
  const [opponent, setOpponent] = useState(() => sparringPartner(db, team));
  const choose = (d: Drill) => { setDrill(d); save('drill', d); };
  const start = () => services.play({
    config: trainingConfig(db, { kind: drill, team: store.choice(team), opponent: store.choice(opponent), difficulty: m.difficulty, player: { name: store.name.value || 'Vous' } }),
    devices: [activeDevice()],
  });
  return (
    <Screen title="Entraînement" class="m-training"
      actions={<>
        <Button icon="users" navKey="lineup" onPress={() => go('lineup', { side: String(m.side ?? 0) })}>Composition</Button>
        <Button kind="primary" size="l" navKey="start" onPress={start}>Commencer</Button>
      </>}>
      <div class="m-drills" role="radiogroup" aria-label="Exercice" data-group>
        {DRILLS.map((d) => {
          const on = d.value === drill;
          return (
            <button type="button" role="radio" aria-checked={on} key={d.value} class={cx('m-drill', on && 'on-area')} data-autofocus={on ? '' : undefined} data-key={`drill-${d.value}`} data-sound="move" onClick={() => choose(d.value)}>
              <span class="t-title">{d.title}</span>
              <span class="t-soft">{d.text}</span>
              <GoalFront stripe={on ? 'var(--ink)' : 'var(--area)'}>
                {d.value === 'keeper' ? <KeeperFigure /> : (
                  <g>
                    <path d="M-.9 2.1Q.2 .9 1.16 .32" fill="none" stroke="currentColor" stroke-width=".035" stroke-dasharray=".1 .08" />
                    <g transform="translate(1.2 .3) scale(.13)"><BallShape fill={on ? 'var(--line)' : 'var(--resin)'} /></g>
                  </g>
                )}
              </GoalFront>
              {on && <i><Ball size="1.75rem" /></i>}
            </button>
          );
        })}
      </div>
      <div class="m-options">
        <TeamField label="Votre équipe" navKey="mine" value={team} except={opponent} onPick={(id) => { store.setTeam(m.side ?? 0, id); if (!index.team(opponent) || opponent === id) setOpponent(sparringPartner(db, id)); }} />
        <TeamField label="Adversaire" navKey="other" value={opponent} except={team} onPick={setOpponent} />
        <Select label="Niveau" navKey="level" value={m.difficulty} onChange={(difficulty) => { store.match.value = { ...m, difficulty }; }} options={DIFFICULTIES.map((d) => ({ value: d.value, label: d.label, hint: d.text }))} />
      </div>
    </Screen>
  );
}
