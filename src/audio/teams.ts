/** How a French commentator calls the teams: article, short name, inhabitants. Found by the country of a nation or by the name of a club. */
import type { TeamData } from '../shared/types';
import type { Noun } from './french';
import { adjectiveOf } from './french';

export interface TeamWords {
  /** usual name first, then the other ways to say it */
  names: Noun[];
  /** 'Parisiens', 'Danois': always plural */
  people?: Noun;
  /** 'parisien', or the name of the club when there is no adjective: "côté parisien", "côté Veszprém" */
  side: string;
  /** masculine adjective, when it exists */
  adjective?: string;
}

/** 'France' with 'la', people: 'Français', sometimes a second name for the players ('Bleus') */
type Nation = [article: Noun['article'], name: string, people: string, nickname?: string];

const NATIONS: Record<string, Nation> = {
  FRA: ['la', 'France', 'Français', 'Bleus'], DEN: ['le', 'Danemark', 'Danois'], GER: ["l'", 'Allemagne', 'Allemands'], ESP: ["l'", 'Espagne', 'Espagnols'],
  SWE: ['la', 'Suède', 'Suédois'], NOR: ['la', 'Norvège', 'Norvégiens'], CRO: ['la', 'Croatie', 'Croates'], HUN: ['la', 'Hongrie', 'Hongrois'],
  SLO: ['la', 'Slovénie', 'Slovènes'], POR: ['le', 'Portugal', 'Portugais'], ISL: ["l'", 'Islande', 'Islandais'], EGY: ["l'", 'Égypte', 'Égyptiens'],
  TUN: ['la', 'Tunisie', 'Tunisiens'], ALG: ["l'", 'Algérie', 'Algériens'], MAR: ['le', 'Maroc', 'Marocains'], BRA: ['le', 'Brésil', 'Brésiliens'],
  ARG: ["l'", 'Argentine', 'Argentins'], CHI: ['le', 'Chili', 'Chiliens'], QAT: ['le', 'Qatar', 'Qatariens'], JPN: ['le', 'Japon', 'Japonais'],
  BRN: ['', 'Bahreïn', 'Bahreïniens'], KUW: ['le', 'Koweït', 'Koweïtiens'], KSA: ["l'", 'Arabie saoudite', 'Saoudiens'], KOR: ['la', 'Corée du Sud', 'Sud-Coréens'],
  USA: ['les', 'États-Unis', 'Américains'], CPV: ['le', 'Cap-Vert', 'Cap-Verdiens'], ANG: ["l'", 'Angola', 'Angolais'], GUI: ['la', 'Guinée', 'Guinéens'],
  CUB: ['', 'Cuba', 'Cubains'], URU: ["l'", 'Uruguay', 'Uruguayens'], CAN: ['le', 'Canada', 'Canadiens'], GRL: ['le', 'Groenland', 'Groenlandais'],
  AUS: ["l'", 'Australie', 'Australiens'], NZL: ['la', 'Nouvelle-Zélande', 'Néo-Zélandais'], CHN: ['la', 'Chine', 'Chinois'], IRI: ["l'", 'Iran', 'Iraniens'],
  SRB: ['la', 'Serbie', 'Serbes'], MKD: ['la', 'Macédoine du Nord', 'Macédoniens'], POL: ['la', 'Pologne', 'Polonais'], AUT: ["l'", 'Autriche', 'Autrichiens'],
  SUI: ['la', 'Suisse', 'Suisses'], NED: ['les', 'Pays-Bas', 'Néerlandais'], FAR: ['les', 'Îles Féroé', 'Féroïens'], ROU: ['la', 'Roumanie', 'Roumains'],
  CZE: ['la', 'Tchéquie', 'Tchèques'], SVK: ['la', 'Slovaquie', 'Slovaques'], MNE: ['le', 'Monténégro', 'Monténégrins'], BIH: ['la', 'Bosnie', 'Bosniens'],
  ITA: ["l'", 'Italie', 'Italiens'], GRE: ['la', 'Grèce', 'Grecs'], BEL: ['la', 'Belgique', 'Belges'], BLR: ['la', 'Biélorussie', 'Biélorusses'],
  UKR: ["l'", 'Ukraine', 'Ukrainiens'], RUS: ['la', 'Russie', 'Russes'], FIN: ['la', 'Finlande', 'Finlandais'], LTU: ['la', 'Lituanie', 'Lituaniens'],
  LAT: ['la', 'Lettonie', 'Lettons'], EST: ["l'", 'Estonie', 'Estoniens'], ISR: ['', 'Israël', 'Israéliens'], KOS: ['le', 'Kosovo', 'Kosovars'],
  TUR: ['la', 'Turquie', 'Turcs'], GEO: ['la', 'Géorgie', 'Géorgiens'], NGR: ['le', 'Nigeria', 'Nigérians'], CMR: ['le', 'Cameroun', 'Camerounais'],
  CGO: ['le', 'Congo', 'Congolais'], COD: ['la', 'RD Congo', 'Congolais'], GAB: ['le', 'Gabon', 'Gabonais'], SEN: ['le', 'Sénégal', 'Sénégalais'],
  RWA: ['le', 'Rwanda', 'Rwandais'], KEN: ['le', 'Kenya', 'Kényans'], LBA: ['la', 'Libye', 'Libyens'], ZAM: ['la', 'Zambie', 'Zambiens'],
  MEX: ['le', 'Mexique', 'Mexicains'], PUR: ['', 'Porto Rico', 'Portoricains'], UAE: ['les', 'Émirats arabes unis', 'Émiriens'], IRQ: ["l'", 'Irak', 'Irakiens'],
  LUX: ['le', 'Luxembourg', 'Luxembourgeois'], GBR: ['la', 'Grande-Bretagne', 'Britanniques'], CIV: ['la', "Côte d'Ivoire", 'Ivoiriens'], MDA: ['la', 'Moldavie', 'Moldaves'],
  BUL: ['la', 'Bulgarie', 'Bulgares'], CYP: ['', 'Chypre', 'Chypriotes'], VEN: ['le', 'Venezuela', 'Vénézuéliens'], DOM: ['la', 'République dominicaine', 'Dominicains'], PAR: ['le', 'Paraguay', 'Paraguayens'],
};

