# Characters (`tools/characters` → `public/assets/characters` → `src/render/characters`)

Source: MakeHuman (CC0): base mesh, morph targets, skins, hair, clothes. Loader: `tools/characters/mh.py` (tested). Bodies are generic avatars: they follow the published
height, weight, hand and age of the player; the face is random but stable (seed = id of the player) unless `look` is given. **Never** deduce an appearance from a name or a nationality.

`CharacterFactory`, `Character`, `Rig`: `src/render/types.ts`. Skeleton and skin matrices: `src/shared/skeleton.ts` (58 skin bones).

- Look: athletic men between 20 and 40, real proportions, no « mannequin » effect: subtle skin shading (soft terminator, moist highlights with the effort), eyes with reflection, eyebrows, eyelashes,
  hair cards, stubble and beards, knee pads or sleeves or headband on some players.
- Clothes with volume: sleeveless-free handball shirt (short sleeves, slightly loose, folds in the normal map), loose shorts above the knee, high socks, indoor shoes.
  Goalkeeper: long sleeves and long trousers. Referees: black or yellow shirt, black shorts. Coach: tracksuit or shirt and trousers.
- Kits: `Kit` of `src/shared/types.ts` (shirt, shirt2, accent, shorts, socks, number, pattern). Big number on the back with the name above, smaller number on the chest, number on the shorts. Generic trims, no brand, no crest
  (small monogram with `abbr` allowed).
- Levels of detail: 0 close-up (up to 45 k triangles), 1 normal play (about 12 k), 2 far (about 4 k). At most 8 draw calls for level 0, 4 for level 1, 2 for level 2.
- Memory: at most 90 MB of textures for 34 athletes with quality « high », 35 MB with « low ». Files under 14 MB in total.
