/** Larger fictional database for the menus: real names of clubs and nations (long ones included), invented players. `?big` on dev/ui.html */
import { Rng } from '../src/shared/rng';
import type { Database, Kit, KitPattern, PlayerData, Pos, TeamData } from '../src/shared/types';
import { hash } from '../src/shared/rng';
import { HAIR_COLOURS, SKIN_COLOURS } from '../src/ui/looks';
import { samplePlayer } from '../tests/fixtures/sample';

const CLUBS = `Paris Saint-Germain|Paris|PSG|Paris|FRA|85|#0a2351 #d0103a #ffffff
Montpellier Handball|Montpellier|MHB|Montpellier|FRA|83|#0a3a7a #e8590c #ffffff
HBC Nantes|Nantes|NAN|Nantes|FRA|84|#5a1a8b #ffffff #f7b500
Fenix Toulouse Handball|Toulouse|TLS|Toulouse|FRA|79|#5b2a86 #ffffff #e4007c
Saint-Raphaël Var Handball|Saint-Raphaël|SRV|Saint-Raphaël|FRA|78|#0d5cab #ffd100 #ffffff
Chambéry Savoie Mont-Blanc Handball|Chambéry|CHA|Chambéry|FRA|79|#f3c300 #111111 #ffffff
Cesson Rennes Métropole Handball|Cesson-Rennes|CRM|Rennes|FRA|76|#d6006d #111111 #ffffff
Limoges Handball|Limoges|LIM|Limoges|FRA|78|#8b1a2b #ffffff #c9a227
US Créteil Handball|Créteil|CRE|Créteil|FRA|73|#0f3d7a #7ab800 #ffffff
Dunkerque Handball Grand Littoral|Dunkerque|DKQ|Dunkerque|FRA|75|#0082c8 #ffffff #111111
PAUC Handball|Aix|AIX|Aix-en-Provence|FRA|77|#0b2f5b #e2001a #ffffff
USAM Nîmes Gard|Nîmes|NIM|Nîmes|FRA|77|#0a7a3d #ffffff #111111
Tremblay Handball|Tremblay|TRE|Tremblay-en-France|FRA|74|#f2c200 #0a2a66 #ffffff
Sélestat Alsace Handball|Sélestat|SEL|Sélestat|FRA|72|#6a1b9a #ffffff #f7b500
Istres Provence Handball|Istres|IST|Istres|FRA|72|#4b2e83 #ffffff #e2001a
Dijon Métropole Handball|Dijon|DIJ|Dijon|FRA|73|#c8102e #111111 #ffffff
SC Magdeburg|Magdebourg|SCM|Magdebourg|GER|87|#007a3d #c8102e #ffffff
Füchse Berlin|Berlin|BER|Berlin|GER|86|#009640 #ffffff #111111
THW Kiel|Kiel|KIE|Kiel|GER|85|#111111 #ffffff #888888
FC Barcelona|Barcelone|BAR|Barcelone|ESP|87|#a50044 #004d98 #edbb00
One Veszprém HC|Veszprém|VES|Veszprém|HUN|86|#c8102e #ffffff #f3c300`.split('\n');
const NATIONS = 'France FRA 88|Danemark DEN 89|Allemagne GER 86|Suède SWE 85|Espagne ESP 84|Norvège NOR 84|Croatie CRO 83|Islande ISL 82|Slovénie SLO 82|Hongrie HUN 82|Égypte EGY 81|Portugal POR 82'.split('|');
const PATTERNS: KitPattern[] = ['plain', 'center', 'sides', 'sash', 'hoops', 'stripes', 'halves', 'gradient', 'chevron', 'shoulders'];
const LAST = ['Vandenbroucke', 'Lindqvist', 'Moreau', 'Petrović', 'Hansen', 'Oliveira', 'Garnier', 'Novak', 'Berg', 'Delcourt', 'Krüger', 'Santos', 'Horvat', 'Lemoine', 'Dahl', 'Marín', 'Saint-Germain', 'Þorsteinsson', 'Østergaard', 'Kowalczyk', 'Ngoma', 'Bertrand', 'Fall', 'Diallo', 'Weber', 'Schmidt', 'Da Silva', 'Costa', 'Popescu', 'Szabó'];
const NAT = ['FRA', 'FRA', 'FRA', 'DEN', 'GER', 'ESP', 'CRO', 'SWE', 'TUN', 'EGY', 'POR', 'ISL', 'HUN', 'SRB', 'BRA'];
const SQUAD: Pos[] = ['GK', 'LW', 'LB', 'CB', 'RB', 'RW', 'PV', 'GK', 'LW', 'LB', 'CB', 'RB', 'RW', 'PV', 'LB', 'PV', 'CB', 'LW'];
const ink = (c: string) => (parseInt(c.slice(1, 3), 16) * 0.3 + parseInt(c.slice(3, 5), 16) * 0.59 + parseInt(c.slice(5, 7), 16) * 0.11 > 150 ? '#111111' : '#ffffff');