interface Club {
  /** searched in the name, the short name and the town, without accents */
  match: RegExp;
  names: (string | [Noun['article'], string])[];
  people?: string;
  /** respelling for the voice, same order as `names` */
  say?: (string | undefined)[];
}

const CLUBS: Club[] = [
  // France
  { match: /paris saint|\bpsg\b/, names: ['Paris', ['le', 'PSG']], people: 'Parisiens' },
  { match: /nantes/, names: ['Nantes', ['le', 'HBC Nantes']], people: 'Nantais' },
  { match: /montpellier/, names: ['Montpellier', ['le', 'MHB']], people: 'Montpelliérains' },
  { match: /pays d'aix|\bpauc\b|\baix\b/, names: ['Aix', ['le', 'PAUC']], people: 'Aixois', say: ['Aix', 'Pauc'] },
  { match: /nimes/, names: ['Nîmes', ["l'", 'USAM']], people: 'Nîmois', say: [undefined, 'Usam'] },
  { match: /toulouse/, names: ['Toulouse', ['le', 'Fenix']], people: 'Toulousains', say: [undefined, 'Fénixe'] },
  { match: /chambery/, names: ['Chambéry'], people: 'Chambériens' },
  { match: /saint-raphael|saint raphael/, names: ['Saint-Raphaël'], people: 'Raphaëlois' },
  { match: /limoges/, names: ['Limoges'], people: 'Limougeauds' },
  { match: /dunkerque/, names: ['Dunkerque', ["l'", 'USDK']], people: 'Dunkerquois' },
  { match: /creteil/, names: ['Créteil'], people: 'Cristoliens' },
  { match: /chartres/, names: ['Chartres'], people: 'Chartrains' },
  { match: /cesson/, names: ['Cesson-Rennes'], people: 'Cessonnais' },
  { match: /tremblay/, names: ['Tremblay'], people: 'Tremblaysiens' },
  { match: /selestat/, names: ['Sélestat'], people: 'Sélestadiens' },
  { match: /dijon/, names: ['Dijon'], people: 'Dijonnais' },
  { match: /istres/, names: ['Istres'], people: 'Istréens' },
  { match: /\bcaen\b/, names: ['Caen'], people: 'Caennais', say: ['Quand'] },
  { match: /villeurbanne/, names: ['Villeurbanne'], people: 'Villeurbannais' },
  { match: /frontignan/, names: ['Frontignan'], people: 'Frontignanais' },
  { match: /\bivry\b/, names: ['Ivry'], people: 'Ivryens' },
  { match: /pontault/, names: ['Pontault-Combault'] },
  { match: /\bsaran\b/, names: ['Saran'], people: 'Saranais' },
  { match: /nancy/, names: ['Nancy'], people: 'Nancéiens' },
  { match: /strasbourg/, names: ['Strasbourg'], people: 'Strasbourgeois' },
  { match: /valence/, names: ['Valence'], people: 'Valentinois' },
  { match: /angers/, names: ['Angers'], people: 'Angevins' },
  { match: /cherbourg/, names: ['Cherbourg'], people: 'Cherbourgeois' },
  { match: /besancon/, names: ['Besançon'], people: 'Bisontins' },
  { match: /billere/, names: ['Billère'], people: 'Billérois' },
  { match: /massy/, names: ['Massy'], people: 'Massicois' },
  { match: /sarrebourg/, names: ['Sarrebourg'], people: 'Sarrebourgeois' },
  { match: /bordeaux|begles/, names: ['Bordeaux'], people: 'Bordelais' },
  { match: /\btours\b/, names: ['Tours'], people: 'Tourangeaux' },
  // Germany
  { match: /magdeb/, names: ['Magdebourg'], people: 'Magdebourgeois' },
  { match: /fuchse|berlin/, names: ['Berlin', ['les', 'Füchse']], people: 'Berlinois', say: [undefined, 'Fuxe'] },
  { match: /flensb/, names: ['Flensbourg'], people: 'Flensbourgeois' },
  { match: /gummersbach/, names: ['Gummersbach'], say: ['Goumersbar'] },
  { match: /\bkiel\b/, names: ['Kiel', ['le', 'THW']], people: 'Kielois', say: ['Kil', 'T H W'] },
  { match: /lemgo/, names: ['Lemgo'] },
  { match: /melsungen/, names: ['Melsungen'], say: ['Melsounguène'] },
  { match: /neckar|\blowen\b/, names: [['les', 'Rhein-Neckar Löwen'], ['les', 'Löwen']], say: ['Raïne-Nécar Leuvène', 'Leuvène'] },
  { match: /goppingen/, names: ['Göppingen'], say: ['Gueuppinguène'] },
  { match: /hamb/, names: ['Hambourg'], people: 'Hambourgeois' },
  { match: /hannover|hanovre/, names: ['Hanovre'], people: 'Hanovriens' },
  { match: /stuttgart/, names: ['Stuttgart'], people: 'Stuttgartois' },
  { match: /bergischer/, names: [['le', 'Bergischer HC']], say: ['Berguicheur H C'] },
  { match: /eisenach/, names: ['Eisenach'], say: ['Aïzenar'] },
  { match: /erlangen/, names: ['Erlangen'], say: ['Erlanguène'] },
  { match: /wetzlar/, names: ['Wetzlar'], say: ['Vetslar'] },
  { match: /balingen/, names: ['Balingen'], say: ['Balinguène'] },
  { match: /bietigheim/, names: ['Bietigheim'], say: ['Bitigaïme'] },
  { match: /leipzig/, names: ['Leipzig'], say: ['Laïpzig'] },
  { match: /minden/, names: ['Minden'], say: ['Mindène'] },
  // Europe
  { match: /barcelona|barca|barcelone/, names: [['le', 'Barça'], 'Barcelone'], people: 'Barcelonais' },
  { match: /veszprem/, names: ['Veszprém'], say: ['Vesprème'] },
  { match: /szeged/, names: ['Szeged'], say: ['Séguède'] },
  { match: /kielce/, names: ['Kielce'], say: ['Kieltsé'] },
  { match: /plock|wis.a/, names: ['Płock', ['le', 'Wisła Płock']], say: ['Plotsk', 'Viswa Plotsk'] },
  { match: /porto\b/, names: ['Porto', ['le', 'FC Porto']] },
  { match: /sporting/, names: [['le', 'Sporting']], people: 'Lisboètes' },
  { match: /benfica/, names: ['Benfica'], people: 'Lisboètes', say: ['Benne-fica'] },
  { match: /partizan/, names: [['le', 'Partizan'], 'Belgrade'], people: 'Belgradois', say: ['Partizane'] },
  { match: /vardar/, names: [['le', 'Vardar'], 'Skopje'], say: [undefined, 'Skopié'] },
  { match: /dinamo.*bucure|bucuresti|bucharest/, names: [['le', 'Dinamo'], 'Bucarest'] },
  { match: /zagreb/, names: ['Zagreb'], people: 'Zagrébois', say: ['Zagrèbe'] },
  { match: /celje/, names: ['Celje'], say: ['Tsélié'] },
  { match: /aalborg/, names: ['Aalborg'], say: ['Olborg'] },
  { match: /aarhus|skanderborg/, names: ['Aarhus'], say: ['Orhousse'] },
  { match: /\bgog\b/, names: ['GOG'], say: ['G O G'] },
  { match: /kristianstad/, names: ['Kristianstad'], say: ['Cristianstade'] },
  { match: /kolstad/, names: ['Kolstad'], say: ['Kolstade'] },
  { match: /kriens|luzern/, names: ['Kriens-Lucerne'], say: ['Krinsse-Lucerne'] },
  { match: /elverum/, names: ['Elverum'], say: ['Elvéroume'] },
  { match: /savehof/, names: ['Sävehof'], say: ['Sévéhof'] },
];

const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ł/g, 'l').replace(/Ł/g, 'L').replace(/ø/g, 'o').toLowerCase();

