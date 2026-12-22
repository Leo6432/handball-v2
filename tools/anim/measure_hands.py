"""Writes src/shared/handpoints.ts from the clips: where the ball is, in the frame of the player, when the simulation needs it.

The simulation releases the ball exactly where the picture shows it: run this after any change of a throwing clip.
`python tools/anim/measure_hands.py` prints the table and rewrites the numbers of the file; `--check` only compares (exit code 1 when a point moved by more than 2 cm).
"""
import os
import re
import sys

import numpy as np

import author as au
import rig
from rig import IDX, qrot

FILE = os.environ.get("HANDPOINTS", os.path.join(rig.HERE, "../../src/shared/handpoints.ts"))
# action of the simulation -> clip; the second variant of a shot has its own point when it lets the ball go somewhere else
CLIPS = {"PassStand": "pass_stand", "PassRun": "pass_run", "PassJump": "pass_jump", "PassBounce": "pass_bounce", "PassWrist": "pass_wrist", "PassBehind": "pass_behind", "PassLong": "pass_long",
         "ShotStand": "shot_stand", "ShotJump": "shot_jump", "ShotWing": "shot_wing", "ShotHip": "shot_hip", "ShotDive": "shot_dive", "Shot7m": "shot_7m", "ShotKempa": "shot_kempa"}
SECOND = {"ShotJump": "shot_jump_2", "ShotWing": "shot_wing_2"}


def ball(name, t=None, part=None):
    """[forward, up, right] of the ball held in the right hand at t seconds (default: the key instant; part: share of the key time)"""
    c = rig.Clip.load(name)
    t = c.meta["key"] * (part or 1) if t is None else t
    W, P = rig.fk(*c.at(t))
    h = IDX["hand_r"]
    x, y, z = P[h] + qrot(W[h], au.HOLD["r"])
    return np.array([z, y, -x])


def measure():
    first = {k: ball(n) for k, n in CLIPS.items()}
    second = {k: ball(n) for k, n in SECOND.items()}
    loop = rig.Clip.load("carry")
    points = {
        "HAND_CARRY": np.mean([ball("carry", t) for t in np.linspace(0, loop.duration, 12, endpoint=False)], 0),
        # the arm waits behind the head during the first part of the shots
        "HAND_COCKED": np.mean([ball(n, part=0.6) for n in ("shot_stand", "shot_jump", "shot_jump_2", "shot_wing", "shot_7m")], 0),
        "HAND_DRIBBLE": ball("dribble", 0.0),
    }
    return first, second, points


def text(p):
    return "[" + ", ".join(f"{round(float(v), 2):g}" for v in p) + "]"


def main():
    first, second, points = measure()
    src = open(FILE, encoding="utf8").read()
    new, moved = src, 0.0

    # the pattern stops at the bracket of one point: the names, the order and the comments of the file stay as they are
    def put(pattern, p):
        nonlocal new, moved
        m = re.search(pattern + r"(\[[^\]]*\])", new)
        if not m:
            raise SystemExit("not found in handpoints.ts: " + pattern)
        moved = max(moved, float(np.abs(np.array(eval(m.group(2))) - p).max()))
        new = new[:m.start(2)] + text(p) + new[m.end(2):]
    for k, p in first.items():
        put(r"(HAND_AT_KEY\b[\s\S]*?\[Act\." + k + r"\]: )", p)
        print(f"{k:10s} {text(p):22s} {CLIPS[k]}")
    for k, p in second.items():
        put(r"(HAND_AT_KEY_2\b[\s\S]*?\[Act\." + k + r"\]: )", p)
        print(f"{k:10s} {text(p):22s} {SECOND[k]}")
    for k, p in points.items():
        put(r"(" + k + r"[^=]*= )", p)
        print(f"{k:12s} {text(p)}")
    print(f"largest move {moved * 100:.0f} cm")
    if "--check" in sys.argv:
        raise SystemExit(1 if moved > 0.02 else 0)
    with open(FILE, "w", encoding="utf8") as fh:
        fh.write(new)


if __name__ == "__main__":
    main()
