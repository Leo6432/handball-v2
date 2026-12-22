/** Réglages: picture, sound, help on the screen, and the controls of each device. */
import { useState } from 'preact/hooks';
import type { Settings } from '../../shared/contracts';
import { Button, Panel, Segmented, Select, Slider, Toggle, activeDevice, cx, toast } from '../kit';
import { DeviceDrawing } from '../devices';
import { defaultSettings } from '../settings';
import { useDevices, useServices, useSettings } from '../context';
import { Screen } from './frame';

const QUALITY: { value: Settings['quality']; label: string }[] = [
  { value: 'auto', label: 'Automatique' }, { value: 'low', label: 'Légère' }, { value: 'medium', label: 'Moyenne' }, { value: 'high', label: 'Haute' }, { value: 'ultra', label: 'Maximale' },
];
const CAMERA: { value: Settings['camera']; label: string }[] = [
  { value: 'tv', label: 'Télévision' }, { value: 'tvClose', label: 'Télévision, de près' }, { value: 'behind', label: 'Derrière l’attaque' }, { value: 'player', label: 'Derrière le joueur' },
];
const VOICE: { value: Settings['commentary']; label: string }[] = [{ value: 'voice', label: 'Voix' }, { value: 'text', label: 'Texte' }, { value: 'off', label: 'Aucun' }];
const VOLUMES: [keyof Settings['volumes'], string][] = [['master', 'Volume général'], ['crowd', 'Public'], ['effects', 'Ballon et terrain'], ['voice', 'Commentaires'], ['music', 'Musique']];

export function SettingsScreen() {
  const { settings, input } = useServices();
  const s = useSettings();
  const devices = useDevices();
  const [moment, setMoment] = useState<'attack' | 'defence'>('attack');
  const [device, setDevice] = useState(activeDevice);
  const set = (patch: Partial<Settings>) => settings.set(patch);
  const shown = devices.find((d) => d.id === device)?.id ?? devices[0]?.id;
  return (
    <Screen title="Réglages" class="m-settings"
      actions={<Button icon="reset" navKey="reset" onPress={() => { set(defaultSettings()); toast('Réglages de départ rétablis.', 'good'); }}>Tout rétablir</Button>}>
      <div class="m-settings-grid">
        <Panel title="Image" ground="deep">
          <Select label="Qualité" value={s.quality} options={QUALITY} onChange={(quality) => set({ quality })} />
          <Select label="Caméra" value={s.camera} options={CAMERA} onChange={(camera) => set({ camera })} />
          <Slider label="Distance de la caméra" value={s.cameraZoom} min={0.7} max={1.4} step={0.05} onChange={(cameraZoom) => set({ cameraZoom })} format={(v) => `${Math.round(v * 100)}\u00a0%`} />
          <Toggle label="Ralentis" hint="Après les buts et les beaux arrêts" value={s.replays} onChange={(replays) => set({ replays })} />
          <Toggle label="Moins de mouvements" hint="Caméra calme, menus sans animation" value={s.reducedMotion} onChange={(reducedMotion) => set({ reducedMotion })} />
        </Panel>
        <Panel title="Son" ground="deep">
          {VOLUMES.map(([key, label]) => <Slider key={key} label={label} value={s.volumes[key]} onChange={(v) => set({ volumes: { ...s.volumes, [key]: v } })} />)}
          <Segmented label="Commentaires" value={s.commentary} options={VOICE} onChange={(commentary) => set({ commentary })} />
        </Panel>
        <Panel title="Aide à l’écran" ground="deep">
          <Toggle label="Commandes" hint="Rappel des touches en bas de l’image" value={s.hints} onChange={(hints) => set({ hints })} />
          <Toggle label="Radar" hint="Le terrain vu du dessus" value={s.radar} onChange={(radar) => set({ radar })} />
          <Toggle label="Noms des joueurs" value={s.names} onChange={(names) => set({ names })} />
          <Toggle label="Vibrations" hint="Manettes et téléphones" value={s.vibration} onChange={(vibration) => set({ vibration })} />
        </Panel>
        <Panel title="Commandes" ground="deep" class="m-settings-keys">
          <div class="m-settings-tools">
            {devices.length > 1 && shown && <Select label="Appareil" value={shown} options={devices.map((d) => ({ value: d.id, label: d.label }))} onChange={setDevice} />}
            <Segmented label="Moment" value={moment} onChange={setMoment} options={[{ value: 'attack', label: 'En attaque' }, { value: 'defence', label: 'En défense' }]} />
          </div>
          {shown && <DeviceDrawing device={shown} input={input} moment={moment} class={cx(shown === 'touch' && 'is-touch')} />}
        </Panel>
      </div>
    </Screen>
  );
}
