"""Goalkeeper: saves to his RIGHT (mirrored by the animator for the left), all from and back to the ready position. `python tools/anim/keeper.py [names]`"""
import sys

import numpy as np

import author as au
from author import A, Dense, F, H, L, RATE, finish, window

f = lambda n: n / 30.0
ALL = {}


def clip(fn):
    ALL[fn.__name__] = fn
    return fn


# ready position: feet a little wider than the shoulders, weight on the balls of the feet, knees bent, hands at the height of the head, palms to the ball
Y, Z, BOW, FOOT, KNEE = 0.905, -0.03, 15, 0.26, 8
UP = {"r": A(64, 26, 90, 88, 0, -18), "l": A(64, 26, 90, 88, 0, -18)}
STAND = {"l": F(FOOT, 0.10, 14, pitch=3, knee=KNEE), "r": F(-FOOT, 0.10, -14, pitch=3, knee=KNEE)}


def ready(dur):
    d = Dense(int(round(dur * RATE)) + 1)
    d.go_to([(0, 0, Y, Z)])
    d.turn_to("pel", [(0, 0, 13, 0)]).turn_to("chest", [(0, 0, BOW, 0)]).turn_to("head", [(0, 0, -2, 0)])
    for s in "lr":
        d.set_leg(s, [(0, STAND[s])])
        d.set_arm(s, [(0, UP[s])])
    return d


def at(x, y, z, palm=(0, 0, 1), fingers=(0, 1, 0), pole=(0, -1, -0.2)):
    """wrist at a point of the goal area, in the frame of the goalkeeper"""
    return H(wrist=(x, y, z), palm=palm, fingers=fingers, pole=pole, frame="world")


def done(name, d, key, end, contacts, views=(0, 90, 30), **meta):
    """locks the feet on the floor during their contacts, then saves the clip"""
    last = (d.T - 1) / RATE
    for s in "lr":
        for a, b in contacts[s]:
            d.plant(s, a, b, ramp=(0.035 if a > 0 else 0, 0.035 if b < last else 0))
    d.floor()
    return finish(name, d, key=key, end=end, contacts=contacts, grip=["open", "open"], source="authored", views=views, **meta)


