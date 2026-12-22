"""Defenders: block, tackle, steal; and the ball carrier who is held. `python tools/anim/defence.py [names]`"""
import sys

import numpy as np

import author as au
from author import A, Dense, F, H, L, RATE, finish, window

f = lambda n: n / 30.0
ALL = {}


def clip(fn):
    ALL[fn.__name__] = fn
    return fn


def low_stance(dur, y=0.90, width=0.25, lead=0.05):
    """defender on his guard: wide feet, knees bent, trunk a little forward"""
    d = Dense(int(round(dur * RATE)) + 1)
    d.go_to([(0, 0, y, -0.04)])
    d.turn_to("pel", [(0, 0, 14, 0)]).turn_to("chest", [(0, 0, 17, 0)]).turn_to("head", [(0, 0, 0, 0)])
    d.set_leg("l", [(0, F(width, 0.09 + lead, 12, knee=8))]).set_leg("r", [(0, F(-width, 0.09 - lead, -12, knee=8))])
    return d


# arms of a defender on his guard: hands in front of the chest, ready to go up or forward
GUARD = {"l": A(46, 42, 58, 88, 5, -14), "r": A(46, 42, 58, 88, 5, -14)}


@clip
def block():
    """both feet push, the two arms go up together in front of the forehead, vertical and joined, palms to the ball, then the knees absorb the landing"""
    up, key, down, end, dur = f(4), f(10), f(21), f(28), f(34)
    d = Dense(int(round(dur * RATE)) + 1)
    # the pelvis reaches `up` and leaves `down` with the vertical speed of the jump (2.8 m/s), the flight itself is given by the simulation
    d.go_to([(0, 0, 0.90, -0.05), (f(1), 0, 0.888, -0.055), (f(2), 0, 0.94, -0.045), (f(3), 0, 1.035, -0.01), (up, 0, 1.135, 0.02), (f(5), 0, 1.155, 0.02), (key, 0, 1.16, 0.01), (f(17), 0, 1.145, 0.0), (down, 0, 1.105, 0.0), (f(22), 0, 1.01, -0.01), (f(23), 0, 0.94, -0.02),
             (f(24.5), 0, 0.885, -0.035), (f(26), 0, 0.885, -0.04), (end, 0, 0.915, -0.04), (dur, 0, 0.92, -0.04)])
    d.turn_to("pel", [(0, 0, 16, 0), (f(1.8), 0, 24, 0), (up, 0, 5, 0), (key, 0, -2, 0), (f(17), 0, 4, 0), (down, 0, 8, 0), (f(25), 0, 21, 0), (dur, 0, 14, 0)])
    d.turn_to("chest", [(0, 0, 18, 0), (f(1.8), 0, 24, 0), (up, 0, 6, 0), (f(8), 0, 0, 0), (key, 0, 2, 0), (f(14), 0, 7, 0), (down, 0, 13, 0), (f(25), 0, 25, 0), (dur, 0, 17, 0)])
    d.turn_to("head", [(0, 0, -4, 0), (up, 0, -12, 0), (key, 0, -7, 0), (f(16), 0, 0, 0), (f(25), 0, 2, 0), (dur, 0, 0, 0)], smooth=0.03)
    for s, k in (("l", 1.0), ("r", -1.0)):
        late = 0.0 if s == "l" else 0.012  # the two sides of a body are never exactly together
        d.set_leg(s, [(0, F(k * 0.20, 0.09, k * 10, knee=8)), (f(1.8), F(k * 0.20, 0.09, k * 10, pitch=6, knee=10)), (f(3), F(k * 0.20, 0.09, k * 9, pitch=26, knee=6)), (up, F(k * 0.20, 0.09, k * 8, y=0.015, pitch=60, knee=2)),
                      (f(6) + late, L(1 + 3 * k, 7, 4, 10 + 4 * k, 40)), (key + late, L(-4 + 3 * k, 7, 4, 13 + 5 * k, 40)), (f(15), L(5 + 2 * k, 8, 4, 13 + 3 * k, 34)), (f(19), L(13, 9, 5, 15, 20)),
                      (down + late, F(k * 0.21, 0.09, k * 10, y=0.004, pitch=30, knee=4)), (f(22.4) + late, F(k * 0.21, 0.09, k * 11, pitch=4, knee=8)), (f(23.5), F(k * 0.21, 0.09, k * 11, knee=9)), (dur, F(k * 0.21, 0.09, k * 11, knee=8))])
        wall = lambda y, x=0.095, z=0.13, tilt=0.06: H(wrist=(k * x, y, z), palm=(-0.05 * k, -0.02, 1), fingers=(-0.05 * k, 1, tilt), pole=(k * 0.6, -0.1, 0.9))
        d.set_arm(s, [(0, GUARD[s]), (f(1.8), A(40, 40, 52, 104, 0, -16)), (f(3), H(wrist=(k * 0.16, 0.06, 0.30), palm=(-0.1 * k, 0.1, 1), fingers=(-0.05 * k, 1, 0.1), pole=(k, -0.5, 0.1))), (up + late, H(wrist=(k * 0.13, 0.31, 0.25), palm=(-0.06 * k, 0, 1), fingers=(-0.05 * k, 1, 0.08), pole=(k, -0.3, 0.2))),
                      (f(6.5) + late, wall(0.60, 0.115, 0.17)), (f(8.5) + late, wall(0.68, 0.105)), (key, wall(0.70, 0.10)), (f(14), wall(0.67, 0.105, 0.16, 0.10)), (f(17), wall(0.52, 0.13, 0.24, 0.12)), (down, A(92, 46, 82, 84, 0, -10)), (f(24.5), A(66, 34, 48, 78, 5, -8)), (end, A(52, 38, 50, 84, 5, -10)), (dur, GUARD[s])])
    for s in "lr":
        d.plant(s, 0, f(3.4), ramp=(0, 0.02), flat=(0, f(1.5))).plant(s, f(21.6), dur, ramp=(0.03, 0), flat=(f(22.8), dur))
    d.floor()
    return finish("block", d, key=key, up=up, down=down, end=end, contacts={s: [[0, up], [f(21.5), dur]] for s in "lr"}, grip=["flat", "flat"], source="authored", views=(0, 90, 30))


