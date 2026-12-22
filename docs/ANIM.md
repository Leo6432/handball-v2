# Animation (`tools/anim` → `public/assets/anim` → `src/render/anim`)

## Skeleton and bind pose

`src/shared/skeleton.json` (52 bones: 22 body + 30 fingers; game-engine names), helpers in `src/shared/skeleton.ts`. Read its header:
bind pose with identity world rotations, facing +Z, left side on +X, 1.90 m.

## Clips

Files: `public/assets/anim/clips.json` (index) and `clips.bin` (data). 30 images per second.

```jsonc
{
  "fps": 30,
  "bones": ["pelvis", "spine_01", ...],          // the 22 body bones, order of skeleton.json
  "grips": { "relaxed": [30 quaternions], "ball": [...], "open": [...], ... },   // finger poses, local rotations
  "clips": {
    "shot_jump": {
      "offset": 123456, "frames": 40, "loop": false,
      "key": 0.54, "up": 0.2, "down": 0.9, "end": 1.2,     // markers in seconds, inside the clip
      "speed": 0, "dir": 0,                                  // locomotion only: metres per second, degrees (0 forward, 90 to the left)
      "contacts": { "l": [[0, 0.28]], "r": [[0, 0.18]] },     // intervals (s) with the foot on the floor
      "grip": ["ball", "relaxed"],                            // right hand, left hand (or a list of [time, right, left])
      "upper": false, "source": "CMU 118_10 + authored"
    }
  }
}
```

`clips.bin`, per clip: for each frame, pelvis position (3 × int16, 1/8192 m... = metres × 8192, clamped) then 22 local quaternions
(4 × int16, × 32767, hemisphere continuous from one frame to the next).

Conventions:

- Frame of the clip = frame of the player in the simulation: origin on the floor under the player (`x, y, z` of `PlayerFrame`), +Z = direction of `yaw`,
  +X = his left. Clips are for the **right hand / to the right**; the animator mirrors them for left handers and for the « left » variants without own clip.
- Locomotion is in place (the travel is removed, the average `speed` is written in the index). Every locomotion loop starts when the **left foot touches the floor**, so that
  loops blend by phase.
- In a jump, the vertical flight belongs to the simulation (`PlayerFrame.y`): the clip only keeps the motion of the pelvis relative to the feet line. Falls and dives: the
  clip lowers the pelvis to the floor (pelvis height about 0.15 to 0.25 m), the simulation gives `y` = 0 there.
- Whole-body turns inside an action (spin shot, spin feint, celebrations) belong to the clip; `yaw` stays the direction of the run or of the throw.
- Real contact with the floor: feet flat, no sliding, no penetration, natural weight transfer.

### Names

Locomotion loops: `idle` `idle_2` `idle_tired` `idle_att` (ready to receive) `idle_def` (knees bent, arms out) `idle_def_high` (arms up) `idle_gk` `walk_f` `walk_b`
`jog_f` (≈3 m/s) `run_f` (≈5) `sprint_f` (≈7.5) `run_b` (back-pedal ≈3) `strafe_l` (sideways upright ≈3.5) `shuffle_l` (defence, low, ≈2.5) `def_f` `def_b` (low stance forward / backward ≈2) `gk_l`
(short steps of the goalkeeper ≈1.5). Transitions: `stop_run` (braking from a run), `turn_l` `turn_r` (quarter turn on the spot).

Actions, one clip per variant, named after `Act`: `catch_chest` `catch_high` `catch_low` `pass_stand` `pass_run` `pass_jump` `pass_bounce` `pass_wrist` `pass_behind` `pass_long` `pickup`
`shot_stand` `shot_jump` `shot_jump_2` `shot_wing` `shot_wing_2` `shot_hip` `shot_dive` `shot_7m` `shot_kempa` `feint_l` `feint_r` `feint_shot` `spin_l` `spin_r` `block` `tackle` `steal` `held` `stumble`
`fall_f` `fall_b` `getup_f` `getup_b` `save_body` `save_high` `save_mid` `save_low` `save_low_centre` `save_lob` `save_star` (saves to the RIGHT, mirrored for the left)
`celebrate_1..8` `dejected_1..3` `protest_1..2` `clap` `ref_whistle` `ref_goal` `ref_direction` `ref_seven` `ref_two` `ref_yellow` `ref_red` `ref_passive` `ref_timeout`.

Extras: `sit_1` `sit_2` `sit_clap` `sit_up` (bench), `coach_idle` `coach_arms` `coach_shout`, `carry` (upper body, ball in one hand while running), `carry_two` (both hands), `dribble` (upper body, one bounce per loop),
`cocked` (upper body, arm ready to throw), `gk_throw` (long throw of the goalkeeper), `highfive`, `line_up` (hands behind the back, before the match).

Nominal key times and durations: `src/shared/actions.ts`. `tools/anim/measure_hands.py` measures the ball position at the key of each throwing clip and rewrites
`HAND_AT_KEY` in `src/shared/handpoints.ts`.

Sources: CMU motion capture (free use, `/home/user/una-dinosauria/cmu-mocap`) retargeted on our skeleton, and handball gestures authored with key poses, splines and inverse kinematics.

## Animator (`src/render/anim`)

Turns a `PlayerFrame` into 58 skin matrices. `AnimatorFactory`, `Animator`, `Rig`: `src/render/types.ts`.

- Locomotion: blend by velocity in the frame of the body (forward, backward, sideways), phase driven by the real distance travelled so that feet do not slide; stance (attack, defence, keeper);
  lean from the acceleration, twist of the pelvis against the chest when running sideways.
- Actions: time warp. The clip advances so that its marker `key` falls exactly on `actKey` and its end on `actDur`; `actKey` may change while the action plays: only the speed of the clip changes, never a jump.
  Smooth blend in (60 to 120 ms) and out (150 to 250 ms). `upper` actions keep the legs of the locomotion. `hold` actions stay on the last pose.
- Inverse kinematics: feet locked on the floor during contacts, hands on the ball (carry, dribble, catch at the real point of the ball), goalkeeper hands and feet on the point `tx, ty, tz` at `actKey`,
  hands of a defender on his opponent (`contact`, `tx..tz`), throwing arm aimed at the target.
- Head and chest look at `lx, ly, lz` within human limits. Breathing according to `stamina`. Small random variations between players.
- No allocation per frame; 16 athletes under 2.5 ms on an ordinary laptop.
