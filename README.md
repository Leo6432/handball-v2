# Sept Mètres

Jeu de handball en 3D dans le navigateur, saison 2026-27 : 84 équipes, 1306 joueurs réels, contre l'ordinateur ou à plusieurs.

> Jeu de fan non officiel, sans lien avec les clubs, les ligues ou les joueurs. Aucun logo officiel n'est utilisé.

## Jouer

| Mode | Contenu |
| --- | --- |
| Match rapide | Contre l'ordinateur, plusieurs niveaux, durée au choix |
| À plusieurs | Sur le même écran : claviers et manettes |
| En ligne | De 2 à 4 joueurs avec un code de 5 signes |
| Compétitions | StarLigue, Bundesliga, Ligue des champions, Mondial |
| Séance de 7 m, Entraînement | Au tir ou dans le but |

### Commandes (clavier AZERTY)

| Touche | En attaque | En défense |
| --- | --- | --- |
| Z Q S D | Courir | Courir |
| Maj | Sprint | Sprint |
| J | Passe | Changer de joueur |
| K | Tir, maintenir pour armer | Neutraliser (maintenir près du porteur) |
| L | Feinte | Contrer le tir |
| I | Action spéciale | Intercepter |
| Échap | Pause | Pause |

Le jeu accepte aussi les manettes et les écrans tactiles. Les touches utiles s'affichent pendant le match.

## Notes des joueurs

Il n'existe pas de notes officielles pour le handball. Elles sont calculées sur 99 à partir de statistiques publiques (buts, arrêts, niveau du championnat, sélections, récompenses).
La méthode et les sources sont dans [docs/DATA.md](docs/DATA.md).
Quand l'apparence d'un joueur n'est pas renseignée, son avatar est générique : il ne cherche pas à lui ressembler.

## Développement

```bash
npm install
```

```bash
npm run dev
```

| Commande | Rôle |
| --- | --- |
| `npm test` | Tests du moteur, des modes et du réseau |
| `npm run typecheck` | Vérification des types |
| `npm run build` | Version à mettre en ligne, dans `dist/` |
| `python3 tools/data/build_db.py` | Recalcule `public/data/db.json` depuis `data/raw/` |

Les essais dans un vrai navigateur sont dans `tests/e2e/` (jeu construit, servi sur le port 5190).

### Mettre en ligne avec GitHub Pages

1. Dans le dépôt : *Settings > Pages > Source : GitHub Actions*.
2. Dans *Actions*, lancer « Publier le jeu » (le fichier du flux doit être sur la branche principale).

Le jeu en ligne passe alors directement d'un navigateur à l'autre (WebRTC).

## Organisation

| Dossier | Rôle |
| --- | --- |
| `src/sim` | Moteur du match : physique, règles, ordinateur |
| `src/render` | Salle, public, athlètes, animations, caméras |
| `src/ui`, `src/input` | Menus, affichage du match, commandes |
| `src/net` | Jeu en ligne |
| `src/audio` | Ambiance et commentaires |
| `src/modes` | Compétitions et sauvegardes |

Les détails sont dans [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).
