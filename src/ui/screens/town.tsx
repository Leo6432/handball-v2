/** Entrance of the town: the player who will walk there. Then the walk, and what it leads to, until he comes back here. */
import { useRef, useState } from 'preact/hooks';
import { matchConfig, newSeed, shootoutConfig, sparringPartner, trainingConfig } from '../../modes/config';
import { cleanAvatar, fieldPlayers, outfitOf, townConfig } from '../../town/config';
import type { Avatar } from '../../town/config';
import { Button, PlayerCard, activeDevice, toast } from '../kit';
import { NB } from '../lib/format';
import { earn, euros, wallet } from '../lib/wallet';
import { STAR_PAY, keepAvatar, savedAvatar, takenToday, today } from '../town/state';
import { useDb, useServices, useStore } from '../context';
import { go } from '../router';
import { Screen } from './frame';
import { TeamField } from './teams';

export function TownScreen() {
  const services = useServices(), store = useStore(), { db, index } = useDb();
  const [me, setMe] = useState<Avatar>(() => cleanAvatar(db, savedAvatar(), store.match.value.teams[store.match.value.side ?? 0]));
  const busy = useRef(false), team = index.team(me.team)!, kit = outfitOf(me.outfit).kit ?? team.kits.home;
  const choose = (a: Avatar) => { setMe(a); keepAvatar(a); };

  const enter = async () => {
    if (busy.current) return;
    busy.current = true;
    keepAvatar(me);
    try {
      for (;;) {
        const a = cleanAvatar(db, savedAvatar(), me.team), exit = await services.town({ config: townConfig(db, a, newSeed()), device: activeDevice(), day: today(), taken: takenToday(), db });
        setMe(cleanAvatar(db, savedAvatar(), me.team));
        if (!exit || exit.do === 'home' || exit.do === 'lockers') return;
        if (exit.do === 'screen') { go(exit.name); return; }
        const m = store.match.value, player = { name: store.name.value || 'Vous' }, device = activeDevice();
        if (exit.do === 'train') { await services.play({ config: trainingConfig(db, { kind: exit.kind, team: store.choice(a.team), opponent: store.choice(sparringPartner(db, a.team)), difficulty: m.difficulty, player }), devices: [device] }); continue; }
        const teams = [store.choice(a.team), store.choice(exit.team ?? sparringPartner(db, a.team))] as [ReturnType<typeof store.choice>, ReturnType<typeof store.choice>];
        const config = (exit.do === 'seven' ? shootoutConfig : matchConfig)(db, { teams, players: [{ side: 0, ...player }], halfSeconds: m.half, difficulty: m.difficulty, info: exit.do === 'seven' ? {} : { competition: exit.star ? `Défi de ${exit.star}` : 'Match de la ville' } });
        const result = await services.play({ config, devices: [device] });
        if (result?.winner === 0 && exit.star) { earn(STAR_PAY); toast(`Défi gagné contre ${exit.star}${NB}: +${euros(STAR_PAY)}`, 'good', 5000); }
      }
    } finally { busy.current = false; }
  };

  return (
    <Screen title="La Ville" class="m-town" aside={<p class="m-town-money t-num">{euros(wallet.value)}</p>}
      actions={<Button kind="primary" size="l" navKey="start" autofocus onPress={enter}>Entrer dans la ville</Button>}>
      <p class="t-lead m-town-text">Promenez-vous librement, ballon en main{NB}: ramassez les ballons dorés, défiez les joueurs que vous croisez, faites la course et entrez dans les bâtiments pour jouer.</p>
      <TeamField label="Votre équipe" navKey="team" value={me.team} onPick={(id) => choose(cleanAvatar(db, { team: id, outfit: me.outfit }, id))} />
      <h2 class="t-head">Votre joueur</h2>
      <div class="m-town-players" data-group>
        {fieldPlayers(db, team).slice(0, 12).map((r) => <PlayerCard key={r.p} pid={r.p} player={db.players[r.p]} num={r.num} kit={kit} size="s" selected={r.p === me.pid} navKey={`p-${r.p}`} onPress={() => choose({ ...me, pid: r.p })} />)}
      </div>
    </Screen>
  );
}
