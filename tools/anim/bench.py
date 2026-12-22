"""Bench: python bench.py [names...]  -> tools/anim/clips/sit_*.npz

Origin of the clip = the floor under the hips; the seat is 45 cm high."""
import sys

import numpy as np

import feet
import layers as L
import oneshot as S
import rig
import stances
from poses import beats_clap, crossed_arms, rest_arms
from rig import IDX

from retarget import Motion

SEAT = 0.555  # height of the pelvis on a seat of 45 cm
SOLE = rig.REST[IDX["foot_l"]][1]  # height of the ankle of a flat foot


def seat_feet(x=0.18, z=0.40, yaw=12, ahead=0.05):
    """ankles and headings of the feet of a sitting man, {side: (point, rotation)}; the right foot is a little ahead"""
    return {s: (np.array([L.SG[s] * x, SOLE, z + (ahead if s == "r" else 0)]), feet.yaw_quat(L.SG[s] * yaw)) for s in "lr"}


def put_feet(m, where):
    """legs of the whole motion on fixed feet"""
    n = len(m)
    for s in "lr":  # knees in front: the solver keeps the side where they already are
        i = IDX[f"thigh_{s}"]
        m.q[:, i] = rig.qmul(rig.qinv(m.q[:, 0]), np.broadcast_to(rig.axis_angle([1.0, 0, 0], np.radians(-82)), (n, 4)))
    return feet.legs(m, {s: np.broadcast_to(where[s][0], (n, 3)) for s in "lr"}, {s: np.broadcast_to(where[s][1], (n, 4)) for s in "lr"}, {s: np.zeros(n) for s in "lr"})


def sit_base(take, t0, t1, lean, keep=0.6, hips=0.4, fade=0.8, sway=0.6, **where):
    """a sitting man in a loop: trunk of the capture brought to the inclination `lean`, hips on the seat, feet flat in front of him"""
    m = stances.loop_piece(take, t0, t1, fade, planted=False)
    m.pelvis = (m.pelvis - m.pelvis.mean(0)) * [sway, 0.3, sway] + [0, SEAT, -0.02]
    m = L.lean_to(m, lean, keep, hips)
    return put_feet(m, seat_feet(**where))


def seated(name, m, **meta):
    """closes the loop and samples it"""
    n = len(m)
    N = int(round(n / m.fps * rig.FPS))
    T = N / rig.FPS
    c = Motion(np.concatenate([m.pelvis, m.pelvis[:1]]), np.concatenate([m.q, m.q[:1]]), n / T, name)
    return S.finish(name, c, 0, T, loop=True, contacts={s: [[0.0, T]] for s in "lr"}, **meta)


# elbows on the thighs, hands hanging together between the knees
ELBOWS = {"l": dict(wrist=(0.050, 0.60, 0.565), pole=(0.50, -0.6, -1), fingers=(-0.50, -0.55, 0.75), palm=(-0.8, 0.2, -0.5)),
          "r": dict(wrist=(0.055, 0.635, 0.580), pole=(0.50, -0.6, -1), fingers=(-0.55, -0.55, 0.70), palm=(-0.75, -0.2, -0.55))}


def sit_1():
    """elbows on the thighs, hands together, he watches the match"""
    m = sit_base("13_05", 18.6, 22.8, lean=37, keep=0.5, hips=0.45, x=0.19, yaw=14)
    n = len(m)
    m = L.gaze(m, L.drift(n, 5, 4)[:, 0] + 3, L.drift(n, 6, 24)[:, 0], keep=0.25)
    m = rest_arms(m, ELBOWS, seed=3)
    m = L.breathe(m, n / m.fps, 0.8)
    return seated("sit_1", m, grip=["relaxed", "relaxed"], source="CMU 13_05 + key poses")


def sit_2():
    """leans back, arms crossed"""
    m = sit_base("14_27", 4.4, 8.4, lean=-9, keep=0.7, hips=0.9, x=0.15, z=0.47, yaw=8)
    n = len(m)
    m = L.gaze(m, L.drift(n, 7, 4)[:, 0] + 1, L.drift(n, 8, 30)[:, 0], keep=0.3)
    m = crossed_arms(m)
    m = L.breathe(m, n / m.fps, 1.0)
    return seated("sit_2", m, grip=["relaxed", "relaxed"], source="CMU 14_27 + key poses")


def sit_clap():
    """sitting applause"""
    m = sit_base("14_27", 4.4, 7.4, lean=11, keep=0.7, x=0.18, z=0.42)
    n = len(m)
    m = L.gaze(m, L.drift(n, 9, 4)[:, 0], L.drift(n, 10, 22)[:, 0], keep=0.3)
    m = beats_clap(m, 0.30, 1.33, 0.40, 5)
    return seated("sit_clap", m, grip=["flat", "flat"], source="CMU 14_27 + key poses")


