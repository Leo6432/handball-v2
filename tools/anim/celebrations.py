"""Celebrations of a goal: python celebrations.py [names...]  -> tools/anim/clips/celebrate_*.npz

1, 2, 4, 7, 8 are gestures of the upper body above an easy run; 3 (jump), 5 (on the spot) and 6 (slide on the knees) use the whole body."""
import sys

import numpy as np

import ground
import layers as L
import oneshot as S
import rig
from poses import FIST_DOWN, FIST_UP, PASS, clap_pose, crouch, running, upper
from rig import IDX

from retarget import Motion


def celebrate_1():
    """raised fist, pulled down hard and raised again, three times"""
    m, t = running()
    m = L.bow(m, L.track({0: 0, .4: -8, .78: 4, 1.1: -8, 1.48: 4, 1.8: -9, 2.6: -7, 3.2: 0}, t), L.track({0: 0, .4: 9, .78: -5, 1.1: 9, 1.48: -5, 1.8: 10, 2.6: 8, 3.2: 0}, t),
              L.track({0: 0, .4: 5, 2.6: 5, 3.2: 0}, t))
    easy = dict(FIST_DOWN, wrist=(0.35, 1.40, 0.27), fingers=(-0.05, 0.6, 0.9))
    m = L.arm_path(m, "r", [(0, None), (.17, FIST_DOWN), (.28, PASS), (.4, FIST_UP), (.52, FIST_UP), (.66, PASS), (.80, FIST_DOWN), (.88, FIST_DOWN), (1.0, PASS), (1.12, FIST_UP), (1.24, FIST_UP), (1.38, PASS),
                            (1.52, FIST_DOWN), (1.6, FIST_DOWN), (1.72, PASS), (1.84, FIST_UP), (2.5, dict(FIST_UP, wrist=(0.27, 2.10, 0.2))), (2.72, PASS), (2.92, easy), (3.2, None)], seed=11, soft=1.7)
    m = L.gaze(m, L.track({0: 3, .4: -10, 2.4: -8, 3.2: 3}, t), L.track({0: 0, .5: -18, 1.4: -24, 2.1: 20, 2.8: 10, 3.2: 0}, t, 2.2), keep=0.4)
    return upper("celebrate_1", m, .4, grip=["fist", "fist"], source="CMU 16_35 + key poses")


def celebrate_2():
    """both arms wide open to the sky, hands open, shaken towards the stands"""
    m, t = running()
    v = dict(wrist=(0.47, 2.01, 0.10), pole=(0.6, -0.8, -0.5), fingers=(0.35, 1, 0.1), palm=(-0.35, 0.05, 1), limit=90)
    v2 = dict(v, wrist=(0.55, 1.90, 0.18), fingers=(0.45, 0.9, 0.3))
    wide = dict(wrist=(0.72, 1.62, 0.13), pole=(0.2, -1, -0.5), fingers=(0.9, 0.45, 0.2), palm=(-0.1, 0.6, 0.8), limit=90)
    for k, s in enumerate("rl"):
        d = 0.03 * k
        m = L.arm_keys(m, s, [(0, None), (.4 + d, v), (.78 + d, v2), (1.05 + d, v), (1.42 + d, v2), (1.7 + d, v), (2.05, v2), (2.5, wide), (3.2, None)], seed=14 + k, soft=1.15, life=1.8)
    m = L.bow(m, L.track({0: 0, .4: -12, .8: -7, 1.05: -12, 1.42: -7, 1.7: -12, 2.5: -7, 3.2: 0}, t), L.track({0: 0, .9: 8, 1.8: -9, 3.2: 0}, t, 2))
    m = L.gaze(m, L.track({0: 3, .4: -15, 2.2: -12, 3.2: 3}, t), L.track({0: 0, .9: 20, 1.9: -22, 3.2: 0}, t, 2), keep=0.4)
    return upper("celebrate_2", m, .4, grip=["open", "open"], source="CMU 16_35 + key poses")


