"""Passes, shots, catches, carrying the ball. `python tools/anim/throws.py [names]` writes tools/anim/clips/<name>.npz."""
import sys

import numpy as np

import author as au
from author import A, Dense, F, H, L, feet, finish, flight, follow, mocap, slerp, stand, whip, window

f = lambda n: n / 30.0  # frames of the clip -> seconds
ALL = {}


def clip(fn):
    ALL[fn.__name__] = fn
    return fn


@clip
def shot_jump():
    """jump shot of a back: take-off on the left foot, ball high behind the head, throw just after the top of the flight"""
    up, key, down, end, dur = f(6), f(16), f(27), f(33), f(40)
    d = mocap("127_25", 0.2, 1.8)
    d.turn(-au.yaw_of(d.pel)[30])
    d = d.warp([(0.12, 0.0), (0.325, up), (0.59, f(16.5)), (0.91, down), (1.28, dur)], dur)
    d.turn_to("pel", [(0, -14, 6, 2), (f(3), -20, 3, 3), (up, -34, -2, 4), (f(9), -42, -5, 2), (f(12), -36, -5, 0), (f(14), -14, 0, -4),
                       (f(15), 0, 6, -7), (key, 8, 12, -8), (f(18), 14, 18, -7), (f(21), 14, 19, -4), (down, 6, 12, 0), (f(32), 0, 8, 0), (dur, -2, 7, 0)])
    d.turn_to("chest", [(0, -30, 10, 4), (f(3), -46, 4, 5), (up, -66, -5, 5), (f(9), -80, -11, 3), (f(12), -76, -13, 0), (f(13), -66, -11, -3), (f(14), -42, -5, -9),
                         (f(15), -11, 8, -16), (key, 15, 24, -20), (f(17), 29, 35, -17), (f(18), 37, 41, -12), (f(20), 43, 42, -5), (f(23), 38, 35, 0), (down, 22, 26, 0), (f(32), 6, 16, 0), (dur, -4, 11, 0)])
    d.turn_to("head", [(0, -8, 0, 0), (up, -16, -6, 2), (f(12), -20, -6, 2), (f(15), -6, 2, -6), (key, 0, 6, -8), (f(20), 6, 10, -4), (down, 2, 10, 0), (dur, 0, 4, 0)], smooth=0.03)
    d.set_arm("r", whip(key, last=16) + [(dur, A(22, -10, 0, 82, 5, 0))])
    d.set_arm("l", [
        (0, A(42, 70, 25, 80, 0)), (f(3), A(66, 72, 30, 58, 20)), (up, A(90, 62, 30, 34, 40)), (f(9), A(98, 48, 25, 22, 50)), (f(12), A(94, 40, 20, 26, 45)), (f(13), A(84, 34, 18, 42, 35)),
        (f(14), A(66, 22, 14, 72, 20)), (f(15), A(48, 4, 10, 98, 5)), (key, A(38, -20, 4, 108, 0)), (f(18), A(38, -48, 0, 98, 0)), (f(21), A(44, -48, 0, 74, 5)), (down, A(48, -20, 0, 58, 10)), (f(32), A(32, 0, 0, 66, 5)), (dur, A(20, 10, 0, 80, 5))])
    # legs in the air: right knee up and out, then it goes back against the rotation of the trunk
    air = window(d.t, f(8.5), f(24.5), 0.10, 0.10)
    d.set_leg("r", [(f(6), L(82, 22, 12, 88, 12)), (f(9), L(84, 28, 14, 92, 14)), (f(12), L(62, 26, 14, 84, 18)), (f(14), L(34, 20, 12, 70, 22)), (key, L(12, 16, 10, 58, 24)), (f(19), L(6, 12, 8, 44, 24)), (f(23), L(16, 9, 6, 30, 16)), (down, L(30, 8, 6, 30, 4))], air)
    d.set_leg("l", [(f(6), L(-14, 4, 4, 14, 34)), (f(9), L(-16, 5, 5, 34, 32)), (f(12), L(-8, 6, 6, 48, 26)), (f(14), L(4, 7, 6, 46, 22)), (key, L(18, 8, 6, 36, 18)), (f(19), L(28, 8, 5, 28, 12)), (f(23), L(28, 7, 4, 24, 10)), (down, L(24, 6, 4, 26, 4))], air)
    root, contacts = land(d, up, down, 0.004, f(37), f(31.2), [f(3), f(30), f(33), f(36)])
    return finish("shot_jump", d, key=key, up=up, down=down, end=end, root=root, contacts=contacts, ball="r",
                  grip=[[0, "ball", "relaxed"], [round(key, 4), "open", "relaxed"], [f(19), "relaxed", "relaxed"]], source="CMU 127_25 + authored", views=(90, 0, 270))


@clip
def shot_stand():
    """shot with the feet on the floor: left foot planted, the hips open first, whip, the right leg comes through"""
    key, end, dur = f(11), f(27), f(34)
    d = mocap("124_01", 3.0, 4.7)
    b = d.ball_in("r")
    i = int(0.70 * au.RATE)
    v = b[i + 3] - b[i - 3]
    d.turn(-np.degrees(np.arctan2(v[0], v[2])))
    d = d.warp([(0.333, 0.0), (0.70, key), (1.25, end), (1.55, dur)], dur)
    d.move([(0, 0, 0.0, 0), (f(6), 0, 0.05, 0), (f(9), 0, 0.10, 0), (key, 0, 0.11, 0), (f(16), 0, 0.07, 0), (end, 0, 0.02, 0)])
    d.add("chest", [(0, 0, 0, 0), (f(8), 0, -4, -4), (key, 4, -7, -8), (f(14), 0, -10, -2), (f(20), 0, -14, 0), (end, 0, -20, 0), (dur, 0, -26, 0)])
    d.set_arm("r", [(0, A(62, -10, 40, 62, 5)), (f(3), A(82, -28, 60, 62, 5, -10)), (f(5), A(96, -34, 84, 80, 0, -20))] + whip(key, first=-4) + [(dur, A(20, 10, 0, 70, 5, 0))])
    d.plant("l", f(7), dur, z=float(np.median(d.fk()[1][int(f(9) * au.RATE):int(f(16) * au.RATE), au.IDX["ball_l"], 2])) - 0.14, flat=(f(8), dur), ramp=(0.12, 0.05))
    support(d, f(6.5), f(30))
    root = follow(d, [f(4), f(8), key, f(16), f(22), end])
    return finish("shot_stand", d, key=key, end=end, root=root, contacts={"l": [[f(7), dur]], "r": [[0, f(6.5)], [f(30), dur]]}, ball="r",
                  grip=[[0, "ball", "relaxed"], [round(key, 4), "open", "relaxed"], [f(14), "relaxed", "relaxed"]], source="CMU 124_01 + authored", views=(90, 0, 270))


def jump_base(take, pairs, dur, at):
    """running jump of the motion capture on the left foot, turned so that the hips face the goal at `at` seconds of the take; pairs = [(time in the take, time in the clip)]"""
    t0 = min(p[0] for p in pairs) - 0.05
    d = mocap(take, max(0, t0), max(p[0] for p in pairs) + 0.35)
    t0 = max(0, t0)
    d.turn(-au.yaw_of(d.pel)[int(round((at - t0) * au.RATE))])
    return d.warp([(a - t0, b) for a, b in pairs], dur)


def land(d, up, down, touch, last, right_up, root_times):
    """flight on a parabola, then the feet are locked during their contacts: left foot from `touch` to the take-off, both feet at the landing,
    the right one leaves at `right_up` for the next step, the left one stays until `last`. -> path of the root, contacts"""
    root = follow(d, root_times, up, down)
    flight(d, up, down, au.travel_at(root, d.t))
    contacts = {"l": [[touch, up - 0.012], [down, last]], "r": [[down + 0.02, right_up]]}
    for s in "lr":
        for a, b in contacts[s]:
            d.plant(s, a, b, ramp=(0.04, 0.04))
    d.floor()
    return root, contacts


@clip
def shot_jump_2():
    """jump shot over the block: more vertical, both legs folded behind him, the arm waits at the top, late and high release"""
    up, key, down, end, dur = f(6), f(17), f(28), f(34), f(41)
    d = jump_base("127_28", [(0.24, 0.0), (0.495, up), (0.73, f(16.5)), (1.012, down), (1.32, dur)], dur, 0.41)
    d.turn_to("pel", [(0, -8, 8, 2), (f(3), -14, 5, 3), (up, -28, -2, 4), (f(9.5), -44, -6, 3), (f(13), -40, -7, 1), (f(14.5), -20, -3, -3), (f(16), 2, 5, -7), (key, 8, 10, -8), (f(19), 15, 17, -7), (f(22), 14, 17, -3), (down, 6, 11, 0), (f(33), 0, 8, 0), (dur, -2, 7, 0)])
    d.turn_to("chest", [(0, -14, 12, 3), (f(3), -34, 6, 5), (up, -60, -5, 7), (f(9.5), -86, -13, 6), (f(13), -82, -16, 2), (f(14), -72, -14, -2), (f(15), -47, -7, -8), (f(16), -14, 7, -15), (key, 13, 22, -19), (f(18), 28, 34, -17), (f(19), 37, 41, -12),
                         (f(21), 42, 40, -4), (f(24), 34, 32, 0), (down, 20, 24, 0), (f(33), 5, 15, 0), (dur, -4, 11, 0)])
    d.turn_to("head", [(0, 0, 0, 0), (up, -12, -7, 3), (f(13), -18, -6, 3), (f(16), -5, 2, -5), (key, 0, 5, -8), (f(21), 6, 10, -3), (down, 2, 9, 0), (dur, 0, 4, 0)], smooth=0.03)
    d.set_arm("r", [(0, A(40, 52, 24, 98, 5)), (f(2), A(56, 48, 44, 100, 10, -8)), (f(4), A(84, 26, 74, 96, 5, -16)), (up, A(103, -4, 96, 92, 0, -20)), (f(9), A(108, -34, 104, 90, 0, -24))] + whip(key, lift=8, back=1.08, first=-4) + [(dur, A(22, -10, 0, 82, 5, 0))])
    d.set_arm("l", [(0, A(42, 62, 6, 90, 10)), (f(2), A(62, 66, 26, 82, 20)), (f(4), A(92, 62, 40, 58, 35)), (up, A(108, 54, 38, 36, 45)), (f(10), A(106, 46, 28, 18, 50)), (f(13), A(100, 40, 22, 24, 45)), (f(14.5), A(76, 30, 16, 60, 25)), (f(16), A(52, 8, 10, 98, 8)),
                    (key, A(42, -14, 5, 110, 0)), (f(19), A(42, -46, 0, 96, 0)), (f(22), A(48, -46, 0, 70, 5)), (down, A(50, -18, 0, 56, 10)), (f(33), A(32, 0, 0, 68, 5)), (dur, A(20, 10, 0, 80, 5))])
    air = window(d.t, f(8), f(25), 0.08, 0.10)
    d.set_leg("r", [(f(6), L(66, 20, 12, 84, 14)), (f(8.5), L(58, 26, 14, 92, 18)), (f(11.5), L(20, 24, 12, 100, 26)), (f(14), L(-4, 20, 10, 94, 30)), (f(15.5), L(-4, 17, 10, 80, 30)), (key, L(8, 14, 9, 58, 26)), (f(20), L(18, 11, 8, 38, 20)), (f(24), L(24, 9, 6, 28, 12)), (down, L(28, 8, 6, 28, 4))], air)
    d.set_leg("l", [(f(6), L(-14, 4, 4, 14, 34)), (f(8.5), L(-18, 6, 5, 44, 32)), (f(11.5), L(-15, 9, 6, 78, 30)), (f(14), L(-10, 10, 6, 88, 28)), (f(15.5), L(0, 10, 6, 74, 26)), (key, L(18, 9, 6, 52, 20)), (f(20), L(32, 9, 5, 32, 12)), (f(24), L(28, 7, 4, 24, 8)), (down, L(24, 6, 4, 26, 4))], air)
    root, contacts = land(d, up, down, f(1.6), f(38), f(32.4), [f(3), f(31), f(34), f(37)])
    return finish("shot_jump_2", d, key=key, up=up, down=down, end=end, root=root, contacts=contacts, ball="r",
                  grip=[[0, "ball", "relaxed"], [round(key, 4), "open", "relaxed"], [f(20), "relaxed", "relaxed"]], source="CMU 127_28 + authored", views=(90, 0, 270))