@clip
def tackle():
    """the defender steps into the attacker: chest in front, left hand on the throwing arm, right hand on the hip, feet wide and planted, he gives way then holds"""
    key, end, dur = f(5), f(18), f(24)
    root = [(0, 0, 0), (key, 0, 0.44), (f(9), 0, 0.60), (f(13), 0, 0.64), (dur, 0, 0.64)]
    d = Dense(int(round(dur * RATE)) + 1)
    d.go_to([(0, 0, 0.90, 0.0), (f(2.5), 0, 0.875, 0.02), (key, 0.01, 0.86, 0.06), (f(7), 0.01, 0.845, 0.08), (f(10), 0.01, 0.845, 0.03), (f(14), 0, 0.86, 0.01), (end, 0, 0.885, -0.01), (dur, 0, 0.90, -0.03)])
    d.pos += au.travel_at(root, d.t)
    d.turn_to("pel", [(0, 2, 16, 0), (f(2.5), -6, 15, 1), (key, -14, 12, 0), (f(8), -12, 11, -1), (f(13), -8, 13, 0), (end, -4, 14, 0), (dur, 0, 14, 0)])
    d.turn_to("chest", [(0, 2, 20, 0), (f(2.5), -8, 20, 1), (key, -16, 17, 1), (f(7), -17, 13, 0), (f(10), -10, 16, -1), (f(14), -6, 18, 0), (end, -2, 18, 0), (dur, 0, 17, 0)])
    d.turn_to("head", [(0, 2, 2, 0), (key, 0, 4, 0), (f(8), 0, 2, -3), (dur, 0, 0, 0)], smooth=0.03)
    z = lambda n: float(np.interp(f(n), [r[0] for r in root], [r[2] for r in root]))
    d.set_leg("l", [(0, F(0.22, 0.12, 12, pitch=6, knee=8)), (f(1), F(0.22, 0.14, 10, pitch=24, knee=6)), (f(2.6), L(46, 10, 6, 62, 2)), (f(4.3), F(0.21, z(9) + 0.33, 6, pitch=-13, knee=8)), (f(5.3), F(0.21, z(9) + 0.33, 6, knee=8)), (dur, F(0.21, z(9) + 0.33, 8, knee=8))])
    d.set_leg("r", [(0, F(-0.24, 0.02, -20, pitch=8, knee=8)), (f(2.5), F(-0.24, 0.02, -20, pitch=22, knee=6)), (f(5), F(-0.24, 0.02, -20, pitch=52, knee=4)), (f(7.5), L(6, 14, 14, 54, 16)), (f(9.6), F(-0.28, z(12) - 0.06, -30, pitch=16, knee=8)), (f(10.6), F(-0.28, z(12) - 0.06, -30, pitch=5, knee=10)),
                    (dur, F(-0.28, z(12) - 0.06, -28, pitch=3, knee=10))])
    # hands in the frame of the player: his left hand meets the throwing arm at shoulder height, his right hand wraps the hip on the other side
    hand = lambda x, y, zz, t, palm, fingers, pole: H(wrist=(x, y, zz + float(np.interp(t, [r[0] for r in root], [r[2] for r in root]))), palm=palm, fingers=fingers, pole=pole, frame="world")
    d.set_arm("l", [(0, GUARD["l"]), (f(2.5), A(62, 54, 46, 70, 5, -18)), (key, hand(0.27, 1.37, 0.60, key, (-0.35, -0.05, 0.95), (-0.12, 0.95, 0.25), (0.7, -0.75, 0))), (f(7), hand(0.26, 1.35, 0.52, f(7), (-0.45, -0.05, 0.9), (-0.15, 0.9, 0.3), (0.7, -0.8, 0))),
                    (f(10), hand(0.25, 1.32, 0.47, f(10), (-0.55, -0.1, 0.85), (-0.1, 0.85, 0.45), (0.75, -0.8, 0))), (f(14), hand(0.26, 1.31, 0.50, f(14), (-0.45, -0.1, 0.9), (-0.1, 0.88, 0.4), (0.7, -0.8, 0))), (end, A(54, 46, 50, 74, 5, -16)), (dur, GUARD["l"])])
    d.set_arm("r", [(0, GUARD["r"]), (f(2.5), A(44, 46, 14, 66, 0, -14)), (key, hand(-0.27, 1.06, 0.575, key, (0.75, -0.05, 0.6), (-0.4, 0.3, 0.85), (-0.85, -0.45, -0.3))), (f(7), hand(-0.25, 1.03, 0.50, f(7), (0.85, -0.05, 0.45), (-0.3, 0.25, 0.9), (-0.85, -0.45, -0.3))),
                    (f(10), hand(-0.24, 1.02, 0.46, f(10), (0.9, -0.05, 0.35), (-0.2, 0.2, 0.95), (-0.85, -0.5, -0.3))), (f(14), hand(-0.25, 1.03, 0.48, f(14), (0.85, -0.05, 0.4), (-0.25, 0.22, 0.92), (-0.85, -0.5, -0.3))), (end, A(46, 44, 34, 78, 5, -16)), (dur, GUARD["r"])])
    d.plant("l", f(5), dur, ramp=(0.03, 0), flat=(f(5.3), dur)).plant("r", f(10), dur, ramp=(0.03, 0)).floor()
    return finish("tackle", d, key=key, end=end, root=root, contacts={"l": [[0, f(1)], [f(4.6), dur]], "r": [[0, f(4.6)], [f(9.8), dur]]}, grip=[[0, "open", "open"], [round(key, 4), "cup", "cup"], [f(15), "open", "open"]], source="authored", views=(90, 0, 30))