@clip
def save_high():
    """top corner: the left leg pushes, right arm fully stretched with the open hand, right knee lifted to the side, lands on the right foot, shuffles back"""
    key, end, dur = f(7), f(28), f(33)
    d = ready(dur)
    d.go_to([(0, 0, Y, Z), (f(1.5), -0.01, 0.885, -0.02), (f(3), -0.07, 0.935, 0.0), (f(5), -0.22, 1.065, 0.03), (key, -0.36, 1.145, 0.05), (f(9), -0.46, 1.165, 0.05), (f(11), -0.53, 1.10, 0.04), (f(12.5), -0.56, 1.0, 0.02),
             (f(14.5), -0.56, 0.905, 0.0), (f(17), -0.47, 0.905, -0.02), (f(20), -0.29, 0.93, -0.03), (f(23), -0.13, 0.92, -0.03), (f(26), -0.03, 0.90, -0.03), (end, 0, Y, Z), (dur, 0, Y, Z)])
    d.turn_to("pel", [(0, 0, 13, 0), (f(2), 3, 13, 3), (f(4), 4, 8, 12), (key, 6, 0, 20), (f(9.5), 5, 1, 18), (f(12.5), 0, 9, 9), (f(16), -3, 15, 1), (f(20), -2, 14, -3), (f(25), 0, 13, 0), (dur, 0, 13, 0)])
    d.turn_to("chest", [(0, 0, BOW, 0), (f(2), -4, 14, 6), (f(4), -7, 8, 17), (key, -4, -3, 28), (f(9), -1, -1, 29), (f(12), 3, 9, 18), (f(16), 2, 18, 4), (f(20), 0, 17, -3), (f(25), 0, 15, 0), (dur, 0, BOW, 0)])
    d.turn_to("head", [(0, 0, -2, 0), (f(3), -20, -10, 7), (key, -34, -20, 14), (f(10), -26, -8, 12), (f(15), -12, 8, 2), (f(20), 0, 2, 0), (dur, 0, -2, 0)], smooth=0.03)
    d.set_arm("r", [(0, UP["r"]), (f(1.7), A(72, 18, 92, 82, 0, -20)), (f(3.5), A(106, 12, 92, 58, 0, -14)), (f(5.5), A(142, 8, 90, 22, 0, -10)), (key, A(154, 7, 90, 7, 0, -14)), (f(8), A(154, 6, 89, 9, 0, 6)),
                    (f(10.5), A(134, 6, 82, 26, 4, 6)), (f(14), A(92, 14, 70, 58, 6, 0)), (f(18), A(64, 24, 72, 86, 4, -8)), (f(24), UP["r"]), (dur, UP["r"])])
    d.set_arm("l", [(0, UP["l"]), (f(3), A(70, 26, 72, 72, 4, -12)), (key, A(72, 6, 34, 46, 10, -8)), (f(10), A(70, 0, 26, 46, 12, 0)), (f(14.5), A(58, 14, 36, 66, 10, -4)), (f(20), A(60, 26, 80, 88, 2, -14)), (f(25), UP["l"]), (dur, UP["l"])])
    d.set_leg("l", [(0, STAND["l"]), (f(2.5), F(FOOT, 0.10, 14, pitch=6, knee=8)), (f(4), F(FOOT, 0.10, 12, pitch=26, knee=4)), (f(5.2), F(FOOT, 0.10, 10, y=0.008, pitch=52, knee=0)),
                    (f(7), L(-7, 24, 6, 8, 42)), (f(8.5), L(-8, 28, 6, 20, 38)), (f(10.5), L(2, 24, 6, 34, 28)), (f(13), L(16, 12, 6, 46, 14)), (f(15), F(-0.17, 0.09, 6, pitch=12, knee=6)), (f(16.2), F(-0.17, 0.09, 8, pitch=2, knee=8)), (f(18), F(-0.17, 0.09, 8, pitch=22, knee=6)),
                    (f(19.8), L(26, 14, 8, 48, 6)), (f(21.7), F(FOOT, 0.10, 12, pitch=8, knee=8)), (f(23), STAND["l"]), (dur, STAND["l"])])
    d.set_leg("r", [(0, STAND["r"]), (f(1.6), F(-FOOT - 0.02, 0.10, -16, pitch=18, knee=12)), (f(3.5), L(38, 34, 14, 58, 22)), (f(5.5), L(56, 50, 18, 78, 26)), (key, L(60, 54, 18, 80, 26)), (f(9), L(46, 50, 14, 60, 22)),
                    (f(11), L(26, 36, 10, 28, 10)), (f(12.5), F(-0.80, 0.13, -14, pitch=6, knee=6)), (f(13.6), F(-0.80, 0.13, -14, pitch=1, knee=9)), (f(20), F(-0.80, 0.13, -14, pitch=6, knee=8)), (f(21.8), F(-0.80, 0.13, -14, pitch=34, knee=4)),
                    (f(23.6), L(24, 12, 8, 46, 8)), (f(25.6), F(-FOOT, 0.10, -14, pitch=9, knee=8)), (f(27), STAND["r"]), (dur, STAND["r"])])
    return done("save_high", d, key, end, {"l": [[0, f(5.2)], [f(15.3), f(18.2)], [f(22), dur]], "r": [[0, f(1.6)], [f(12.7), f(21.6)], [f(26), dur]]})