def celebrate_3():
    """run, jump, fist in the air, lands and shakes both fists. The flight is in the clip"""
    m = S.piece("75_03", 1.16, 3.40, timing=[(1.16, 0), (1.58, .42), (2.1, .94), (2.36, 1.22), (3.40, 3.2)], face="path")
    m = S.planted(m)
    t = L.times(m)
    T = m.duration
    air = dict(wrist=(0.23, 2.12, 0.07), pole=(1, 0, -0.3), fingers=(0, 1, 0.1), palm=(-0.75, 0, 0.65))
    load = dict(wrist=(0.30, 1.22, -0.10), pole=(0.6, -0.4, -1), fingers=(0, -0.3, 1), palm=(-1, 0, 0))
    low = dict(wrist=(0.27, 1.19, 0.24), pole=(0.75, -0.3, -1), fingers=(-0.2, 0.25, 1), palm=(-0.7, 0.7, 0), limit=90)
    high = dict(wrist=(0.29, 1.46, 0.36), pole=(0.9, -1, -0.3), fingers=(-0.1, 0.9, 0.5), palm=(-0.8, 0.4, -0.5), limit=90)
    crowd = dict(FIST_UP, wrist=(0.30, 2.06, 0.18))
    m = L.arm_keys(m, "r", [(0, None), (.16, load), (.42, air), (.66, dict(air, wrist=(0.27, 2.04, 0.16))), (.98, low), (1.24, high), (1.44, low), (1.70, high), (1.90, low), (2.3, crowd),
                            (2.75, crowd), (T, None)], seed=5, soft=1.2)
    m = L.arm_keys(m, "l", [(0, None), (.42, dict(wrist=(0.36, 1.25, 0.10), pole=(0.5, -0.6, -1), fingers=(0, 0.3, 1), palm=(-1, 0, 0))), (.98, low), (1.24, high), (1.44, low), (1.70, high),
                            (1.90, low), (2.6, None), (T, None)], seed=6, soft=1.2)
    m = L.bow(m, L.track({0: 0, .42: -8, .8: 4, 1.0: 13, 1.24: 3, 1.44: 14, 1.70: 3, 1.90: 13, 2.3: -7, 2.75: -6, T: 0}, t), L.track({0: 0, .42: 12, .9: 0, T: 0}, t))
    m = L.gaze(m, L.track({0: 0, .42: -16, .8: 5, 1.0: -2, 1.9: -2, 2.3: -12, T: 0}, t), L.track({0: 0, 1.9: 0, 2.35: -22, T: 0}, t), keep=0.4)
    d = L.track({0: 0, .85: 0, 1.0: -.07, 1.24: -.02, 1.44: -.08, 1.70: -.02, 1.90: -.07, 2.3: 0, T: 0}, t)
    m = L.shift(m, np.stack([0 * d, d * L.smoothstep(.85, 1.0, t), 0 * d], 1))
    return S.finish("celebrate_3", m, .42, T, travel=S.path(m), up=0.24, down=0.80, grip=["fist", "fist"], source="CMU 75_03 + key poses")


def celebrate_4():
    """points at the one who gave the ball, then claps for him"""
    m, t = running()
    p = dict(wrist=(0.18, 1.60, 0.555), pole=(1, -0.5, 0), fingers=(0.12, 0.03, 1), palm=(-0.8, -0.55, 0), limit=90)
    back = dict(p, wrist=(0.24, 1.60, 0.43), fingers=(0.12, 0.12, 1))
    c0, c1 = clap_pose(0.0), clap_pose(0.15)
    m = L.arm_keys(m, "r", [(0, None), (.4, p), (.66, back), (.86, p), (1.5, dict(p, wrist=(0.22, 1.62, 0.54))), (1.92, c1["r"]), (2.06, c0["r"]), (2.22, c1["r"]), (2.36, c0["r"]),
                            (2.52, c1["r"]), (2.66, c0["r"]), (3.2, None)], seed=8, soft=1.5)
    m = L.arm_keys(m, "l", [(1.45, None), (1.92, c1["l"]), (2.06, c0["l"]), (2.22, c1["l"]), (2.36, c0["l"]), (2.52, c1["l"]), (2.66, c0["l"]), (3.2, None)], seed=9, soft=1.5)
    m = L.bow(m, L.track({0: 0, .4: 4, 1.5: 3, 3.2: 0}, t), L.track({0: 0, .4: 9, 1.5: 8, 2.0: 0, 3.2: 0}, t))
    m = L.gaze(m, L.track({0: 3, .4: 0, 3.2: 3}, t), L.track({0: 0, .35: -10, 2.6: -8, 3.2: 0}, t), keep=0.35)
    return upper("celebrate_4", m, .4, grip=[[0, "point", "relaxed"], [1.75, "flat", "flat"]], source="CMU 16_35 + key poses")