@clip
def shot_wing():
    """wing shot: long jump towards the goal from the left foot, the trunk leans to the right to open the angle, late release"""
    up, key, down, end, dur = f(6), f(17), f(29), f(36), f(42)
    d = jump_base("127_25", [(0.21, 0.0), (0.525, up), (0.80, f(17)), (1.115, down), (1.45, dur)], dur, 0.42)
    d.turn_to("pel", [(0, -6, 8, 2), (f(3), -10, 5, 4), (up, -18, 0, 8), (f(10), -34, -2, 12), (f(13.5), -34, -3, 13), (f(15), -16, 1, 9), (key, 6, 9, 3), (f(19), 15, 15, 1), (f(22), 15, 15, 0), (down, 5, 10, 0), (f(34), 0, 8, 0), (dur, -2, 7, 0)])
    d.turn_to("chest", [(0, -12, 12, 3), (f(3), -26, 8, 8), (up, -46, 2, 16), (f(10), -72, -5, 23), (f(13), -74, -7, 22), (f(14), -64, -5, 19), (f(15), -40, 0, 14), (f(16), -10, 11, 6), (key, 13, 23, 0), (f(18), 28, 33, -3), (f(19), 37, 39, -3),
                         (f(21), 40, 38, 0), (f(24), 32, 31, 0), (down, 18, 23, 0), (f(34), 5, 15, 0), (dur, -4, 11, 0)])
    d.turn_to("head", [(0, 0, 0, 0), (up, -8, -4, 6), (f(13), -14, -2, 8), (f(16), -4, 4, 3), (key, 0, 6, 0), (f(21), 5, 10, 0), (down, 2, 9, 0), (dur, 0, 4, 0)], smooth=0.03)
    d.set_arm("r", [(0, A(38, 40, 28, 96, 5)), (f(3), A(62, 14, 50, 92, 5, -8)), (up, A(94, -8, 84, 80, 0, -14)), (f(9), A(112, -26, 100, 74, 0, -20)), (f(11.5), A(112, -34, 104, 82, 0, -26))] + whip(key, lift=5, back=1.0, first=-4) + [(dur, A(22, -10, 0, 82, 5, 0))])
    d.set_arm("l", [(0, A(42, 60, 6, 88, 10)), (f(3), A(72, 60, 26, 64, 20)), (up, A(96, 50, 30, 40, 40)), (f(10), A(100, 38, 25, 26, 50)), (f(13), A(92, 34, 20, 30, 45)), (f(14.5), A(74, 26, 14, 58, 25)), (f(16), A(54, 6, 8, 92, 8)),
                    (key, A(46, -14, 4, 102, 0)), (f(19), A(50, -44, 0, 84, 0)), (f(22), A(58, -46, 0, 58, 5)), (down, A(54, -18, 0, 50, 10)), (f(34), A(32, 0, 0, 68, 5)), (dur, A(20, 10, 0, 80, 5))])
    air = window(d.t, f(8), f(26), 0.08, 0.10)
    d.set_leg("r", [(f(6), L(86, 18, 10, 92, 10)), (f(9), L(88, 26, 14, 84, 14)), (f(12), L(74, 30, 16, 74, 18)), (f(14.5), L(46, 26, 14, 72, 22)), (key, L(14, 18, 10, 62, 26)), (f(19.5), L(-2, 12, 8, 48, 28)), (f(24), L(10, 9, 6, 32, 18)), (down, L(28, 8, 6, 30, 4))], air)
    d.set_leg("l", [(f(6), L(-20, 4, 4, 12, 36)), (f(9), L(-28, 8, 6, 34, 36)), (f(12), L(-26, 10, 8, 56, 32)), (f(14.5), L(-10, 10, 8, 62, 28)), (key, L(16, 9, 6, 48, 20)), (f(19.5), L(32, 9, 5, 34, 12)), (f(24), L(30, 7, 4, 26, 8)), (down, L(24, 6, 4, 26, 4))], air)
    root, contacts = land(d, up, down, f(2.2), f(39), f(33.2), [f(3), f(32), f(35), f(38)])
    return finish("shot_wing", d, key=key, up=up, down=down, end=end, root=root, contacts=contacts, ball="r",
                  grip=[[0, "ball", "relaxed"], [round(key, 4), "open", "relaxed"], [f(20), "relaxed", "relaxed"]], source="CMU 127_25 + authored", views=(90, 0, 270))


@clip
def shot_wing_2():
    """wing shot round the goalkeeper: the trunk falls to the right, the arm goes low and wide, the wrist gives the spin"""
    up, key, down, end, dur = f(6), f(18), f(29), f(36), f(42)
    d = jump_base("127_28", [(0.23, 0.0), (0.495, up), (0.74, f(17)), (1.012, down), (1.34, dur)], dur, 0.41)
    d.turn_to("pel", [(0, -6, 8, 2), (f(3), -8, 6, 5), (up, -14, 2, 10), (f(10), -24, 0, 17), (f(14.5), -24, 0, 20), (f(16.5), -6, 5, 18), (key, 8, 10, 15), (f(20), 16, 14, 10), (f(23), 14, 14, 5), (down, 5, 10, 0), (f(34), 0, 8, 0), (dur, -2, 7, 0)])
    d.turn_to("chest", [(0, -10, 12, 4), (f(3), -20, 10, 10), (up, -36, 5, 20), (f(10), -58, 2, 32), (f(14), -62, 3, 38), (f(15), -54, 5, 38), (f(16), -34, 9, 37), (f(17), -8, 15, 34), (key, 13, 21, 31), (f(19), 26, 26, 27), (f(20), 34, 29, 22),
                         (f(22), 38, 30, 13), (f(25), 30, 27, 4), (down, 18, 22, 0), (f(34), 5, 15, 0), (dur, -4, 11, 0)])
    d.turn_to("head", [(0, 0, 0, 0), (up, -6, -2, 7), (f(14), -10, 2, 14), (f(17), -2, 5, 12), (key, 0, 6, 10), (f(22), 5, 10, 4), (down, 2, 9, 0), (dur, 0, 4, 0)], smooth=0.03)
    d.set_arm("r", [(0, A(38, 40, 28, 96, 5)), (f(3), A(60, 14, 48, 90, 5, -8)), (up, A(88, -8, 74, 72, 0, -14)), (f(9), A(100, -24, 88, 62, -10, -20)), (f(12), A(99, -34, 96, 74, -20, -26)), (f(14.5), A(97, -36, 108, 86, -30, -30)), (f(16), A(97, -26, 132, 88, -36, -34)),
                    (f(17), A(98, -6, 134, 70, -40, -26)), (key, A(98, 16, 112, 38, -46, 2)), (f(19), A(94, 36, 70, 16, -30, 30)), (f(20), A(86, 54, 36, 14, 5, 34)), (f(22), A(68, 78, 12, 30, 35, 20)), (f(25), A(48, 82, 5, 46, 35, 10)), (down, A(38, 58, 0, 60, 20, 5)), (f(34), A(26, 18, 0, 78, 10, 0)), (dur, A(22, -10, 0, 82, 5, 0))])
    d.set_arm("l", [(0, A(42, 60, 6, 88, 10)), (f(3), A(70, 58, 24, 64, 20)), (up, A(96, 44, 28, 40, 40)), (f(10), A(112, 24, 25, 24, 50)), (f(14), A(116, 16, 20, 24, 45)), (f(16.5), A(96, 6, 12, 46, 25)), (key, A(78, -8, 6, 66, 10)), (f(20), A(66, -28, 0, 70, 5)),
                    (f(23), A(62, -34, 0, 56, 5)), (down, A(54, -14, 0, 50, 10)), (f(34), A(32, 0, 0, 68, 5)), (dur, A(20, 10, 0, 80, 5))])
    air = window(d.t, f(8), f(26), 0.08, 0.10)
    d.set_leg("r", [(f(6), L(80, 14, 8, 90, 10)), (f(9), L(80, 16, 10, 92, 14)), (f(12), L(64, 16, 12, 92, 18)), (f(15), L(40, 14, 12, 88, 22)), (key, L(12, 10, 10, 70, 26)), (f(20.5), L(2, 8, 8, 50, 26)), (f(25), L(14, 8, 6, 32, 16)), (down, L(28, 8, 6, 30, 4))], air)
    d.set_leg("l", [(f(6), L(-18, 8, 4, 12, 36)), (f(9), L(-24, 18, 6, 30, 36)), (f(12), L(-20, 24, 8, 48, 32)), (f(15), L(-6, 24, 8, 56, 28)), (key, L(16, 20, 6, 46, 20)), (f(20.5), L(30, 14, 5, 34, 12)), (f(25), L(28, 8, 4, 26, 8)), (down, L(24, 6, 4, 26, 4))], air)
    root, contacts = land(d, up, down, f(1.6), f(39), f(33.2), [f(3), f(32), f(35), f(38)])
    return finish("shot_wing_2", d, key=key, up=up, down=down, end=end, root=root, contacts=contacts, ball="r",
                  grip=[[0, "ball", "relaxed"], [round(key, 4), "open", "relaxed"], [f(21), "relaxed", "relaxed"]], source="CMU 127_28 + authored", views=(90, 0, 270))