@clip
def save_mid():
    """ball at the height of the hip: the right leg goes up to the side with the arm above it, the knee towards the elbow, the left leg pushes"""
    key, end, dur = f(7), f(28), f(33)
    d = ready(dur)
    d.go_to([(0, 0, Y, Z), (f(1.5), -0.005, 0.89, -0.03), (f(3), -0.05, 0.925, -0.02), (f(5), -0.16, 1.005, 0.0), (key, -0.26, 1.045, 0.01), (f(9), -0.32, 1.04, 0.01), (f(11), -0.37, 0.975, 0.0), (f(12.5), -0.40, 0.91, -0.01),
             (f(14.5), -0.40, 0.875, -0.02), (f(17), -0.32, 0.89, -0.03), (f(20), -0.18, 0.915, -0.03), (f(23), -0.07, 0.905, -0.03), (f(26), -0.01, Y, Z), (end, 0, Y, Z), (dur, 0, Y, Z)])
    d.turn_to("pel", [(0, 0, 13, 0), (f(2), 2, 12, -2), (f(4), 2, 4, -10), (key, 2, -4, -17), (f(9), 2, -2, -15), (f(12), -2, 9, -4), (f(15), -3, 16, 1), (f(20), -1, 14, -1), (f(25), 0, 13, 0), (dur, 0, 13, 0)])
    d.turn_to("chest", [(0, 0, BOW, 0), (f(2), -5, 16, 3), (f(4), -14, 17, 9), (key, -20, 17, 15), (f(9), -18, 18, 15), (f(12), -8, 20, 9), (f(16), -2, 19, 2), (f(20), 0, 16, 0), (dur, 0, BOW, 0)])
    d.turn_to("head", [(0, 0, -2, 0), (f(3), -20, 6, 4), (key, -36, 12, 7), (f(10), -32, 14, 6), (f(16), -10, 8, 0), (f(21), 0, 0, 0), (dur, 0, -2, 0)], smooth=0.03)
    d.set_arm("r", [(0, UP["r"]), (f(1.7), A(66, 20, 74, 74, 0, -18)), (f(3.5), A(74, 18, 40, 50, 0, -14)), (f(5.5), A(80, 16, 16, 24, 0, -14)), (key, A(82, 14, 8, 11, 0, -18)), (f(8.2), A(81, 14, 6, 12, 0, 0)), (f(10.5), A(76, 16, 10, 28, 2, 0)),
                    (f(14), A(62, 24, 40, 62, 4, -4)), (f(18), A(58, 28, 70, 86, 2, -12)), (f(23), UP["r"]), (dur, UP["r"])])
    d.set_arm("l", [(0, UP["l"]), (f(3), A(70, 22, 82, 72, 4, -14)), (key, A(86, 2, 72, 44, 6, -12)), (f(10), A(82, 2, 62, 48, 8, -4)), (f(15), A(62, 18, 60, 74, 6, -8)), (f(21), UP["l"]), (dur, UP["l"])])
    d.set_leg("l", [(0, STAND["l"]), (f(2.5), F(FOOT, 0.10, 15, pitch=4, knee=8)), (f(4.5), F(FOOT, 0.10, 16, pitch=18, knee=6)), (f(6.5), F(FOOT, 0.10, 17, y=0.008, pitch=44, knee=2)), (f(8), F(FOOT - 0.01, 0.10, 16, y=0.05, pitch=52, knee=2)), (f(9.8), F(0.17, 0.10, 14, y=0.03, pitch=36, knee=4)),
                    (f(11.4), F(0.11, 0.10, 13, pitch=14, knee=6)), (f(12.6), F(0.11, 0.10, 13, pitch=4, knee=9)), (f(16), F(0.11, 0.10, 13, pitch=8, knee=8)), (f(17.6), F(0.13, 0.10, 13, y=0.045, pitch=22, knee=7)), (f(19.4), F(FOOT, 0.10, 14, pitch=6, knee=8)), (f(21), STAND["l"]), (dur, STAND["l"])])
    d.set_leg("r", [(0, STAND["r"]), (f(1.5), F(-FOOT - 0.02, 0.10, -18, pitch=16, knee=12)), (f(3.2), L(40, 32, 18, 72, 16)), (f(5), L(68, 50, 26, 78, 6)), (key, L(80, 58, 30, 56, -4)), (f(8.5), L(78, 56, 30, 54, -4)), (f(10.5), L(52, 42, 20, 50, 4)),
                    (f(12.3), F(-0.66, 0.12, -18, pitch=6, knee=8)), (f(13.4), F(-0.66, 0.12, -18, pitch=1, knee=10)), (f(18.5), F(-0.66, 0.12, -18, pitch=6, knee=8)), (f(20.3), F(-0.66, 0.12, -16, pitch=32, knee=5)), (f(22.3), L(26, 12, 8, 48, 6)), (f(24.4), F(-FOOT, 0.10, -14, pitch=9, knee=8)), (f(26), STAND["r"]), (dur, STAND["r"])])
    return done("save_mid", d, key, end, {"l": [[0, f(6.6)], [f(11.6), f(16.4)], [f(19.6), dur]], "r": [[0, f(1.4)], [f(12.5), f(20)], [f(24.8), dur]]})


