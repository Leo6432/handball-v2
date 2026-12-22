# SEPT MÈTRES : architecture

Handball video game in the browser (desktop and mobile): real clubs, players and ratings, against the AI, several
players on the same device, or online. TypeScript + three.js (WebGL2) + Preact, built with Vite. The build is a folder of
static files that works from any path (relative URLs only).

All texts shown to the player are in **French** (with accents, « guillemets », non-breaking spaces before `: ; ! ?`).
Code, comments and technical docs are in English. The game is an unofficial fan project: no logo of a club, league,
federation or brand, no copyrighted sound.

## Modules and ownership

| folder | role | entry point (exact export) |
|---|---|---|
| `src/shared` | contracts: types, constants, actions, court geometry, frame helpers, skeleton. Everything depends on it: only add optional things, never rename or remove | `types.ts`, `contracts.ts` |
| `src/sim` | match engine: pure logic, no DOM, no three.js, deterministic, runs in Node. `docs/SIM.md` | `match.ts`: `class Match implements IMatch` (`new Match(config)`) |
| `src/sim/ai` | brains of the players and of the coaches | `brain.ts` |
| `src/render` | assembly of the 3D view, cameras, replays, ball, markers | `view.ts`: `createGameView(canvas: HTMLCanvasElement): GameView` |
| `src/render/arena` | hall, court, goals, nets, crowd, boards, scoreboard, light | `index.ts`: `createArena(renderer: THREE.WebGLRenderer): Arena` |
| `src/render/post` | post-processing | `index.ts`: `createPostFx(renderer: THREE.WebGLRenderer): PostFx` |
| `src/render/characters` | athletes: meshes, faces, hair, kits, portraits. `docs/CHARACTERS.md` | `factory.ts`: `createCharacterFactory(): CharacterFactory` |
| `src/render/anim` | clips, animator, inverse kinematics. `docs/ANIM.md` | `animator.ts`: `loadAnimations(): Promise<AnimatorFactory>` |
| `src/audio` | sounds, crowd, commentary | `engine.ts`: `createAudio(): AudioEngine` |
| `src/input` | keyboard, gamepads, touch | `manager.ts`: `createInput(): InputManager` |
| `src/net` | online play: transports, protocol, host and client sessions | `index.ts`: `createNet(db: Database): NetService` |
| `src/modes` | pure logic: line-ups, competitions, quick simulation, save games | `index.ts` |
| `src/ui` | design system, menus, screens, settings, player cards (Preact) | `app.tsx`: `mountApp(root: HTMLElement, services: AppServices): void` |
| `src/ui/hud` | everything above the picture during a match | `hud.tsx`: `createHud: CreateHud` |
| `src/game` | glue: main loop, local session, start of a match | `main.tsx`, `loop.ts`, `session.ts` |
| `tools/*` | offline scripts (data, characters, anim, arena, audio, sim) that write into `public/` | |
| `tests` | Vitest unit tests, `tests/<module>/*.test.ts`; fictional teams in `tests/fixtures/sample.ts` | |
| `public/data/db.json` | real clubs and players (`docs/DATA.md`), being produced by another team; use the fictional teams until it exists | |
| `public/assets` | generated binary assets, one folder per module: `characters`, `anim`, `arena`, `audio`, `ui` | |

Assets are loaded with URLs relative to the page: `new URL('assets/anim/clips.bin', document.baseURI)`.
Only write in the folders of your own module. When something is missing in another module, work around it with a small
local stub and mention it in your report. No new npm package (installed: three 0.187, postprocessing, n8ao, preact, @preact/signals,
peerjs, vitest, tsx, @fontsource fonts): if you really need one, write the small part you need.

## Data flow

```
db.json ─► modes / ui ─► MatchConfig ─► Session (local | host | client) ─► FrameState + MatchEvent[] ─► view, audio, HUD
                 inputs (keyboard, pad, touch, network) ─► PlayerInput[] ─► Session ─► Match.step
```

- `Match.step` runs at 60 Hz. The session keeps the last two frames and gives an interpolated `FrameState` (`lerpFrame`).
- View, audio and HUD only read `FrameState`, `MatchEvent[]`, `MatchStats`, `MatchConfig`. They never import `src/sim`.
- Replays store past frames. Online, the host runs the match and sends compact frames; clients only draw.

## World axes

Metres, seconds, radians, Y up. X = length (goals at x = ±20), Z = width (side lines at z = ±10, benches, table and TV
camera on the +Z side). `yaw` 0 faces +x, PI/2 faces +z; a model that faces +Z is turned by `modelRotation(yaw)`.
`src/shared/court.ts` holds the geometry of the 6 m and 9 m lines and the team axes (depth, width).

## Budgets

- Desktop with a normal graphics card: 60 images/s in 1080p with quality « high ». Phone: 30 to 60 with « low » / « medium ».
- Total download before the first match under 30 MB, no single file above 20 MB. WebP for images, MP3 for sounds,
  quantised binary (`ArrayBuffer`) for meshes and clips. No wasm decoder, no request to another host.
- `Match.step` under 0.4 ms on average in Node.
- The page may run inside a sandboxed frame with a strict CSP: scripts, workers, images, sounds and data only from the
  same folder (or `data:` / `blob:` for images and media); no `eval`, no `alert`/`confirm`/`prompt`, `localStorage` may throw
  (always `try`), audio and full screen only after a user gesture.

## Working on this machine (4 cores, no GPU, several people at the same time)

- Run every heavy command (Chromium, Blender, long simulations, `vite build`) through `tools/dev/slot <command>`: three slots
  for everybody, the command waits for its turn. Keep one command under about 90 seconds; split longer jobs.
- Chromium: `require('playwright')` works from any folder and `chromium.launch()` needs no option (never run
  `playwright install`). There is no GPU: WebGL runs on SwiftShader (slow: small viewports, few frames; useful flags
  `--use-angle=swiftshader --enable-unsafe-swiftshader --ignore-gpu-blocklist`). Judge the frame rate by counting draw calls, triangles and passes, not
  by the speed on this machine.
- Python with Blender (`bpy` 5.3), numpy, scipy, pillow: `/tmp/claude-0/s/692326871268/scratchpad/venv/bin/python`.
- Each module has its own dev page under `dev/<module>.html` + `dev/<module>.ts` (served by `npx vite --port <own port>`, not part
  of the build) to look at the module alone. Look at your work with screenshots, really open the images, and iterate until it
  looks right.
- Temporary files: `/tmp/claude-0/s/692326871268/scratchpad/<module>/`. Never leave a server or a browser running at the end.
- `npx tsc --noEmit` must stay clean for your files; add focused Vitest tests for logic.
- Never commit or push: the lead does it.