def celebrate_5():
    """planted on both legs, two pulls of the fists at the waist, then he shouts with the whole body, chest open, arms low"""
    T = 3.2
    m = crouch("140_07", 2.2, T)
    m = L.lean_to(m, 9, keep=0.4)
    m = S.centred(L.balance(m, 0.05))
    t = L.times(m)
    hit = dict(wrist=(0.335, 1.215, 0.225), pole=(0.75, -0.25, -1), fingers=(-0.12, 0.18, 1), palm=(-0.45, 0.88, 0.0), limit=90)
    up = dict(wrist=(0.30, 1.44, 0.36), pole=(0.9, -0.8, -0.5), fingers=(-0.1, 0.85, 0.6), palm=(-0.75, 0.4, -0.45), limit=90)
    half = dict(wrist=(0.32, 1.34, 0.32), pole=(0.85, -0.6, -0.7), fingers=(-0.1, 0.55, 0.85), palm=(-0.6, 0.7, -0.3), limit=90)
    roar = dict(wrist=(0.47, 1.17, 0.17), pole=(0.75, 0.1, -1), fingers=(0.12, -0.12, 1), palm=(-0.75, 0.6, 0.1), limit=90)
    for k, s in enumerate("rl"):
        d = 0.02 * k
        m = L.arm_keys(m, s, [(0, half), (.17 + d, up), (.4 + d, hit), (.62, half), (.70 + d, up), (.92 + d, hit), (1.12, half), (1.22 + d, up), (1.45 + d, hit), (1.72, hit), (2.1, roar),
                              (2.8, roar), (T, dict(roar, wrist=(0.40, 1.16, 0.16)))], seed=20 + k, soft=1.35, life=1.5)
    # tension: the arms and the chest tremble during the shout
    shake = np.sin(2 * np.pi * 8.5 * t) * (0.7 * np.exp(-((t - 1.58) / .2) ** 2) + np.exp(-((t - 2.45) / .4) ** 2))
    m = L.bow(m, L.track({0: 2, .17: -7, .4: 9, .70: -6, .92: 10, 1.22: -8, 1.45: 13, 1.72: 12, 2.1: -13, 2.8: -14, T: -2}, t, 4.5) + shake * 1.1,
              L.track({0: 0, .4: 5, .92: -5, 1.45: 4, 2.1: 0, T: 0}, t))
    for s in "lr":
        m = L.turn(m, f"lowerarm_{s}", x=shake * 2.2)
    d = L.track({0: .05, .17: .07, .4: -.03, .70: .06, .92: -.035, 1.22: .06, 1.45: -.055, 1.72: -.05, 2.1: .05, 2.8: .05, T: .05}, t, 4.2)
    m = L.shift(m, np.stack([0 * d, d, 0 * d], 1))
    m = L.gaze(m, L.track({0: 0, .4: 4, .7: -6, .92: 4, 1.2: -8, 1.45: 3, 1.72: 2, 2.1: -22, 2.8: -20, T: -4}, t) + shake * 1.2, L.track({0: 0, .92: 9, 1.72: -10, 2.5: 0, T: 0}, t, 2),
               keep=0.2)
    return S.finish("celebrate_5", m, .4, T, grip=["fist", "fist"], source="CMU 140_07 + key poses")