const nationNoun = (n: Nation): Noun => ({ article: n[0], name: n[1], plural: n[0] === 'les', feminine: n[0] === 'la' || /^(Allemagne|Espagne|Islande|Égypte|Algérie|Argentine|Arabie saoudite|Australie|Autriche|Italie|Ukraine|Estonie)$/.test(n[1]) });
const people = (name: string): Noun => ({ article: 'les', name, plural: true });

/** `opponent`: "les Hongrois" can only stand for a club when the other team comes from another country */
export function teamWords(team: TeamData, opponent?: TeamData): TeamWords {
  const land = NATIONS[team.country];
  if (team.kind === 'nation') {
    if (!land) return { names: [{ article: '', name: team.name }], side: team.name };
    const inhabitants = land[2];
    return {
      names: land[3] ? [nationNoun(land), people(land[3])] : [nationNoun(land)], people: people(inhabitants),
      side: adjectiveOf(inhabitants), adjective: adjectiveOf(inhabitants),
    };
  }
  const key = fold(`${team.name} ${team.short} ${team.city ?? ''}`);
  const club = CLUBS.find((c) => c.match.test(key));
  const foreign = land && opponent && opponent.country !== team.country && team.country !== 'FRA' ? land[2] : undefined;
  if (!club) {
    const name = team.short || team.name;
    return { names: [{ article: '', name }], people: foreign ? people(foreign) : undefined, side: name, adjective: undefined };
  }
  const names = club.names.map((n, i): Noun => (typeof n === 'string' ? { article: '', name: n, say: club.say?.[i] } : { article: n[0], name: n[1], plural: n[0] === 'les', say: club.say?.[i] }));
  const inhabitants = club.people ?? foreign;
  return {
    names, people: inhabitants ? people(inhabitants) : undefined,
    side: club.people ? adjectiveOf(club.people) : names[0].name, adjective: club.people ? adjectiveOf(club.people) : undefined,
  };
}

/** 'DEN' -> le Danois, 'ESP' -> l'Espagnol: another way to name a player */
export function nativeOf(nat: string): Noun | null {
  const land = NATIONS[nat];
  if (!land) return null;
  const name = /(ais|ois)$/.test(land[2]) ? land[2] : land[2].replace(/s$/, '');
  return { article: /^[AEIOUÉÎ]/.test(name) ? "l'" : 'le', name };
}

const TOWNS: Record<string, string> = {
  Barcelona: 'Barcelone', Lisbon: 'Lisbonne', Lisboa: 'Lisbonne', Magdeburg: 'Magdebourg', Bucharest: 'Bucarest', București: 'Bucarest', Hannover: 'Hanovre', Hamburg: 'Hambourg',
  Flensburg: 'Flensbourg', Beograd: 'Belgrade', Copenhagen: 'Copenhague', København: 'Copenhague', Köln: 'Cologne', Cologne: 'Cologne', München: 'Munich', Kriens: 'Kriens',
};
/** French name of a town */
export const townOf = (city: string) => TOWNS[city] ?? city;
