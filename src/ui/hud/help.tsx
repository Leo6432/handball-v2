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

/** the television picture: the goal on the right, and what each direction does while the shot is loaded */
function AimDrawing() {
  return (
    <svg class="h-aim" viewBox="0 0 300 150" role="img" aria-label={`Attaque vers la droite${NB}: haut = poteau éloigné, bas = poteau proche, vers le but = tir haut, vers l’arrière = tir au ras du sol`}>
      <g transform="translate(300 75) rotate(90) scale(11)"><path d={`${arcPath(6)}Z`} fill="var(--area)" /><path d={arcPath(6)} fill="none" stroke="var(--line)" stroke-width=".22" /></g>
      <path d="M299 58.500V91.500" stroke="var(--line)" stroke-width="5" />
      <g transform="translate(112 75)" stroke="currentColor" stroke-width="3" fill="none"><path d="M0-14V-34M-6-28L0-34 6-28M0 14V34M-6 28L0 34 6 28M14 0H34M28-6L34 0 28 6M-14 0H-34M-28-6L-34 0-28 6" /><circle r="7" fill="var(--resin)" stroke="none" /></g>
      <g fill="currentColor" text-anchor="middle"><text x="112" y="28">Poteau éloigné</text><text x="112" y="132">Poteau proche</text><text x="152" y="80" text-anchor="start">En haut</text><text x="72" y="80" text-anchor="end">Au sol</text></g>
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
          <p>La direction se lit à l’écran. En travers de l’attaque, elle choisit le poteau{NB}; vers le but, le tir monte{NB}; vers l’arrière, il part au ras du sol. Sans direction, le joueur cherche le coin libre.</p>
          {others.some((d) => d.startsWith('pad')) && <p class="t-soft">Le stick droit vise directement dans le but, comme le voit le tireur.</p>}
          {others.some((d) => !d.startsWith('pad')) && devices.length === 1 && <p class="t-soft">La souris vise aussi{NB}: placez-la sur le but, clic gauche pour armer.</p>}
        </div>
        <AimDrawing />
      </section>
    </div>
  );
}