@clip
def steal():
    """one hand shoots out to the ball: the shoulder goes forward, the palm knocks the ball away, the other arm balances"""
    key, end, dur = f(6), f(15), f(20)
    d = low_stance(dur)
    d.go_to([(0, 0, 0.90, -0.04), (f(3), 0, 0.89, -0.03), (key, 0.02, 0.87, 0.05), (f(9), 0.02, 0.875, 0.04), (end, 0, 0.90, -0.03), (dur, 0, 0.90, -0.04)])
    d.turn_to("pel", [(0, 0, 14, 0), (f(3), -5, 14, 0), (key, 10, 18, 0), (f(9), 11, 18, 0), (end, 2, 15, 0), (dur, 0, 14, 0)])
    d.turn_to("chest", [(0, 0, 17, 0), (f(3), -17, 15, 0), (f(5), 10, 25, 3), (key, 30, 31, 4), (f(8), 40, 32, 3), (f(11), 24, 25, 0), (end, 6, 18, 0), (dur, 0, 17, 0)])
    d.turn_to("head", [(0, 0, 2, 0), (key, 6, 10, 0), (f(9), 6, 10, 0), (dur, 0, 0, 0)], smooth=0.03)
    d.set_arm("r", [(0, GUARD["r"]), (f(2.6), A(44, 4, 40, 98, 0, -16)), (f(4.4), A(66, 44, 28, 62, -10, -20)), (key, H(wrist=(-0.12, -0.18, 0.555), palm=(0.55, -0.25, 0.75), fingers=(-0.1, 0.25, 0.95), pole=(-0.7, -0.7, 0))), (f(7.3), H(wrist=(0.0, -0.21, 0.55), palm=(0.85, -0.2, 0.4), fingers=(0.25, 0.1, 0.95), pole=(-0.7, -0.75, 0))),
                    (f(9.5), H(wrist=(0.06, -0.24, 0.44), palm=(0.9, -0.25, 0.1), fingers=(0.35, 0.1, 0.9), pole=(-0.75, -0.7, 0))), (f(12), A(48, 58, 30, 76, 0, -8)), (end, A(46, 44, 50, 86, 5, -12)), (dur, GUARD["r"])])
    d.set_arm("l", [(0, GUARD["l"]), (f(3), A(52, 48, 40, 76, 5, -10)), (key, A(54, 4, 14, 74, 5, -8)), (f(9), A(54, -8, 10, 72, 5, -8)), (end, A(46, 36, 50, 86, 5, -14)), (dur, GUARD["l"])])
    d.plant("l", 0, dur, x=0.25, z=0.14, flat=(0, dur)).plant("r", 0, dur, x=-0.25, z=0.04, flat=(0, dur)).floor()
    return finish("steal", d, key=key, end=end, contacts={"l": [[0, dur]], "r": [[0, dur]]}, upper=True, grip=["open", "open"], source="authored", views=(90, 0, 30))


