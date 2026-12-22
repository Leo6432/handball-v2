/** Services of the application, given to every screen. */
import { createContext } from 'preact';
import { useContext, useEffect, useMemo, useState } from 'preact/hooks';
import type { AppServices, DeviceInfo, Settings } from '../shared/contracts';
import type { Database, LeagueData, TeamData } from '../shared/types';
import type { Store } from './state';

/** what mountApp gives to the screens. `services.play` already shows the loading screen */
export interface Menus { services: AppServices; store: Store; }

export const MenusContext = createContext<Menus>(null as unknown as Menus);
export const useServices = () => useContext(MenusContext).services;
export const useStore = () => useContext(MenusContext).store;

export function useSettings(): Settings {
  const { settings } = useServices();
  const [s, set] = useState(settings.get);
  useEffect(() => { set(settings.get()); return settings.subscribe(set); }, []);
  return s;
}

/** devices that can play now */
export function useDevices(): DeviceInfo[] {
  const { input } = useServices();
  const read = () => input.devices.filter((d) => d.connected);
  const [list, set] = useState(read);
  useEffect(() => { set(read()); return input.onDevices(() => set(read())); }, []);
  return list;
}

/* ---------------- quick access to the database ---------------- */

export interface Index {
  team(id: string): TeamData | undefined;
  /** clubs and national team of a player, club first */
  teamsOf(pid: string): { team: TeamData; num: number }[];
  leaguesOf(id: string): LeagueData[];
}

const indexes = new WeakMap<Database, Index>();
export function indexOf(db: Database): Index {
  let index = indexes.get(db);
  if (!index) {
    const teams = new Map(db.teams.map((t) => [t.id, t]));
    const players = new Map<string, { team: TeamData; num: number }[]>();
    for (const team of db.teams) {
      for (const r of team.roster) {
        const list = players.get(r.p) ?? [];
        if (!list.length) players.set(r.p, list);
        if (team.kind === 'club') list.unshift({ team, num: r.num }); else list.push({ team, num: r.num });
      }
    }
    index = {
      team: (id) => teams.get(id),
      teamsOf: (pid) => players.get(pid) ?? [],
      leaguesOf: (id) => db.leagues.filter((l) => l.teams.includes(id)),
    };
    indexes.set(db, index);
  }
  return index;
}

export function useDb(): { db: Database; index: Index } {
  const { db } = useServices();
  return useMemo(() => ({ db, index: indexOf(db) }), [db]);
}