def kneel(m, w, back=0.0):
    """legs of a kneeling man (weight w): knees on the floor in front of the hips, shins flat behind"""
    n = len(m)
    out = m.copy()
    for s in "lr":
        k = L.SG[s]
        _, P = out.fk()
        hip = P[:, IDX[f"thigh_{s}"]]
        ankle = np.stack([hip[:, 0] + k * 0.075, np.full(n, 0.085), hip[:, 2] - 0.245 + back], 1)
        out.q = rig.ik_limb(out.pelvis, out.q, "leg", s, ankle, pole=np.broadcast_to([k * 0.22, -0.55, 1.0], (n, 3)))
        W, _ = out.fk()
        foot = rig.qmul(rig.axis_angle([0, 1.0, 0], np.radians(k * -4.0)), rig.axis_angle([1.0, 0, 0], np.radians(146.0)))
        out.q[:, IDX[f"foot_{s}"]] = rig.qmul(rig.qinv(W[:, IDX[f"calf_{s}"]]), np.broadcast_to(foot, (n, 4)))
        out.q[:, IDX[f"ball_{s}"]] = [0, 0, 0, 1]
    ww = np.repeat(np.asarray(w)[:, None], rig.NB, 1)
    keep = [IDX[f"{b}_{s}"] for b in ("thigh", "calf", "foot", "ball") for s in "lr"]
    q = m.q.copy()
    q[:, keep] = L.blend_quat(m.q[:, keep], out.q[:, keep], ww[:, keep])
    return Motion(m.pelvis, q, m.fps, m.name, m.known)


def celebrate_6():
    """slide on the knees: drops from the run, chest open and arms wide while he slides, then both fists and a shout"""
    T = 3.2
    t = np.arange(int(T * 120) + 1) / 120
    a = S.piece("127_24", 0.02, 0.5, face="path")
    pa, qa = a.sample(t)
    c = crouch("140_07", 2.2, T)
    m = Motion(c.pelvis.copy(), c.q.copy(), 120, "celebrate_6")
    down = L.smoothstep(.12, .42, t)
    m.pelvis[:, [0, 2]] = 0
    m.pelvis[:, 1] = L.track({0: .92, .16: .84, .42: .455, .6: .47, .9: .50, 1.7: .52, 2.05: .47, 2.3: .53, 2.55: .47, T: .53}, t, 5.5, .95)
    # pelvis and trunk: forward when he drops, open while he slides
    lean = L.track({0: 22, .16: 22, .42: -20, .8: -34, 1.5: -24, 2.05: 12, 2.3: -4, 2.55: 13, T: 0}, t, 3.6)
    m.q[:, 0] = L.blend_quat(m.q[:, 0], rig.axis_angle([1.0, 0, 0], np.radians(lean * .55)), .92)
    m = kneel(m, np.ones(len(t)))
    # beginning: the real run
    ww = np.repeat(down[:, None], rig.NB, 1)
    m.q = L.blend_quat(qa, m.q, ww)
    m.pelvis = np.stack([m.pelvis[:, 0], pa[:, 1] * (1 - down) + m.pelvis[:, 1] * down, m.pelvis[:, 2]], 1)
    m = L.bow(m, lean * .62 * down, L.track({0: 0, .9: 5, 1.5: -5, T: 0}, t, 2))
    wide = dict(wrist=(0.66, 1.56, 0.02), pole=(0.1, -1, -0.5), fingers=(1, 0.35, 0.1), palm=(-0.1, 0.55, 0.85), limit=90)
    wide2 = dict(wide, wrist=(0.62, 1.70, 0.05), fingers=(0.9, 0.6, 0.1))
    low = dict(wrist=(0.27, 1.17, 0.27), pole=(0.8, -0.3, -1), fingers=(-0.2, 0.2, 1), palm=(-0.7, 0.7, 0), limit=90)
    high = dict(wrist=(0.29, 1.42, 0.36), pole=(0.9, -1, -0.3), fingers=(-0.1, 0.9, 0.5), palm=(-0.8, 0.4, -0.5), limit=90)
    for k, s in enumerate("rl"):
        d = 0.025 * k
        m = L.arm_keys(m, s, [(0, None), (.2, None), (.5 + d, wide), (.95 + d, wide2), (1.45 + d, wide), (1.78, high), (2.05 + d, low), (2.3, high), (2.55 + d, low),
                              (T, dict(low, wrist=(0.27, 1.14, 0.22)))], seed=41 + k, soft=1.2, life=1.8)
    m = L.gaze(m, L.track({0: 5, .42: -8, .8: -30, 1.5: -24, 2.05: -4, T: -4}, t), L.track({0: 0, .9: 12, 1.6: -10, 2.4: 0, T: 0}, t, 2), keep=0.3)
    m = ground.settle(m, low=0, high=0.01, press=0.004)
    v = 4.6 * (1 - L.smoothstep(.3, 1.75, t)) ** 1.15
    z = np.concatenate([[0], np.cumsum((v[1:] + v[:-1]) / 2) / 120])
    m.pelvis[:, 2] += z
    m.known = {"l": [], "r": [[0.0, 0.1]]}
    return S.finish("celebrate_6", m, .42, T, travel=np.stack([0 * z, z], 1), grip=[[0, "relaxed", "relaxed"], [.4, "open", "open"], [1.7, "fist", "fist"]], source="CMU 127_24 + key poses")


