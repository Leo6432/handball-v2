/** Sheet of every component of the design system, on every ground. npx vite --port 5186, then /dev/ui-kit.html */
import { render } from 'preact';
import { useState } from 'preact/hooks';
import {
  ArcProgress, Ball, Button, Confirm, CourtBoard, DefenceDrawing, Dialog, Empty, Flag, FocusScope, Hints, Icon, Panel, PlayerCard, Radar, RatingBadge, Segmented, Select, Shirt, Slider, Stars, StatBar, Table, Tabs, TeamCard, TeamCrest,
  TeamRatings, TextField, Toaster, Toggle, startNavigation, toast, type Ground, type IconName,
} from '../src/ui/kit';
import { CARD_NAMES_FIELD } from '../src/ui/lib/format';
import { sampleDatabase } from '../tests/fixtures/sample';
import type { Database, Kit } from '../src/shared/types';

const icons: IconName[] = ['back', 'next', 'prev', 'up', 'down', 'close', 'check', 'plus', 'minus', 'search', 'random', 'swap', 'copy', 'warning', 'info', 'clock', 'keyboard', 'pad', 'touch', 'users', 'online', 'settings', 'camera', 'sound', 'display', 'play', 'pause', 'bolt', 'shield', 'star', 'trophy', 'face', 'compare', 'filter', 'reset', 'whistle', 'goal', 'glove', 'lock', 'signal', 'list', 'hand', 'leave', 'half'];
const patterns: Kit['pattern'][] = ['plain', 'center', 'sides', 'sash', 'hoops', 'stripes', 'halves', 'gradient', 'chevron', 'shoulders'];
const flags = 'FRA GER ESP DEN SWE NOR ISL FAR GRL CRO SLO SRB MNE BIH MKD KOS ALB HUN POL AUT NED LUX POR SUI LIE BEL ROU ITA IRL AND MDA CZE SVK BUL RUS UKR LTU LAT EST FIN BLR GRE TUR GBR ENG SCO CYP MLT GEO ARM AZE ISR EGY TUN ALG MAR LBA ANG CPV CMR GUI MLI CIV NGR GAB SEN COD CGO BEN TOG BUR GHA MAD KEN RWA ZAM ETH RSA SUD MTN COM QAT BRN KSA KUW UAE OMA IRQ IRI JOR SYR LBN PLE YEM JPN KOR CHN HKG TPE IND UZB KAZ AUS NZL BRA ARG CHI URU PAR MEX CUB PUR USA CAN COL ECU VEN PER CRC GUA NCA HON DOM HAI XYZ'.split(' ');

function Controls({ ground }: { ground: Ground }) {
  const [tab, setTab] = useState('a');
  const [seg, setSeg] = useState(5);
  const [sel, setSel] = useState('starligue');
  const [v, setV] = useState(0.6);
  const [t, setT] = useState(true);
  const [name, setName] = useState('');
  const [open, setOpen] = useState<'' | 'dialog' | 'confirm'>('');
  return (
    <Panel ground={ground} arc="br" title={`Fond « ${ground} »`} aside={<span class="t-fine t-soft">Texte secondaire</span>}>
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: '1.1rem', maxWidth: '30rem' }}>
        <Tabs label="Onglets" value={tab} onChange={setTab} items={[{ id: 'a', label: 'Effectif', count: 18 }, { id: 'b', label: 'Meilleurs joueurs' }, { id: 'c', label: 'Comparer' }]} />
        <div style={{ display: 'flex', gap: '.75rem', flexWrap: 'wrap' }}>
          <Button kind="primary" onPress={() => toast('Appuyez sur A pour continuer.')}>Coup d’envoi</Button>
          <Button icon="random" onPress={() => setOpen('dialog')}>Au hasard</Button>
          <Button kind="quiet" onPress={() => setOpen('confirm')}>Réinitialiser</Button>
          <Button icon="search" label="Chercher" onPress={() => toast('Connexion perdue. Vérifiez le réseau.', 'bad')} />
          <Button disabled>Indisponible</Button>
        </div>
        <Segmented label="Durée d’une mi-temps" value={seg} onChange={setSeg} options={[3, 5, 8, 10, 15, 30].map((n) => ({ value: n, label: `${n} min` }))} />
        <Select label="Compétition" value={sel} onChange={setSel} options={[{ value: 'starligue', label: 'Daikin StarLigue' }, { value: 'hbl', label: 'Handball-Bundesliga' }, { value: 'ehfcl', label: 'Ligue des champions', hint: '24 clubs, 6 groupes' }]} />
        <Slider label="Volume du public" value={v} onChange={setV} />
        <Toggle label="Ralentis" hint="Revoir les plus beaux buts" value={t} onChange={setT} />
        <TextField label="Votre nom" value={name} onChange={setName} placeholder="Ex. : Léo" icon="users" />
        <div style={{ display: 'flex', gap: '1rem', alignItems: 'center' }}><RatingBadge value={93} /><RatingBadge value={84} /><RatingBadge value={76} /><RatingBadge value={66} /><RatingBadge value={91} size="s" /><RatingBadge value={78} size="s" /><Stars value={3.5} size="1.25rem" /></div>
        <Hints items={[['move', 'Se déplacer'], ['ok', 'Choisir'], ['back', 'Retour']]} />
      </div>
      {open === 'dialog' && <Dialog title="Choisir une équipe" onClose={() => setOpen('')} actions={<Button kind="primary" onPress={() => setOpen('')}>Valider</Button>}><p>Le ballon passe d’un poste à l’autre jusqu’au décalage.</p></Dialog>}
      {open === 'confirm' && <Confirm title="Tout remettre à zéro ?" text="Les réglages reviennent à leur valeur d’origine." yes="Réinitialiser" onYes={() => setOpen('')} onNo={() => setOpen('')} />}
    </Panel>
  );
}

