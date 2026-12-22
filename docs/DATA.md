# Données du jeu : clubs, joueurs, notes

Source de vérité : `data/`. Fichier chargé par le jeu : `public/data/db.json` (généré par `tools/data/build_db.py`).

Effectifs : saison 2026-27, relevés en décembre 2026.
Il n'existe pas de « notes FIFA » officielles pour le handball : les notes sont **calculées** à partir
des statistiques officielles (Score LNH, HPI de la Bundesliga, statistiques EHF) et du palmarès.
Projet de fan, non officiel : aucun logo de club ou de compétition n'est utilisé.

## 1. Compétitions couvertes

| id | Compétition | Équipes |
|---|---|---|
| `starligue` | Daikin StarLigue 2026-27 | 16 clubs |
| `hbl` | Handball-Bundesliga 2026-27 | 18 clubs |
| `ehfcl` | Ligue des champions EHF 2026-27 | 24 clubs, 6 groupes de 4 |
| `wc2027` | Championnat du monde, Allemagne, 13-31 janvier 2027 | 32 nations, 8 groupes de 4 |

Un club n'existe qu'une fois (`psg` joue `starligue` ET `ehfcl`).

## 2. Fichiers bruts : `data/raw/<source>.json`

Un fichier par source, écrit par le script `tools/data/fetch_<source>.py` :
`lnh.json`, `hbl.json`, `ehfcl.json`, `nations.json`.

```jsonc
{
  "source": "lnh",
  "fetchedAt": "2026-12-22",
  "urls": ["https://..."],
  "teams": [ {
    "id": "psg",
    "name": "Paris Saint-Germain Handball",
    "short": "Paris SG",              // 14 caractères max, tableau d'affichage
    "abbr": "PSG",                    // 3 lettres majuscules, unique
    "kind": "club",                   // "club" | "nation"
    "country": "FRA",                 // code CIO à 3 lettres
    "city": "Paris",
    "coach": "Roberto García Parrondo",
    "arena": { "name": "Stade Pierre-de-Coubertin", "city": "Paris", "capacity": 3200 },
    "colors": ["#0b1f4b", "#d3122c", "#ffffff"],   // couleurs réelles du club, dominante d'abord
    "group": "A",                     // seulement ehfcl et wc2027
    "lastSeason": { "rank": 1 },      // si connu
    "players": [ {
      "first": "Mathias", "last": "Gidsel",
      "num": 19,                      // null si inconnu
      "nat": "DEN",
      "pos": "RB",                    // GK LW LB CB RB RW PV
      "pos2": ["CB"],
      "hand": "L",                    // "L" | "R" | null si inconnu
      "born": "1999-02-08",           // null si inconnu
      "height": 190, "weight": 93,    // null si inconnu
      "caps": 90, "natGoals": 500,    // sélection nationale, si connu
      "stats": [ {
        "season": "2026-27", "comp": "hbl",
        "matches": 14, "goals": 120, "shots": 180, "sevenGoals": 10, "sevenShots": 14,
        "assists": 60, "turnovers": 20, "steals": 8, "blocks": 3, "twoMin": 5,
        "saves": null, "savePct": null, "savesOn7m": null,
        "index": 14.6, "indexName": "Score LNH"      // indice officiel si publié
      } ]
    } ]
  } ]
}
```

Règle d'or : **ne rien inventer**. Une valeur introuvable vaut `null`.

## 3. Fichier final : `public/data/db.json`

```jsonc
{
  "version": 1,
  "season": "2026-27",
  "leagues": [ {
    "id": "starligue", "name": "Daikin StarLigue", "country": "FRA",
    "format": "league",              // "league" | "groups"
    "teams": ["psg", "nantes"],
    "groups": { "A": ["..."] }       // si format "groups"
  } ],
  "teams": [ {
    "id": "psg", "name": "...", "short": "Paris SG", "abbr": "PSG", "kind": "club",
    "country": "FRA", "city": "Paris", "coach": "...",
    "arena": { "name": "...", "city": "...", "capacity": 3200 },
    "colors": ["#0b1f4b", "#d3122c", "#ffffff"],
    "kits": { "home": KIT, "away": KIT, "gk": KIT, "gkAway": KIT },
    "ratings": { "ovr": 84, "att": 85, "def": 83, "gk": 84 },
    "defence": "6-0",                // système défensif habituel : "6-0" | "5-1" | "3-2-1"
    "roster": [ { "p": "gidsel-mathias", "num": 19 } ]   // 14 à 20 joueurs, 2 gardiens minimum
  } ],
  "players": { "gidsel-mathias": PLAYER }
}
```

