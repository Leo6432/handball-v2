"""Disappointment, protest, applause, high five, coach, line up: python extras.py [names...]  -> tools/anim/clips/*.npz"""
import sys

import numpy as np

import gait
import layers as L
import oneshot as S
import stances
from poses import CROSSED, clap_pose, crossed_arms, rest_arms, standing


def dejected_1():
    """both hands on the head: he cannot believe it"""
    m = S.piece("79_74", 1.82, 3.62, timing=[(1.82, 0), (2.35, .52), (2.8, 1.05), (3.62, 2.65)], face="mean")
    m.known = {s: [[0.0, m.duration]] for s in "lr"}
    t = L.times(m)
    T = m.duration
    m = S.centred(L.balance(S.planted(m), 0.045))
    head = dict(wrist=(0.150, 1.845, 0.065), frame="head", pole=(1, 0.1, 0.35), pole_frame="spine_03", fingers=(-0.75, 0.35, -0.75), palm=(-0.55, -0.8, -0.1), hand_frame="head", limit=100)
    hl = dict(head, wrist=(0.145, 1.855, 0.045))
    m = L.bow(m, L.track({0: 0, .3: -7, .55: -9, 1.2: 6, 1.9: 12, T: 6}, t))
    m = L.gaze(m, L.track({0: 5, .4: -14, .8: -10, 1.4: 20, 2.1: 30, T: 22}, t), L.track({0: 0, .9: 8, 1.5: -8, 1.9: 5, T: 0}, t), keep=0.25)
    # the hands go up and slide down in front of the shoulders, elbows bent, and end along the body
    face = dict(wrist=(0.215, 1.60, 0.215), pole=(0.8, -1, 0.1), fingers=(-0.35, 0.85, 0.2), palm=(-0.5, -0.2, -0.8), limit=90)
    belly = dict(wrist=(0.31, 1.20, 0.23), pole=(0.6, -0.6, -1), fingers=(-0.05, -0.35, 1), palm=(-0.9, -0.3, -0.1))
    hang = dict(wrist=(0.31, 0.985, 0.07), pole=(0.5, -0.2, -1), fingers=(0.03, -1, 0.2), palm=(-1, 0, -0.15))
    m = L.arm_keys(m, "r", [(0, None), (.25, dict(face, wrist=(0.27, 1.55, 0.27))), (.5, head), (1.55, dict(head, wrist=(0.135, 1.85, 0.03))), (1.88, face), (2.12, belly), (2.5, hang), (T, hang)], seed=51, life=.8)
    m = L.arm_keys(m, "l", [(0, None), (.28, dict(face, wrist=(0.27, 1.53, 0.27))), (.54, hl), (1.62, dict(hl, wrist=(0.135, 1.86, 0.02))), (1.95, face), (2.20, belly), (2.56, hang), (T, hang)], seed=52, life=.8)
    return S.finish("dejected_1", S.planted(m), .5, T, grip=["flat", "flat"], source="CMU 79_74 + key poses")


def dejected_2():
    """hands on the hips, head down, shakes it, breathes out"""
    m = S.piece("137_41", 29.9, 34.0, timing=[(29.9, 0), (30.95, .5), (34.0, 2.65)], face=float(np.mean(gait.load("137_41").chest_heading()[int(31.5 * 120):int(33 * 120)])))
    m = L.balance(S.planted(m), 0.05, keep=0.8)
    t = L.times(m)
    T = m.duration
    m = L.bow(m, L.track({0: 0, .5: 3, 1.0: 11, 1.8: 13, T: 8}, t, 2.5))
    m = L.gaze(m, L.track({0: 6, .5: 12, .95: 34, 2.0: 32, T: 20}, t, 3), L.track({0: 0, 1.0: 0, 1.25: 13, 1.55: -13, 1.85: 9, 2.1: 0, T: 0}, t, 5), keep=0.25)
    return S.finish("dejected_2", S.centred(m), .5, T, grip=["relaxed", "relaxed"], source="CMU 137_41")