@clip
def shot_kempa():
    """alley-oop: the ball is taken with both hands at the top of the jump, cocked at once and thrown before the landing"""
    up, take, key, down, end, dur = f(5), f(11), f(19), f(29), f(36), f(42)
    d = jump_base("127_25", [(0.22, 0.0), (0.525, up), (0.80, f(17)), (1.115, down), (1.45, dur)], dur, 0.42)
    d.turn_to("pel", [(0, -2, 8, 0), (up, -6, 0, 2), (take, -10, -4, 2), (f(14.5), -34, -5, 2), (f(16.5), -26, -2, 0), (f(18), -2, 5, -6), (key, 8, 10, -8), (f(21), 14, 17, -7), (f(24), 13, 17, -3), (down, 6, 12, 0), (f(34), 0, 8, 0), (dur, -2, 7, 0)])
    d.turn_to("chest", [(0, -4, 12, 0), (f(3), -4, 4, 1), (up, -6, -6, 2), (take, -14, -13, 2), (f(13), -48, -12, 2), (f(15), -74, -11, 1), (f(16), -70, -10, -2), (f(17), -46, -4, -8), (f(18), -14, 8, -15), (key, 13, 23, -18), (f(20), 28, 34, -16), (f(21), 37, 40, -11),
                         (f(23), 41, 39, -3), (f(26), 32, 31, 0), (down, 20, 24, 0), (f(34), 5, 15, 0), (dur, -4, 11, 0)])
    d.turn_to("head", [(0, 0, -6, 0), (up, 0, -20, 0), (take, -2, -24, 0), (f(15), -14, -8, 2), (f(18), -4, 2, -5), (key, 0, 5, -8), (f(23), 6, 10, -3), (down, 2, 9, 0), (dur, 0, 4, 0)], smooth=0.03)
    d.set_arm("r", [(0, A(44, 70, 40, 96, 20)), (f(3), A(96, 74, 70, 74, 30)), (up, A(126, 64, 84, 46, 35)), (take, A(134, 54, 96, 40, 30, -20)), (f(13), A(122, 6, 104, 74, 10, -24)), (f(15), A(106, -34, 112, 92, 0, -28))] + whip(key, back=1.0, first=-3) + [(dur, A(22, -10, 0, 82, 5, 0))])
    d.set_arm("l", [(0, A(44, 70, 40, 96, 20)), (f(3), A(96, 74, 70, 74, 30)), (up, A(126, 64, 84, 46, 35)), (take, A(134, 54, 96, 40, 30, -20)), (f(13), A(112, 58, 52, 40, 40)), (f(15), A(98, 48, 28, 28, 50)), (f(16.5), A(80, 34, 16, 54, 25)), (f(18), A(54, 8, 8, 96, 8)),
                    (key, A(42, -14, 5, 108, 0)), (f(21), A(42, -46, 0, 94, 0)), (f(24), A(48, -46, 0, 70, 5)), (down, A(50, -18, 0, 56, 10)), (f(34), A(32, 0, 0, 68, 5)), (dur, A(20, 10, 0, 80, 5))])
    # both hands on the ball at the take, at the same place whatever the trunk does
    W, P = d.fk()
    top = np.array([0.0, 1.21, 0.27]) + d.pos
    both = window(d.t, f(9), f(11.5), 0.11, 0.05)
    # the hands wait a little wider than the ball, then close on it
    gap = np.interp(d.t, [f(6), f(9.5), take], [0.12, 0.05, 0.0])[:, None]
    d.hold_ball("r", top, (0.66, 0.05, 0.75), (0.18, 0.95, 0.3), both, gap, (-0.9, -0.4, 0.4))
    ball = np.where((d.t < take)[:, None], top, d.ball_in("r"))
    d.hold_ball("l", ball, (-0.66, 0.05, 0.75), (-0.18, 0.95, 0.3), window(d.t, f(9), f(12), 0.11, 0.06), gap, (0.9, -0.4, 0.4))
    air = window(d.t, f(7), f(26), 0.08, 0.10)
    d.set_leg("r", [(f(5), L(80, 18, 10, 92, 12)), (f(8), L(80, 24, 12, 92, 16)), (f(12), L(52, 24, 12, 92, 22)), (f(15), L(22, 22, 12, 92, 28)), (f(17), L(4, 19, 10, 82, 30)), (key, L(8, 15, 9, 58, 26)), (f(22), L(14, 11, 8, 40, 22)), (f(25.5), L(22, 9, 6, 30, 14)), (down, L(28, 8, 6, 30, 4))], air)
    d.set_leg("l", [(f(5), L(-16, 4, 4, 14, 36)), (f(8), L(-20, 7, 5, 40, 34)), (f(12), L(-14, 9, 6, 66, 30)), (f(15), L(-10, 10, 6, 74, 28)), (f(17), L(2, 10, 6, 66, 26)), (key, L(20, 9, 6, 48, 20)), (f(22), L(32, 9, 5, 32, 12)), (f(25.5), L(28, 7, 4, 26, 8)), (down, L(24, 6, 4, 26, 4))], air)
    root, contacts = land(d, up, down, f(1.8), f(39), f(33.2), [f(2.5), f(32), f(35), f(38)])
    return finish("shot_kempa", d, key=key, up=up, down=down, end=end, root=root, take=round(take, 4), contacts=contacts, ball=[[round(take, 4), "r"], [round(key, 4), ""]],
                  grip=[[0, "cup", "cup"], [round(take, 4), "ball", "cup"], [f(13), "ball", "relaxed"], [round(key, 4), "open", "relaxed"], [f(22), "relaxed", "relaxed"]], source="CMU 127_25 + authored", views=(90, 0, 270))


@clip
def shot_hip():
    """shot from the run at the height of the hip, under the arms of the defenders: left foot in front, the trunk falls to the right, the arm sweeps forward"""
    key, end, dur = f(8), f(22), f(28)
    root = [(0, 0, 0), (f(4), 0, 0.43), (key, 0, 0.80), (f(12), 0, 1.09), (f(16), 0, 1.30), (end, 0, 1.52), (dur, 0, 1.66)]
    d = Dense(int(round(dur * au.RATE)) + 1)
    d.go_to([(0, 0, 0.93, -0.02), (f(2), 0, 0.90, -0.05), (f(4), -0.01, 0.865, -0.10), (f(6), -0.02, 0.85, -0.05), (key, -0.03, 0.85, 0.02), (f(11), -0.02, 0.865, 0.07), (f(15), 0, 0.90, 0.04), (f(19), 0, 0.93, 0.0), (end, 0, 0.95, 0), (dur, 0, 0.96, 0)])
    d.pos += au.travel_at(root, d.t)
    d.turn_to("pel", [(0, -26, 9, 3), (f(3), -50, 10, 6), (f(4.5), -44, 13, 9), (f(6.5), -10, 14, 14), (key, 8, 14, 16), (f(10.5), 22, 21, 12), (f(14), 16, 20, 5), (f(18), 4, 13, 1), (end, 0, 9, 0), (dur, -2, 8, 0)])
    d.turn_to("chest", [(0, -46, 15, 6), (f(3), -84, 17, 12), (f(4.5), -82, 21, 17), (f(5.5), -66, 23, 22), (f(6.5), -34, 21, 28), (f(7.5), -4, 17, 32), (key, 9, 17, 33), (f(9), 27, 23, 29), (f(10), 39, 29, 23), (f(12), 47, 33, 13), (f(15), 34, 28, 5), (f(18), 14, 18, 1), (end, 3, 13, 0), (dur, -3, 11, 0)])
    d.turn_to("head", [(0, -6, 2, 0), (f(4), -14, 4, 6), (key, 0, 10, 10), (f(12), 8, 14, 5), (f(18), 3, 7, 0), (dur, 0, 4, 0)], smooth=0.03)
    d.set_leg("l", [(0, L(48, 6, 4, 62, 6)), (f(2.5), L(44, 7, 6, 24, -4)), (f(4), F(0.09, 0.93, 4, pitch=-14, knee=6)), (f(5), F(0.09, 0.93, 4, knee=8)), (key, F(0.09, 0.93, 4, knee=6)), (f(11), F(0.09, 0.93, 4, pitch=16, knee=2)), (f(14), F(0.09, 0.93, 4, pitch=46, knee=0)),
                    (f(16), L(4, 6, 5, 62, 24)), (f(19), L(34, 6, 5, 58, 6)), (f(22), F(0.12, 1.92, 4, pitch=-6, knee=4)), (f(23.5), F(0.12, 1.92, 4, knee=6)), (dur, F(0.12, 1.92, 4, knee=6))])
    d.set_leg("r", [(0, F(-0.12, -0.30, -30, pitch=30, knee=6)), (f(2), F(-0.12, -0.30, -34, pitch=52, knee=6)), (f(4), L(-16, 14, 14, 36, 34)), (f(6), L(-12, 16, 14, 48, 34)), (key, L(-8, 15, 12, 58, 34)), (f(10.5), L(6, 14, 10, 68, 26)), (f(13), L(36, 12, 8, 60, 8)),
                    (f(15.5), F(-0.13, 1.56, -6, pitch=-8, knee=6)), (f(17), F(-0.13, 1.56, -6, knee=8)), (f(21), F(-0.13, 1.56, -6, pitch=14, knee=4)), (f(24), F(-0.13, 1.56, -6, pitch=44, knee=2)), (dur, L(10, 8, 6, 46, 14))])
    # elbow close to the body, the forearm trails behind it and sweeps flat like a forehand: the ball stays between the hip and the chest
    d.set_arm("r", [(0, A(42, -6, 14, 84, 5)), (f(2), A(40, -30, 32, 66, 0, -12)), (f(4), A(42, -44, 60, 56, -5, -24)), (f(5.5), A(44, -38, 82, 66, -8, -34)), (f(6.4), A(47, -22, 95, 76, -8, -37)), (f(7.2), A(54, -4, 99, 66, -6, -32)), (key, A(66, 18, 86, 38, 0, -5)),
                    (f(9), A(86, 42, 58, 12, 25, 30)), (f(10), A(97, 62, 30, 12, 50, 36)), (f(12), A(88, 86, 10, 30, 50, 20)), (f(15), A(54, 84, 4, 48, 40, 10)), (f(18), A(34, 48, 0, 64, 18, 5)), (end, A(24, 6, 0, 80, 5, 0)), (dur, A(22, -14, 0, 84, 5, 0))], late=0.014)
    d.set_arm("l", [(0, A(48, 58, 10, 78, 15)), (f(3), A(76, 56, 20, 48, 30)), (f(5), A(74, 40, 16, 50, 28)), (key, A(56, 0, 6, 84, 10)), (f(11), A(56, -34, 2, 78, 5)), (f(15), A(44, -26, 0, 70, 5)), (end, A(26, 8, 0, 80, 5)), (dur, A(24, 22, 0, 84, 5))])
    d.plant("l", f(4.6), f(12), ramp=(0.03, 0.05), flat=(f(5), f(9))).floor()
    return finish("shot_hip", d, key=key, end=end, root=root, contacts={"l": [[f(4), f(12)], [f(22), dur]], "r": [[0, f(1.5)], [f(15.5), f(24)]]}, ball="r",
                  grip=[[0, "ball", "relaxed"], [round(key, 4), "open", "relaxed"], [f(12), "relaxed", "relaxed"]], source="authored", views=(90, 0, 270))


