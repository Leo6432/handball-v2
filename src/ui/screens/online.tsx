/** En ligne: create a room and dictate its code, or join one; then the room, with the two teams in the two halves. */
import type { ComponentChildren } from 'preact';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { LobbyMember, LobbyState, OnlineSetup } from '../../shared/contracts';
import type { Side, TeamSetup } from '../../shared/types';
import { DIFFICULTIES, HALF_CHOICES, defaultOnlineSetup } from '../../modes/config';
import { buildTeams, type TeamChoice } from '../../modes/lineup';
import { CODE_LENGTH, CODE_LETTERS, NAME_LENGTH } from '../../net/codes';
import { SAY } from '../../net/errors';
import { Ball, Button, Confirm, Empty, Icon, RatingBadge, Select, TextField, Toggle, cx, navMode, uiSound, useNav, useNavMode } from '../kit';
import { NB } from '../lib/format';
import { dictated, spelled } from '../lib/dictate';
import { connecting, copyCode, hostRoom, joinRoom, leaveRoom, lobby, lobbyState, lookForTransports, onlineTeam, onlineTeams, problem, shareCode, transports } from '../lobby';
import { useDb, useServices, useStore } from '../context';
import { back, go, route } from '../router';
import { Screen } from './frame';
import { Duel, TeamPicker } from './teams';

export function OnlineScreen() {
  const services = useServices();
  useEffect(() => { void lookForTransports(services); }, []);
  const state = lobbyState.value;
  return state ? <Room state={state} key="room" /> : <Entrance key="entrance" />;
}

/* ---------------- entrance ---------------- */

/** letters typed or pasted that can belong to a code */
const onlyCode = (text: string) => [...text.toUpperCase()].filter((c) => CODE_LETTERS.includes(c)).slice(0, CODE_LENGTH).join('');

/** five cells: typed with a keyboard, or chosen one after the other with a pad (up and down change the letter) */
function CodeField({ value, onChange, onSubmit }: { value: string; onChange: (v: string) => void; onSubmit: () => void }) {
  const ref = useRef<HTMLInputElement>(null);
  const pad = useNavMode() === 'pad';
  const [chosen, choose] = useState(0);
  const at = pad ? Math.min(chosen, value.length, CODE_LENGTH - 1) : Math.min(value.length, CODE_LENGTH - 1);
  useNav(ref, (cmd) => {
    if (navMode() !== 'pad') return false;
    if (cmd === 'ok') { if (value.length === CODE_LENGTH) onSubmit(); else choose(Math.min(value.length, CODE_LENGTH - 1)); return true; }
    if (cmd === 'left') { if (at === 0) return false; choose(at - 1); uiSound('move'); return true; }
    if (cmd === 'right') { if (at >= value.length || at === CODE_LENGTH - 1) return false; choose(at + 1); uiSound('move'); return true; }
    const i = CODE_LETTERS.indexOf(value[at] ?? '');
    const next = CODE_LETTERS[(i + (cmd === 'up' ? 1 : i < 0 ? 0 : -1) + CODE_LETTERS.length) % CODE_LETTERS.length];
    onChange(value.slice(0, at) + next + value.slice(at + 1));
    uiSound('move');
    return true;
  });
  return (
    <label class="m-code-field">
      <span class="k-sr">Code de la partie, {CODE_LENGTH} lettres ou chiffres</span>
      <span class="m-cells" aria-hidden="true">
        {Array.from({ length: CODE_LENGTH }, (_, i) => <span key={i} class={cx('m-cell t-num', i === at && 'is-at')}>{value[i] ?? ''}{i === at && <Ball size="1rem" />}</span>)}
      </span>
      <input ref={ref} type="text" value={value} autocomplete="off" autocapitalize="characters" spellcheck={false} enterKeyHint="go" data-key="code"
        onInput={(e) => { const v = onlyCode(e.currentTarget.value); e.currentTarget.value = v; onChange(v); }}
        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); onSubmit(); } }} />
    </label>
  );
}

