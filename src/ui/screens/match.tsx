/** Match rapide, and the choice of the teams for « À plusieurs ». The court from above: one team in each half. */
import { useRef, useState } from 'preact/hooks';
import type { DeviceId } from '../../shared/contracts';
import type { Side, TeamSetup } from '../../shared/types';
import { DIFFICULTIES, HALF_CHOICES, matchConfig, shootoutConfig } from '../../modes/config';
import type { KitWish } from '../../modes/kits';
import { levelOf } from '../../modes/lineup';
import { Button, Segmented, Select, Shirt, Stars, Toggle, activeDevice, cx, toast, uiSound, useNav } from '../kit';
import { starsOf } from '../lib/format';
import { useDb, useDevices, useServices, useStore } from '../context';
import { go, route } from '../router';
import { Screen } from './frame';
import { firstPeople, giveDevices } from '../lib/people';
import { Duel, TeamPicker, teamsOfLeague, useNeighbours } from './teams';

export const RATING_NAMES = [['ovr', 'Général'], ['att', 'Attaque'], ['def', 'Défense'], ['gk', 'Gardiens']] as const;

/** big name of a team: arrows change it, a press opens the list */
export function TeamChooser({ side, setup, other, onChange, title, wishes }: { side: Side; setup: TeamSetup; other?: string; onChange: (id: string) => void; title: string; /** choice of the shirt, when it is possible */ wishes?: { value: KitWish; set: (w: KitWish) => void } }) {
  const { db, index } = useDb();
  const [open, setOpen] = useState(false);
  const name = useRef<HTMLButtonElement>(null);
  const { team } = setup;
  const league = index.leaguesOf(team.id)[0];
  const list = league ? teamsOfLeague(league, index.team) : db.teams;
  const next = useNeighbours(team.id, other);
  const random = () => {
    const free = list.filter((t) => t.id !== team.id && t.id !== other);
    if (free.length) onChange(free[Math.floor(Math.random() * free.length)].id);
  };
  useNav(name, (cmd) => {
    // the name turns with the arrows; the other half is reached from the buttons under it
    if (cmd !== 'left' && cmd !== 'right') return false;
    uiSound('move');
    onChange(next(cmd === 'left' ? -1 : 1));
    return true;
  });
  const level = levelOf(db, setup);
  const homeKit = setup.kit === team.kits.home || JSON.stringify(setup.kit) === JSON.stringify(team.kits.home);
  const awayKit = !homeKit && JSON.stringify(setup.kit) === JSON.stringify(team.kits.away);
  return (
    <div class="m-team">
      <div class="m-team-head">
        <p class="t-label t-soft">{title}</p>
        <button type="button" class="m-team-name" ref={name} data-key={`team-${side}`} data-autofocus={side === 0 ? '' : undefined} aria-label={`${title} : ${team.name}. Changer d’équipe`} onClick={() => setOpen(true)}>
          <span class="t-num">{team.name}</span>
        </button>
        <div class="m-team-tools">
          <Button kind="pick" icon="prev" label="Équipe précédente" sound="move" onPress={() => onChange(next(-1))} />
          <Button kind="pick" icon="next" label="Équipe suivante" sound="move" onPress={() => onChange(next(1))} />
          <Button kind="pick" icon="random" label="Équipe au hasard" sound="move" onPress={random} />
          <Button kind="pick" icon="search" navKey={`search-${side}`} onPress={() => setOpen(true)}>{league?.name ?? 'Équipes'}</Button>
        </div>
      </div>
      <div class="m-team-shirt">
        <Shirt kit={setup.kit} num={7} view="back" shorts size="100%" label={`Maillot de ${team.short}`} />
        {wishes && (
          <div class="m-team-kits" role="group" aria-label={`Maillot de ${team.short}`}>
            {([['home', team.kits.home, homeKit, 'Maillot domicile'], ['away', team.kits.away, awayKit, 'Maillot extérieur']] as const).map(([w, kit, on, label]) => (
              <button type="button" key={w} class={cx('m-kit', on && 'is-on')} aria-pressed={on} aria-label={label} title={label} data-sound="move" onClick={() => wishes.set(w)}><Shirt kit={kit} size="2.25rem" /></button>
            ))}
          </div>
        )}
      </div>
      <div class="m-team-level">
        <Stars value={starsOf(level.ovr)} size="1.125rem" />
        <dl class="k-ratings">{RATING_NAMES.map(([k, label]) => <div key={k}><dt class="t-fine">{label}</dt><dd class="t-num t-tab">{Math.round(level[k])}</dd></div>)}</dl>
      </div>
      {open && <TeamPicker title={title} value={team.id} except={other} onPick={onChange} onClose={() => setOpen(false)} />}
    </div>
  );
}