@clip
def shot_dive():
    """diving shot of the pivot: he turns, both legs push, the body stretches above the goal area, the ball leaves before the hands touch the floor, slide on the chest"""
    up, key, down, end, dur = f(4), f(11), f(19), f(35), f(40)
    root = [(0, 0, 0), (up, 0, 0.26), (down, 0, 1.44), (f(23), 0, 1.72), (f(28), 0, 1.86), (dur, 0, 1.90)]
    d = Dense(int(round(dur * au.RATE)) + 1)
    # frame of the player, the travel is added below
    d.go_to([(0, 0, 0.84, -0.08), (f(1.5), 0, 0.77, -0.08), (up, 0, 0.90, 0.0), (f(7), 0, 0.90, 0.02), (key, 0, 0.77, 0.0), (f(15), 0, 0.52, -0.02), (down, 0, 0.29, -0.03), (f(21.5), 0, 0.17, -0.02), (f(26), 0, 0.155, 0.0), (dur, 0, 0.155, 0.0)])
    d.turn_to("pel", [(0, -64, 16, 0), (f(2), -40, 26, 2), (up, -16, 40, 3), (f(7), -14, 54, 4), (f(9.5), -4, 57, 2), (key, 6, 61, 0), (f(15), 10, 75, 0), (down, 8, 83, 0), (f(22), 5, 88, 0), (dur, 3, 89, 0)])
    d.turn_to("chest", [(0, -92, 24, 2), (f(2), -76, 32, 4), (up, -58, 36, 6), (f(7), -62, 40, 6), (f(8.5), -54, 40, 2), (f(9.5), -34, 43, -5), (f(10.4), -7, 49, -9), (key, 9, 54, -9), (f(12), 24, 63, -6), (f(13), 31, 70, -2), (f(15), 30, 78, 2), (down, 16, 82, 3), (f(22), 8, 86, 0), (dur, 5, 86, 0)])
    d.turn_to("head", [(0, -30, 8, 0), (up, -20, 14, 2), (f(9), -10, 22, 0), (key, 0, 30, -2), (f(15), 6, 42, 0), (down, 4, 48, 0), (f(22), 2, 58, 0), (f(28), 2, 52, 0), (dur, 2, 54, 0)], smooth=0.03)
    d.set_leg("l", [(0, F(0.14, 0.12, -34, knee=14)), (f(1.5), F(0.14, 0.12 - 0.09, -30, pitch=8, knee=12)), (f(3), F(0.14, 0.12 - 0.19, -22, pitch=34, knee=8)), (up, F(0.14, 0.12 - 0.28, -16, y=0.02, pitch=58, knee=4)), (f(6.5), L(-16, 8, 5, 26, 44)), (key, L(-10, 9, 6, 48, 40)), (f(15), L(0, 10, 8, 54, 40)), (down, L(4, 11, 10, 46, 42)),
                    (f(22), L(2, 13, 12, 36, 46)), (f(27), L(2, 14, 14, 20, 48)), (dur, L(2, 14, 14, 17, 48))])
    d.set_leg("r", [(0, F(-0.16, -0.24, -78, knee=12)), (f(1.5), F(-0.16, -0.33, -70, pitch=16, knee=10)), (f(3), F(-0.16, -0.43, -56, pitch=44, knee=6)), (up, L(8, 16, 12, 52, 34)), (f(7), L(14, 24, 14, 74, 28)), (key, L(-6, 20, 12, 56, 36)), (f(15), L(-10, 15, 10, 34, 44)), (down, L(-4, 14, 10, 34, 44)),
                    (f(22), L(-2, 15, 12, 26, 46)), (f(27), L(2, 16, 14, 14, 48)), (dur, L(2, 16, 14, 12, 48))])
    d.pos += au.travel_at(root, d.t)
    floor_hand = lambda x, z, y=0.055: H(wrist=(x, y, z), palm=(0, -1, 0.1), fingers=(-0.12 * np.sign(x), 0.05, 1), pole=(np.sign(x), 0.35, -0.3), frame="world")
    d.set_arm("r", [(0, A(46, 40, 20, 104, 10)), (f(2), A(66, 0, 50, 98, 5, -10)), (up, A(88, -22, 78, 92, 0, -16)), (f(6), A(100, -33, 98, 90, 0, -24))] + whip(key, first=-4, last=2, pre=0.8, early=0.45) + [(f(14.5), A(100, 72, 12, 24, 40, 8)), (f(17), floor_hand(-0.33, 1.26 + 0.70, 0.13)), (down, floor_hand(-0.34, 1.44 + 0.70)), (f(22), floor_hand(-0.36, 1.68 + 0.70)), (f(28), floor_hand(-0.33, 1.86 + 0.74)), (dur, floor_hand(-0.33, 1.90 + 0.74))])
    d.set_arm("l", [(0, A(46, 56, 10, 98, 10)), (f(2), A(66, 60, 26, 72, 25)), (up, A(90, 56, 30, 42, 40)), (f(7), A(100, 42, 25, 28, 45)), (f(9.5), A(80, 30, 16, 58, 25)), (key, A(70, 30, 12, 74, 20)), (f(13.5), A(86, 52, 14, 52, 30)), (f(17), floor_hand(0.34, 1.26 + 0.60, 0.10)), (down, floor_hand(0.36, 1.44 + 0.62)),
                    (f(22), floor_hand(0.38, 1.68 + 0.64)), (f(28), floor_hand(0.36, 1.86 + 0.72)), (dur, floor_hand(0.36, 1.90 + 0.72))])
    d.floor()
    return finish("shot_dive", d, key=key, up=up, down=down, end=end, root=root, contacts={"l": [[0, up]], "r": [[0, f(3)]]}, ball="r",
                  grip=[[0, "ball", "relaxed"], [round(key, 4), "open", "relaxed"], [f(16), "open", "open"]], source="authored", views=(90, 0, 270))


@clip
def shot_7m():
    """7 m throw: the left foot does not leave the floor, the weight rocks back then forward, full whip, the right leg comes through at the end"""
    key, end, dur = f(13), f(28), f(34)
    d = Dense(int(round(dur * au.RATE)) + 1)
    d.go_to([(0, 0.0, 0.955, -0.06), (f(3), -0.03, 0.945, -0.11), (f(6), -0.06, 0.915, -0.16), (f(9), -0.03, 0.905, -0.07), (f(11), 0.01, 0.92, 0.06), (key, 0.03, 0.935, 0.16), (f(16), 0.04, 0.94, 0.24), (f(19), 0.04, 0.925, 0.26), (f(23), 0.0, 0.93, 0.22), (end, -0.02, 0.955, 0.16), (dur, -0.02, 0.97, 0.14)])
    d.turn_to("pel", [(0, -42, 4, 1), (f(4), -58, 3, 3), (f(7), -72, 3, 4), (f(9), -62, 4, 3), (f(11), -26, 8, 0), (f(12.2), -4, 12, -4), (key, 7, 15, -6), (f(15), 18, 20, -5), (f(18), 22, 22, -2), (f(22), 12, 15, 0), (end, 4, 9, 0), (dur, 1, 8, 0)])
    d.turn_to("chest", [(0, -62, 1, 2), (f(4), -80, -2, 5), (f(7), -98, -6, 8), (f(9), -96, -7, 6), (f(10), -84, -6, 2), (f(11), -54, -1, -5), (f(12), -18, 10, -13), (key, 11, 23, -17), (f(14), 28, 34, -15), (f(15), 38, 41, -11), (f(17), 46, 43, -5), (f(20), 40, 34, 0), (f(24), 18, 20, 0), (end, 6, 14, 0), (dur, 2, 11, 0)])
    d.turn_to("head", [(0, -6, 0, 0), (f(8), -14, -3, 3), (f(12), -4, 3, -4), (key, 0, 6, -7), (f(17), 6, 11, -3), (f(23), 3, 8, 0), (dur, 0, 3, 0)], smooth=0.03)
    d.set_leg("l", [(0, F(0.09, 0.30, 2, knee=6)), (key, F(0.09, 0.30, 2, knee=6)), (dur, F(0.09, 0.30, 2, knee=6))])
    d.set_leg("r", [(0, F(-0.17, -0.34, -60, knee=8)), (f(7), F(-0.17, -0.34, -62, knee=10)), (f(9.5), F(-0.17, -0.34, -54, pitch=12, knee=6)), (f(11.5), F(-0.17, -0.34, -34, pitch=44, knee=2)), (key, F(-0.17, -0.32, -22, y=0.02, pitch=66, knee=0)), (f(15), L(-20, 14, 10, 54, 34)), (f(17), L(-4, 14, 10, 74, 28)), (f(19.5), L(32, 12, 8, 66, 10)),
                    (f(22.5), F(-0.17, 0.42, -8, pitch=-6, knee=6)), (f(24), F(-0.17, 0.42, -8, knee=8)), (dur, F(-0.17, 0.42, -8, knee=8))])
    d.set_arm("r", [(0, A(88, -20, 82, 88, 0, -16)), (f(4), A(94, -30, 86, 84, 0, -20)), (f(7.5), A(98, -36, 88, 80, 0, -20))] + whip(key, back=1.05, first=-4, early=0.15) + [(dur, A(24, 6, 0, 80, 5, 0))])
    d.set_arm("l", [(0, A(82, 64, 26, 42, 35)), (f(5), A(92, 62, 28, 26, 42)), (f(8.5), A(97, 56, 26, 20, 45)), (f(10.5), A(80, 36, 18, 50, 28)), (f(12), A(56, 8, 8, 92, 10)), (key, A(44, -14, 4, 108, 0)), (f(16), A(42, -44, 0, 94, 0)), (f(20), A(44, -36, 0, 72, 5)), (end, A(28, 0, 0, 72, 5)), (dur, A(24, 8, 0, 76, 5))])
    d.plant("l", 0, dur, flat=(0, f(26))).plant("r", 0, f(8), ramp=(0, 0.06), flat=(0, f(7))).floor()
    return finish("shot_7m", d, key=key, end=end, contacts={"l": [[0, dur]], "r": [[0, f(12.5)], [f(23), dur]]}, ball="r",
                  grip=[[0, "ball", "relaxed"], [round(key, 4), "open", "relaxed"], [f(16), "relaxed", "relaxed"]], source="authored", views=(90, 0, 270))


