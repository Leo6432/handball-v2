# Design system (`src/ui/theme.css`, `src/ui/kit.tsx`, `src/ui/focus.tsx`)

Everything comes from the floor of a handball court seen from above: petrol Taraflex, coral goal area, warm white painted lines, and one ball of resin
amber that shows what is active. Flat and matte: no gradient, no blur, no glow, no drop shadow. Live sheet of all components: `npx vite --port 5186`, then
`/dev/ui-kit.html`.

```tsx
import { Button, Panel, Tabs, TeamCrest, Table, FocusScope } from '../kit';   // styles come with it
<div class="sm on-floor"> ... </div>                                            // every root has the class "sm" and a ground
```

## Colour: a meaning for each material

| token | value | meaning | contrast |
|---|---|---|---|
| `--floor` (`-low` wells, `-up` hover, `-deep`) | `#0b4d5b` | ground | white 8.9, `--floor-soft` 6.4, `--floor-mute` 4.7 |
| `--area` | `#f4683d` | the goal: main action, best ratings, key zone | ink 6.2 (never white text on it) |
| `--line` | `#fff8ec` | painted line, text, selected choice, sheets and dialogs | ink 17.8, `--ink-soft` 8.0 |
| `--ink` | `#0a1315` | text on light and coral, bars above the 3D picture | white 17.8, resin 10.9 |
| `--resin` | `#ffb81f` | the ball: **only** what is active or focused, one per zone | floor 5.4, ink 10.9 |
| `--mint` / `--area-soft` | `#7fe0c4` / `#ff9f7e` | gain / problem, as text on the floor | 6.0 / 4.7 |
| `--series-a` / `--series-b` | `#f26a3f` / `#3cae93` | two teams or players in a chart (checked for colour blindness; darker on `on-line`) | 3.7 / 4.1 on `--floor-low` |

**Grounds.** `on-floor`, `on-deep`, `on-area`, `on-line`, `on-ink` set the background and the semantic tokens; components inside adapt by themselves. In your CSS
use only the semantic ones: `--bg --fg --fg-2 --fg-3 --well --raise --rule --go --go-fg --pick --pick-fg --good --warn --bad`. Text: `--fg`, `--fg-2`; `--fg-3` for short marks.
Colours of a team appear in crests, shirts and large flat zones, with the text colour given by `inkOn(hex)` (`lib/color.ts`).

## Type: Archivo, one family, three widths

| class | width, weight | size | use |
|---|---|---|---|
| `t-huge` `t-big` | 62 %, 800 | up to 12 / 6.5 rem | wordmark, score, rating of a page |
| `t-title` | 62 %, 800 | 2.25 to 3.75 rem | title of a screen |
| `t-head` `t-name` `t-num` | 62 %, 800 | 1.6 rem or free | headings, names, numerals (`t-tab` = aligned digits in columns) |
| `t-label` | 86 %, 600 | 0.94 rem | labels, buttons, tables |
| `t-lead` `t-fine` | 100 / 94 % | 1.19 / 0.81 rem | sentences; 13 px is the smallest text |

Sizes in `rem`: the root follows the screen (15 px on a phone, 16 at 1440 x 900, 20 at 1920 x 1080). Sentence case everywhere; capitals only for the wordmark and the codes
(PSG, ALD, VIT). Big contrast between sizes: a screen has one very large thing. Text is left aligned; numbers right aligned in tables.

## Space, shapes, lines

- Spacing `--g1` 4 px, `--g2` 8, `--g3` 12, `--g4` 16, `--g5` 24, `--g6` 32, `--g7` 48, `--g8` 72. Screen margins `--pad-l/r/t/b` contain the notch.
- Corners are cut like tape (`--r`, 2 px). A zone may have **one** big quarter circle, `k-arc-tl|tr|bl|br` (`--arc`), as the goal area does. The primary button is the goal area
  seen from the side: flat behind, round in front. Ratings and crests are goal areas too: flat on top, two quarter circles below.
- Lines: `--tape` (3 px) for what is painted, 1 px `--rule` for tables. Real geometry only: `arcPath(r)`, `freeThrowPath`, `HalfCourt`, `CourtBoard`, `DefenceDrawing`, `ArcProgress`.
- Touch targets `--tap` (44 px at least).

## Motion

`--t1` 120 ms (state), `--t2` 180 ms (pass of the ball), `--t3` 240 ms (zone that opens), `--ease` (arrives and stops, like a catch). Animate `transform` and `opacity` only. Motion answers an action;
the only free animation is the opening of the home screen. `data-motion="reduced"` on `<html>` (setting or device) shortens everything: test `stillness()` before any animation in JS.

## Navigation (`FocusScope`)

`startNavigation(input, sound)` once per root (calls are counted: the HUD may call it too). Every screen, panel or dialog that takes the commands is a `<FocusScope onBack onTab onPause initial>`; the last one
mounted wins, and gives the focus back when it closes. Arrows, ZQSD and sticks go to the closest control; Enter, Space, A / ✕ press it; Escape, Backspace, B / ○ call `onBack`; Page Up / Down and LB / RB change
the tab. Use real `<button>`, `<a>`, `<input>`; `data-autofocus` = first focus, `data-group` = zone that remembers its control, `data-key` = stable name, `data-sound="none"` = silent. A control that uses the arrows
itself calls `useNav(ref, cmd => true)`. The focus is a resin outline with an ink gap: never remove it.

## Components (all exported by `kit.tsx`)

`Button` (primary: one per screen; secondary, quiet, pick; sizes s m l; `icon`), `Tabs` (the ball marks the active one), `Segmented`, `Select` (arrows, or the list), `Slider`, `Toggle`, `TextField`, `Panel`, `Dialog`,
`Confirm`, `toast(text, kind)` + `<Toaster/>` (already in the menus), `Empty`, `Hints`, `KeyCap`, `Layer`, `Icon`, `Ball`, `Stars`, `RatingBadge`, `StatBar` (`versus` for two), `Radar`, `Table` (sort, marks, columns hidden on small
screens), `TeamCrest`, `Shirt` (kit, name, number, front / back, shorts), `Flag` (IOC code), `Portrait`, `PlayerCard` (s, m), `TeamCard`, `TeamRatings`. French names and formats: `lib/format.ts` (positions, attributes,
tactics, dates, `NB` = non-breaking space).

- CSS prefixes: `k-` kit, `m-` menus, `h-` HUD, `c-` competitions.
- HUD: `LineupEditor` of `src/ui/lineup.tsx` is the composition and tactics board (props: `setup`, `onSwap`, `onTactics`, `stamina`, `out`); put it in a `Dialog wide` or in your own scope.
- Competitions: the menus open `Competitions` of `src/ui/competitions/index.tsx` with `{ services, onBack }: { services: AppServices; onBack(): void }`; `services.play` already shows the loading screen.

## Texts

French, « vous », short: a button says what it does (« Jouer », « Copier le code »). A message says what happened and what to do. No exclamation mark in the menus.

## Do / don't

- Do: one very large element per screen; align on the arcs and on the left margin; leave empty floor; let the colours of the teams be the decoration.
- Don't: a card inside a card, a border around a zone that already has its own colour, amber for decoration, white text on coral, capitals for labels, icons without a text (except back, close, arrows).