def dejected_3():
    """a hand on the hip, the other one wipes his face, head low"""
    m = S.piece("79_71", 4.28, 6.96, face="mean")
    m.known = {s: [[0.0, m.duration]] for s in "lr"}
    m = S.centred(L.balance(S.planted(m), 0.06, side=0.05, keep=0.7))
    t = L.times(m)
    m = L.bow(m, L.track({0: -4, .5: 0, 2.0: -2, m.duration: -4}, t), 0, L.track({0: 5, m.duration: 4}, t))
    return S.finish("dejected_3", m, .5, m.duration, grip=["relaxed", "relaxed"], source="CMU 79_71")


def protest_1():
    """arms wide open, palms up: what did I do?"""
    m = S.piece("18_10", 0.96, 2.78, face="mean")
    m = L.balance(S.planted(m), 0.05, keep=0.7)
    t = L.times(m)
    T = m.duration
    what = dict(wrist=(0.52, 1.31, 0.33), pole=(0.35, -1, -0.55), fingers=(0.62, 0.12, 0.75), palm=(-0.1, 1, 0.15), limit=100)
    m = L.arm_keys(m, "l", [(0, None), (.4, what), (.62, dict(what, wrist=(0.50, 1.24, 0.34))), (.82, dict(what, wrist=(0.54, 1.34, 0.33))), (1.05, dict(what, wrist=(0.50, 1.25, 0.34))),
                            (1.25, dict(what, wrist=(0.53, 1.32, 0.33))), (T, None)], seed=61, soft=1.1)
    m = L.arm_keys(m, "r", [(0, None), (.4, what), (.62, dict(what, wrist=(0.52, 1.23, 0.36))), (.82, dict(what, wrist=(0.55, 1.36, 0.36))), (1.05, dict(what, wrist=(0.52, 1.24, 0.36))),
                            (1.25, dict(what, wrist=(0.54, 1.33, 0.35))), (T, None)], seed=62, soft=1.1)
    m = L.gaze(m, L.track({0: 4, .4: -3, .62: 5, .82: -3, 1.05: 5, T: 3}, t, 5), 0, L.track({0: 0, .5: 7, 1.2: 7, T: 0}, t), keep=0.3)
    return S.finish("protest_1", S.centred(m), .4, T, upper=True, grip=["open", "open"], source="CMU 18_10 + key poses")


def protest_2():
    """both arms thrown up, then dropped: he gives up arguing"""
    a = S.piece("18_10", 12.46, 14.2, timing=[(12.46, 0), (12.87, .41), (13.4, .98), (14.2, 1.8)], face="start")
    m = standing(a.duration, 2.0)
    t = L.times(m)
    m = L.arms_from(m, a, 1.0, chest=True)
    m = L.gaze(m, L.track({0: 4, .4: -8, 1.0: 4, 1.4: 14, 1.8: 10}, t), L.track({0: 0, .45: 0, 1.1: 24, 1.8: 16}, t), keep=0.3)
    return S.finish("protest_2", m, .41, m.duration, upper=True, grip=["open", "open"], source="CMU 18_10 arms, 77_02 legs")


def clap():
    """applause at chest height, a little irregular like everybody"""
    T = 1.65
    m = standing(T)
    t = L.times(m)
    hit, op = clap_pose(0.0), clap_pose(0.17)
    beats = [.2, .47, .73, 1.0, 1.26]
    r, l = [(0, None)], [(0, None)]
    for b in beats:
        r += [(b - .115, op["r"]), (b, hit["r"])]
        l += [(b - .115, op["l"]), (b, hit["l"])]
    m = L.arm_keys(m, "r", r + [(T, None)], seed=71, soft=2.0, life=.6)
    m = L.arm_keys(m, "l", l + [(T, None)], seed=72, soft=2.0, life=.6)
    m = L.gaze(m, L.track({0: 2, .5: 4, 1.2: 0, T: 2}, t), L.track({0: 0, .6: 7, 1.2: -5, T: 0}, t, 2), keep=0.4)
    return S.finish("clap", m, .2, T, upper=True, grip=["flat", "flat"], source="CMU 77_02 + key poses")