@clip
def pass_jump():
    """pass at the top of a small jump: shorter swing than a shot, the arm stops in the direction of the receiver"""
    up, key, down, end, dur = f(4), f(12), f(22), f(28), f(34)
    d = jump_base("127_28", [(0.29, 0.0), (0.495, up), (0.73, f(13)), (1.012, down), (1.30, dur)], dur, 0.41)
    d.turn_to("pel", [(0, -10, 7, 1), (up, -20, 1, 2), (f(7.5), -28, -2, 1), (f(9.5), -18, 0, -1), (f(11), -2, 4, -4), (key, 5, 7, -5), (f(14), 11, 11, -4), (f(17), 10, 11, -1), (down, 4, 9, 0), (end, 0, 8, 0), (dur, -2, 7, 0)])
    d.turn_to("chest", [(0, -24, 9, 2), (f(2), -38, 3, 3), (up, -52, -3, 3), (f(7.5), -64, -7, 2), (f(8.7), -54, -6, -2), (f(10), -31, 0, -6), (f(11), -10, 7, -9), (key, 7, 14, -10), (f(13.5), 19, 21, -8), (f(15), 24, 24, -5), (f(17.5), 23, 23, -1), (down, 14, 18, 0), (end, 3, 12, 0), (dur, -4, 10, 0)])
    d.turn_to("head", [(0, -4, 0, 0), (up, -10, -4, 1), (f(8), -12, -3, 1), (f(11), -2, 2, -4), (key, 0, 4, -5), (f(16), 5, 8, -1), (dur, 0, 3, 0)], smooth=0.03)
    d.set_arm("r", [(0, A(52, 14, 38, 98, 5)), (f(2), A(76, -8, 62, 94, 5, -10)), (up, A(94, -22, 86, 92, 0, -16)), (f(7), A(100, -30, 100, 94, 0, -24))] + whip(key, back=0.7, lay=0.5, first=-3, last=11, tempo=1.62, post=0.8, across=0.75, snap=0.8, inside=9) + [(dur, A(22, -6, 0, 82, 5, 0))])
    d.set_arm("l", [(0, A(52, 66, 18, 70, 20)), (f(2), A(74, 62, 24, 52, 30)), (up, A(86, 54, 26, 36, 40)), (f(8), A(84, 46, 20, 34, 42)), (f(10), A(62, 28, 14, 68, 20)), (key, A(42, -4, 6, 100, 4)), (f(14.5), A(42, -34, 0, 90, 0)), (f(18), A(46, -32, 0, 70, 5)), (down, A(44, -12, 0, 62, 8)), (end, A(28, 0, 0, 72, 5)), (dur, A(20, 10, 0, 80, 5))])
    air = window(d.t, f(6), f(19), 0.08, 0.10)
    d.set_leg("r", [(f(4), L(56, 14, 10, 74, 14)), (f(6.5), L(50, 18, 12, 78, 18)), (f(9.5), L(24, 17, 10, 70, 24)), (key, L(10, 13, 9, 52, 24)), (f(15.5), L(12, 10, 7, 36, 20)), (f(19), L(20, 8, 6, 28, 12)), (down, L(26, 8, 6, 28, 4))], air)
    d.set_leg("l", [(f(4), L(-12, 4, 4, 14, 34)), (f(6.5), L(-14, 6, 5, 34, 30)), (f(9.5), L(-4, 8, 6, 48, 26)), (key, L(14, 8, 6, 40, 20)), (f(15.5), L(24, 8, 5, 28, 12)), (f(19), L(24, 7, 4, 24, 8)), (down, L(22, 6, 4, 26, 4))], air)
    root, contacts = land(d, up, down, 0.012, f(32), f(26), [f(2), f(25), f(28), f(31)])
    return finish("pass_jump", d, key=key, up=up, down=down, end=end, root=root, contacts=contacts, ball="r",
                  grip=[[0, "ball", "relaxed"], [round(key, 4), "open", "relaxed"], [f(16), "relaxed", "relaxed"]], source="CMU 127_28 + authored", views=(90, 0, 270))


@clip
def pass_stand():
    """short pass at shoulder height: half whip of the arm, the eyes on the receiver, weight on the left foot"""
    key, end, dur = f(6), f(14), f(20)
    d = stand(dur, lead=0.16, width=0.15)
    d.go_to([(0, 0, 0.975, -0.05), (f(2), 0, 0.965, -0.06), (key, 0, 0.965, 0.03), (f(9), 0, 0.965, 0.07), (end, 0, 0.97, 0.05), (dur, 0, 0.975, 0.03)])
    d.turn_to("pel", [(0, -13, 4, 0), (f(2), -15, 4, 0), (f(4.5), -4, 6, -1), (key, 5, 8, -2), (f(9), 10, 9, -1), (end, 6, 7, 0), (dur, 2, 6, 0)])
    d.turn_to("chest", [(0, -42, 3, 2), (f(1.6), -48, 1, 2), (f(3), -36, 3, -1), (f(4.6), -12, 8, -5), (key, 7, 13, -7), (f(7.7), 18, 17, -5), (f(9.7), 21, 17, -1), (end, 13, 13, 0), (dur, 3, 9, 0)])
    d.turn_to("head", [(0, -4, 0, 0), (f(3), -6, 0, 1), (key, 0, 4, -3), (f(9), 4, 6, 0), (dur, 0, 2, 0)], smooth=0.03)
    d.set_arm("r", [(0, A(84, -16, 74, 102, 0, -12))] + whip(key, lift=-6, back=0.62, lay=0.4, first=-2, last=11, tempo=1.75, post=0.65, across=0.72, snap=0.85, inside=14) + [(dur, A(24, 14, 0, 82, 8, 0))])
    d.set_arm("l", [(0, A(62, 62, 18, 62, 20)), (f(2), A(68, 58, 18, 52, 28)), (f(4), A(52, 46, 14, 76, 15)), (key, A(38, 14, 8, 98, 5)), (f(9), A(34, -12, 4, 96, 0)), (end, A(30, -4, 2, 82, 4)), (dur, A(24, 10, 0, 74, 5))])
    legs_of_a_pass(d, key, end, dur)
    return finish("pass_stand", d, key=key, end=end, contacts={"l": [[0, dur]], "r": [[0, dur]]}, ball="r", upper=True,
                  grip=[[0, "ball", "relaxed"], [round(key, 4), "open", "relaxed"], [f(11), "relaxed", "relaxed"]], source="authored", views=(90, 0, 270))


def legs_of_a_pass(d, key, end, dur, lead=0.16, width=0.15):
    """both feet stay on the floor, the right heel goes up with the rotation of the hips"""
    d.set_leg("l", [(0, F(width, 0.09 + lead, 4, knee=6)), (key, F(width, 0.09 + lead, 4, knee=6)), (dur, F(width, 0.09 + lead, 4, knee=6))])
    d.set_leg("r", [(0, F(-width, 0.09 - lead, -26, knee=8)), (key - 0.05, F(-width, 0.09 - lead, -24, pitch=8, knee=6)), (key + 0.06, F(-width, 0.09 - lead, -8, pitch=26, knee=0)), (end, F(-width, 0.09 - lead, -8, pitch=16, knee=2)), (dur, F(-width, 0.09 - lead, -10, pitch=4, knee=6))])
    return d.plant("l", 0, dur, x=width, z=0.09 + lead, flat=(0, dur)).plant("r", 0, dur, x=-width, z=0.09 - lead).floor()


@clip
def pass_run():
    """pass from the run: short swing, the elbow stays at the height of the shoulder, the wrist does the work"""
    key, end, dur = f(5), f(13), f(18)
    d = stand(dur, lead=0.16, width=0.13, bow=12)
    d.go_to([(0, 0, 0.965, -0.03), (key, 0, 0.965, 0.03), (dur, 0, 0.97, 0.03)])
    d.turn_to("pel", [(0, -10, 8, 0), (f(1.5), -11, 8, 0), (f(3.5), -3, 9, 0), (key, 5, 10, -1), (f(8), 9, 10, 0), (end, 5, 9, 0), (dur, 0, 8, 0)])
    d.turn_to("chest", [(0, -38, 8, 1), (f(1.2), -40, 7, 1), (f(2.5), -28, 8, -1), (f(3.8), -8, 11, -4), (key, 7, 14, -5), (f(6.7), 17, 18, -3), (f(8.7), 19, 18, 0), (end, 10, 15, 0), (dur, 0, 13, 0)])
    d.turn_to("head", [(0, -6, 0, 0), (f(2), -8, 0, 1), (key, -2, 4, -2), (f(8), 2, 7, 0), (dur, 0, 3, 0)], smooth=0.03)
    d.set_arm("r", [(0, A(78, -10, 86, 104, 0, -16))] + whip(key, lift=-12, back=0.5, lay=0.35, first=-2, last=11, tempo=1.6, post=0.65, across=0.6, snap=0.85, inside=15) + [(dur, A(24, 6, 2, 84, 8, 0))])
    d.set_arm("l", [(0, A(52, 66, 14, 74, 15)), (f(2), A(54, 58, 14, 72, 18)), (key, A(38, 20, 8, 94, 5)), (f(8), A(34, -10, 4, 92, 0)), (end, A(28, 0, 2, 84, 4)), (dur, A(24, 14, 0, 80, 5))])
    legs_of_a_pass(d, key, end, dur, width=0.13)
    return finish("pass_run", d, key=key, end=end, contacts={"l": [[0, dur]], "r": [[0, dur]]}, ball="r", upper=True,
                  grip=[[0, "ball", "relaxed"], [round(key, 4), "open", "relaxed"], [f(10), "relaxed", "relaxed"]], source="authored", views=(90, 0, 270))


