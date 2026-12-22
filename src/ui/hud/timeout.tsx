/** Team time-out: the time that is left runs along the 6 m line, and the two choices that matter. The match does not wait. */
import { useMemo } from 'preact/hooks';
import { ArcProgress, Button, FocusScope, Segmented, Select } from '../kit';
import { DEFENCES, NB, PLAYS } from '../lib/format';
import type { TeamDesk } from './desk';
import type { HudModel } from './model';
import { teamColours } from './scoreboard';

function Countdown({ model }: { model: HudModel }) {
  const left = model.state.timeoutLeft.value;
  return <div class="h-to-time" role="timer" aria-label={`Encore ${left} secondes`}><ArcProgress value={1 - left / 60} /><b class="t-num">{left}<small>{NB}s</small></b></div>;
}

const TEMPO = [{ value: 0.2, label: 'Posé' }, { value: 0.5, label: 'Équilibré' }, { value: 0.85, label: 'Rapide' }];
const nearest = (v: number) => TEMPO.reduce((a, b) => (Math.abs(b.value - v) < Math.abs(a.value - v) ? b : a)).value;

function Choices({ model, desk, named }: { model: HudModel; desk: TeamDesk; named: boolean }) {
  const t = desk.tactics.value, { config } = model.ctx.session;
  return (
    <div class="h-to-team">
      {named && <span class="h-call-team t-name" style={teamColours(config, desk.side)}>{config.teams[desk.side].team.abbr}</span>}
      <Select label="Attaque" navKey={`to-play-${desk.side}`} options={PLAYS} value={t.play} onChange={(play) => desk.set({ play })} />
      <Select label="Défense" navKey={`to-defence-${desk.side}`} options={DEFENCES} value={t.defence} onChange={(defence) => desk.set({ defence })} />
      <Segmented label="Rythme" options={TEMPO} value={nearest(t.tempo)} onChange={(tempo) => desk.set({ tempo })} />
    </div>
  );
}

export function TimeoutPanel({ model }: { model: HudModel }) {
  // what the teams really play at this moment, read once when the panel comes
  useMemo(() => model.desks.forEach((d) => d.open()), []);
  const side = model.state.timeoutSide.value, { config } = model.ctx.session;
  return (
    <FocusScope class="h-to on-floor k-arc-tr" data-solid role="dialog" aria-label="Temps mort" onPause={() => model.open('pause')}>
      <header><h2><span class="t-label t-soft">Temps mort</span><b class="t-title t-cut">{side === -1 ? '' : config.teams[side].team.short}</b></h2><Countdown model={model} /></header>
      <div class="h-to-teams">{model.desks.map((d) => <Choices key={d.side} model={model} desk={d} named={model.desks.length > 1} />)}</div>
      <Button kind="secondary" icon="swap" onPress={() => model.open('pause')}>Composition</Button>
    </FocusScope>
  );
}