function Sheet({ db }: { db: Database }) {
  const teams = db.teams.slice(0, 12);
  const team = teams[0];
  const roster = team.roster.slice().sort((a, b) => db.players[b.p].ovr - db.players[a.p].ovr);
  const a = db.players[roster[0].p], b = db.players[roster[5].p];
  return (
    <FocusScope class="sm on-floor" style={{ padding: '2rem', display: 'grid', gap: '2rem', minHeight: '100vh' }}>
      <div class="t-huge">Sept mètres</div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(20rem, 1fr))', gap: '1rem' }}>
        {(['floor', 'line', 'area', 'deep', 'ink'] as Ground[]).map((g) => <Controls key={g} ground={g} />)}
        <Panel ground="deep" title="Icônes"><div style={{ display: 'flex', flexWrap: 'wrap', gap: '1rem' }}>{icons.map((i) => <Icon key={i} name={i} size="1.75rem" />)}</div></Panel>
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '1rem', alignItems: 'end' }}>
        {[93, 84, 76, 66].map((o, i) => <PlayerCard key={o} pid={`x${i}`} num={i * 7 + 4} kit={teams[i % teams.length].kits.home} player={{ ...a, ovr: o, label: ['Descat', 'Mahé', 'Gurbindo Martínez', 'Petit'][i] }} onPress={() => {}} />)}
        <div style={{ width: '20rem' }}>{roster.slice(0, 5).map((r, i) => <PlayerCard key={r.p} size="s" pid={r.p} num={r.num} kit={team.kits.home} player={db.players[r.p]} onPress={() => {}} selected={i === 1} />)}</div>
        <div style={{ width: '22rem', display: 'grid', gap: '.5rem' }}>{teams.slice(0, 4).map((t, i) => <TeamCard key={t.id} team={t} onPress={() => {}} selected={i === 2} />)}</div>
        <TeamRatings team={team} />
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '1rem' }}>{teams.map((t) => <TeamCrest key={t.id} team={t} size="5rem" />)}</div>
      <div class="on-line" style={{ display: 'flex', flexWrap: 'wrap', gap: '1rem', padding: '1rem' }}>{teams.map((t) => <TeamCrest key={t.id} team={t} size="2.5rem" />)}</div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '1rem' }}>{patterns.map((p, i) => <Shirt key={p} kit={{ ...teams[i % teams.length].kits.home, pattern: p }} name={['Remili', 'Fabregas', 'Descamps-Boutin', 'N’Guessan'][i % 4]} num={[10, 22, 7, 5][i % 4]} size="9rem" view={i % 5 === 4 ? 'front' : 'back'} shorts={i % 3 === 0} />)}</div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '.5rem' }}>{flags.map((f) => <Flag key={f} code={f} size="1.75rem" />)}</div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '.5rem' }}>{flags.map((f) => <Flag key={f} code={f} size=".9rem" />)}</div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(18rem, 1fr))', gap: '2rem' }}>
        <Radar axes={CARD_NAMES_FIELD} series={[{ name: a.label, values: a.card }]} />
        <Radar axes={CARD_NAMES_FIELD} series={[{ name: a.label, values: a.card }, { name: b.label, values: b.card }]} />
        <div style={{ display: 'grid', gap: '1rem' }}><StatBar label="Puissance de tir" value={92} /><StatBar label="Précision" value={78} /><StatBar label="Vitesse" value={83} versus={76} /><StatBar label="Défense" value={61} versus={88} /></div>
        <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap' }}>{(['6-0', '5-1', '3-2-1', '4-2', 'man'] as const).map((d) => <DefenceDrawing key={d} system={d} class="demo-def" />)}</div>
      </div>
      <Panel ground="line" title="Classement">
        <Table caption="Classement" rows={teams} rowKey={(t) => t.id} onRow={() => {}} mark={(_, i) => (i === 0 ? 'good' : i === 3 ? 'bad' : undefined)} columns={[
          { id: 'rank', label: '#', width: '2rem', render: (_, i) => i + 1 }, { id: 'team', label: 'Équipe', main: true, render: (t) => t.name }, { id: 'j', label: 'J', title: 'Matchs joués', align: 'right', render: () => 14 },
          { id: 'd', label: 'Diff.', align: 'right', hide: 's', render: () => '+32' }, { id: 'pts', label: 'Pts', align: 'right', render: (_, i) => 28 - i * 3 }]} />
      </Panel>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(20rem, 1fr))', gap: '2rem' }}>
        <CourtBoard class="demo-court" seams /><div style={{ width: '18rem' }}><ArcProgress value={0.62} /></div><Empty title="Aucun joueur" text="Essaie un autre nom ou un autre poste." action={<Button>Effacer les filtres</Button>} /><Ball size="8rem" />
      </div>
      <Toaster />
    </FocusScope>
  );
}

let db: Database;
try { const r = await fetch(new URL('../data/db.json', document.baseURI)); db = r.ok && r.headers.get('content-type')?.includes('json') ? await r.json() : sampleDatabase(); } catch { db = sampleDatabase(); }
if (new URLSearchParams(location.search).has('sample')) db = sampleDatabase();
startNavigation({ onMenu: () => () => {} });
document.head.append(Object.assign(document.createElement('style'), { textContent: '.demo-def{width:8rem}.demo-court{width:100%}' }));
render(<Sheet db={db} />, document.getElementById('app')!);
