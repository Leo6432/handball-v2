"""Signals of the referees (IHF rules): python referees.py [names...]  -> tools/anim/clips/ref_*.npz

Only the upper body counts (the legs follow the locomotion), so every signal starts and ends with the arms of a calm standing man."""
import sys

import layers as L
import oneshot as S


def standing(dur, seed=0):
    """calm referee, hands along the body"""
    t0 = 0.9 + seed * 0.35
    m = S.piece("77_02", t0, t0 + dur, face="mean")
    m.known = {s: [[0.0, m.duration]] for s in "lr"}
    m = L.balance(m, 0.035)
    m = L.gaze(m, pitch=2, keep=0.3)
    return S.centred(m)


def signal(name, dur, key, right=None, left=None, trunk=None, look=None, grip=("relaxed", "relaxed"), seed=0, end=None, soft=1.0, **meta):
    """right / left: key poses of the arms; trunk {t: (bow, turn left, left side up)}; look {t: (pitch, yaw)}"""
    m = standing(dur, seed)
    t = L.times(m)
    if trunk:
        b = L.track(trunk, t)
        m = L.bow(m, b[:, 0], b[:, 1], b[:, 2])
    if look:
        g = L.track(look, t, 3.2)
        m = L.gaze(m, pitch=g[:, 0], yaw=g[:, 1], keep=0.25)
    for s, keys in (("r", right), ("l", left)):
        if keys:
            m = L.arm_keys(m, s, keys, seed=seed * 7 + (s == "l"), soft=soft)
    m = S.planted(m)
    clip = S.finish(name, m, key, end or dur, grip=grip if isinstance(grip, list) else list(grip), upper=True, source="CMU 77_02 + key poses", **meta)
    return clip


# arms, written once (x to the outside)
UP = dict(wrist=(0.235, 2.145, 0.05), pole=(1, 0.1, -0.35), fingers=(0.02, 1, 0.05), palm=(-0.25, 0, 1))
MOUTH = dict(wrist=(0.085, 1.60, 0.235), pole=(0.9, -1, 0.1), fingers=(-0.55, 0.8, -0.25), palm=(-0.5, -0.25, -0.8), limit=95)


def ref_whistle():
    """whistle brought to the mouth, one strong blow, the hand goes down"""
    return signal("ref_whistle", 0.95, 0.25,
                  right=[(0.0, None), (0.25, MOUTH), (0.55, MOUTH), (0.95, None)],
                  trunk={0: (0, 0, 0), 0.25: (-2, -2, 0), 0.4: (2.5, -2, 0), 0.95: (0, 0, 0)},
                  look={0: (2, 0), 0.25: (-2, 0), 0.4: (3, 0), 0.95: (2, 0)}, grip=("whistle", "relaxed"))


def ref_goal():
    """arm straight up, then the hand shows the centre of the court"""
    up = dict(UP, fingers=(0.0, 1, 0.08))
    out = dict(wrist=(0.20, 1.50, 0.575), pole=(1, -0.6, 0), fingers=(-0.05, -0.12, 1), palm=(-0.75, -0.6, 0), limit=90)
    fold = dict(wrist=(0.30, 1.78, 0.34), pole=(1, -0.5, 0.1), fingers=(-0.05, 0.75, 0.6), palm=(-0.5, -0.4, 0.7), limit=90)
    return signal("ref_goal", 1.7, 0.4,
                  right=[(0.0, None), (0.4, up), (0.78, up), (0.95, fold), (1.12, out), (1.34, out), (1.7, None)],
                  trunk={0: (0, 0, 0), 0.4: (-3, -3, 4), 0.78: (-3, -3, 4), 1.12: (4, 5, 0), 1.34: (4, 5, 0), 1.7: (0, 0, 0)},
                  look={0: (2, 0), 0.4: (-2, 0), 1.1: (5, 0), 1.7: (2, 0)}, grip=("point", "relaxed"), seed=1)


def ref_direction():
    """arm stretched to the side: the ball goes that way"""
    side = dict(wrist=(0.765, 1.56, 0.12), pole=(0, -1, -0.6), fingers=(1, 0.06, 0.12), palm=(0.05, -0.35, 1), limit=90)
    return signal("ref_direction", 1.55, 0.35,
                  right=[(0.0, None), (0.35, side), (1.12, side), (1.55, None)],
                  trunk={0: (0, 0, 0), 0.35: (0, -5, -3), 1.12: (0, -5, -3), 1.55: (0, 0, 0)},
                  look={0: (2, 0), 0.3: (3, -38), 0.95: (3, -30), 1.3: (2, 0), 1.55: (2, 0)}, grip=("flat", "relaxed"), seed=2)


def ref_seven():
    """arm pointed at the 7 metre line"""
    down = dict(wrist=(0.24, 1.27, 0.545), pole=(1, -0.3, -0.4), fingers=(-0.02, -0.62, 0.8), palm=(-0.72, -0.5, -0.4), limit=90)
    return signal("ref_seven", 1.65, 0.4,
                  right=[(0.0, None), (0.18, dict(wrist=(0.33, 1.42, 0.27), pole=(1, -0.6, -0.4), fingers=(0, 0.5, 0.9), palm=(-0.8, -0.4, 0.1), limit=90)), (0.4, down), (1.2, down),
                         (1.65, None)],
                  trunk={0: (0, 0, 0), 0.18: (-2, -4, 0), 0.4: (9, 6, 0), 1.2: (8, 6, 0), 1.65: (0, 0, 0)},
                  look={0: (2, 0), 0.4: (16, 0), 1.15: (14, 0), 1.65: (2, 0)}, grip=("point", "relaxed"), seed=3)


