"""Locomotion loops: python locomotion.py [names...]  -> tools/anim/clips/*.npz"""
import sys

import numpy as np

import gait
import layers as L
import rig
import stances
import steps

RELAX = ["relaxed", "relaxed"]


def all_cycles(take, mirror=None):
    """(Motion, marks) of every cycle of a take, also those that begin with the right foot (mirrored); mirror False / True keeps one kind"""
    m = gait.load(take)
    return cycles_of(m, mirror)


def cycles_of(m, mirror=None):
    out = []
    for flip in (False, True):
        if mirror is None or flip == mirror:
            k = m.mirrored() if flip else m
            out += [(k, marks) for marks in gait.cycles(k)]
    return out


def forward(takes, sym=1.0):
    return gait.mean_cycle([p for t in takes for p in all_cycles(t)], sym=sym)


# ---------------------------------------------------------------- clips


def walk_f():
    c, tr, T, con = forward(["16_47", "35_01"])
    c = L.gaze(c, pitch=2, keep=0.6)
    return gait.finish("walk_f", c, tr, T, con, grip=RELAX, source="CMU 16_47 35_01")


def jog_f():
    c, tr, T, con = forward(["16_35", "16_36"])
    c = L.gaze(c, pitch=3, keep=0.6)
    return gait.finish("jog_f", c, tr, T, con, grip=RELAX, source="CMU 16_35 16_36")


def run_f():
    c, tr, T, con = forward(["78_12"])
    c = L.gaze(c, pitch=4, keep=0.6)
    return gait.finish("run_f", c, tr * 0.96, T, con, grip=RELAX, source="CMU 78_12")


def sprint_f():
    """no capture above 5.6 m/s: the difference between the jog and the run of one actor is carried on from the fastest run"""
    a, *_ = forward(["16_35", "16_36"])
    b, *_ = forward(["16_45", "16_46"])
    c, *_ = forward(["78_12"])
    c = L.add_difference(c, a, b, 0.75)
    T, v = 0.5, 7.6
    u = np.arange(len(c)) / len(c)
    for s, strike in (("l", 0.0), ("r", 0.5)):  # higher knee in front, the heel stays under the thigh
        k = np.exp(-((np.mod(u - strike, 1.0) - 0.77) / 0.11) ** 2)
        c = gait.turn_local(c, f"thigh_{s}", x=-13 * k)
        c = gait.turn_local(c, f"calf_{s}", x=15 * k)
    c = L.gaze(c, pitch=4, keep=0.5)
    con = {"l": [[0, 0.225]], "r": [[0.5, 0.725]]}
    return gait.finish("sprint_f", c, np.array([0, v * T]), T, con, grip=RELAX, source="CMU 78_12 + 16_35/16_46 extrapolated")


def run_b():
    """back-pedal: a jog played backwards has the right order of the supports; trunk and arms are reworked"""
    ps = [p for t in ("16_35", "16_36") for p in cycles_of(gait.load(t).reversed())]
    c, tr, T, con = gait.mean_cycle(ps, direction=180)
    c = L.bow(c, x=6)
    c = L.gaze(c, pitch=2, keep=0.5)
    return gait.finish("run_b", c, tr * 0.93, T, con, grip=RELAX, source="CMU 16_35 16_36 reversed")


def side(name, parts, speed=None, sink=0.0, pitch=2, **kw):
    c, tr, T, con = gait.mean_cycle(parts, direction=90, sym=0)
    c = c.turned(-np.mean(c.chest_heading()))  # faces +Z, the travel stays to the left
    if speed:
        tr = tr * speed / (np.hypot(*tr) / T)
    c = L.gaze(c, pitch=pitch, keep=0.5)
    return gait.finish(name, c, tr, T, con, clean=dict(sink=sink), **kw)


def shuffle_l():
    ps = [p for p in all_cycles("78_29") if travel_side(p) > 2.7]
    return side("shuffle_l", ps, speed=2.8, grip=["open", "open"], source="CMU 78_29")