@clip
def save_low():
    """ball in the low corner: the right leg slides along the floor, the left one folds (hurdle seat), the right hand closes the space above the foot"""
    key, end, dur = f(7), f(28), f(33)
    d = ready(dur)
    d.go_to([(0, 0, Y, Z), (f(1.5), -0.02, 0.86, -0.03), (f(3), -0.09, 0.74, -0.04), (f(5), -0.20, 0.52, -0.05), (key, -0.29, 0.345, -0.06), (f(9), -0.34, 0.255, -0.06), (f(12), -0.36, 0.235, -0.05), (f(15), -0.34, 0.27, -0.04),
             (f(18), -0.26, 0.43, -0.03), (f(21), -0.15, 0.66, -0.03), (f(24), -0.06, 0.83, -0.03), (f(26.5), -0.01, 0.895, -0.03), (end, 0, Y, Z), (dur, 0, Y, Z)])
    d.turn_to("pel", [(0, 0, 13, 0), (f(3), -5, 13, -4), (key, -9, 10, -5), (f(12), -11, 11, -2), (f(17), -12, 21, 3), (f(22), -8, 27, 3), (f(26), -1, 16, 0), (end, 0, 13, 0), (dur, 0, 13, 0)])
    d.turn_to("chest", [(0, 0, BOW, 0), (f(3), -13, 21, 10), (key, -20, 30, 26), (f(10), -22, 33, 30), (f(14), -21, 33, 22), (f(18), -18, 38, 10), (f(22), -10, 34, 4), (f(26), -1, 19, 0), (end, 0, BOW, 0), (dur, 0, BOW, 0)])
    d.turn_to("head", [(0, 0, -2, 0), (f(3), -22, 16, 4), (key, -40, 30, 8), (f(12), -42, 28, 8), (f(18), -22, 16, 3), (f(23), -4, 4, 0), (dur, 0, -2, 0)], smooth=0.03)
    d.set_leg("r", [(0, STAND["r"]), (f(1.5), F(-0.34, 0.10, -22, y=0.02, pitch=-4, knee=10)), (f(3), F(-0.61, 0.10, -40, y=0.03, pitch=-12, knee=8)), (f(5), F(-1.02, 0.09, -58, y=0.012, pitch=-22, knee=3)),
                    (key, F(-1.25, 0.08, -68, pitch=-30, knee=0)), (f(9), F(-1.33, 0.07, -70, pitch=-33, knee=0)), (f(13), F(-1.33, 0.07, -68, pitch=-31, knee=0)), (f(16), F(-1.12, 0.08, -58, y=0.015, pitch=-20, knee=4)),
                    (f(19), F(-0.70, 0.11, -36, y=0.03, pitch=-5, knee=10)), (f(21.3), F(-0.45, 0.12, -20, pitch=5, knee=12)), (f(23), F(-0.45, 0.12, -18, pitch=12, knee=10)), (f(24.6), F(-0.35, 0.11, -15, y=0.03, pitch=16, knee=9)), (f(26.3), F(-FOOT, 0.10, -14, pitch=6, knee=8)), (f(27.5), STAND["r"]), (dur, STAND["r"])])
    # the pushing foot stays behind, it tips over on the inner edge of the toes
    d.set_leg("l", [(0, STAND["l"]), (f(2.5), F(FOOT, 0.10, 20, pitch=10, roll=2, knee=14)), (f(4.5), F(FOOT, 0.08, 36, pitch=26, roll=12, knee=28)), (key, F(0.24, 0.03, 58, pitch=40, roll=30, knee=36)), (f(9), F(0.21, 0.0, 64, pitch=44, roll=36, knee=38)), (f(12), F(0.20, 0.0, 64, pitch=44, roll=36, knee=38)),
                    (f(16), F(0.22, 0.03, 52, pitch=40, roll=22, knee=32)), (f(19.5), F(0.25, 0.08, 28, pitch=28, roll=6, knee=18)), (f(22), F(FOOT, 0.10, 15, pitch=14, knee=10)), (f(25), STAND["l"]), (dur, STAND["l"])])
    above = lambda x, y, z=0.21, up=-0.45: at(x, y, z, palm=(0.30, -0.15, 1), fingers=(-0.9, up, 0.05), pole=(0.5, -0.2, -1))
    d.set_arm("r", [(0, UP["r"]), (f(1.7), A(62, 26, 62, 72, 0, -14)), (f(3.5), A(66, 24, 22, 48, 0, -10)), (f(5.3), above(-0.90, 0.56, 0.27, -0.25)), (key, above(-1.12, 0.36)), (f(8.5), above(-1.16, 0.30)), (f(13), above(-1.12, 0.31)),
                    (f(17), A(56, 32, 22, 54, 0, -4)), (f(21), A(50, 32, 54, 78, 0, -10)), (f(25), A(60, 27, 84, 88, 0, -17)), (end, UP["r"]), (dur, UP["r"])])
    d.set_arm("l", [(0, UP["l"]), (f(3), A(74, 18, 74, 68, 0, -12)), (key, A(84, 6, 44, 44, 4, -8)), (f(12), A(80, 6, 38, 48, 6, -4)), (f(17), A(66, 18, 44, 62, 4, -6)), (f(21), A(56, 26, 60, 80, 2, -10)), (f(25), UP["l"]), (dur, UP["l"])])
    return done("save_low", d, key, end, {"l": [[0, f(3.5)], [f(21.5), dur]], "r": [[0, f(1)], [f(21.3), f(23.4)], [f(26.5), dur]]})