function Entrance() {
  const services = useServices();
  const { db } = useDb();
  const store = useStore();
  const [code, setCode] = useState(() => onlyCode(route.peek().params.code ?? ''));
  const list = transports.value;
  const busy = connecting.value;
  const name = store.name.value;
  const create = () => {
    const [home, away] = store.match.value.teams;
    const base = defaultOnlineSetup(db, home);
    const setup: OnlineSetup = { ...base, teams: onlineTeams(db, store.choice(home), store.choice(away === home ? base.teams[1].id : away)), halfSeconds: store.match.value.half };
    void hostRoom(services, name, setup);
  };
  const join = () => { if (code.length === CODE_LENGTH) void joinRoom(services, code, name); };
  return (
    <Screen title="En ligne" class="m-online">
      {list && !list.length ? (
        <Empty title="Le jeu en ligne n’est pas possible ici" text="Cette page ne peut pas relier deux appareils. Vérifiez votre connexion à Internet, ou ouvrez le jeu dans un autre navigateur."
          action={<Button icon="reset" onPress={() => void lookForTransports(services)}>Réessayer</Button>} />
      ) : (
        <div class="m-entrance">
          <TextField label="Votre nom" value={name} onChange={(v) => { store.name.value = v; }} maxLength={NAME_LENGTH} placeholder="Joueur" navKey="name" class="m-entrance-name" />
          <section class="m-create on-area">
            <h2 class="t-title">Créer une partie</h2>
            <p class="t-lead">Choisissez les équipes, puis donnez le code à vos amis. De deux à quatre joueurs.</p>
            <Button kind="primary" size="l" navKey="create" autofocus={!code} disabled={!!busy || !list} onPress={create}>{busy === 'host' ? 'Création…' : 'Créer'}</Button>
          </section>
          <section class="m-join on-deep">
            <h2 class="t-title">Rejoindre une partie</h2>
            <CodeField value={code} onChange={setCode} onSubmit={join} />
            <Button kind="primary" size="l" navKey="join" autofocus={!!code} disabled={code.length < CODE_LENGTH || !!busy || !list} onPress={join}>{busy === 'join' ? 'Connexion…' : 'Rejoindre'}</Button>
          </section>
          {problem.value && <p class="m-problem on-ink t-lead" role="alert"><Icon name="warning" size="1.75rem" />{problem.value}</p>}
          {list?.length === 1 && list[0] === 'local' && <p class="t-fine t-soft">Sans connexion, la partie n’est possible qu’entre deux onglets de ce navigateur.</p>}
        </div>
      )}
    </Screen>
  );
}

/* ---------------- room ---------------- */

function CodeToShare({ code }: { code: string }) {
  const canShare = typeof navigator.share === 'function' && matchMedia('(pointer: coarse)').matches;
  return (
    <section class="m-code on-area" aria-label={`Code de la partie${NB}: ${spelled(code)}`}>
      <p class="t-label">Code à donner</p>
      <p class="m-code-letters" aria-hidden="true">{[...code].map((c, i) => <span key={i}><b class="t-num">{c}</b><small>{dictated(c)}</small></span>)}</p>
      <div class="m-code-actions">
        <Button icon="copy" navKey="copy" onPress={() => void copyCode(code)}>Copier le code</Button>
        {canShare && <Button kind="quiet" navKey="share" onPress={() => void shareCode(code)}>Partager</Button>}
      </div>
    </section>
  );
}

function Member({ m, me, onKick }: { m: LobbyMember; me: boolean; onKick?: () => void }) {
  const text = m.away ? 'Absent' : m.host ? 'Hôte' : m.side === null ? '' : m.ready ? 'Prêt' : 'Pas encore prêt';
  return (
    <li class={cx('m-member', m.away && 'is-away')}>
      <Icon name={m.away ? 'clock' : m.host ? 'star' : m.ready && m.side !== null ? 'check' : 'users'} size="1.25rem" />
      <b class="t-name t-cut">{m.name}{me && <span class="t-label"> (vous)</span>}</b>
      <span class="t-fine">{text}{!m.host && m.ping > 0 && `${text ? ', ' : ''}${Math.round(m.ping)}${NB}ms`}</span>
      {onKick && <Button kind="quiet" icon="close" label={`Retirer ${m.name}`} navKey={`kick-${m.id}`} onPress={onKick} />}
    </li>
  );
}