@clip
def held():
    """ball carrier stopped by a defender: the chest is pushed back, the ball goes away from him to the right hip, the left forearm in front; he keeps fighting"""
    key, end, dur = f(3), f(18), f(24)
    d = Dense(int(round(dur * RATE)) + 1)
    d.go_to([(0, 0, 0.93, 0.03), (key, 0, 0.90, -0.03), (f(6), -0.01, 0.875, -0.08), (f(11), -0.02, 0.88, -0.07), (f(15), 0.0, 0.875, -0.06), (end, -0.01, 0.875, -0.07), (dur, -0.01, 0.875, -0.07)])
    d.turn_to("pel", [(0, -4, 14, 0), (key, -14, 9, 2), (f(7), -24, 9, 3), (f(12), -19, 12, 1), (end, -22, 11, 2), (dur, -22, 11, 2)])
    d.turn_to("chest", [(0, -8, 18, 0), (key, -24, 5, 2), (f(6), -40, 6, 6), (f(10), -30, 17, 3), (f(14), -42, 16, 5), (end, -37, 17, 4), (dur, -38, 17, 4)])
    d.turn_to("head", [(0, 0, 4, 0), (key, -6, -2, 2), (f(7), -4, 6, 4), (f(12), 10, 6, 0), (end, -6, 8, 2), (dur, -6, 8, 2)], smooth=0.03)
    d.set_leg("l", [(0, F(0.22, 0.20, 4, pitch=4, knee=8)), (key, F(0.22, 0.20, 2, knee=8)), (dur, F(0.22, 0.20, 0, knee=8))])
    d.set_leg("r", [(0, F(-0.17, -0.02, -14, pitch=10, knee=8)), (f(2), L(8, 14, 12, 40, 10)), (f(4), F(-0.24, -0.26, -38, pitch=16, knee=8)), (f(5.5), F(-0.24, -0.26, -38, pitch=3, knee=10)), (dur, F(-0.24, -0.26, -38, pitch=3, knee=10))])
    ball = [(0, -0.14, -0.27, 0.35), (key, -0.18, -0.25, 0.33), (f(6), -0.27, -0.29, 0.28), (f(10), -0.22, -0.27, 0.31), (f(14), -0.28, -0.29, 0.28), (end, -0.25, -0.30, 0.295), (dur, -0.25, -0.30, 0.295)]
    d.set_arm("r", [(t, H(ball=(x, y, z), palm=(0.85, -0.1, 0.35), fingers=(0.25, 0.35, 0.9), pole=(-0.8, -0.75, -0.45))) for t, x, y, z in ball])
    d.set_arm("l", [(0, A(44, 46, 10, 88, 8)), (key, A(66, 60, 14, 78, 10, -14)), (f(6), A(74, 70, 6, 92, 8, -10)), (f(11), A(66, 66, 2, 100, 8, -8)), (dur, A(66, 66, 2, 100, 8, -8))])
    d.hold_ball("l", d.ball_in("r"), au.qrot(d.chest, [-0.55, 0.4, -0.6]), au.qrot(d.chest, [-0.8, 0.2, 0.45]), w=window(d.t, f(11), dur, 0.12, 0), pole=au.qrot(d.chest, [0.85, -0.55, 0.1]))
    d.plant("l", 0, dur, ramp=(0, 0)).plant("r", f(4.5), dur, ramp=(0.03, 0)).floor()
    return finish("held", d, key=key, end=end, hold=True, contacts={"l": [[0, dur]], "r": [[f(4), dur]]}, ball=[[0, "r"]], grip=[[0, "ball", "open"], [f(10), "ball", "ball"]], source="authored", views=(90, 0, 30))


if __name__ == "__main__":
    for n in sys.argv[1:] or ALL:
        ALL[n]()