KIT : `{ "shirt": "#", "shirt2": "#", "accent": "#", "shorts": "#", "socks": "#", "number": "#", "pattern": "plain|center|sides|sash|hoops|stripes|halves|gradient|chevron|shoulders" }`

- `home`, `away` : maillots réels de la saison (couleurs et motif approchés), contrastés entre eux.
- `gk`, `gkAway` : couleur nettement différente des maillots de champ.

PLAYER :

```jsonc
{
  "first": "Mathias", "last": "Gidsel", "label": "Gidsel",   // label : nom court au dos du maillot
  "nat": "DEN", "pos": "RB", "pos2": ["CB"], "hand": "L",
  "born": "1999-02-08", "height": 190, "weight": 93,
  "ovr": 95,
  "card": [ 93, 94, 92, 97, 78, 84 ],   // 6 notes affichées, voir § 4
  "a": { /* attributs détaillés, voir § 4 */ },
  "tags": ["1v1", "playmaker"],
  "look": { "skin": 2, "hair": "short", "hairColor": "blond", "beard": "stubble", "headband": false }
}
```

## 4. Attributs (0-99)

Joueur de champ (`a`) :

| clé | sens | clé | sens |
|---|---|---|---|
| `vit` | vitesse de pointe | `vis` | vision du jeu |
| `acc` | accélération, appuis | `dri` | feintes, un contre un |
| `pui` | puissance de tir | `def` | défense, placement, neutralisation |
| `pre` | précision de tir | `con` | contre (bloc) |
| `loin` | tir de loin (9 m et plus) | `int` | interception |
| `six` | tir à 6 m, au contact | `fo` | force au duel |
| `aile` | tir à l'aile, angle fermé | `end` | endurance |
| `m7` | jet de 7 m | `det` | détente, suspension |
| `pas` | passe | | |

Notes affichées `card` (joueur de champ) : `VIT` vitesse, `TIR` tir, `PAS` passe, `TEC` technique, `DEF` défense, `PHY` physique.

Gardien (`a`) : `ref` réflexes, `pla` placement, `det` détente, `all` allonge, `duel` face-à-face à 6 m,
`aile` arrêts sur tirs d'aile, `loin` arrêts sur tirs de loin, `m7` arrêts sur 7 m, `rel` relance, `vit`, `acc`, `end`, `fo`.

Notes affichées `card` (gardien) : `RÉF` réflexes, `PLA` placement, `DÉT` détente, `DUE` duels, `7M` jets de 7 m, `REL` relance.

## 5. Échelle des notes générales (`ovr`)

| `ovr` | niveau |
|---|---|
| 93-96 | meilleur joueur du monde (2 à 4 joueurs au total) |
| 89-92 | top mondial à son poste |
| 85-88 | titulaire d'un grand d'Europe ou d'une grande nation |
| 80-84 | très bon joueur de Ligue des champions / cadre de Starligue ou Bundesliga |
| 75-79 | titulaire en Starligue / Bundesliga |
| 70-74 | rotation en Starligue / Bundesliga |
| 62-69 | jeune, bout de banc, petites nations |

Notes calculées par `tools/data/rate.py` : indice officiel et statistiques (rang au poste dans la ligue),
niveau de la ligue, sélection nationale, puis ajustements justifiés dans `data/overrides.json`.

## 6. Étiquettes de style (`tags`, facultatif, 4 max)

`shooter9m` `playmaker` `1v1` `spin` `lob` `fastbreak` `defSpec` `sevenSpec` `jumper` `powerful` `captain` `star`

## 7. Apparence (`look`)

Sert seulement à habiller un avatar générique. À remplir uniquement si l'apparence publique du joueur est connue
avec certitude ; **ne jamais déduire une apparence d'un nom ou d'une nationalité**. Sinon `look: null`
(le jeu applique une apparence neutre).

- `skin` : 1 (très clair) à 6 (très foncé)
- `hair` : `bald` `buzz` `short` `medium` `long` `bun` `curly` `afro` `dreads`
- `hairColor` : `black` `darkbrown` `brown` `lightbrown` `blond` `red` `grey`
- `beard` : `none` `stubble` `short` `full`