/** why the match cannot start yet, '' when it can: same rules as the host of the network module */
export function blocker(s: LobbyState): string {
  const guests = s.members.filter((m) => !m.host);
  const here = guests.filter((m) => !m.away);
  if (!here.length) return SAY.alone;
  if (s.members.every((m) => m.side === null)) return SAY.nobodyPlays;
  return guests.some((m) => m.side !== null && (!m.ready || m.away)) ? SAY.notReady : '';
}

function Room({ state }: { state: LobbyState }) {
  const { db } = useDb();
  const store = useStore();
  const [leaving, setLeaving] = useState(false);
  const [picking, setPicking] = useState<Side | null>(null);
  const room = lobby.value!;
  const me = state.members.find((m) => m.id === state.you);
  const host = me?.host ?? false;
  const { setup } = state;
  const setups = useMemo((): [TeamSetup, TeamSetup] | null => {
    try { return buildTeams(db, setup.teams[0] as TeamChoice, setup.teams[1] as TeamChoice); } catch { return null; }
  }, [setup.teams]);
  const wait = blocker(state);
  const counting = state.countdown !== undefined;
  const mayChange = (side: Side) => !counting && state.phase === 'lobby' && (host || me?.side === side);

  /** the host sends both teams so that the shirts never clash; a guest only sends his own */
  const pick = (side: Side, id: string) => {
    const choice = store.choice(id);
    const other = setup.teams[1 - side];
    const teams: OnlineSetup['teams'] = host
      ? side === 0 ? onlineTeams(db, choice, other as TeamChoice) : onlineTeams(db, other as TeamChoice, choice)
      : [...setup.teams];
    if (!host) teams[side] = onlineTeam(choice, side ? 'away' : 'home');
    // the other team keeps the line-up that its player sent
    else { teams[1 - side] = { ...other, kit: teams[1 - side].kit }; }
    room.setSetup({ teams });
  };

  const half = (side: Side): ComponentChildren => {
    const team = setups?.[side].team;
    const people = state.members.filter((m) => m.side === side);
    return (
      <div class="m-side m-room-side">
        <h2 class="m-side-team"><span class="t-label t-soft">{side ? 'Équipe à l’extérieur' : 'Équipe à domicile'}</span><span class="t-title">{team?.name ?? 'Équipe inconnue'}</span></h2>
        <div class="m-team-tools">
          {team && <RatingBadge value={Math.round(team.ratings.ovr)} />}
          {mayChange(side) && <Button kind="pick" size="s" icon="search" navKey={`pick-${side}`} onPress={() => setPicking(side)}>Changer d’équipe</Button>}
          {me?.side !== side && !counting && state.phase === 'lobby' && <Button kind="pick" size="s" icon="plus" navKey={`side-${side}`} sound="whoosh" onPress={() => room.setSide(side)}>Jouer ici</Button>}
        </div>
        <ul class="m-members">
          {people.map((m) => <Member key={m.id} m={m} me={m.id === state.you} onKick={host && !m.host && room.kick ? () => room.kick!(m.id) : undefined} />)}
          {!people.length && <li class="t-soft">L’ordinateur joue cette équipe.</li>}
        </ul>
      </div>
    );
  };

  const watching = state.members.filter((m) => m.side === null);
  const half0 = HALF_CHOICES.find((h) => h.value === setup.halfSeconds)?.label ?? '';
  const status = state.phase === 'connecting' ? 'Connexion à la partie…'
    : state.phase === 'match' ? (room.resume ? 'Le match continue sans vous.' : 'Le match est en cours.')
      : counting ? `Le match commence dans ${state.countdown}${NB}s.`
        : state.error || (host ? wait || 'Tout le monde est prêt.' : me?.side === null ? 'Vous regardez le match. Choisissez une équipe pour jouer.' : me?.ready ? 'L’hôte lance le match.' : 'Dites que vous êtes prêt.');
  return (
    <Screen title="En ligne" fixed class="m-online m-room" onBack={() => setLeaving(true)} hints={[['move', 'Se déplacer'], ['ok', 'Choisir'], ['back', 'Quitter la partie']]}
      actions={<>
        <p class={cx('m-room-status t-label', state.error && 'is-bad')} role="status">{status}</p>
        {state.phase === 'match' && room.resume && <Button kind="primary" size="l" navKey="resume" onPress={() => room.resume!()}>Revenir au match</Button>}
        {state.phase === 'lobby' && host && <Button kind="primary" size="l" navKey="start" disabled={!!wait || counting} onPress={() => room.start()}>Commencer</Button>}
        {state.phase === 'lobby' && !host && me?.side !== null && (
          <Button kind={me?.ready ? 'secondary' : 'primary'} size="l" icon={me?.ready ? 'check' : undefined} navKey="ready" pressed={me?.ready} onPress={() => room.setReady(!me?.ready)}>{me?.ready ? 'Prêt' : 'Je suis prêt'}</Button>
        )}
      </>}>
      <div class="m-room-body k-scroll">
        <CodeToShare code={state.code} />
        {setups ? <Duel setups={setups} left={half(0)} right={half(1)} /> : <p class="m-problem on-ink t-lead" role="alert">Vos versions du jeu sont différentes. Rechargez la page sur tous les appareils.</p>}
        <div class="m-room-more">
          <div class="m-room-watch">
            <h3 class="t-label">Spectateurs</h3>
            {watching.length ? <ul class="m-members">{watching.map((m) => <Member key={m.id} m={m} me={m.id === state.you} onKick={host && !m.host && room.kick ? () => room.kick!(m.id) : undefined} />)}</ul> : <p class="t-soft">Personne pour l’instant.</p>}
            {me?.side !== null && state.phase === 'lobby' && !counting && <Button kind="quiet" size="s" navKey="watch" onPress={() => room.setSide(null)}>Regarder seulement</Button>}
          </div>
          {host ? (
            <div class="m-room-options">
              <Select label="Durée" navKey="half" value={setup.halfSeconds} options={HALF_CHOICES} onChange={(halfSeconds) => room.setSetup({ halfSeconds })} />
              <Select label="Niveau de l’ordinateur" navKey="level" value={setup.difficulty} options={DIFFICULTIES.map((d) => ({ value: d.value, label: d.label, hint: d.text }))} onChange={(difficulty) => room.setSetup({ difficulty })} />
              <Toggle label="Il faut un vainqueur" hint="Prolongation, puis jets de 7 m" value={setup.knockout} onChange={(knockout) => room.setSetup({ knockout })} />
            </div>
          ) : (
            <dl class="m-room-facts">
              <div><dt class="t-fine t-soft">Durée</dt><dd class="t-label">{half0}</dd></div>
              <div><dt class="t-fine t-soft">Niveau de l’ordinateur</dt><dd class="t-label">{DIFFICULTIES.find((d) => d.value === setup.difficulty)?.label}</dd></div>
              <div><dt class="t-fine t-soft">En cas d’égalité</dt><dd class="t-label">{setup.knockout ? 'Prolongation, puis jets de 7 m' : 'Match nul'}</dd></div>
            </dl>
          )}
        </div>
        <Button kind="quiet" size="s" icon="users" navKey="lineup" class="m-room-lineup" onPress={() => go('lineup', { online: '1', side: String(me?.side ?? 0) })}>Composition de mon équipe</Button>
      </div>
      {picking !== null && <TeamPicker title={picking ? 'Équipe à l’extérieur' : 'Équipe à domicile'} value={setup.teams[picking].id} except={setup.teams[1 - picking].id} onPick={(id) => pick(picking, id)} onClose={() => setPicking(null)} />}
      {leaving && <Confirm title="Quitter la partie en ligne ?" text={host ? 'La partie sera fermée pour tout le monde.' : 'Vous pourrez revenir avec le même code tant que l’hôte est là.'} yes="Quitter" no="Rester" onNo={() => setLeaving(false)} onYes={() => { setLeaving(false); leaveRoom(); back(); }} />}
    </Screen>
  );
}
