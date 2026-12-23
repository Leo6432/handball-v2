/** Loading of a match: the two teams face to face with their best players, the real progress on the 6 m line, some advice. */
import { useEffect, useRef, useState } from 'preact/hooks';
import type { TeamSetup } from '../../shared/types';
import { ArcProgress, FocusScope, PlayerCard, RatingBadge, TeamCrest, stillness } from '../kit';
import { tipsFor } from '../lib/tips';
import type { Loading as LoadingState } from '../play';
import { useServices } from '../context';
import { Duel } from './teams';

/** the three best players of the starting seven */
const keyPlayers = (t: TeamSetup) => {
  const starters = new Set(Object.values(t.lineup));
  return t.squad.filter((p) => starters.has(p.pid)).sort((a, b) => b.data.ovr - a.data.ovr).slice(0, 3);
};

function Team({ setup }: { setup: TeamSetup }) {
  return (
    <div class="m-load-team">
      <div class="m-load-name">
        <TeamCrest team={setup.team} size="3.5rem" />
        <h2 class="t-title">{setup.team.name}</h2>
        <RatingBadge value={Math.round(setup.team.ratings.ovr)} />
      </div>
      <div class="m-load-stars">
        {keyPlayers(setup).map((p) => <PlayerCard key={p.pid} pid={p.pid} player={p.data} num={p.num} kit={p.data.pos === 'GK' ? setup.gkKit : setup.kit} />)}
      </div>
    </div>
  );
}

export function LoadingScreen({ state }: { state: LoadingState }) {
  const { input } = useServices();
  const { config } = state;
  const [tips] = useState(() => tipsFor(input, state.devices[0], config.seed));
  const [tip, setTip] = useState(0);
  const [shown, setShown] = useState(0);
  const target = useRef(0);
  target.current = state.ratio;

  useEffect(() => {
    const t = setInterval(() => setTip((i) => (i + 1) % tips.length), 5200);
    return () => clearInterval(t);
  }, []);
  // the ball rolls towards the real value instead of jumping
  useEffect(() => {
    let raf = 0;
    const step = () => {
      setShown((v) => (stillness() || Math.abs(target.current - v) < 0.002 ? target.current : v + (target.current - v) * 0.14));
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, []);

  if (config.mode === 'town') return (
    <FocusScope class="m-load m-load--town on-floor" role="region" aria-label="Chargement de la ville" data-sound="none">
      <div class="m-load-town"><h2 class="t-huge">La Ville</h2><p class="t-lead">Le quartier français, le port danois, le quartier allemand.</p></div>
      <div class="m-load-foot"><div class="m-load-arc"><ArcProgress value={shown} label={state.label} /><p class="t-num t-tab">{Math.round(shown * 100)}<small>{'\u00a0%'}</small></p></div><div class="m-load-text"><p class="t-label t-soft">{state.label}</p><p class="t-lead m-load-tip">Ramassez les ballons dorés, défiez les joueurs que vous croisez, entrez dans les bâtiments.</p></div></div>
    </FocusScope>
  );
  const info = [config.info?.competition, config.info?.round].filter(Boolean).join(', ');
  return (
    <FocusScope class="m-load on-floor" role="region" aria-label="Chargement du match" data-sound="none">
      <Duel class="m-load-duel" setups={config.teams} left={<Team setup={config.teams[0]} />} right={<Team setup={config.teams[1]} />} />
      <div class="m-load-foot">
        <div class="m-load-arc"><ArcProgress value={shown} label={state.label} /><p class="t-num t-tab">{Math.round(shown * 100)}<small>{'\u00a0%'}</small></p></div>
        <div class="m-load-text">
          <p class="t-label t-soft">{state.label}</p>
          <p class="t-lead m-load-tip" key={tip}>{tips[tip]}</p>
        </div>
        {(info || config.info?.venue) && <p class="m-load-info t-label">{info && <b>{info}</b>}{config.info?.venue && <span class="t-soft">{config.info.venue}</span>}</p>}
      </div>
    </FocusScope>
  );
}