def sit_up():
    """jumps up from the bench with joy, arms to the sky, sits down again: starts and ends in the first pose of sit_1"""
    T = 2.7
    t = np.arange(int(round(T * 120)) + 1) / 120
    rest = sit_1().dense
    p0, q0 = rest.pelvis[0], rest.q[0]
    # rotations of a man who gets up and sits down (75_18), stretched on our instants; the place of the hips is written by hand
    a = S.piece("75_18", 2.95, 4.35, timing=[(2.95, 0.0), (3.35, 0.24), (3.75, 0.46), (4.05, 0.66), (4.35, T)], face="mean")
    b = S.piece("75_18", 0.12, 1.55, timing=[(0.12, 0.0), (0.45, 1.62), (0.95, 2.0), (1.35, 2.35), (1.55, T)], face="mean")
    w = L.smoothstep(1.15, 1.7, t)
    m = Motion(np.repeat(p0[None], len(t), 0), L.blend_quat(a.sample(t)[1], b.sample(t)[1], np.repeat(w[:, None], rig.NB, 1)), 120, "sit_up")
    g = 9.81
    up, down = 0.68, 0.98  # flight of the little jump
    fly = np.where((t > up) & (t < down), g / 2 * (t - up) * (down - t), 0.0)
    m.pelvis[:, 1] = L.curve({0: SEAT, .16: .55, .30: .64, .46: .84, .60: .985, up: 1.03, down: 1.0, 1.10: .90, 1.24: .945, 1.40: .985, 1.62: .98, 1.80: .90, 2.0: .74, 2.20: .59, 2.32: .552,
                              T: SEAT}, t, sharp=True) + fly
    m.pelvis[:, 2] = L.curve({0: p0[2], .16: .03, .30: .13, .46: .25, .60: .32, up: .33, down: .36, 1.3: .36, 1.62: .345, 1.80: .27, 2.0: .13, 2.20: .01, 2.35: p0[2], T: p0[2]}, t,
                             sharp=True)
    lean = L.curve({0: 37, .18: 49, .32: 45, .46: 26, .62: 3, .80: -7, 1.0: 2, 1.12: 12, 1.35: -6, 1.62: 3, 1.80: 30, 2.0: 44, 2.2: 38, 2.35: 28, T: 37}, t, sharp=True)
    m = L.lean_to(m, 0 * t + lean, 0.0, 0.5)
    # first pose of sit_1 at both ends
    k = np.maximum(1 - L.smoothstep(0.0, 0.26, t), L.smoothstep(2.28, T - 0.04, t))
    m.q = L.blend_quat(m.q, np.repeat(q0[None], len(t), 0), np.repeat(k[:, None], rig.NB, 1))
    # feet: on their marks, off the floor during the jump, toes down
    where = seat_feet(x=0.19, yaw=14)
    lift = L.smoothstep(up - .07, up + .02, t) * (1 - L.smoothstep(down - .02, down + .06, t))
    toe = 24 * lift + 14 * L.smoothstep(.34, .50, t) * (1 - L.smoothstep(up, up + .05, t))
    ank, sole = {}, {}
    for s in "lr":
        h = np.radians(toe)
        ank[s] = where[s][0] + np.stack([0 * t, 0.137 * np.sin(h) + fly, 0.137 * (1 - np.cos(h)) - 0.02 * lift], 1)
        sole[s] = rig.qmul(np.broadcast_to(where[s][1], (len(t), 4)), rig.axis_angle([1.0, 0, 0], h))
    m = feet.legs(m, ank, sole, {s: toe * (1 - lift) for s in "lr"})
    m = L.gaze(m, L.track({0: 3, .5: -4, .9: -14, 1.5: -8, 2.0: 6, T: 3}, t), L.track({0: 0, .9: 0, 1.25: 22, 1.7: 14, 2.3: 0, T: 0}, t, 3), keep=0.2)
    back = dict(wrist=(0.36, 1.18, -0.13), pole=(0.5, -0.2, -1), fingers=(0.1, -0.5, 0.8), palm=(-1, 0, 0))
    sky = dict(wrist=(0.36, 2.06, 0.08), pole=(1, -0.3, -0.3), fingers=(0.12, 1, 0.1), palm=(-0.5, 0, 0.9), limit=90)
    shake = dict(wrist=(0.40, 1.93, 0.18), pole=(1, -0.5, -0.3), fingers=(0.1, 1, 0.25), palm=(-0.6, 0, 0.8), limit=90)
    knees = dict(wrist=(0.27, 1.13, 0.36), pole=(0.6, -0.4, -1), fingers=(-0.1, -0.5, 0.9), palm=(-0.3, -0.9, -0.2))
    for i, s in enumerate("rl"):
        d = 0.02 * i
        m = L.arm_keys(m, s, [(0, None), (.20, back), (.42, dict(wrist=(0.36, 1.35, 0.40), pole=(1, -0.6, -0.4), fingers=(0, 0.6, 0.8), palm=(-1, 0, 0))), (.72 + d, sky), (.98 + d, sky),
                              (1.14 + d, shake), (1.28 + d, sky), (1.44 + d, shake),
                              (1.58 + d, dict(shake, wrist=(0.42, 1.80, 0.28))), (2.0, knees), (T, None)], seed=91 + i, soft=1.5, fade=.1)
    m.known = {s: [[0.0, up], [down, T]] for s in "lr"}
    return S.finish("sit_up", m, .72, T, up=up, down=down, grip=[[0, "relaxed", "relaxed"], [.4, "fist", "fist"], [1.8, "relaxed", "relaxed"]], source="CMU 75_18 + key poses")


ALL = [sit_1, sit_2, sit_clap, sit_up]


if __name__ == "__main__":
    S.run(ALL, sys.argv[1:])
