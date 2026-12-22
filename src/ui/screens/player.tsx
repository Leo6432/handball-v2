/** One player: portrait, rating, the six values, every attribute, and his appearance, which can be changed. */
import type { CSSProperties } from 'preact';
import { useState } from 'preact/hooks';
import { POS_LABEL } from '../../shared/court';
import type { Kit, Look, PlayerData } from '../../shared/types';
import { Button, Dialog, Empty, Flag, Portrait, Radar, Segmented, StatBar, Swatches, TeamCard, Toggle, toast, type PortraitSource } from '../kit';
import { teamGround } from '../lib/color';
import { NB, TAG_LABEL, attrOf, cardNames, familiesOf, fullName } from '../lib/format';
import { forgetPortraits } from '../lib/portraits';
import { BEARDS, HAIRS, HAIR_COLOURS, SKINS, SKIN_COLOURS, saveLook, savedLook, withSavedLook } from '../looks';
import { useDb, useServices } from '../context';
import { go, route } from '../router';
import { Screen } from './frame';
import { factsOf, kitOf } from './people-list';

export function PlayerScreen() {
  const { db, index } = useDb();
  const { portrait } = useServices();
  const { pid, team: from } = route.value.params;
  const [editing, setEditing] = useState(false);
  const data = db.players[pid];
  const teams = index.teamsOf(pid);
  // the team whose page was open, else his club
  const at = teams.find((t) => t.team.id === from) ?? teams[0];
  if (!data || !at) return <Screen title="Joueur"><Empty title="Joueur introuvable" text="Il ne fait plus partie de la base de données." action={<Button onPress={() => go('squads', { tab: 'best' })}>Voir les meilleurs joueurs</Button>} /></Screen>;
  const p = withSavedLook(pid, data);
  const kit = kitOf(at.team, p);
  const strengths = (p.tags ?? []).map((t) => TAG_LABEL[t]).filter(Boolean);
  const facts = factsOf(p);
  return (
    <Screen title={fullName(p)} class="m-playerpage" hints={[['move', 'Se déplacer'], ['ok', 'Choisir'], ['back', 'Retour']]}
      actions={<>
        <Button icon="compare" navKey="compare" onPress={() => go('squads', { tab: 'compare', a: pid })}>Comparer</Button>
        <Button icon="face" navKey="look" onPress={() => setEditing(true)}>Modifier l’apparence</Button>
      </>}>
      <div class="m-sheet">
        <section class="m-hero" style={teamGround(kit) as CSSProperties} aria-label="Portrait">
          <b class="m-hero-num t-num" aria-hidden="true">{at.num}</b>
          <Portrait pid={pid} player={p} kit={kit} num={at.num} source={portrait} />
          <div class="m-hero-id">
            <p class="m-hero-rating t-num" aria-label={`Note générale${NB}: ${p.ovr}`}>{p.ovr}</p>
            <p class="t-title">{POS_LABEL[p.pos].name}</p>
            <p class="m-hero-team t-label"><Flag code={p.nat} size="1.125rem" />{at.team.name}, n°{NB}{at.num}</p>
          </div>
        </section>
        <Radar class="m-sheet-radar" axes={cardNames(p.pos)} series={[{ name: p.label, values: p.card }]} />
        <section class="m-facts">
          <dl>
            {facts.map((f) => <div key={f.label}><dt class="t-soft">{f.label}</dt><dd>{f.value}{f.est && '*'}</dd></div>)}
            {strengths.length > 0 && <div><dt class="t-soft">{strengths.length > 1 ? 'Points forts' : 'Point fort'}</dt><dd>{strengths.map((s, i) => (i ? s.toLowerCase() : s)).join(', ')}</dd></div>}
          </dl>
          {facts.some((f) => f.est) && <p class="t-fine t-soft">* Valeur estimée.</p>}
        </section>
        <div class="m-families">
          {familiesOf(p.pos).map((f) => <section key={f.name}><h2 class="t-head">{f.name}</h2>{f.items.map(([key, label]) => <StatBar key={key} label={label} value={attrOf(p, key)} />)}</section>)}
        </div>
        <section class="m-group m-sheet-teams">
          <h2 class="t-head">{teams.length > 1 ? 'Ses équipes' : 'Son équipe'}</h2>
          <div class="m-team-grid">{teams.map(({ team }) => <TeamCard key={team.id} team={team} onPress={() => go('team', { id: team.id })} />)}</div>
        </section>
      </div>
      {editing && <LookDialog pid={pid} data={data} kit={kit} num={at.num} source={portrait} onClose={() => setEditing(false)} />}
    </Screen>
  );
}

/** the choices are applied at once, so that the 3D portrait follows them; leaving without saving puts the former look back */
function LookDialog({ pid, data, kit, num, source, onClose }: { pid: string; data: PlayerData; kit: Kit; num: number; source: PortraitSource; onClose: () => void }) {
  const [before] = useState(() => savedLook(pid));
  const [look, setLook] = useState<Look>(() => ({ ...data.look, ...before }));
  const apply = (next: Look | null) => {
    saveLook(pid, next);
    setLook({ ...data.look, ...next });
  };
  const set = (patch: Look) => apply({ ...savedLook(pid), ...patch });
  const cancel = () => { saveLook(pid, before); onClose(); };
  const keep = () => {
    if (saveLook(pid, savedLook(pid))) toast('Apparence enregistrée sur cet appareil.', 'good');
    else toast('Ce navigateur refuse d’enregistrer : l’apparence sera oubliée en quittant la page.', 'bad');
    onClose();
  };
  const reset = () => { apply(null); forgetPortraits(pid); };
  return (
    <Dialog title={`Apparence de ${data.label}`} wide class="m-look" onClose={cancel}
      actions={<><Button icon="reset" navKey="look-reset" onPress={reset}>Visage d’origine</Button><Button kind="primary" navKey="look-save" onPress={keep}>Enregistrer</Button></>}>
      <div class="m-look-body">
        <div class="m-look-face" style={teamGround(kit) as CSSProperties}><Portrait pid={pid} player={{ ...data, look }} kit={kit} num={num} source={source} /></div>
        <div class="m-look-tools">
          <p class="t-soft">Le jeu n’utilise pas de photo{NB}: les visages sont inventés, et vous pouvez rapprocher celui-ci de la réalité.</p>
          <Swatches label="Peau" value={look.skin} onChange={(skin) => set({ skin })} options={SKINS.map((s) => ({ value: s as number, label: `Teinte ${s} sur 6`, colour: SKIN_COLOURS[s] }))} />
          <Segmented label="Coiffure" class="m-look-hair" value={look.hair ?? ''} onChange={(hair) => set({ hair: hair as Look['hair'] })} options={HAIRS as { value: string; label: string }[]} />
          {look.hair !== 'bald' && <Swatches label="Couleur des cheveux" value={look.hairColor} onChange={(hairColor) => set({ hairColor })} options={HAIR_COLOURS} />}
          <Segmented label="Barbe" value={look.beard ?? ''} onChange={(beard) => set({ beard: beard as Look['beard'] })} options={BEARDS as { value: string; label: string }[]} />
          <Toggle label="Bandeau" value={!!look.headband} onChange={(headband) => set({ headband })} />
        </div>
      </div>
    </Dialog>
  );
}