@clip
def save_low_centre():
    """low ball in the middle: the feet snap together, the knees bend, both hands go down in front of the shins"""
    key, end, dur = f(7), f(28), f(33)
    d = ready(dur)
    d.go_to([(0, 0, Y, Z), (f(1.5), 0, 0.875, -0.04), (f(3.5), 0, 0.765, -0.07), (key, 0.005, 0.60, -0.11), (f(9.5), 0.005, 0.565, -0.12), (f(13), 0, 0.60, -0.10), (f(17), 0, 0.74, -0.07), (f(21), 0, 0.86, -0.04), (f(25), 0, Y, Z), (dur, 0, Y, Z)])
    d.turn_to("pel", [(0, 0, 13, 0), (f(3), 0, 20, 0), (key, 2, 26, 0), (f(10), 2, 28, 0), (f(16), 0, 30, 0), (f(21), 0, 19, 0), (f(26), 0, 13, 0), (dur, 0, 13, 0)])
    d.turn_to("chest", [(0, 0, BOW, 0), (f(3), 0, 28, 0), (f(5), 1, 40, 0), (key, 3, 47, 0), (f(10), 3, 51, 0), (f(15), 1, 45, 0), (f(20), 0, 27, 0), (f(26), 0, BOW, 0), (dur, 0, BOW, 0)])
    d.turn_to("head", [(0, 0, -2, 0), (f(4), 0, 18, 0), (key, 0, 34, 0), (f(11), 0, 38, 0), (f(17), 0, 20, 0), (f(23), 0, 0, 0), (dur, 0, -2, 0)], smooth=0.03)
    for s, k in (("l", 1), ("r", -1)):
        n = 0 if s == "l" else 0.6  # the right foot arrives a little later
        d.set_leg(s, [(0, STAND[s]), (f(1.5 + n), F(k * (FOOT - 0.01), 0.10, k * 14, pitch=16, knee=6)), (f(3.2 + n), F(k * 0.18, 0.10, k * 14, y=0.04, pitch=22, knee=2)), (f(5.2 + n), F(k * 0.085, 0.10, k * 14, pitch=6, knee=-4)), (f(6.2 + n), F(k * 0.085, 0.10, k * 14, pitch=2, knee=-5)),
                      (f(10), F(k * 0.085, 0.10, k * 14, pitch=16, knee=-6)), (f(15 + n), F(k * 0.085, 0.10, k * 14, pitch=10, knee=0)), (f(17 + n), F(k * 0.16, 0.10, k * 14, y=0.045, pitch=18, knee=6)), (f(19 + n), F(k * FOOT, 0.10, k * 14, pitch=6, knee=8)), (f(21), STAND[s]), (dur, STAND[s])])
        low = lambda x, y, z: at(k * x, y, z, palm=(-0.36 * k, 0.12, 1), fingers=(-0.16 * k, -1, 0.12), pole=(0.1 * k, 0.1, -1))
        d.set_arm(s, [(0, UP[s]), (f(1.8), A(50, 34, 62, 92, 0, -14)), (f(3.6), A(34, 50, 22, 66, 0, -10)), (f(5.2), low(0.13, 0.54, 0.47)), (key, low(0.092, 0.305, 0.45)), (f(8.5), low(0.088, 0.27, 0.42)), (f(11), low(0.09, 0.28, 0.41)),
                      (f(14), low(0.15, 0.46, 0.48)), (f(17.5), A(44, 50, 24, 74, 0, -8)), (f(22), A(56, 30, 74, 90, 0, -14)), (f(26), UP[s]), (dur, UP[s])])
    return done("save_low_centre", d, key, end, {"l": [[0, f(1.5)], [f(5.4), f(15.2)], [f(19.4), dur]], "r": [[0, f(2)], [f(6), f(15.8)], [f(20), dur]]})