export function bigDatabase(): Database {
  const rng = new Rng(11);
  const players: Record<string, PlayerData> = {};
  const team = (id: string, name: string, short: string, abbr: string, city: string, country: string, level: number, colors: string[], kind: 'club' | 'nation', i: number): TeamData => {
    const kit = (a: string, b: string, c: string, pattern: KitPattern): Kit => ({ shirt: a, shirt2: b, accent: c, shorts: a, socks: a, number: ink(a), pattern });
    return {
      id, name, short, abbr, kind, country, city, coach: 'Alexandre Dupont-Lajoie', arena: { name: `Palais des sports de ${city}`, city, capacity: 3200 + rng.int(9000) }, colors,
      kits: { home: kit(colors[0], colors[1], colors[2], PATTERNS[i % PATTERNS.length]), away: kit(colors[2], colors[0], colors[1], PATTERNS[(i + 3) % PATTERNS.length]), gk: kit('#8bd13f', '#6cae2a', '#111111', 'plain'), gkAway: kit('#7a3fd1', '#5a2aa8', '#ffffff', 'plain') },
      ratings: { ovr: level, att: level + rng.int(5) - 2, def: level + rng.int(5) - 2, gk: level + rng.int(7) - 3 }, defence: '6-0',
      roster: SQUAD.map((pos, k) => {
        const p = `${id}-${k}`;
        const d = samplePlayer(p, pos, level + 1 - (k >= 7 ? 5 : 0), rng);
        const last = LAST[rng.int(LAST.length)];
        players[p] = { ...d, last, label: last, nat: kind === 'nation' ? country : rng.pick(NAT), tags: k < 7 ? [rng.pick(['shooter9m', 'playmaker', '1v1', 'spin', 'fastbreak', 'defSpec', 'jumper'])] : [], est: k % 4 === 3 ? ['height', 'weight'] : [], ...(k % 3 ? {} : { pos2: pos === 'CB' ? ['LB'] : pos === 'LB' ? ['CB'] : [] }) };
        return { p, num: [1, 7, 10, 24, 19, 22, 6, 16, 11, 9, 5, 15, 27, 33, 18, 44, 23, 13][k] };
      }),
    };
  };
  const clubs = CLUBS.map((l, i) => { const [name, short, abbr, city, country, level, colors] = l.split('|'); return team(abbr.toLowerCase(), name, short, abbr, city, country, Number(level), colors.split(' '), 'club', i); });
  const nations = NATIONS.map((l, i) => { const [name, code, level] = l.split(' '); return team(`nat-${code.toLowerCase()}`, name, name, code, name, code, Number(level), [['#0a2a66', '#ffffff', '#c8102e'], ['#c8102e', '#ffffff', '#111111'], ['#ffffff', '#111111', '#c8102e'], ['#f3c300', '#0a2a66', '#ffffff']][i % 4], 'nation', i); });
  const groups = (ids: string[], n: number) => Object.fromEntries(Array.from({ length: n }, (_, g) => ['ABCDEFGH'[g], ids.filter((_, i) => i % n === g)]));
  const champions = clubs.filter((c) => c.ratings.ovr >= 83).map((c) => c.id), world = nations.map((n) => n.id);
  return {
    version: 1, season: '2026-27', players, teams: [...clubs, ...nations],
    leagues: [
      { id: 'starligue', name: 'Starligue', country: 'FRA', format: 'league', teams: clubs.filter((c) => c.country === 'FRA').map((c) => c.id) },
      { id: 'hbl', name: 'Bundesliga', country: 'GER', format: 'league', teams: clubs.filter((c) => c.country === 'GER').map((c) => c.id) },
      { id: 'ehfcl', name: 'Ligue des champions', format: 'groups', teams: champions, groups: groups(champions, 2) },
      { id: 'wc2027', name: 'Mondial 2027', format: 'groups', teams: world, groups: groups(world, 4) },
    ],
  };
}

/** half body drawn flat, in the frame of the real portraits (384 x 480, transparent), for the pages without the 3D view */
export function drawnPortrait(pid: string, p: PlayerData, kit: Kit, num: number): string {
  const n = hash(pid);
  const look = p.look ?? {};
  const skin = SKIN_COLOURS[look.skin ?? 1 + (n % 5)], hair = HAIR_COLOURS.find((h) => h.value === look.hairColor)?.colour ?? HAIR_COLOURS[n % 5].colour;
  const style = look.hair ?? (['short', 'buzz', 'medium', 'curly'] as const)[n % 4];
  const top = style === 'bald' ? '' : style === 'buzz' ? 'M132 118q60-62 120 0v20q-60-42-120 0z' : style === 'afro' || style === 'curly' ? 'M116 150q-14-92 76-96q90 4 76 96q-20-46-76-46t-76 46z' : style === 'long' || style === 'dreads' ? 'M122 230q-20-164 70-166q90 2 70 166q-12-90-22-104q-50-18-96 0q-10 14-22 104z' : 'M126 150q-10-84 66-86q76 2 66 86q-10-34-22-40q-50-14-88 0q-12 6-22 40z';
  const beard = !look.beard || look.beard === 'none' ? '' : `<path d="M134 178q4 66 58 74q54-8 58-74q-8 34-34 30q-24-10-48 0q-26 4-34-30z" fill="${hair}" opacity="${look.beard === 'stubble' ? 0.3 : look.beard === 'short' ? 0.7 : 1}"/>`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 384 480" width="384" height="480"><path d="M150 210h84v80h-84z" fill="${skin}"/><path d="M20 480q0-150 60-176l72-26q40 26 80 0l72 26q60 26 60 176z" fill="${kit.shirt}"/><path d="M152 278q40 40 80 0" fill="none" stroke="${kit.accent}" stroke-width="10"/><ellipse cx="192" cy="164" rx="60" ry="82" fill="${skin}"/>${beard}<path d="${top}" fill="${hair}"/>${look.headband ? '<path d="M130 128q62-26 124 0v16q-62-26-124 0z" fill="#f4f4f4"/>' : ''}<text x="192" y="420" font-family="Arial" font-weight="800" font-size="84" text-anchor="middle" fill="${kit.number}">${num}</text></svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}