@clip
def pass_bounce():
    """bounce pass to the pivot: ball at the height of the hip, the trunk goes down to the right, the hand pushes forward and down"""
    key, end, dur = f(6), f(14), f(20)
    d = stand(dur, lead=0.18, width=0.17, y=0.94)
    d.go_to([(0, 0, 0.95, -0.05), (f(3), -0.01, 0.92, -0.04), (key, -0.02, 0.885, 0.05), (f(9), -0.02, 0.89, 0.08), (end, 0, 0.93, 0.05), (dur, 0, 0.96, 0.03)])
    d.turn_to("pel", [(0, -10, 8, 1), (f(2.5), -14, 10, 3), (key, 4, 15, 5), (f(9), 9, 15, 4), (end, 5, 10, 1), (dur, 1, 7, 0)])
    d.turn_to("chest", [(0, -30, 12, 5), (f(2.2), -38, 15, 9), (f(4.2), -22, 22, 14), (key, 3, 28, 17), (f(8), 17, 31, 14), (f(10), 18, 28, 9), (end, 9, 19, 3), (dur, 1, 11, 0)])
    d.turn_to("head", [(0, 0, 2, 0), (f(3), -4, 4, 2), (key, 0, 10, 5), (f(9), 3, 12, 3), (dur, 0, 3, 0)], smooth=0.03)
    # the forearm trails beside the hip, then pushes forward and down
    d.set_arm("r", [(0, A(42, 4, 16, 92, 5, -4)), (f(1.2), A(43, -12, 34, 84, 0, -14)), (f(2.4), A(45, -20, 50, 76, -4, -24)), (f(3.8), A(48, -12, 57, 72, -6, -29)), (f(5), A(53, 4, 53, 60, -3, -21)), (key, A(58, 20, 42, 46, 5, -4)),
                    (f(7.4), A(64, 38, 26, 27, 25, 22)), (f(8.8), A(61, 53, 12, 20, 45, 30)), (f(11), A(50, 56, 6, 34, 40, 14)), (end, A(36, 38, 5, 58, 25, 5)), (dur, A(26, 18, 2, 82, 10, 0))], late=0.03)
    d.set_arm("l", [(0, A(44, 64, 6, 86, 10)), (f(3), A(50, 52, 8, 78, 15)), (key, A(46, 10, 6, 88, 8)), (f(9), A(42, -18, 4, 84, 5)), (end, A(32, 0, 2, 80, 5)), (dur, A(24, 14, 0, 78, 5))])
    legs_of_a_pass(d, key, end, dur, lead=0.18, width=0.17)
    return finish("pass_bounce", d, key=key, end=end, contacts={"l": [[0, dur]], "r": [[0, dur]]}, ball="r", upper=True,
                  grip=[[0, "ball", "relaxed"], [round(key, 4), "open", "relaxed"], [f(11), "relaxed", "relaxed"]], source="authored", views=(90, 0, 270))


@clip
def pass_wrist():
    """wrist pass to the neighbour on the right: the shoulders keep facing the goal, the arm opens to the side, thumb down"""
    key, end, dur = f(4), f(11), f(16)
    d = stand(dur, lead=0.05, width=0.17)
    d.turn_to("pel", [(0, 8, 5, 0), (key, 6, 6, 2), (f(7), 4, 6, 2), (dur, 0, 5, 0)])
    d.turn_to("chest", [(0, 24, 10, -2), (f(1.4), 27, 11, -2), (key, 17, 12, 4), (f(6), 8, 12, 7), (end, 4, 10, 3), (dur, 2, 9, 0)])
    d.turn_to("head", [(0, 14, 2, 0), (f(2), 6, 2, 0), (key, -4, 4, 3), (f(8), -6, 5, 2), (dur, 0, 2, 0)], smooth=0.03)
    d.set_arm("r", [(0, A(60, 62, -22, 98, 62, -34)), (f(1.4), A(66, 61, -26, 99, 66, -42)), (f(2.8), A(74, 56, -30, 76, 72, -30)), (key, A(79, 48, -35, 46, 76, -5)), (f(5), A(80, 40, -42, 24, 80, 26)),
                    (f(6.5), A(74, 32, -38, 14, 78, 38)), (f(9), A(52, 26, -16, 42, 48, 12)), (end, A(34, 18, -4, 66, 25, 2)), (dur, A(24, 14, 0, 80, 10, 0))], late=0.012)
    d.set_arm("l", [(0, A(36, 50, -10, 92, 5)), (key, A(38, 50, 2, 86, 8)), (f(7), A(36, 34, 5, 82, 8)), (dur, A(24, 14, 0, 80, 5))])
    d.hold_ball("l", d.ball_in("r"), (-0.75, 0.25, -0.45), (-0.4, 0.35, 0.85), w=window(d.t, 0, f(1.5), 0.03, 0.07), pole=(0.9, -0.6, -0.2))
    feet(d, lead=0.05)
    return finish("pass_wrist", d, key=key, end=end, contacts={"l": [[0, dur]], "r": [[0, dur]]}, ball=[[0, "r"], [round(key, 4), ""]], upper=True,
                  grip=[[0, "ball", "cup"], [f(2), "ball", "relaxed"], [round(key, 4), "open", "relaxed"], [f(9), "relaxed", "relaxed"]], source="authored", views=(90, 0, 270))


@clip
def pass_behind():
    """pass behind the back: the ball goes round the right hip, the wrist flicks it to the left"""
    key, end, dur = f(6), f(14), f(20)
    d = stand(dur, lead=0.08, width=0.17)
    d.turn_to("pel", [(0, -4, 6, 0), (f(3), -12, 6, 1), (key, -14, 6, 2), (f(9), -8, 6, 1), (dur, 0, 5, 0)])
    d.turn_to("chest", [(0, -12, 10, 2), (f(3), -34, 9, 5), (key, -46, 10, 6), (f(8), -42, 10, 5), (end, -16, 10, 2), (dur, -2, 9, 0)])
    d.turn_to("head", [(0, 10, 0, 0), (f(3), 26, 0, 0), (key, 34, 0, 0), (f(9), 28, 2, 0), (dur, 0, 2, 0)], smooth=0.03)
    d.set_arm("r", [(0, H(ball=(-0.36, -0.46, 0.20), palm=(0.55, -0.4, -0.3), fingers=(0.15, -0.55, 0.85), pole=(-0.8, 0, -0.7))), (f(2), H(ball=(-0.44, -0.52, -0.06), palm=(0.75, 0.0, -0.2), fingers=(0.0, -0.95, 0.25), pole=(-0.7, 0.1, -0.8))),
                    (f(4), H(ball=(-0.30, -0.56, -0.30), palm=(0.9, -0.05, 0.1), fingers=(0.1, -0.95, -0.25), pole=(-0.8, 0.1, -0.7))), (f(5), H(ball=(-0.13, -0.545, -0.355), palm=(0.98, 0.02, 0.1), fingers=(0.35, -0.9, -0.2), pole=(-0.9, 0.1, -0.6))),
                    (key, H(ball=(0.08, -0.50, -0.345), palm=(0.92, 0.25, 0.15), fingers=(0.75, -0.65, -0.05), pole=(-1, 0.1, -0.5))), (f(7), H(ball=(0.17, -0.42, -0.31), palm=(0.7, 0.6, 0.2), fingers=(0.9, -0.3, 0.1), pole=(-1, 0.1, -0.5))),
                    (f(9), H(ball=(0.02, -0.47, -0.33), palm=(0.8, 0.3, 0.2), fingers=(0.6, -0.75, 0.0), pole=(-1, 0.05, -0.5))), (f(12), A(34, -46, -8, 52, 20, 0)), (end, A(30, -28, -4, 58, 15, 0)), (dur, A(22, 6, 0, 76, 8, 0))])
    d.set_arm("l", [(0, A(36, 46, 4, 84, 10)), (f(3), A(48, 40, 8, 70, 15)), (key, A(56, 34, 10, 58, 20)), (f(10), A(44, 28, 6, 66, 12)), (dur, A(24, 14, 0, 78, 5))])
    feet(d, lead=0.08)
    return finish("pass_behind", d, key=key, end=end, contacts={"l": [[0, dur]], "r": [[0, dur]]}, ball="r", upper=True,
                  grip=[[0, "ball", "relaxed"], [round(key, 4), "open", "relaxed"], [f(10), "relaxed", "relaxed"]], source="authored", views=(0, 180, 270))


def support(d, leaves, lands):
    """right foot of a throw with the feet on the floor: locked until the left foot has taken the weight, then it comes down beside the left foot at `lands`"""
    P = d.fk()[1][-1]
    l, r = P[au.IDX["ball_l"]], P[au.IDX["ball_r"]]
    d.plant("r", 0, leaves, ramp=(0.02, 0.06)).plant("r", lands, d.t[-1], x=0.5 * r[0] + 0.5 * (l[0] - 0.26), z=0.4 * r[2] + 0.6 * (l[2] - 0.02), ramp=(0.2, 0.02)).floor()


def long_throw(name, take, t_key, key, end, dur, pairs, step, chest, arm_l, source, low=0.02):
    """long throw from the motion capture of a pitch: big swing, the ball leaves upwards. low: the pitcher stands on a mound, the player bends his right knee instead"""
    d = mocap(take, pairs[0][0] - 0.05, pairs[-1][0] + 0.3)
    t0 = pairs[0][0] - 0.05
    d.turn(14 - au.yaw_of(d.chest)[int(round((t_key - t0) * au.RATE))])
    d = d.warp([(a - t0, b) for a, b in pairs], dur)
    d.add("chest", chest)
    d.move([(0, 0, -low, 0), (step, 0, -low, 0), (key, 0, 0, 0), (end, 0, 0, 0), (dur, 0, -0.03, 0)])
    # the shoulders of the pitcher stay level: the trunk of a handball player tips to the left and lifts the arm
    d.turn_to("chest", [(key - f(4), -80, -10, 4), (key - f(3), -66, -9, 1), (key - f(2), -40, -5, -5), (key - f(1), -11, 3, -13), (key, 11, 14, -18), (key + f(1), 26, 26, -16), (key + f(2), 36, 34, -11), (key + f(4), 43, 38, -4), (key + f(7), 40, 34, 0)],
              w=window(d.t, key - f(3), key + f(4), 0.10, 0.16))
    d.set_arm("r", [(0, A(52, 6, 34, 78, 5)), (key - f(8), A(74, -26, 52, 64, 5, -10)), (key - f(6), A(94, -36, 82, 74, 0, -20))] + whip(key, lift=6, back=1.08, first=-4, early=0.55) + [(dur, A(22, 6, 0, 76, 5, 0))])
    d.set_arm("l", arm_l)
    d.head = slerp(d.head, d.chest, 0.3 * window(d.t, key, key + f(7), 0.08, 0.2))
    z = float(np.median(d.fk()[1][int((step + f(2)) * au.RATE):int((key + f(4)) * au.RATE), au.IDX["ball_l"], 2]))
    d.plant("l", step, dur, z=z, flat=(step + f(1), key + f(9)), ramp=(0.10, 0.05))
    support(d, step - f(0.5), end + f(3))
    root = follow(d, [step - f(2), step + f(2), key, key + f(5), key + f(10), end])
    return finish(name, d, key=key, end=end, root=root, contacts={"l": [[step, dur]], "r": [[0, step - f(0.5)], [end + f(3), dur]]}, ball="r",
                  grip=[[0, "ball", "relaxed"], [round(key, 4), "open", "relaxed"], [key + f(4), "relaxed", "relaxed"]], source=source, views=(90, 0, 270))


