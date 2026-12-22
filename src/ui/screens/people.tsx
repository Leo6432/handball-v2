/** À plusieurs: two to four people on this device, each one in the half of his team, with a device of his own. */
import type { CSSProperties } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import type { DeviceId } from '../../shared/contracts';
import type { Side } from '../../shared/types';
import { Button, Icon, Segmented, Select, TextField, activeDevice, cx } from '../kit';
import { MOST_PEOPLE, PERSON_COLOURS, PERSON_NAME, addPerson, chooseDevice, giveDevices, type Person } from '../lib/people';
import { DeviceDrawing, DeviceName, deviceIcon, type Moment } from '../devices';
import { useDevices, useServices, useStore } from '../context';
import { back, go, route } from '../router';
import { Screen } from './frame';
import { Duel } from './teams';

export const PersonDisc = ({ i, size }: { i: number; size?: string }) => <span class="m-disc t-num" style={{ background: PERSON_COLOURS[i], ...(size ? { '--d': size } : {}) } as CSSProperties}>{i + 1}</span>;

export function PeopleScreen() {
  const { input } = useServices();
  const store = useStore();
  const devices = useDevices();
  const ids = devices.map((d) => d.id);
  const people = store.people.value;
  const [moment, setMoment] = useState<Moment>('attack');
  const changing = route.peek().params.change === '1';
  const set = (next: readonly Person[]) => { store.people.value = giveDevices(next, ids, activeDevice()); };
  // a pad that wakes up goes to the first person who waits for one
  useEffect(() => { set(store.people.peek()); }, [ids.join()]);

  const setups = store.teams();
  const missing = people.filter((p) => p.device === null).length;
  const onKeys = people.filter((p) => p.device?.startsWith('keyboard')).length;
  const phone = ids.includes('touch') && !ids.some((d) => d.startsWith('pad'));
  const name = (id: DeviceId) => devices.find((d) => d.id === id)?.label ?? id;

  const half = (side: Side) => {
    const team = setups[side].team;
    const mine = people.map((p, i) => ({ p, i })).filter((x) => x.p.side === side);
    return (
      <div class="m-side">
        <h2 class="m-side-team"><span class="t-label t-soft">{side ? 'Équipe à l’extérieur' : 'Équipe à domicile'}</span><span class="t-title">{team.short}</span></h2>
        {mine.map(({ p, i }) => (
          <div class="m-person on-line" key={i} role="group" aria-label={p.name}>
            <PersonDisc i={i} />
            <TextField label="Nom" hideLabel value={p.name} maxLength={PERSON_NAME} navKey={`name-${i}`} onChange={(v) => set(people.map((q, k) => (k === i ? { ...q, name: v } : q)))} />
            <Button kind="quiet" icon={side ? 'prev' : 'next'} label={`Passer avec ${setups[1 - side].team.short}`} navKey={`side-${i}`} class="m-person-side" sound="whoosh" onPress={() => set(people.map((q, k) => (k === i ? { ...q, side: (1 - side) as Side } : q)))} />
            <Select label={`Appareil de ${p.name || `joueur ${i + 1}`}`} hideLabel navKey={`device-${i}`} class="m-person-device" value={p.device ?? ''} onChange={(d) => { if (d) set(chooseDevice(people, i, d as DeviceId)); }}
              options={devices.map((d) => ({ value: d.id as string, label: d.label }))} renderOption={(o) => <DeviceName id={o.value as DeviceId} label={o.label} />} />
            {people.length > 2 && <Button kind="quiet" icon="close" label={`Retirer ${p.name}`} navKey={`remove-${i}`} class="m-person-remove" sound="back" onPress={() => set(people.filter((_, k) => k !== i))} />}
          </div>
        ))}
        {!mine.length && <p class="m-side-empty t-lead">L’ordinateur joue cette équipe.</p>}
      </div>
    );
  };

  return (
    <Screen title="À plusieurs" fixed class="m-people"
      actions={<>
        {people.length < MOST_PEOPLE && <Button icon="plus" navKey="add" onPress={() => set(addPerson(people))}>Ajouter une personne</Button>}
        <Button kind="primary" size="l" navKey="next" autofocus disabled={missing > 0} onPress={() => (changing ? back() : go('match', { people: '1' }))}>{changing ? 'Valider' : 'Choisir les équipes'}</Button>
      </>}>
      <div class="m-people-body k-scroll">
        <Duel class="m-people-duel" setups={setups} left={half(0)} right={half(1)} />
        {missing > 0 && (
          <div class="m-notice on-area" role="status">
            <Icon name="pad" size="2rem" />
            <p><b>{missing > 1 ? `Il manque ${missing} manettes.` : 'Il manque une manette.'}</b> {phone ? 'Sur un téléphone, une seule personne joue avec l’écran. Branchez une manette et appuyez sur un bouton, ou jouez en ligne avec deux téléphones.' : 'Branchez-la, puis appuyez sur un de ses boutons.'}</p>
            {phone && <Button size="s" icon="online" navKey="online" onPress={() => go('online')}>Jouer en ligne</Button>}
          </div>
        )}
        <div class="m-people-help">
          <Segmented label="Commandes" value={moment} onChange={setMoment} fill={false} options={[{ value: 'attack', label: 'En attaque' }, { value: 'defence', label: 'En défense' }]} />
          <div class="m-people-devices">
            {people.map((p, i) => p.device && (
              <section key={i}>
                <h3 class="t-label"><PersonDisc i={i} size="1.625rem" />{p.name || `Joueur ${i + 1}`}<span class="t-soft"><Icon name={deviceIcon(p.device)} size="1.125rem" />{name(p.device)}</span></h3>
                <DeviceDrawing device={p.device} input={input} moment={moment} shared={onKeys > 1} class={cx(p.device === 'touch' && 'is-touch')} />
              </section>
            ))}
          </div>
          {people.some((p) => p.device === 'keyboard2') && onKeys > 1 && <p class="t-fine t-soft">Sans pavé numérique, les touches entre les lettres et Entrée font la même chose : voyez les commandes dans les réglages.</p>}
        </div>
      </div>
    </Screen>
  );
}
