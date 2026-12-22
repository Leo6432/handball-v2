# Match engine (`src/sim`)

Pure TypeScript, deterministic (own `Rng`, no `Math.random`, no `Date`), 60 ticks per second, no DOM, no three.js.
Facade: `class Match implements IMatch` in `src/sim/match.ts`. Output: `FrameState`, `MatchEvent[]`, `MatchStats`, `MatchResult`.

The aim is a match that a handball player recognises: real distances, real speeds, real rules, real tactics, scores and
statistics close to a top division.

## Files

| file | content |
|---|---|
| `world.ts` | `World` (whole mutable state), `Athlete` (one of 14 slots), `BallBody`, `Intent`, `ActRequest`, constants of the engine (`TUNING`) |
| `skills.ts` | attributes 0-99 → physical and technical values, with fatigue and difficulty |
| `move.ts` | locomotion: acceleration, turning, stamina, body separation, court and goal-area limits |
| `ball.ts` | flight (gravity, drag, spin), bounces, posts and bar, net, goal and out detection, prediction of a trajectory |
| `actions.ts` | starts, advances and ends the actions of `src/shared/actions.ts`; passes, catches, shots, feints, jumps, blocks, tackles, steals, falls |
| `duel.ts` | contact between attacker and defender, fouls and their severity |
| `keeper.ts` | goalkeeper: placement, reading of the shot, saves, rebounds, restarts |
| `flow.ts` | phases, clock, referees, sanctions, restarts, passive play, time-outs, substitutions, half-time, extra time, shoot-out, training modes |
| `human.ts` | `PlayerInput` → `Intent`: which athlete is controlled, pass target, aiming, assistance |
| `stats.ts` | statistics, marks out of 10, most valuable player |
| `xg.ts` | goal probability of a shot from its situation |
| `ai/*` | team plans (attack plays, defence systems, transitions), individual decisions, goalkeeper brain, coach |
| `match.ts` | order of a tick, frame export, facade |

## Separation of brain and body

Brains (AI or human) never change positions or the ball: they fill `athlete.intent`. The body (`move`, `actions`) executes it within
physical limits. This is the whole interface:

```ts
interface Intent {
  mx: number; mz: number;          // wanted direction in the world, length 0..1 of the current top speed
  sprint: boolean;
  face: number | null;             // wanted yaw; null = the direction of the run (or the ball in defence)
  stance: Stance;
  act: ActRequest | null;          // started as soon as the body is free, then cleared
  look: { x: number; y: number; z: number } | null;
}
type ActRequest =
  | { k: 'pass'; to: number; act: Act; lead?: number; loft?: number; speed?: number }
  | { k: 'shot'; act: Act; z: number; y: number; power: number; spin?: number; lob?: boolean; hold?: boolean }
  | { k: 'release' }                       // throws now: end of a shot held in the air
  | { k: 'feint'; act: Act }
  | { k: 'jump' }                          // jumps with the ball, decides in the air
  | { k: 'block'; jump: boolean } | { k: 'tackle'; on: number } | { k: 'steal' }
  | { k: 'save'; z: number; y: number }    // manual goalkeeper
  | { k: 'emote'; act: Act; v?: number };
```

`actKey` may move while a human holds a shot in the air (hang time, 0.25 s at most); the ball must leave the hand before the landing.
The ball leaves from `HAND_AT_KEY` (`src/shared/handpoints.ts`), scaled by the height, mirrored for left handers.

## Order of magnitude (world class = attributes about 90)

- Sprint 8.3 m/s (slow pivot 6.6), usual run 5 m/s, defensive side steps 3 to 3.5 m/s, back-pedal 3.5 m/s; acceleration 5 to 8 m/s²,
  braking up to 10 m/s². Direction changes bend the run, nobody turns on the spot at full speed. Ball in hand: 6 % slower.
