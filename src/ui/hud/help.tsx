/** The controls, for the devices really used now, and the rule of the aim. */
import type { DeviceId, InputManager } from '../../shared/contracts';
import { arcPath, KeyCap } from '../kit';
import { NB } from '../lib/format';

type Action = Parameters<InputManager['label']>[1];
const ROWS: readonly [Action, string, string][] = [
  ['move', 'Se déplacer', 'Se déplacer'],
  ['pass', 'Passe, maintenir pour jouer loin', 'Changer de joueur'],
  ['shoot', 'Tir, maintenir puis relâcher', 'Neutraliser le porteur'],
  ['feint', 'Feinte vers la direction', 'Contrer, bras levés'],
  ['jump', 'Saut avec le ballon', ''],
  ['special', 'Avec Tir, un lob ; avec Passe, à terre', 'Intercepter'],
  ['sprint', 'Sprint', 'Sprint'],
  ['tactic', 'Enclenchement suivant', 'Défense suivante'],
  ['timeout', 'Demander un temps mort', 'Demander un temps mort'],
  ['pause', 'Pause', 'Pause'],
];
const nb = (s: string) => s.replace(/ ([;:!?])/g, `${NB}$1`);

const GESTURES: readonly [string, string][] = [
  ['Pouce gauche', 'Le joueur court dans la direction du pouce. Poussez au-delà du cercle pour sprinter.'],
  ['Tir', 'Maintenez pour armer, glissez le pouce pour viser dans le but, relâchez pour tirer.'],
  ['Spécial + Tir', 'Lob au-dessus du gardien.'],
  ['Passe', 'Une touche brève joue court, une touche longue joue loin.'],
  ['En défense', 'Les mêmes boutons changent de joueur, neutralisent, contrent et interceptent.'],
];

function Keys({ input, devices }: { input: InputManager; devices: readonly DeviceId[] }) {
  const named = devices.map((d) => ({ id: d, label: input.devices.find((x) => x.id === d)?.label ?? '' }));
  return (
    <table class="h-keys">
      <caption class="k-sr">Commandes</caption>
      <thead><tr>{named.map((d) => <th key={d.id} scope="col" class="t-fine">{d.label}</th>)}<th scope="col" class="t-fine">En attaque</th><th scope="col" class="t-fine">En défense</th></tr></thead>
      <tbody>
        {ROWS.map(([action, attack, defence]) => (
          <tr key={action}>
            {named.map((d) => <td key={d.id}><KeyCap>{input.label(d.id, action)}</KeyCap></td>)}
            {attack === defence ? <td colSpan={2}>{attack}</td> : <><td>{nb(attack)}</td><td class="t-soft">{defence}</td></>}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** the goal as the shooter sees it, like the small one drawn next to him, and what each direction does */
function AimDrawing() {
  return (
    <svg class="h-aim" viewBox="0 0 300 150" role="img" aria-label={`Le but vu par le tireur${NB}: haut = tir en haut, bas = tir au sol, gauche et droite = le poteau de ce côté`}>
      <path d="M72 128V22H228V128" fill="none" stroke="var(--line)" stroke-width="6" />
      <rect x="138" y="42" width="24" height="86" rx="12" fill="currentColor" opacity=".25" />
      <g transform="translate(150 78)" stroke="currentColor" stroke-width="3" fill="none"><path d="M0-14V-34M-6-28L0-34 6-28M0 14V34M-6 28L0 34 6 28M14 0H34M28-6L34 0 28 6M-14 0H-34M-28-6L-34 0-28 6" /></g>
      <circle cx="88" cy="38" r="8" fill="var(--resin)" />
      <g fill="currentColor" text-anchor="middle"><text x="150" y="13">En haut</text><text x="150" y="146">Au sol</text><text x="34" y="82">Gauche</text><text x="264" y="82">Droite</text></g>
    </svg>
  );
}

export function Commands({ input, devices }: { input: InputManager; devices: readonly DeviceId[] }) {
  const others = devices.filter((d) => d !== 'touch');
  return (
    <div class="h-help">
      {devices.includes('touch') && <dl class="h-gestures">{GESTURES.map(([k, v]) => <div key={k}><dt class="t-name">{k}</dt><dd>{v}</dd></div>)}</dl>}
      {others.length > 0 && <Keys input={input} devices={others} />}
      <section class="h-aim-rule">
        <div>
          <h3 class="t-head">Viser pendant le tir</h3>
          <p>Maintenez Tir{NB}: un petit but apparaît près du joueur, comme le voit le tireur. Haut, bas, gauche, droite y déplacent la cible{NB}; elle reste en place jusqu’au tir. Sans direction, le joueur cherche le coin libre.</p>
          {others.some((d) => d.startsWith('pad')) && <p class="t-soft">Le stick droit vise directement dans le but, comme le voit le tireur.</p>}
          {others.some((d) => !d.startsWith('pad')) && devices.length === 1 && <p class="t-soft">Souris{NB}: maintenez le clic gauche, bougez la souris pour déplacer la cible, relâchez pour tirer.</p>}
        </div>
        <AimDrawing />
      </section>
    </div>
  );
}