def highfive():
    """the right hand goes up and meets the hand of a partner in front of him"""
    m = S.piece("21_11", 0.62, 1.72, timing=[(0.62, 0), (1.22, .42), (1.72, .9)], face="start")
    m = S.planted(m)
    t = L.times(m)
    T = m.duration
    back = dict(wrist=(0.36, 1.78, 0.02), pole=(1, -0.4, -0.3), fingers=(0.05, 1, -0.15), palm=(-0.2, 0.1, 1), limit=90)
    hit = dict(wrist=(0.27, 1.88, 0.42), pole=(1, -0.6, 0), fingers=(0.0, 1, 0.12), palm=(-0.1, 0.0, 1), limit=90)
    m = L.arm_keys(m, "r", [(0, None), (.25, back), (.42, hit), (.52, dict(hit, wrist=(0.25, 1.80, 0.45), fingers=(0, .9, .4))), (T, None)], seed=81, soft=1.6)
    m = L.bow(m, L.track({0: 0, .25: -4, .42: 4, T: 0}, t), L.track({0: 0, .25: -10, .42: 10, T: 0}, t, 5))
    m = L.gaze(m, L.track({0: 2, .3: -6, T: 2}, t), keep=0.4)
    return S.finish("highfive", m, .42, T, upper=True, travel=S.path(m), grip=["flat", "relaxed"], source="CMU 21_11 + key poses")


# ---------------------------------------------------------------- coach, line up


def coach_base(lean=6):
    """a man who follows the play from left to right, feet planted (7 s loop)"""
    c = stances.loop_piece("137_41", 3.4, 9.2, 0.9)
    c = L.shift(c, [0, 0.018, 0])
    c = L.lean_to(c, lean, 0.8)
    return L.balance(c, 0.04, keep=0.8)


def coach_idle():
    """arms crossed, he follows the play"""
    c = coach_base()
    n = len(c)
    c = L.gaze(c, pitch=3 + L.drift(n, 61, 3)[:, 0], yaw=L.drift(n, 62, 6)[:, 0], keep=0.9)
    c = crossed_arms(c, seed=7)
    c = L.breathe(c, n / c.fps / 2, 1.0)
    return stances.finish("coach_idle", c, grip=["relaxed", "relaxed"], source="CMU 137_41 + key poses")


def coach_arms():
    """arms uncrossed at once, wide open, then he sends his team back with both hands; arms crossed again"""
    T = 3.0
    m = standing(T, 3.0)
    t = L.times(m)
    m = L.bow(m, L.track({0: 0, .38: -6, .8: 2, 1.2: 5, 2.1: 4, T: 0}, t), L.track({0: 0, .4: -4, 1.2: 12, 2.0: 10, T: 0}, t, 2.5))
    m = L.gaze(m, L.track({0: 2, .4: -4, 1.2: 3, T: 2}, t), L.track({0: 0, .4: -6, 1.2: 24, 2.0: 20, T: 0}, t, 2.5), L.track({0: 0, .4: 5, .9: 5, 1.3: 0, T: 0}, t), keep=0.3)
    wide = dict(wrist=(0.60, 1.42, 0.30), pole=(0.3, -1, -0.5), fingers=(0.75, 0.25, 0.6), palm=(-0.1, 1, 0.25), limit=100)
    push = dict(wrist=(0.30, 1.52, 0.50), pole=(1, -0.8, 0), fingers=(0.05, 1, 0.35), palm=(-0.1, -0.35, 1), limit=90)
    pull = dict(push, wrist=(0.31, 1.44, 0.30), fingers=(0.05, 1, 0.15))
    for k, s in enumerate("rl"):
        d = 0.03 * k
        m = L.arm_keys(m, s, [(0, CROSSED), (.42 + d, wide), (.62 + d, dict(wide, wrist=(0.57, 1.33, 0.32))), (.82 + d, dict(wide, wrist=(0.61, 1.40, 0.28))), (1.10 + d, pull),
                              (1.30 + d, push), (1.50 + d, pull), (1.70 + d, push), (1.90 + d, pull), (2.08 + d, push), (T, CROSSED)], seed=101 + k, soft=1.35)
    return S.finish("coach_arms", S.planted(m), .42, T, grip=[[0, "relaxed", "relaxed"], [.2, "open", "open"], [2.4, "relaxed", "relaxed"]], source="CMU 77_02 + key poses")


