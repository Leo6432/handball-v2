/**
 * Spelling of foreign names for a French voice: "Karabatić" is read "Karabatitch". The captions keep the real name.
 * First a small table of well known players, then rules by country, prudent: a rule is only there when it is nearly always better than nothing.
 */

const KNOWN: Record<string, string> = {
  gidsel: 'Guidsel', landin: 'Landine', hansen: 'Hannsenne', pytlick: 'Pitlik', lauge: 'Laougue', kirkelokke: 'Kirkeleuke', saugstrup: 'Saougstroupe', jorgensen: 'Yeurguensenne',
  moller: 'Meulleur', nielsen: 'Nilsenne', arnoldsen: 'Arnoldsenne', bergholt: 'Bergolte', hald: 'Hald', mensah: 'Mennsa', mollgaard: 'Meulgor', holm: 'Holme',
  sagosen: 'Sagossenne', bergerud: 'Bergueroude', reinkind: 'Reïnekinnd', overby: 'Euvèrbu', oftedal: 'Oftédal', grondahl: 'Greundal', barthold: 'Bartold',
  palicka: 'Palitska', wanne: 'Vanne', gottfridsson: 'Gottfridsone', claar: 'Clar', ekberg: 'Ékbèrg', pellas: 'Pellasse', bergendahl: 'Bergueundal', lagergren: 'Laguergrenne', carlsbogard: 'Carlsbogor',
  karabatic: 'Karabatitch', duvnjak: 'Douvniak', cindric: 'Tsinedritch', martinovic: 'Martinovitch', kuzmanovic: 'Kouzmanovitch', srna: 'Seurna', mandic: 'Manditch', sostaric: 'Chochtaritch', maras: 'Marache',
  dolenec: 'Dolénets', dujshebaev: 'Doujebaïeff', bombac: 'Bombatch', mackovsek: 'Matchkovchek', janc: 'Yannts', blagotinsek: 'Blagotinechek', zormann: 'Zormane', ferlin: 'Férline', kos: 'Kosse',
  bilyk: 'Bilik', wolff: 'Volff', knorr: 'Knor', koster: 'Keusteur', golla: 'Golla', uscins: 'Oustsinche', grgic: 'Gueurguitch', spath: 'Chpète', kohlbacher: 'Kolbareur', dahmke: 'Damke', zerbe: 'Tserbé', mertens: 'Mertenns',
  weinhold: 'Veïnnholt', wiencek: 'Vinetchek', haber: 'Habeur', lichtlein: 'Lirtlaïne', semper: 'Zempeur', hausler: 'Hoïsleur', kastening: 'Kasténing', groetzki: 'Greutski', schiller: 'Chilleur',
  perezdevargas: 'Pérèze dé Vargasse', corrales: 'Coralesse', gomez: 'Gomèze', maqueda: 'Maquéda', canellas: 'Cagnéllasse', tarrafeta: 'Taraféta', casado: 'Cassado', fernandez: 'Fernandèze', sanchez: 'Santchèze', rodriguez: 'Rodriguèze',
  gurbindo: 'Gourbinndo', guardiola: 'Gouardiola', sole: 'Solé', serradilla: 'Séradilia', garciandia: 'Garciannedia',
  costa: 'Costa', salvador: 'Salvador', branquinho: 'Brannequigno', capdeville: 'Capdéville', duarte: 'Douarté', rocha: 'Rocha', portela: 'Portéla',
  palmarsson: 'Palmarsone', gudjonsson: 'Gudionsone', magnusson: 'Magnoussone', kristjansson: 'Kristianssone', sigurdsson: 'Sigurdsone', kristiansson: 'Kristianssone', gudmundsson: 'Gudmunsone',
  mirkva: 'Mirkva', balogh: 'Balogue', bartucz: 'Bartoutse', fazekas: 'Fazékache', imre: 'Imré', lekai: 'Lékaï', banhidi: 'Bannhidi', ligetvari: 'Liguètevari', nagy: 'Nadj', mahe: 'Maé', ancsin: 'Anetchine',
  szmal: 'Chmal', syprzak: 'Séprjak', moryto: 'Morito', olejniczak: 'Oléïnitchak', gebala: 'Guembala', daszek: 'Dachek', krajewski: 'Craïefski',
  nahi: 'Naï', mem: 'Mèm', descat: 'Descatte', remili: 'Rémili', fabregas: 'Fabrégasse', minne: 'Mine', lenne: 'Lène', konan: 'Konane', tournat: 'Tourna', briet: 'Briète', prandi: 'Prandi', kounkoud: 'Kounkoude',
  dibirov: 'Dibirof', gonzalez: 'Gonzalèze', omar: 'Omar', elderaa: 'El Déra', elahmar: 'El Amar', sanad: 'Sanade', hendawy: 'Inedaoui', meyer: 'Méyeur', portner: 'Portneur', schmid: 'Chmid',
};

type Rule = [RegExp, string];