@clip
def save_body():
    """ball on the body: both hands close in front of the chest, the elbows tight, the trunk folds behind them and takes the shock"""
    key, end, dur = f(7), f(28), f(33)
    d = ready(dur)
    d.go_to([(0, 0, Y, Z), (f(2), 0, 0.885, -0.02), (f(5), 0, 0.905, 0.02), (key, 0, 0.90, 0.03), (f(8.5), 0, 0.875, -0.03), (f(11), 0, 0.855, -0.07), (f(16), 0, 0.875, -0.05), (f(22), 0, Y, Z), (dur, 0, Y, Z)])
    d.turn_to("pel", [(0, 0, 13, 0), (f(4), -3, 12, 0), (key, -4, 12, 0), (f(10), -3, 21, 0), (f(16), -1, 18, 0), (f(22), 0, 13, 0), (dur, 0, 13, 0)])
    d.turn_to("chest", [(0, 0, BOW, 0), (f(4), -5, 14, 0), (key, -7, 17, 0), (f(8.5), -7, 25, 0), (f(11), -5, 33, 0), (f(16), -2, 25, 0), (f(22), 0, 16, 0), (dur, 0, BOW, 0)])
    d.turn_to("head", [(0, 0, -2, 0), (key, 0, 8, 0), (f(8.5), 0, 4, 0), (f(12), 0, 20, 0), (f(18), 0, 8, 0), (dur, 0, -2, 0)], smooth=0.03)
    for s, k in (("l", 1), ("r", -1)):
        n = 0 if s == "l" else 0.7
        d.set_leg(s, [(0, STAND[s]), (f(1.5 + n), F(k * FOOT, 0.10, k * 14, pitch=14, knee=6)), (f(3.2 + n), F(k * 0.20, 0.11, k * 12, y=0.035, pitch=18, knee=3)), (f(5 + n), F(k * 0.135, 0.12, k * 10, pitch=6, knee=0)), (f(6.2 + n), F(k * 0.135, 0.12, k * 10, pitch=2, knee=0)),
                      (f(16 + n), F(k * 0.135, 0.12, k * 10, pitch=5, knee=3)), (f(18 + n), F(k * 0.20, 0.11, k * 12, y=0.04, pitch=16, knee=6)), (f(20 + n), F(k * FOOT, 0.10, k * 14, pitch=6, knee=8)), (f(22), STAND[s]), (dur, STAND[s])])
        wall = lambda x, y, z, up=0.0: H(wrist=(k * x, y, z), palm=(-0.18 * k, -0.02, 1), fingers=(-0.10 * k, 1, 0.1 + up), pole=(k * 0.45, -1, 0.0))
        d.set_arm(s, [(0, UP[s]), (f(2.5), A(52, 40, 74, 100, 0, -22)), (f(4.8), wall(0.115, -0.11, 0.36)), (key, wall(0.098, -0.14, 0.405, 0.1)), (f(8.3), wall(0.105, -0.17, 0.325, 0.25)), (f(10.5), wall(0.12, -0.20, 0.285, 0.45)),
                      (f(14), wall(0.15, -0.15, 0.30, 0.2)), (f(18), A(50, 36, 66, 98, 0, -14)), (f(23), UP[s]), (dur, UP[s])])
    return done("save_body", d, key, end, {"l": [[0, f(1.5)], [f(5.2), f(16)], [f(20.2), dur]], "r": [[0, f(2.2)], [f(5.9), f(16.7)], [f(20.9), dur]]})