def coach_shout():
    """hands around the mouth, he calls three words, then his arm waves them forward"""
    T = 2.5
    m = standing(T, 2.4)
    t = L.times(m)
    word = sum(np.exp(-((t - c) / .10) ** 2) for c in (.55, .95, 1.32))
    m = L.bow(m, L.track({0: 0, .22: -5, .5: 7, 1.4: 8, 1.9: 2, T: 0}, t) + 4 * word, L.track({0: 0, .5: 8, 1.4: 8, 1.8: -4, T: 0}, t))
    m = L.gaze(m, L.track({0: 2, .3: -7, 1.4: -6, T: 2}, t) - 3 * word, L.track({0: 0, .5: 10, 1.5: 10, T: 0}, t), keep=0.25)
    # the hands make a funnel: heels of the hands beside the chin, palms facing each other, the mouth stays visible from the front
    cup = dict(wrist=(0.082, 1.605, 0.185), pole=(1, -0.9, 0.15), fingers=(0.10, 0.92, 0.38), palm=(-1, 0.05, 0.28), frame="head", hand_frame="head", limit=95)
    wave = dict(wrist=(0.42, 1.70, 0.36), pole=(1, -0.8, 0), fingers=(0.1, 0.9, 0.5), palm=(-0.5, -0.1, 0.8), limit=90)
    m = L.arm_keys(m, "r", [(0, CROSSED), (.42, cup), (1.45, cup), (1.68, wave), (1.84, dict(wave, wrist=(0.30, 1.52, 0.56), fingers=(0, .25, 1), palm=(-0.4, -0.9, 0.2))), (2.0, wave),
                            (T, CROSSED)], seed=111, soft=1.35)
    m = L.arm_keys(m, "l", [(0, CROSSED), (.44, cup), (1.42, cup), (T, CROSSED)], seed=112, soft=1.3)
    return S.finish("coach_shout", S.planted(m), .45, T, grip=[[0, "relaxed", "relaxed"], [.2, "flat", "flat"], [2.1, "relaxed", "relaxed"]], source="CMU 77_02 + key poses")


def line_up():
    """before the match: straight, hands behind the back"""
    c = stances.loop_piece("137_41", 8.2, 13.6, 0.9)
    n = len(c)
    c = L.shift(c, [0, 0.026, 0])
    c = L.lean_to(c, 3, 0.4)
    c = L.balance(c, 0.045, keep=0.5)
    c = L.gaze(c, pitch=1 + L.drift(n, 71, 2)[:, 0], yaw=L.drift(n, 72, 9)[:, 0], keep=0.1)
    c = rest_arms(c, {"l": dict(wrist=(0.035, 1.005, -0.185), pole=(1, -0.35, -0.9), fingers=(-0.75, -0.65, 0.05), palm=(0.0, 0.1, -1)),
                      "r": dict(wrist=(0.050, 0.985, -0.215), pole=(1, -0.35, -0.9), fingers=(-0.75, -0.65, 0.0), palm=(0.0, 0.1, -1))}, noise=0.003, seed=9)
    c = L.breathe(c, n / c.fps / 2, 1.0)
    return stances.finish("line_up", c, grip=["relaxed", "relaxed"], source="CMU 137_41 + key poses")


ALL = [dejected_1, dejected_2, dejected_3, protest_1, protest_2, clap, highfive, coach_idle, coach_arms, coach_shout, line_up]


if __name__ == "__main__":
    S.run(ALL, sys.argv[1:])