def ref_two():
    """two fingers up for the table: two minutes"""
    up = dict(UP, fingers=(0.03, 1, 0.02), palm=(-0.15, 0.05, 1))
    more = dict(up, wrist=(0.25, 2.135, 0.11), fingers=(0.03, 1, 0.12))
    return signal("ref_two", 2.25, 0.4,
                  right=[(0.0, None), (0.4, up), (0.75, more), (0.95, up), (1.2, more), (1.75, up), (2.25, None)],
                  trunk={0: (0, 0, 0), 0.4: (-2, -4, 4), 1.75: (-2, -6, 4), 2.25: (0, 0, 0)},
                  look={0: (2, 0), 0.35: (1, 14), 0.9: (0, 0), 1.3: (0, -14), 1.8: (2, 0), 2.25: (2, 0)}, grip=("two", "relaxed"), seed=4)


def card(name, dur, seed, red):
    pocket = dict(wrist=(0.03, 1.31, 0.215), pole=(1, -0.9, 0.1), fingers=(-0.75, 0.62, -0.15), palm=(0.1, 0.1, -1), limit=95)
    up = dict(UP, wrist=(0.23, 2.13, 0.12), fingers=(-0.02, 1, 0.12), palm=(-0.35, 0, 1))
    left = None
    trunk = {0: (0, 0, 0), 0.16: (3, 5, 0), 0.4: (-4, -5, 5), dur - 0.5: (-3, -5, 5), dur: (0, 0, 0)}
    look = {0: (2, 0), 0.16: (9, 4), 0.4: (0, 0), dur: (2, 0)}
    if red:  # and the way out, with the other arm
        side = dict(wrist=(0.75, 1.52, 0.16), pole=(0, -1, -0.6), fingers=(1, 0.02, 0.2), palm=(0.1, -0.5, 0.9), limit=90)
        left = [(0.72, None), (1.02, side), (1.5, side), (dur, None)]
        look = {0: (2, 0), 0.16: (9, 4), 0.4: (0, 0), 0.8: (0, 0), 1.05: (3, 26), 1.45: (2, 18), dur: (2, 0)}
        trunk[1.05] = (-2, 1, 1)
    return signal(name, dur, 0.4, right=[(0.0, None), (0.17, pocket), (0.4, up), (dur - 0.52, up), (dur, None)], left=left, trunk=trunk, look=look,
                  grip=[[0, "relaxed", "relaxed"], [0.12, "whistle", "relaxed"]] if not red else [[0, "relaxed", "relaxed"], [0.12, "whistle", "relaxed"], [0.8, "whistle", "point"],
                                                            [1.7, "whistle", "relaxed"]], seed=seed)


def ref_yellow():
    return card("ref_yellow", 1.85, 5, False)


def ref_red():
    return card("ref_red", 2.1, 6, True)


def ref_passive():
    """forewarning of passive play: the open hand stays up"""
    up = dict(UP, wrist=(0.235, 2.13, 0.10), fingers=(0.0, 1, 0.08), palm=(-0.3, 0, 1))
    return signal("ref_passive", 1.5, 0.35, right=[(0.0, None), (0.35, up), (1.5, up)],
                  trunk={0: (0, 0, 0), 0.35: (-2, -2, 4), 1.5: (-1, -2, 4)}, grip=("flat", "relaxed"), seed=7, hold=True)


def ref_timeout():
    """letter T: the flat hand lies on the fingertips of the other one"""
    post = dict(wrist=(0.085, 1.455, 0.30), pole=(0.0, -1, -0.1), fingers=(0.0, 1, 0.04), palm=(-1, 0, 0.1), limit=100)
    roof = dict(wrist=(0.02, 1.668, 0.315), pole=(1, -0.3, 0.1), fingers=(-1, 0.0, 0.0), palm=(0, -1, 0.0), limit=95)
    lift = dict(roof, wrist=(0.03, 1.72, 0.315))
    return signal("ref_timeout", 1.85, 0.4,
                  right=[(0.0, None), (0.38, post), (1.4, post), (1.85, None)],
                  left=[(0.0, None), (0.4, roof), (0.58, lift), (0.72, roof), (0.9, lift), (1.04, roof), (1.4, roof), (1.85, None)],
                  trunk={0: (0, 0, 0), 0.4: (-2, 0, 0), 1.4: (-2, 0, 0), 1.85: (0, 0, 0)}, look={0: (2, 0), 0.5: (0, 8), 1.2: (0, -8), 1.85: (2, 0)}, grip=("flat", "flat"), seed=8)


ALL = [ref_whistle, ref_goal, ref_direction, ref_seven, ref_two, ref_yellow, ref_red, ref_passive, ref_timeout]

if __name__ == "__main__":
    S.run(ALL, sys.argv[1:])