@clip
def save_lob():
    """lob: he turns the right shoulder back, steps back on the right foot, stretches up and backwards, the open hand above and behind the head"""
    key, end, dur = f(7), f(28), f(33)
    d = ready(dur)
    d.go_to([(0, 0, Y, Z), (f(1.5), 0, 0.89, -0.05), (f(3.5), -0.02, 0.91, -0.17), (f(5.3), -0.03, 1.00, -0.30), (key, -0.03, 1.115, -0.38), (f(9), -0.03, 1.115, -0.43), (f(11.5), -0.03, 0.97, -0.45), (f(14), -0.03, 0.89, -0.43), (f(17), -0.02, 0.895, -0.33),
             (f(20), -0.01, 0.915, -0.18), (f(23), 0, 0.91, -0.08), (f(26), 0, Y, Z), (dur, 0, Y, Z)])
    d.turn_to("pel", [(0, 0, 13, 0), (f(3), -20, 8, 0), (f(5), -32, -2, 2), (key, -30, -12, 4), (f(9.5), -26, -9, 3), (f(12.5), -18, 7, 0), (f(16), -9, 15, 0), (f(22), 0, 14, 0), (dur, 0, 13, 0)])
    d.turn_to("chest", [(0, 0, BOW, 0), (f(3), -28, 8, 2), (f(5), -44, -8, 5), (key, -40, -23, 9), (f(9), -32, -19, 7), (f(12.5), -18, 7, 1), (f(16), -8, 17, 0), (f(22), 0, 16, 0), (dur, 0, BOW, 0)])
    d.turn_to("head", [(0, 0, -4, 0), (f(3), -14, -22, 0), (key, -30, -42, 6), (f(9.5), -30, -36, 4), (f(13), -14, -6, 0), (f(18), 0, 0, 0), (dur, 0, -2, 0)], smooth=0.03)
    d.set_arm("r", [(0, UP["r"]), (f(2), A(76, 12, 92, 84, 0, -18)), (f(4), A(112, 6, 90, 56, 0, -14)), (f(5.7), A(146, 4, 90, 24, 0, -14)), (key, A(163, 2, 90, 8, 0, -22)), (f(8.2), A(163, 0, 88, 9, 0, 2)), (f(10.5), A(136, 8, 80, 32, 2, 4)),
                    (f(14), A(92, 20, 70, 64, 4, 0)), (f(18), A(66, 25, 78, 88, 2, -10)), (f(23), UP["r"]), (dur, UP["r"])])
    d.set_arm("l", [(0, UP["l"]), (f(3), A(74, 34, 76, 70, 4, -10)), (key, A(84, 46, 46, 44, 10, -6)), (f(10), A(74, 38, 40, 52, 10, 0)), (f(15), A(58, 28, 60, 78, 6, -6)), (f(21), UP["l"]), (dur, UP["l"])])
    d.set_leg("r", [(0, STAND["r"]), (f(1.2), F(-FOOT, 0.10, -20, pitch=20, knee=8)), (f(2.8), L(8, 12, 14, 52, 18)), (f(4.3), F(-0.21, -0.40, -52, pitch=20, knee=6)), (f(5.3), F(-0.21, -0.40, -52, pitch=10, knee=8)), (key, F(-0.21, -0.40, -48, y=0.004, pitch=44, knee=4)), (f(8.5), F(-0.21, -0.42, -44, y=0.03, pitch=54, knee=3)),
                    (f(10.4), F(-0.21, -0.44, -36, pitch=30, knee=5)), (f(11.8), F(-0.21, -0.44, -34, pitch=6, knee=9)), (f(16), F(-0.21, -0.44, -30, pitch=10, knee=9)), (f(17.8), F(-0.21, -0.44, -26, pitch=40, knee=6)), (f(19.8), L(30, 10, 8, 56, 8)), (f(21.8), F(-FOOT, 0.10, -14, pitch=8, knee=8)), (f(23.4), STAND["r"]), (dur, STAND["r"])])
    d.set_leg("l", [(0, STAND["l"]), (f(3), F(FOOT, 0.10, 8, pitch=6, knee=6)), (f(5), F(FOOT, 0.10, 0, pitch=34, knee=2)), (key, L(28, 6, 8, 44, 24)), (f(9), L(34, 6, 8, 46, 20)), (f(11), L(20, 6, 6, 34, 10)), (f(12.6), F(0.15, -0.18, 4, pitch=8, knee=6)), (f(13.6), F(0.15, -0.18, 4, pitch=2, knee=8)),
                    (f(20), F(0.15, -0.18, 6, pitch=8, knee=8)), (f(21.8), F(0.15, -0.18, 8, pitch=36, knee=5)), (f(23.4), F(0.22, 0.0, 12, y=0.045, pitch=18, knee=7)), (f(25), F(FOOT, 0.10, 14, pitch=6, knee=8)), (f(26.5), STAND["l"]), (dur, STAND["l"])])
    return done("save_lob", d, key, end, {"l": [[0, f(5.4)], [f(12.8), f(21.6)], [f(25.2), dur]], "r": [[0, f(1.2)], [f(4.5), f(7.6)], [f(11), f(17.6)], [f(22), dur]]}, views=(90, 0, 30))