@clip
def pass_long():
    """long pass of a court player: one step on the left foot, high release"""
    key, end, dur = f(11), f(25), f(32)
    return long_throw("pass_long", "124_02", 3.35, key, end, dur, [(2.95, 0.0), (3.35, key), (3.90, end), (4.2, dur)], f(7),
                      [(0, 0, 0, 0), (f(8), 0, -6, -3), (key, 4, -10, -5), (f(15), 0, -10, -1), (f(20), 0, -14, 0), (end, 0, -18, 0), (dur, 0, -15, 0)],
                      [(0, A(52, 66, 16, 70, 20)), (f(4), A(84, 62, 30, 34, 40)), (f(7.5), A(96, 50, 26, 22, 48)), (f(9), A(78, 32, 16, 52, 28)), (key, A(48, -10, 6, 102, 5)), (f(14), A(42, -44, 0, 94, 0)), (f(18), A(42, -36, 0, 74, 5)), (end, A(28, 0, 0, 72, 5)), (dur, A(22, 10, 0, 78, 5))],
                      "CMU 124_02 + authored")


@clip
def gk_throw():
    """long throw of the goalkeeper: two supports, the whole body behind the ball, the arm finishes across the left thigh"""
    key, end, dur = f(11), f(25), f(32)
    return long_throw("gk_throw", "124_02", 8.85, key, end, dur, [(8.37, 0.0), (8.85, key), (9.46, end), (9.8, dur)], f(7),
                      [(0, 0, 0, 0), (f(8), 0, -8, -2), (key, 2, -12, -4), (f(15), 0, -8, 0), (f(20), 0, -12, 0), (end, 0, -16, 0), (dur, 0, -13, 0)],
                      [(0, A(66, 64, 24, 52, 30)), (f(4), A(98, 60, 34, 26, 45)), (f(7.5), A(106, 48, 30, 18, 50)), (f(9), A(84, 30, 18, 50, 30)), (key, A(50, -10, 6, 104, 5)), (f(14), A(42, -48, 0, 98, 0)), (f(18), A(44, -40, 0, 78, 5)), (end, A(30, -6, 0, 72, 5)), (dur, A(22, 10, 0, 78, 5))],
                      "CMU 124_02 + authored", low=0.045)


# ---------------------------------------------------------------- ball in the hands


@clip
def carry():
    """ball in the right hand while running: the hand on the ball, the free arm swings with the steps (loop: left foot lands at 0)"""
    P = f(20)
    d = stand(P, P, bow=11)
    s, c = (lambda k: [(P * i / 8, i / 8 * 2 * np.pi * k) for i in range(8)]), np.cos
    d.turn_to("chest", [(t, 5 * c(a) - 5, 11 + 1.2 * c(2 * a + 0.6), 1.5 * c(a)) for t, a in s(1)])
    d.turn_to("head", [(0, 0, 3, 0)])
    # the ball stays close to the chest: small swing forward and back with the shoulders
    d.set_arm("r", [(t, H(ball=(-0.19 + 0.02 * c(a), -0.27 + 0.014 * c(2 * a + 1.2), 0.33 + 0.03 * c(a - 0.3)), palm=(0.66, -0.42, 0.42), fingers=(0.26, 0.42, 0.9), pole=(-0.7, -0.9, -0.45))) for t, a in s(1)])
    d.set_arm("l", [(t, A(24 + 5 * c(2 * a), 12 - 38 * c(a - 0.25), 8, 88 + 9 * c(a + 2.6), 12)) for t, a in s(1)])
    return finish("carry", d, key=0.0, end=P, loop=True, ball=[[0, "r"]], upper=True, grip=["ball", "relaxed"], source="authored", views=(90, 0, 270), n=8)


@clip
def carry_two():
    """ball in both hands in front of the chest while running: elbows out, the shoulders and the ball swing a little (loop: left foot lands at 0)"""
    P = f(20)
    d = stand(P, P, bow=11)
    s, c = (lambda k: [(P * i / 8, i / 8 * 2 * np.pi * k) for i in range(8)]), np.cos
    d.turn_to("chest", [(t, 7 * c(a), 11 + 1.2 * c(2 * a + 0.6), 1.2 * c(a)) for t, a in s(1)])
    d.turn_to("head", [(0, 0, 3, 0)])
    ball = lambda a: (-0.03 + 0.035 * c(a + 0.2), -0.31 + 0.016 * c(2 * a + 1.2), 0.315 + 0.008 * c(2 * a))
    for side, k in (("r", -1), ("l", 1)):
        d.set_arm(side, [(t, H(ball=ball(a), palm=(-k * 0.92, -0.08, 0.32), fingers=(-k * 0.2, 0.32, 0.92), pole=(k * 0.85, -0.75, -0.35))) for t, a in s(1)])
    return finish("carry_two", d, key=0.0, end=P, loop=True, ball=[[0, "b"]], upper=True, grip=["ball", "ball"], source="authored", views=(90, 0, 270), n=8)


@clip
def dribble():
    """one bounce: leaves the hand at 0, floor at half of the loop, the hand meets the ball again at 84 % and goes up a little with it"""
    P = f(18)
    d = stand(P, P, bow=15)
    d.turn_to("chest", [(0, -5, 17, 3), (0.12 * P, -3, 17.5, 3.5), (0.5 * P, -7, 14.5, 2), (0.86 * P, -8, 14, 1.5), (0.94 * P, -7, 15, 2.2)])
    d.turn_to("head", [(0, 0, 4, 0)])
    down = dict(palm=(0.1, -0.98, 0.14), pole=(-0.8, -0.35, -0.75), frame="world")
    d.set_arm("r", [
        (0, H(ball=(-0.34, 0.985, 0.42), fingers=(0.1, 0.02, 1), **down)),
        (0.10 * P, H(ball=(-0.34, 0.905, 0.425), fingers=(0.1, -0.38, 1), **down)),
        (0.24 * P, H(ball=(-0.34, 0.90, 0.42), fingers=(0.1, -0.46, 1), **down)),
        (0.55 * P, H(ball=(-0.34, 1.00, 0.40), fingers=(0.1, 0.02, 1), **down)),
        (0.76 * P, H(ball=(-0.34, 0.985, 0.41), fingers=(0.1, 0.20, 1), **down)),
        (0.84 * P, H(ball=(-0.34, 0.98, 0.42), fingers=(0.1, 0.26, 1), **down)),
        (0.92 * P, H(ball=(-0.34, 1.02, 0.42), fingers=(0.1, 0.24, 1), **down))])
    d.set_arm("l", [(0, A(36, 34, 12, 78, 20)), (0.25 * P, A(33, 40, 12, 82, 20)), (0.6 * P, A(38, 26, 12, 74, 20))])
    return finish("dribble", d, key=0.0, end=P, loop=True, ball=[[0, ""], [round(0.84 * P, 3), "r"]], upper=True, grip=[[0, "open", "relaxed"], [round(0.84 * P, 3), "ball", "relaxed"]], source="authored", views=(90, 0, 270), n=9)


@clip
def cocked():
    """arm ready to throw: ball high behind the head, elbow at the height of the shoulder, the free arm points at the goal (loop)"""
    P = f(36)
    d = stand(P, P, bow=6, lead=0.14)
    b = lambda t: np.sin(2 * np.pi * t / P)
    ts = [P * i / 6 for i in range(6)]
    d.turn_to("pel", [(0, -14, 3, 0)])
    d.turn_to("chest", [(t, -58 + 1.5 * b(t), -3 + 0.8 * b(t + 0.1), 2) for t in ts])
    d.turn_to("head", [(0, -4, -1, 1)])
    d.set_arm("r", [(t, A(101 + 1.5 * b(t), -35 - 1.5 * b(t), 108 + 2 * b(t + 0.1), 92, 0, -24)) for t in ts])
    d.set_arm("l", [(t, A(82 + 2 * b(t + 0.3), 62, 24, 38, 30)) for t in ts])
    d.floor()
    return finish("cocked", d, key=0.0, end=P, loop=True, ball=[[0, "r"]], upper=True, grip=["ball", "relaxed"], source="authored", views=(90, 0, 270), n=4)


# ball held in both hands at the right side of the belly: the right hand behind it, the left hand in front of it and under it (palm, fingers, elbow)
AT_SIDE = {"r": ((0.95, -0.15, 0.20), (0.05, 0.30, 0.95), (-0.55, -1.0, -0.4)), "l": ((-0.30, 0.50, -0.75), (-0.90, 0.10, 0.35), (0.7, -1.0, 0.0))}


def two_hands(d, ball, spec, side):
    """both hands on the path of the ball: ball = [(t, x, y, z)] in the world; spec(t, k) = (palm, fingers, pole, gap) for the side k (-1 right, 1 left);
    side = (a, b): between a and b seconds the hands go round the ball to `AT_SIDE`"""
    for s, k in (("r", -1), ("l", 1)):
        rows = []
        for t, x, y, z in ball:
            *dirs, gap = spec(t, k)
            u = np.clip((t - side[0]) / (side[1] - side[0]), 0, 1)
            palm, fingers, pole = ((1 - u) * au.unit(np.array(v, float)) + u * au.unit(np.array(w, float)) for v, w in zip(dirs, AT_SIDE[s]))
            rows.append((t, H(ball=(x, y, z), palm=palm, fingers=fingers, pole=pole, gap=gap, frame="world")))
        d.set_arm(s, rows)
    return d