- Jump of the shot 0.45 to 0.85 m (feet), flight 0.6 to 0.8 s; a wing jumps from 6 m towards the goal and releases at 3 to 4 m.
- Passes 13 to 20 m/s, long passes 20 to 26 m/s. Shots 85 to 135 km/h for backs, 75 to 105 km/h for wings and pivots; lobs 9 to 12 m/s.
- Goalkeeper: moves on an arc 1 to 3 m in front of the goal, reaction 0.16 to 0.26 s after the release, anticipation from the body of the
  shooter (he may guess wrong), hand and foot speed 5 to 8 m/s, reach about 1.15 m to each side without a push, 1.6 m with.
- Bodies: circles of 0.30 m radius with mass; nobody walks through anybody.

## Rules to respect

Goal area forbidden to court players (floor contact), jump into it allowed when the ball leaves before the landing; 3 steps, 3 seconds,
double dribble; free throw outside 9 m with defenders at 3 m, played fast (1 to 2 s) when nothing special happened; 7 m throw for a clear chance
destroyed or a defender inside his area; throw-in, goalkeeper throw; throw-off from the 4 m circle after each goal, played fast when the team wants;
passive play: arm raised after about 25 to 30 s of real play without threat, then 4 passes at most; progressive sanctions: yellow (max 3 per team, 1 per player),
2 minutes, red after 3 × 2 minutes or a dangerous foul; suspended player off the court, team in numerical inferiority; free substitutions in the zone
(attack / defence specialists, tired players, goalkeeper replaced by a seventh court player); 3 team time-outs; half-time with change of ends; extra time and
shoot-out when a winner is needed. The match clock is scaled: 30 minutes last `halfSeconds`. Suspensions, fatigue, time on court follow the match clock.
Passive play and 3 seconds follow real time.

## Realism targets (60 minutes of match clock played in real time, two good teams)

27 to 33 goals per team, 45 to 52 shots, 56 to 66 % of goals, goalkeepers 26 to 34 % of saves, 8 to 13 turnovers, 3 to 6 seven-metre throws (75 % scored),
3 to 5 two-minute suspensions, 4 to 8 fast-break goals, 25 to 45 free throws, 45 to 58 possessions. Goals by zone: backs from 9 m 25 to 35 %, breakthroughs and 6 m 20 to 30 %,
wings 12 to 20 %, pivot 12 to 20 %, fast breaks 12 to 20 %, 7 m 8 to 14 %. A team rated 88 beats a team rated 76 in about 85 to 90 % of the matches, usually by 5 to 9 goals.
Best scorers 5 to 10 goals. A short match (2 × 5 minutes) is played a little faster and more directly.

## What must be visible (tactics)

- **Attack**: 3-3 positions (`ATTACK_SPOTS`), ball circulation with successive runs of the backs between two defenders, fixing two defenders then passing to the free
  neighbour, crossings CB-LB and CB-RB, screens of the pivot for a long shot, pivot turning after a bounce pass, wing entering as a second pivot, isolation, kempa,
  extra pass to the wing in the corner, 7 against 6; numerical superiority played wide and patient; last seconds of a period.
- **Transition**: first wave (wings, stealer), second wave (backs with the ball at speed), quick throw-off, long throw of the goalkeeper; the others sprint back to defend, stop the ball first.
- **Defence**: 6-0, 5-1, 3-2-1, 4-2, man to man: block that slides with the ball, the nearest defender steps out to 8 or 9 m on a back who threatens, the neighbours close the gap,
  marking and switching around the pivot, arms up on shots, blocks together with the goalkeeper (one side for the block, the other for the keeper), steals on the wing passes, fouls that stop the attack in time.
- **Goalkeeper**: closes the angle on wings, big star at 6 m, deep on lobs, starts the counter-attack.
- **Coach**: specialists, tired players, time-out after 3 or 4 goals conceded in a row or in the last minutes, change of system, empty goal when losing at the end.
