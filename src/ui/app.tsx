/** The menus: one screen at a time above the floor, the loading screen of a match, the short messages. */
// the order matters: tokens, components, screens
import './theme.css';
import './kit.css';
import './menus.css';
import { render, type ComponentType } from 'preact';
import type { AppServices } from '../shared/contracts';
import { Toaster, startNavigation } from './kit';
import { MenusContext, type Menus } from './context';
import { loading, playing, withLoading } from './play';
import { followBrowser, goingBack, route, type ScreenName } from './router';
import { createStore } from './state';
import { CompetitionsScreen } from './screens/competitions';
import { Home } from './screens/home';
import { LineupScreen } from './screens/lineup';
import { LoadingScreen } from './screens/loading';
import { MatchScreen } from './screens/match';
import { OnlineScreen } from './screens/online';
import { PeopleScreen } from './screens/people';
import { PlayerScreen } from './screens/player';
import { PracticeScreen } from './screens/practice';
import { SettingsScreen } from './screens/settings';
import { SquadsScreen } from './screens/squads';
import { TeamScreen } from './screens/team';
import { TownScreen } from './screens/town';

const SCREENS: Partial<Record<ScreenName, ComponentType>> = {
  home: Home, match: () => <MatchScreen />, lineup: LineupScreen, people: PeopleScreen, online: OnlineScreen, practice: PracticeScreen,
  squads: SquadsScreen, team: TeamScreen, player: PlayerScreen, competitions: CompetitionsScreen, settings: SettingsScreen, town: TownScreen,
};

function App({ menus }: { menus: Menus }) {
  const r = route.value;
  const Current = SCREENS[r.name] ?? Home;
  return (
    <MenusContext.Provider value={menus}>
      <div class="sm m-app" data-way={goingBack.value ? 'out' : 'in'} inert={playing.value}>
        <Current key={r.id} />
        {loading.value && <LoadingScreen state={loading.value} />}
        <Toaster />
      </div>
    </MenusContext.Provider>
  );
}

/** draws the menus in `root`; returns the function that removes them */
export function mountApp(root: HTMLElement, services: AppServices): () => void {
  const stopNavigation = startNavigation(services.input, (s) => services.audio.ui(s));
  const stopHistory = followBrowser();
  render(<App menus={{ services: withLoading(services), store: createStore(services.db) }} />, root);
  return () => {
    render(null, root);
    stopHistory();
    stopNavigation();
  };
}