@clip
def catch_chest():
    """both hands form a cup in front of the chest, the arms give with the ball, which goes to the right side"""
    key, end, dur = f(7), f(13), f(18)
    d = stand(dur, y=0.965, bow=9)
    d.go_to([(0, 0, 0.975, -0.01), (key, 0, 0.96, 0.02), (f(10), 0, 0.95, -0.02), (dur, 0, 0.97, -0.01)])
    d.turn_to("chest", [(0, 0, 9, 0), (f(4), 0, 11, 0), (key, 0, 13, 0), (f(9), -3, 9, 0), (end, -10, 8, 0), (dur, -10, 9, 0)])
    d.turn_to("head", [(0, 0, 0, 0), (key, 0, 6, 0), (f(10), -3, 12, 0), (end, 0, 4, 0), (dur, 0, 2, 0)], smooth=0.03)
    ball = [(0, 0.0, 1.20, 0.36), (f(3), 0.0, 1.36, 0.44), (f(5), 0.0, 1.41, 0.475), (key, 0.0, 1.41, 0.47), (f(8), 0.0, 1.385, 0.415), (f(9.5), -0.02, 1.31, 0.345), (f(11), -0.07, 1.23, 0.325), (end, -0.14, 1.18, 0.335), (dur, -0.17, 1.18, 0.34)]

    def spec(t, k):
        g = np.interp(t, [0, f(3), f(5), key], [0.10, 0.05, 0.028, 0.0])
        inward = np.interp(t, [0, f(4), key], [0.95, 0.80, 0.84])
        up = np.interp(t, [0, f(4), key], [0.45, 0.78, 0.74])
        return (-k * inward, 0, np.sqrt(1 - inward * inward) + 0.05), (-k * 0.05, up, 0.65), (k * 0.55, -1, -0.25), g
    two_hands(d, ball, spec, (f(7.5), end))
    feet(d)
    return finish("catch_chest", d, key=key, end=end, ball=[[key, "b"]], upper=True, contacts={"l": [[0, dur]], "r": [[0, dur]]}, grip=[[0, "cup", "cup"], [key, "ball", "ball"]], source="authored", views=(90, 0, 30))


@clip
def catch_high():
    """ball above the head: arms up, thumbs together, the hands bring it down in front of the face"""
    key, end, dur = f(7), f(14), f(19)
    d = stand(dur, y=0.985, bow=3)
    d.go_to([(0, 0, 0.965, -0.01), (f(3), 0, 0.98, 0.0), (key, 0, 1.035, 0.02), (f(10), 0, 1.0, 0.0), (end, 0, 0.965, -0.01), (dur, 0, 0.975, -0.01)])
    d.turn_to("pel", [(0, 0, 5, 0), (key, 0, -1, 0), (end, 0, 5, 0)])
    d.turn_to("chest", [(0, 0, 8, 0), (f(4), 0, 0, 0), (key, 0, -7, 0), (f(9), 0, -4, 0), (end, -8, 7, 0), (dur, -10, 9, 0)])
    d.turn_to("head", [(0, 0, -6, 0), (key, 0, -24, 0), (f(9), 0, -14, 0), (end, 0, 4, 0), (dur, 0, 2, 0)], smooth=0.03)
    ball = [(0, 0.0, 1.38, 0.36), (f(3), 0.0, 1.86, 0.36), (f(5), 0.0, 2.09, 0.345), (key, 0.0, 2.14, 0.33), (f(8), 0.0, 2.11, 0.28), (f(9.5), 0.0, 1.93, 0.285), (f(11.5), -0.04, 1.52, 0.33), (end, -0.12, 1.22, 0.335), (dur, -0.17, 1.18, 0.34)]

    def spec(t, k):
        g = np.interp(t, [0, f(3), f(5), key], [0.10, 0.05, 0.028, 0.0])
        inward = np.interp(t, [0, f(4), key], [0.9, 0.72, 0.76])
        low = np.interp(t, [0, f(4)], [1, 0])  # the hands start in front of the chest, fingers forward
        return (-k * inward, 0, np.sqrt(1 - inward * inward) + 0.05), (-k * 0.12, 1 - 0.4 * low, 0.12 + 0.6 * low), (k * (0.95 - 0.4 * low), -0.6 - 0.4 * low, 0.35 - 0.6 * low), g
    two_hands(d, ball, spec, (f(8.5), end))
    toe = lambda k: [(0, F(k * 0.17, 0.09 + k * 0.06, k * 8, knee=6)), (f(4), F(k * 0.17, 0.09 + k * 0.06, k * 8, pitch=12, knee=6)), (key, F(k * 0.17, 0.09 + k * 0.06, k * 8, pitch=30, knee=4)), (f(10), F(k * 0.17, 0.09 + k * 0.06, k * 8, pitch=12, knee=6)), (f(12), F(k * 0.17, 0.09 + k * 0.06, k * 8, knee=6))]
    d.set_leg("l", toe(1)).set_leg("r", toe(-1)).floor()
    return finish("catch_high", d, key=key, end=end, ball=[[key, "b"]], upper=True, contacts={"l": [[0, dur]], "r": [[0, dur]]}, grip=[[0, "cup", "cup"], [key, "ball", "ball"]], source="authored", views=(90, 0, 30))


@clip
def catch_low():
    """ball at the height of the knees: legs and trunk go down, little fingers together, the hands bring it up to the chest"""
    key, end, dur = f(7), f(14), f(19)
    d = stand(dur, y=0.95, bow=9, width=0.20)
    d.go_to([(0, 0, 0.96, -0.02), (f(4), 0, 0.84, -0.09), (key, 0, 0.755, -0.12), (f(9), 0, 0.765, -0.11), (end, 0, 0.93, -0.03), (dur, 0, 0.97, -0.01)])
    d.turn_to("pel", [(0, 0, 8, 0), (key, 0, 30, 0), (f(9), 0, 30, 0), (end, 0, 10, 0), (dur, 0, 6, 0)])
    d.turn_to("chest", [(0, 0, 14, 0), (f(4), 0, 34, 0), (key, 0, 50, 0), (f(9), 0, 47, 0), (end, -7, 16, 0), (dur, -10, 10, 0)])
    d.turn_to("head", [(0, 0, 8, 0), (key, 0, 34, 0), (f(10), 0, 30, 0), (dur, 0, 2, 0)], smooth=0.03)
    ball = [(0, 0.0, 1.02, 0.40), (f(3), 0.0, 0.82, 0.47), (f(5), 0.0, 0.70, 0.50), (key, 0.0, 0.67, 0.49), (f(8), 0.0, 0.67, 0.44), (f(10), -0.01, 0.80, 0.39), (f(12), -0.06, 1.02, 0.36), (end, -0.12, 1.15, 0.345), (dur, -0.17, 1.18, 0.34)]

    def spec(t, k):
        g = np.interp(t, [0, f(3), f(5), key], [0.10, 0.05, 0.028, 0.0])
        return (-k * 0.84, 0.32, 0.46), (-k * 0.05, -0.62, 0.78), (k * 0.75, 0.0, -0.75), g
    two_hands(d, ball, spec, (f(8.5), end))
    feet(d, 0.20, knee=14)
    return finish("catch_low", d, key=key, end=end, ball=[[key, "b"]], upper=True, contacts={"l": [[0, dur]], "r": [[0, dur]]}, grip=[[0, "cup", "cup"], [key, "ball", "ball"]], source="authored", views=(90, 0, 30))


@clip
def pickup():
    """ball on the floor: a step of the left foot next to it, the knees and the trunk go down, both hands take it, he stands up with it"""
    key, end, dur = f(8), f(17), f(22)
    d = stand(dur, width=0.16, lead=0.05)
    d.go_to([(0, 0, 0.93, 0.0), (f(3), 0, 0.80, 0.03), (f(6), 0, 0.60, 0.10), (key, 0, 0.545, 0.12), (f(9.5), 0, 0.57, 0.13), (f(13), 0, 0.80, 0.18), (end, 0, 0.94, 0.25), (dur, 0, 0.97, 0.27)])
    d.turn_to("pel", [(0, -6, 12, 0), (f(4), -10, 34, 0), (key, -12, 50, 0), (f(10), -11, 46, 0), (f(13), -7, 24, 0), (end, -4, 10, 0), (dur, 0, 6, 0)])
    d.turn_to("chest", [(0, -6, 20, 0), (f(4), -12, 50, 2), (key, -14, 74, 3), (f(10), -12, 68, 2), (f(13), -8, 36, 0), (end, -9, 14, 0), (dur, -10, 10, 0)])
    d.turn_to("head", [(0, 0, 18, 0), (key, -4, 48, 0), (f(10), -3, 40, 0), (f(14), 0, 10, 0), (dur, 0, 2, 0)], smooth=0.03)
    ball = [(0, -0.05, 0.80, 0.46), (f(3), -0.04, 0.48, 0.53), (f(6), -0.03, 0.155, 0.58), (key, -0.03, 0.0945, 0.57), (f(9), -0.03, 0.12, 0.56), (f(11), -0.04, 0.42, 0.53), (f(13), -0.06, 0.80, 0.52), (f(15), -0.10, 1.06, 0.53), (end, -0.14, 1.16, 0.56), (dur, -0.17, 1.18, 0.59)]

    def spec(t, k):
        g = np.interp(t, [0, f(4), f(6.5), key], [0.10, 0.07, 0.03, 0.0])
        return (-k * 0.86, 0.10, -0.15), (-k * 0.05, -0.85, 0.35), (k * 0.95, 0.25, -0.3), g
    two_hands(d, ball, spec, (f(9), f(15)))
    d.set_leg("l", [(0, F(0.15, 0.10, 6, y=0.05, pitch=8, knee=8)), (f(3), F(0.17, 0.36, 8, y=0.03, pitch=-10, knee=10)), (f(4.5), F(0.18, 0.44, 8, knee=14)), (key, F(0.18, 0.44, 8, knee=20)), (f(13), F(0.18, 0.44, 8, knee=12)), (dur, F(0.18, 0.44, 8, knee=8))])
    d.set_leg("r", [(0, F(-0.16, -0.10, -10, knee=6)), (f(4), F(-0.17, -0.14, -12, pitch=22, knee=10)), (key, F(-0.17, -0.14, -14, pitch=46, knee=16)), (f(12), F(-0.17, -0.14, -12, pitch=34, knee=8)), (f(14), F(-0.17, 0.0, -10, y=0.05, pitch=24, knee=6)), (f(16.5), F(-0.17, 0.22, -8, knee=6)), (dur, F(-0.17, 0.22, -8, knee=6))])
    root = [(0, 0, 0.0), (f(4), 0, 0.06), (key, 0, 0.10), (f(12), 0, 0.14), (end, 0, 0.24), (dur, 0, 0.28)]
    d.plant("l", f(4.5), dur, x=0.18, z=0.44, yaw=8, flat=(f(4.5), dur)).plant("r", 0, f(12), x=-0.17, z=-0.14).plant("r", f(16.5), dur, x=-0.17, z=0.22, flat=(f(16.5), dur)).floor()
    return finish("pickup", d, key=key, end=end, root=root, ball=[[key, "b"]], contacts={"l": [[f(4.5), dur]], "r": [[0, f(12)], [f(16.5), dur]]}, grip=[[0, "cup", "cup"], [key, "ball", "ball"]], source="authored", views=(90, 0, 30))


if __name__ == "__main__":
    for n in sys.argv[1:] or ALL:
        ALL[n]()