@clip
def save_star():
    """one on one: both legs push, arms and legs wide open at the top like a star, chest in front, lands on both feet"""
    up, key, down, end, dur = f(2), f(7), f(17), f(27), f(32)
    d = ready(dur)
    # vertical speed of the jump at `up` and `down`: 2.45 m/s
    d.go_to([(0, 0, 0.93, -0.02), (f(1), 0, 1.0, 0.0), (up, 0, 1.085, 0.03), (f(3), 0, 1.10, 0.04), (key, 0, 1.09, 0.05), (f(13), 0, 1.09, 0.04), (down, 0, 1.075, 0.02), (f(18), 0, 0.99, 0.0), (f(19), 0, 0.92, -0.02), (f(20.5), 0, 0.865, -0.04), (f(22), 0, 0.86, -0.04), (f(25), 0, 0.895, Z), (dur, 0, Y, Z)])
    d.turn_to("pel", [(0, 0, 13, 0), (up, 1, 6, 0), (f(5), 3, -4, -2), (key, 4, -7, -3), (f(12), 3, -4, -2), (down, 0, 9, 0), (f(21), 0, 19, 0), (dur, 0, 13, 0)])
    d.turn_to("chest", [(0, 0, BOW, 0), (up, -1, 8, 0), (f(5), -3, 3, 2), (key, -4, 4, 3), (f(12), -3, 8, 2), (down, 0, 16, 0), (f(21), 0, 24, 0), (dur, 0, BOW, 0)])
    d.turn_to("head", [(0, 0, -2, 0), (key, 0, 4, 1), (f(14), 0, 6, 0), (f(21), 0, 4, 0), (dur, 0, -2, 0)], smooth=0.03)
    for s, k in (("l", 1), ("r", -1)):
        m = 0 if s == "l" else 6  # the right leg goes a little higher
        d.set_leg(s, [(0, STAND[s]), (f(1), F(k * FOOT, 0.10, k * 14, pitch=26, knee=8)), (up, F(k * FOOT, 0.10, k * 14, y=0.015, pitch=54, knee=4)), (f(4), L(24 + m, 36, 16, 34, 20)), (f(5.8), L(38 + m, 50 + m / 2, 24, 25, 4)), (key, L(41 + m, 54 + m / 2, 26, 20, 0)), (f(10), L(38 + m, 51 + m / 2, 24, 22, 2)),
                      (f(13), L(26 + m / 2, 34, 16, 30, 10)), (f(15.5), L(16, 19, 10, 24, 14)), (down, F(k * 0.27, 0.10, k * 14, y=0.004, pitch=28, knee=6)), (f(18.3), F(k * 0.27, 0.10, k * 14, pitch=5, knee=8)), (f(19.5), F(k * 0.27, 0.10, k * 14, pitch=2, knee=10)), (f(26), STAND[s]), (dur, STAND[s])])
        d.set_arm(s, [(0, UP[s]), (up, A(70, 16, 84, 70, 0, -16)), (f(4.5), A(86, 6, 74, 36, 0, -16)), (f(6), A(96, 4, 72, 12, 0, -18)), (key, A(99, 4, 72, 8, 0, -18)), (f(11), A(96, 6, 72, 14, 0, -14)), (f(14.5), A(82, 14, 76, 44, 0, -8)), (f(18), A(66, 22, 80, 70, 0, -8)), (f(23), UP[s]), (dur, UP[s])])
    return done("save_star", d, key, end, {s: [[0, up], [f(17.3), dur]] for s in "lr"}, up=up, down=down)


if __name__ == "__main__":
    for n in sys.argv[1:] or ALL:
        ALL[n]()