const NORDIC: Rule[] = [[/ø|ö/g, 'eu'], [/å|aa/g, 'o'], [/æ|ä/g, 'è'], [/ð/g, 'd'], [/þ/g, 't'], [/gaard$|gård$/, 'gor'], [/sson$/, 'sone'], [/sen$/, 'senne'], [/w/g, 'v'], [/(^|[^aeiouy])j/g, '$1i'], [/ch/g, 'k'], [/und$/, 'ounde'], [/in$/, 'ine'], [/an$/, 'ane'], [/en$/, 'enne']];
const BALKAN: Rule[] = [[/đ|dj/g, 'dj'], [/dž/g, 'dj'], [/ić$|ič$|ic$/, 'itch'], [/ć|č/g, 'tch'], [/š/g, 'ch'], [/ž/g, 'j\u0001'], [/nj/g, 'gn'], [/lj/g, 'li'], [/j(?!\u0001)/g, 'y'], [/\u0001/g, ''], [/c(?!h)/g, 'ts'], [/u/g, 'ou'], [/ov$/, 'off'], [/ev$/, 'eff'], [/an$/, 'ane'], [/in$/, 'ine'], [/en$/, 'enne'], [/on$/, 'onne']];
const GERMAN: Rule[] = [[/sch/g, 'ch'], [/^st/, 'cht'], [/^sp/, 'chp'], [/tz/g, 'ts'], [/z/g, 'ts'], [/^v/, 'f'], [/w/g, 'v'], [/äu|eu/g, 'oï'], [/ei|ey|ai/g, 'aï'], [/ie/g, 'i'], [/ü/g, 'u\u0001'], [/ö/g, 'eu'], [/ä/g, 'è'], [/ß/g, 'ss'], [/j/g, 'y'], [/au/g, 'aou\u0001'], [/([^aeèoq]|^)u(?!\u0001)/g, '$1ou'], [/\u0001/g, ''], [/er$/, 'eur'], [/mann$/, 'mane'], [/en$/, 'enne'], [/in$/, 'ine']];
const SPANISH: Rule[] = [[/ñ/g, 'gn'], [/ll/g, 'y'], [/ch/g, 'tch'], [/z$/, 'ze'], [/qu/g, 'k\u0001'], [/gu(?=[eéií])/g, 'gu\u0001'], [/u(?!\u0001)/g, 'ou'], [/\u0001/g, ''], [/ez/, 'èz'], [/e$/, 'é'], [/es$/, 'esse'], [/as$/, 'asse'], [/os$/, 'osse'], [/an$/, 'ane'], [/on$/, 'onne'], [/in$/, 'ine'], [/^j/, 'r'], [/^gi/, 'ri']];
const PORTUGUESE: Rule[] = [[/ão/g, 'an'], [/õe/g, 'on'], [/nh/g, 'gn'], [/lh/g, 'li'], [/ç/g, 'ss'], [/qu/g, 'k\u0001'], [/gu(?=[eéií])/g, 'gu\u0001'], [/u(?!\u0001)/g, 'ou'], [/\u0001/g, ''], [/es$/, 'ess'], [/e$/, 'é']];
const POLISH: Rule[] = [[/szcz/g, 'chtch'], [/sz|ś/g, 'ch'], [/cz|ć/g, 'tch'], [/rz|ż|ź/g, 'j\u0001'], [/ł/g, 'ou'], [/w$/, 'f'], [/w/g, 'v'], [/ą/g, 'on'], [/ę/g, 'in'], [/ń/g, 'gn'], [/ó/g, 'ou'], [/ch/g, 'r'], [/j(?!\u0001)/g, 'y'], [/\u0001/g, ''], [/c(?!h)/g, 'ts'], [/ek$/, 'èk'], [/e$/, 'é']];
const HUNGARIAN: Rule[] = [[/zs/g, 'j'], [/sz/g, '\u0001'], [/cs/g, 'tch'], [/s/g, 'ch'], [/\u0001/g, 'ss'], [/gy/g, 'dj'], [/ny/g, 'gn'], [/ly/g, 'y'], [/ö|ő/g, 'eu'], [/ü|ű/g, 'u\u0002'], [/u(?!\u0002)/g, 'ou'], [/\u0002/g, ''], [/i$/, 'i'], [/án$/, 'ane'], [/on$/, 'onne'], [/in$/, 'ine']];

const RULES: Record<string, Rule[]> = {
  DEN: NORDIC, NOR: NORDIC, SWE: NORDIC, ISL: NORDIC, FAR: NORDIC,
  CRO: BALKAN, SRB: BALKAN, SLO: BALKAN, MNE: BALKAN, BIH: BALKAN, MKD: BALKAN,
  GER: GERMAN, AUT: GERMAN, SUI: GERMAN,
  ESP: SPANISH, ARG: SPANISH, CHI: SPANISH, CUB: SPANISH, URU: SPANISH,
  POR: PORTUGUESE, BRA: PORTUGUESE, CPV: PORTUGUESE, ANG: PORTUGUESE,
  POL: POLISH, HUN: HUNGARIAN,
};

const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ø/g, 'o').replace(/æ/g, 'ae').replace(/ł/g, 'l').replace(/đ/g, 'd').replace(/ð/g, 'd').replace(/[^a-z]/g, '');

const cache = new Map<string, string>();

/** one word or several, 'N. Karabatić' or 'Karabatić' */
export function pronounce(name: string, nat: string): string {
  const key = `${nat}|${name}`;
  let out = cache.get(key);
  if (out === undefined) {
    const whole = KNOWN[fold(name.toLowerCase())];
    out = whole ?? name.split(/([ -])/).map((w) => (/^[ -]?$/.test(w) ? w : word(w, nat))).join('');
    cache.set(key, out);
  }
  return out;
}

function word(w: string, nat: string): string {
  const low = w.toLowerCase();
  const known = KNOWN[fold(low)];
  if (known) return known;
  const rules = RULES[nat];
  if (!rules || low.length < 4) return w;
  let s = low;
  for (const [from, to] of rules) s = s.replace(from, to);
  return s.charAt(0).toUpperCase() + s.slice(1);
}