def celebrate_7():
    """fist on the heart, then the arm opens to the crowd"""
    m, t = running()
    heart = dict(wrist=(-0.015, 1.375, 0.235), pole=(1, -0.75, 0.05), fingers=(-0.9, 0.42, -0.1), palm=(0.1, -0.1, -1), limit=90)
    away = dict(heart, wrist=(0.07, 1.37, 0.365), fingers=(-0.8, 0.5, 0.15))
    crowd = dict(wrist=(0.55, 1.70, 0.34), pole=(0.5, -1, -0.4), fingers=(0.75, 0.35, 0.5), palm=(-0.2, 0.85, 0.4), limit=95)
    m = L.arm_keys(m, "r", [(0, None), (.24, away), (.4, heart), (.58, away), (.72, heart), (.90, away), (1.04, heart), (1.25, heart), (1.62, crowd),
                            (2.35, dict(crowd, wrist=(0.60, 1.66, 0.28))), (3.2, None)], seed=31, soft=1.5)
    m = L.bow(m, L.track({0: 0, .4: -4, 1.1: -4, 1.62: -8, 2.4: -6, 3.2: 0}, t), L.track({0: 0, .4: 7, 1.1: 6, 1.62: -14, 2.4: -12, 3.2: 0}, t))
    m = L.gaze(m, L.track({0: 3, .4: -4, 1.6: -12, 2.4: -10, 3.2: 3}, t), L.track({0: 0, 1.1: 0, 1.6: -32, 2.4: -26, 3.2: 0}, t, 2.5), keep=0.35)
    return upper("celebrate_7", m, .4, grip=[[0, "fist", "relaxed"], [1.3, "open", "relaxed"]], source="CMU 16_35 + key poses")


def celebrate_8():
    """aeroplane: arms spread, the body banks into two curves"""
    m, t = running()
    a = S.fit(S.piece("143_36", 1.30, 4.02, face="mean"), m.duration)
    # only the bank and the arms of the actor are used, on the easy run
    w = L.smoothstep(0, .3, t) * (1 - L.smoothstep(2.8, 3.2, t))
    m = L.arms_from(m, a, w)
    bank = L.track({0: 0, .45: 15, 1.1: 12, 1.75: -14, 2.4: -13, 2.9: 0, 3.2: 0}, t, 2.4)
    m = L.bow(m, 5 * w, bank * -0.5, bank)
    m = L.gaze(m, 0, bank * -0.6, bank * 0.35, keep=0.35)
    return upper("celebrate_8", m, .4, grip=["flat", "flat"], source="CMU 143_36 arms, 16_35 legs")


ALL = [celebrate_1, celebrate_2, celebrate_3, celebrate_4, celebrate_5, celebrate_6, celebrate_7, celebrate_8]


if __name__ == "__main__":
    S.run(ALL, sys.argv[1:])