def strafe_l():
    """side steps of a man who does not defend (attackers, referees): the same feet as the slide, the hips higher, the back nearly straight, the arms lower"""
    ps = [p for p in all_cycles("78_30") if travel_side(p) > 2.9]
    c, tr, T, con = gait.mean_cycle(ps, direction=90, sym=0)
    c = c.turned(-np.mean(c.chest_heading()))
    c = L.lean_to(c, 14, 0.7)
    y = c.pelvis[:, 1]
    c = L.shift(c, np.stack([0 * y, 0.08 - 0.45 * (y - y.mean()), 0 * y], 1))  # upright, and less bounce than the defender
    c = L.balance(c, 0.085)
    easy, *_ = forward(["16_35", "16_36"])
    for s in "lr":  # arms half way to those of the easy run, without their swing
        for b in ("upperarm", "lowerarm", "hand"):
            i = rig.IDX[f"{b}_{s}"]
            c.q[:, i] = L.blend_quat(c.q[:, i], np.broadcast_to(steps.mean_pose(easy)[1][i], (len(c), 4)), 0.62)
    c = L.gaze(c, pitch=3, keep=0.5)
    return gait.finish("strafe_l", c, tr * 3.2 / (np.hypot(*tr) / T), T, con, grip=RELAX, source="CMU 78_30")


def travel_side(p):
    """speed to the left of a cycle, m/s"""
    m, k = p
    a, b = (int(round(x * m.fps)) for x in (k[0], k[2]))
    h = np.radians(m.chest_heading()[a:b].mean())
    d = m.pelvis[b] - m.pelvis[a]
    return (d[0] * np.cos(h) - d[2] * np.sin(h)) / (k[2] - k[0])


def walk_b():
    """a walk played backwards: the order of the supports is right, the arms swing less, the trunk is straight"""
    ps = [p for t in ("16_47", "35_01") for p in cycles_of(gait.load(t).reversed())]
    c, tr, T, con = gait.mean_cycle(ps, direction=180)
    for s in "lr":
        c = L.scale_joint(c, f"upperarm_{s}", 0.6)
    c = L.lean_to(c, 3, 0.8, planted=False)
    c = L.gaze(c, pitch=3, keep=0.5)
    return gait.finish("walk_b", c, tr * 0.86, T, con, grip=RELAX, source="CMU 16_47 35_01 reversed")


def def_f():
    """defender who steps up to the attacker: hips low, feet wide, arms out"""
    life, *_ = forward(["16_35", "16_36"])
    c, tr, T, con = steps.stepping(stances.idle_def().dense, life, 0.6, 2.1, 0, duty=0.55, width=0.36, ahead=(0.04, 0.04), lift=0.055, heel=34, yaw=9, height=0.86)
    c = L.gaze(c, pitch=3, keep=0.3)
    return gait.finish("def_f", c, tr, T, con, grip=["open", "open"], source="computed steps + CMU 140_07 16_35")


def def_b():
    """defender who drops back in front of the attacker, on the balls of his feet"""
    ps = [p for t in ("16_35", "16_36") for p in cycles_of(gait.load(t).reversed())]
    life, *_ = gait.mean_cycle(ps, direction=180)
    base = L.lean_to(stances.idle_def().dense, 20)
    c, tr, T, con = steps.stepping(base, life, 0.56, 2.0, 180, duty=0.55, width=0.38, ahead=(0.05, 0.05), lift=0.05, heel=24, yaw=9, height=0.87)
    c = L.gaze(c, pitch=3, keep=0.3)
    return gait.finish("def_b", c, tr, T, con, grip=["open", "open"], source="computed steps + CMU 140_07 16_35")


def gk_l():
    """goalkeeper: short quick side steps, the feet never cross, the arms stay ready"""
    life, _, _, k = gait.mean_cycle([p for p in all_cycles("78_29") if travel_side(p) > 2.7], direction=90, sym=0)
    life = life.turned(-np.mean(life.chest_heading()))
    c, tr, T, con = steps.stepping(stances.idle_gk().dense, life, 0.44, 1.45, 90, duty=0.57, land=(0.0, k["r"][0][0]), width=0.66, ahead=(0.05, 0.05), lift=0.04, heel=16, yaw=13,
                                   height=0.905,
                                   life=0.45, arms=0.5, bob=0.4, sway=0.35)
    c = L.gaze(c, pitch=2, keep=0.2)
    return gait.finish("gk_l", c, tr, T, con, grip=["open", "open"], source="computed steps + CMU 140_06 78_29")


ALL = [walk_f, walk_b, jog_f, run_f, sprint_f, run_b, shuffle_l, strafe_l, def_f, def_b, gk_l]


if __name__ == "__main__":
    want = sys.argv[1:]
    for f in ALL:
        if not want or f.__name__ in want:
            clip = f()
            clip.save()
            gait.report(clip)