/** `seven`: only seven metre throws, for one or two people */
export function MatchScreen({ seven = false }: { seven?: boolean }) {
  const services = useServices();
  const { db } = useDb();
  const store = useStore();
  const devices = useDevices();
  const [duo, setDuo] = useState(false);
  const together = duo || (!seven && route.peek().params.people === '1');
  const people = duo ? giveDevices(firstPeople(null), devices.map((d) => d.id), activeDevice()) : together ? store.people.value : [];
  const m = store.match.value;
  const set = (patch: Partial<typeof m>) => { store.match.value = { ...m, ...patch }; };
  const setups = store.teams();
  const last = store.last.value;
  const again = last && last.teams[0] === m.teams[0] && last.teams[1] === m.teams[1] ? last : null;

  const setKit = (side: Side, wish: KitWish) => {
    const kits: [KitWish, KitWish] = [...m.kits];
    kits[side] = wish;
    // the last wish wins: the other team changes its shirt when the two are too close
    if (kits[1 - side] !== 'auto') kits[1 - side] = 'auto';
    set({ kits });
  };

  const play = async (flip = false) => {
    const order = <T,>(p: readonly [T, T]): [T, T] => (flip ? [p[1], p[0]] : [p[0], p[1]]);
    const side = (s: Side): Side => (flip ? ((1 - s) as Side) : s);
    const ids = order(m.teams), kits = order(m.kits);
    const players = together ? people.map((p) => ({ side: side(p.side), name: p.name })) : m.side === null && !seven ? [] : [{ side: side(m.side ?? 0), name: store.name.value || 'Vous' }];
    const given: DeviceId[] = together ? people.map((p) => p.device ?? 'keyboard1') : m.side === null && !seven ? [] : [activeDevice()];
    const home = db.teams.find((t) => t.id === ids[0]);
    const config = (seven ? shootoutConfig : matchConfig)(db, {
      teams: [store.choice(ids[0], kits[0]), store.choice(ids[1], kits[1])], players, halfSeconds: m.half, difficulty: m.difficulty, knockout: m.knockout,
      info: { ...(seven ? {} : { competition: 'Match amical' }), ...(home?.arena ? { venue: `${home.arena.name}, ${home.arena.city}` } : {}) },
    });
    const result = await services.play({ config, devices: given });
    if (!result || seven) return;
    if (flip) set({ teams: ids, kits, side: m.side === null ? null : side(m.side) });
    store.finished(ids, result, players.length);
  };

  const sides: { value: string; label: string; disabled?: boolean; hint?: string }[] = [{ value: '0', label: setups[0].team.short }, { value: '1', label: setups[1].team.short },
    seven ? { value: '2', label: 'À deux', disabled: devices.length < 2, hint: people.map((p) => `${p.name} : ${devices.find((d) => d.id === p.device)?.label ?? ''}`).join(', ') } : { value: '-', label: 'Personne' }];
  return (
    <Screen title={seven ? 'Séance de 7 m' : together ? 'À plusieurs' : 'Match rapide'} fixed class="m-match"
      hints={[['move', 'Se déplacer'], ['ok', 'Choisir'], ['back', 'Retour']]}
      actions={<>
        <Button icon="users" navKey="lineup" onPress={() => go('lineup', { side: String(together ? 0 : m.side ?? 0) })}>Composition</Button>
        <Button kind="primary" size="l" navKey="play" onPress={() => play()}>Jouer</Button>
      </>}>
      <div class="m-match-body k-scroll">
        <Duel setups={setups}
          left={<TeamChooser side={0} title="Équipe à domicile" setup={setups[0]} other={m.teams[1]} onChange={(id) => store.setTeam(0, id)} wishes={{ value: m.kits[0], set: (w) => setKit(0, w) }} />}
          right={<TeamChooser side={1} title="Équipe à l’extérieur" setup={setups[1]} other={m.teams[0]} onChange={(id) => store.setTeam(1, id)} wishes={{ value: m.kits[1], set: (w) => setKit(1, w) }} />}
          middle={<Button kind="pick" icon="swap" label="Échanger les deux équipes" navKey="swap" class="m-swap" onPress={() => set({ teams: [m.teams[1], m.teams[0]], kits: [m.kits[1], m.kits[0]], side: m.side === null ? null : ((1 - m.side) as Side) })} />}
        />
        {again && !seven && (
          <div class="m-again">
            <p class="t-label"><span class="t-soft">Dernier match</span> <b class="t-num">{setups[0].team.abbr} {again.score[0]}-{again.score[1]} {setups[1].team.abbr}</b></p>
            <Button size="s" icon="reset" navKey="again" onPress={() => play(true)}>Revanche</Button>
          </div>
        )}
        <div class={cx('m-options', seven && 'm-options--seven')}>
          {!seven && <Select label="Durée" navKey="half" value={m.half} onChange={(half) => set({ half })} options={HALF_CHOICES} />}
          <Select label="Niveau de l’adversaire" navKey="level" value={m.difficulty} onChange={(difficulty) => set({ difficulty })} options={DIFFICULTIES.map((d) => ({ value: d.value, label: d.label, hint: d.text }))} />
          {together && !duo
            ? <div class="k-field"><span class="k-field-label">Joueurs</span><Button icon="users" navKey="people" class="m-people-button" onPress={() => go('people', { change: '1' })}>{[0, 1].map((s) => people.filter((p) => p.side === s).length).join(' contre ')}</Button></div>
            : <Segmented label="Vous jouez avec" value={duo ? '2' : m.side === null ? (seven ? '0' : '-') : String(m.side)} options={sides} onChange={(v) => {
                setDuo(v === '2');
                if (v !== '2') set({ side: v === '-' ? null : (Number(v) as Side) });
                if (v === '-') toast('L’ordinateur jouera les deux équipes.');
              }} />}
          {seven ? <p class="m-seven-rule t-soft">Cinq tirs par équipe, puis un tir chacune jusqu’à la différence. Vous tirez, puis vous gardez le but.</p>
            : <Toggle label="Il faut un vainqueur" hint="Prolongation, puis jets de 7 m" value={m.knockout} onChange={(knockout) => set({ knockout })} />}
        </div>
      </div>
    </Screen>
  );
}
