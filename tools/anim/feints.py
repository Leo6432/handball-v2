"""Feints and spins with the ball. `python tools/anim/feints.py [names]`"""
import sys

import numpy as np

import author as au
from author import A, Dense, F, H, L, RATE, finish, follow, mocap, stand, window

f = lambda n: n / 30.0
ALL = {}


def clip(fn):
    ALL[fn.__name__] = fn
    return fn


def drive(key, dur, before, after, speed=2.6, push=0.24, acc=(13.0, 16.0)):
    """path of the player that the simulation gives during a feint (src/sim/actions.ts, drive): velocity `before` then `after` the key instant
    (ahead, to the left), limited accelerations; then he runs on. -> [(t, x, z)]"""
    v, p, out, dt = np.array([0.0, speed]), np.zeros(2), [], 1 / 240
    for i in range(int(round(dur * 240)) + 1):
        t = i * dt
        if i % 8 == 0:
            out.append((round(t, 4), p[0], p[1]))
        goal, a = ((before, acc[0]) if t < key else (after, acc[1])) if t < key + push else ((v[1], v[0]), 1.0)
        dv = np.array([goal[1], goal[0]]) - v
        n = np.linalg.norm(dv)
        v = v + dv * min(1.0, a * dt / max(n, 1e-9))
        p = p + v * dt
    return out


def cut(d, root):
    """legs and trunk of a feint: false start to his left on a wide left foot, strong push, escape to his right"""
    key, dur = f(6), (d.T - 1) / RATE
    at = lambda n: [np.interp(f(n), [r[0] for r in root], [r[k] for r in root]) for k in (1, 2)]
    # the trunk leans over the wide foot, then falls into the new direction
    d.go_to([(0, 0.0, 0.93, -0.01), (f(2), 0.02, 0.92, -0.01), (f(4.5), 0.03, 0.865, -0.03), (key, 0.02, 0.825, -0.03), (f(8.5), -0.02, 0.80, -0.01), (f(11), -0.05, 0.835, 0.02), (f(13), -0.04, 0.87, 0.03), (f(16), -0.02, 0.90, 0.02), (f(20), 0, 0.92, 0), (dur, 0, 0.93, 0)])
    d.pos += au.travel_at(root, d.t)
    d.turn_to("pel", [(0, 2, 9, 0), (f(2.5), 14, 11, -2), (f(4.5), 20, 13, -3), (key, 14, 15, 2), (f(8.5), -8, 18, 9), (f(11), -28, 20, 11), (f(13.5), -34, 19, 7), (f(17), -24, 14, 2), (f(20), -14, 11, 0), (dur, -10, 10, 0)])
    d.turn_to("chest", [(0, 4, 13, -2), (f(2.5), 22, 15, -9), (f(4.5), 32, 18, -13), (key, 30, 21, -11), (f(8), 6, 25, 2), (f(10), -22, 29, 13), (f(12), -36, 29, 14), (f(14.5), -36, 25, 9), (f(17), -26, 19, 3), (f(20), -14, 15, 0), (dur, -9, 13, 0)])
    d.turn_to("head", [(0, 4, 0, 0), (f(3), 24, 3, -4), (key, 26, 4, -4), (f(8.5), 0, 6, 0), (f(12), -26, 6, 3), (f(18), -18, 3, 0), (dur, -8, 2, 0)], smooth=0.03)
    x1, z1 = at(8.5)
    lx, lz = x1 + 0.43, z1 + 0.02  # the wide foot, outside the body when it turns back
    x2, z2 = at(15)
    rx, rz = x2 - 0.26, z2 + 0.30
    x3, z3 = at(21)
    d.set_leg("l", [(0, L(14, 10, 4, 48, 14)), (f(2.2), L(30, 28, 4, 44, 4)), (f(4.2), F(lx, lz, 6, pitch=-6, roll=0, knee=2)), (f(5.2), F(lx, lz, 4, knee=2)), (f(9), F(lx, lz, -6, knee=-4)), (f(11), F(lx, lz, -10, pitch=16, knee=-6)), (f(13), F(lx, lz, -14, pitch=48, knee=-6)),
                    (f(15), L(-6, 2, 2, 62, 30)), (f(17.5), L(30, -2, 2, 74, 8)), (f(20.4), F(x3 + 0.10, z3 + 0.34, -14, pitch=-8, knee=2)), (f(21.5), F(x3 + 0.10, z3 + 0.34, -14, knee=4)), (dur, F(x3 + 0.10, z3 + 0.34, -14, knee=4))])
    d.set_leg("r", [(0, F(-0.10, -0.08, -4, pitch=8, knee=6)), (f(2), F(-0.10, -0.08, 0, pitch=22, knee=4)), (f(4), F(-0.10, -0.08, 6, pitch=52, knee=2)), (f(6), L(6, 10, 8, 66, 24)), (f(8.5), L(30, 18, 16, 72, 10)), (f(11), L(46, 26, 20, 56, 0)), (f(13), F(rx, rz, -38, pitch=-12, knee=4)),
                    (f(14.2), F(rx, rz, -38, knee=8)), (f(17), F(rx, rz, -36, pitch=10, knee=6)), (f(20), F(rx, rz, -32, pitch=46, knee=2)), (f(22), L(-10, 6, 6, 58, 30)), (dur, L(4, 6, 6, 72, 26))])
    d.plant("l", f(4.6), f(11.5), ramp=(0.03, 0.05), flat=(f(5), f(9))).plant("r", f(13.4), f(19), ramp=(0.03, 0.05), flat=(f(14), f(16))).floor()
    return dict(l=[[f(4.2), f(13)], [f(20.4), dur]], r=[[0, f(4)], [f(13), f(20)]])


def mix(a, b, k):
    return np.array(a) * (1 - k) + np.array(b) * k


def swap(c):
    return dict(l=c["r"], r=c["l"])


@clip
def feint_r():
    """fakes to his left with the ball in both hands, pushes on the left foot and goes to his right, ball on the side of the throwing arm"""
    key, end, dur = f(6), f(17), f(23)
    root = drive(key, dur, (1.7, 2.1), (3.4, -3.7))
    d = Dense(int(round(dur * RATE)) + 1)
    contacts = cut(d, root)
    # path of the ball in the frame of the chest: out to the left, close to the body under the chest, then out to the right
    ball = [(0, -0.10, -0.33, 0.33), (f(2.5), 0.10, -0.26, 0.40), (f(4.8), 0.27, -0.25, 0.42), (key, 0.25, -0.28, 0.40), (f(8), 0.04, -0.40, 0.31), (f(9.5), -0.14, -0.42, 0.28), (f(11.5), -0.30, -0.36, 0.26), (f(14), -0.32, -0.32, 0.27), (end, -0.26, -0.31, 0.30), (dur, -0.20, -0.29, 0.33)]
    # the hand of the far side holds the ball from the front, the other one from the side
    far = lambda x: np.clip(x / 0.25, 0, 1)
    d.set_arm("r", [(t, H(ball=(x, y, z), palm=mix((0.86, -0.25, 0.35), (0.55, 0.25, -0.45), far(x)), fingers=mix((0.25, 0.25, 0.92), (0.8, 0.2, 0.55), far(x)), pole=(-0.8, -0.8, -0.4))) for t, x, y, z in ball])
    d.set_arm("l", [(0, A(38, 44, -6, 90, 10)), (f(11), A(48, 52, 0, 92, 10)), (f(13), A(62, 40, 4, 78, 15)), (f(16), A(52, 14, 6, 80, 10)), (f(20), A(36, -4, 4, 88, 5)), (dur, A(32, 10, 4, 88, 5))])
    k = far(np.interp(d.t, [b[0] for b in ball], [b[1] for b in ball]))[:, None]
    d.hold_ball("l", d.ball_in("r"), au.qrot(d.chest, mix((-0.45, 0.4, -0.65), (-0.92, 0.1, 0.1), k)), au.qrot(d.chest, mix((-0.85, 0.15, 0.4), (-0.15, 0.35, 0.9), k)), w=window(d.t, 0, f(8), 0.02, 0.10), pole=(0.85, -0.7, -0.3))
    return finish("feint_r", d, key=key, end=end, root=root, contacts=contacts, ball=[[0, "r"]], grip=[[0, "ball", "ball"], [f(11), "ball", "relaxed"]], source="authored", views=(0, 90, 180))


@clip
def feint_l():
    """fakes to his right with the throwing arm, pushes on the right foot, pulls the ball across the body and goes to his left"""
    key, end, dur = f(6), f(17), f(23)
    root = drive(key, dur, (1.7, 2.1), (3.4, -3.7))
    d = Dense(int(round(dur * RATE)) + 1)
    contacts = swap(cut(d, root))
    d = d.mirror()
    root = [(t, -x, z) for t, x, z in root]
    d.set_arm("r", [(0, H(ball=(-0.20, -0.28, 0.33), palm=(0.7, -0.4, 0.4), fingers=(0.25, 0.4, 0.9), pole=(-0.8, -0.8, -0.4))), (f(2.5), H(ball=(-0.44, -0.06, 0.28), palm=(0.35, -0.2, 0.9), fingers=(-0.1, 0.9, 0.2), pole=(-0.8, -0.6, -0.4))),
                    (f(4.8), H(ball=(-0.60, 0.04, 0.22), palm=(0.3, -0.15, 0.95), fingers=(-0.25, 0.95, 0.1), pole=(-0.6, -0.8, -0.4))), (key, H(ball=(-0.57, -0.02, 0.26), palm=(0.4, -0.2, 0.9), fingers=(-0.2, 0.9, 0.2), pole=(-0.7, -0.8, -0.4))),
                    (f(7.5), H(ball=(-0.36, -0.20, 0.36), palm=(0.75, -0.15, 0.6), fingers=(0.1, 0.6, 0.7), pole=(-0.8, -0.7, -0.4))), (f(9), H(ball=(-0.10, -0.33, 0.34), palm=(0.95, 0.05, 0.2), fingers=(0.25, 0.35, 0.9), pole=(-0.8, -0.7, -0.4))),
                    (f(11), H(ball=(0.13, -0.38, 0.28), palm=(0.9, 0.0, 0.0), fingers=(0.35, 0.2, 0.9), pole=(-0.8, -0.6, -0.3))), (f(14), H(ball=(0.14, -0.35, 0.28), palm=(0.9, -0.1, 0.0), fingers=(0.35, 0.25, 0.9), pole=(-0.8, -0.6, -0.3))),
                    (end, H(ball=(0.03, -0.32, 0.31), palm=(0.85, -0.2, 0.25), fingers=(0.3, 0.3, 0.9), pole=(-0.8, -0.7, -0.4))), (dur, H(ball=(-0.10, -0.29, 0.33), palm=(0.75, -0.3, 0.35), fingers=(0.28, 0.35, 0.9), pole=(-0.8, -0.8, -0.4)))])
    d.set_arm("l", [(0, A(40, 40, 0, 84, 10)), (f(4), A(66, 58, 14, 58, 25)), (key, A(64, 56, 10, 62, 22)), (f(8.5), A(52, 40, -4, 86, 10)), (dur, A(36, 30, -4, 92, 5))])
    d.hold_ball("l", d.ball_in("r"), (-0.9, 0.2, -0.05), (-0.2, 0.3, 0.9), w=window(d.t, f(9), f(16), 0.09, 0.12), pole=(0.85, -0.7, -0.4))
    return finish("feint_l", d, key=key, end=end, root=root, contacts=contacts, ball=[[0, "r"]], grip=[[0, "ball", "relaxed"], [f(8.5), "ball", "ball"], [f(17), "ball", "relaxed"]], source="authored", views=(0, 90, 180))


def spin(name, take, mirror, times, supports, scale, heading, source):
    """turn on the pivot foot, the back to the defender, the ball held against the belly with both hands.
    times: source instants (start, back to the defender, end); supports: [(foot, from, to)] in the time of the capture;
    scale: the capture runs faster than the game, the strides are shortened along the direction of the run; heading: direction of the escape (degrees, + = left)"""
    key, end, dur = f(9), f(20), f(26)
    t0, t1, t2 = times
    d = mocap(take, 0, t2 + 0.35)
    if mirror:
        d = d.mirror()
        supports = [("lr"[s == "l"], a, b) for s, a, b in supports]
    c = au.com(d.fk()[1])
    v = c[int(t2 * RATE)] - c[int(t0 * RATE)]
    side = np.sign(heading)
    d.turn(heading - np.degrees(np.arctan2(v[0], v[2])))
    pairs = [(t0, 0), (t1, key), (t2, end)]
    d = d.warp(pairs, dur)
    W, P = d.fk()
    c = au.com(P)
    u = np.array([np.sin(np.radians(heading)), 0, np.cos(np.radians(heading))])
    short = lambda p: p + ((p - c[0]) @ u)[:, None] * u * (scale - 1)
    feet = {s: (short(P[:, au.IDX[f"foot_{s}"]]), W[:, au.IDX[f"foot_{s}"]]) for s in "lr"}
    d.pos += short(c) - c
    for s in "lr":
        d.step_leg(s, *feet[s])
    new = lambda t: float(np.interp(t, [a for a, _ in pairs], [b for _, b in pairs])) if t <= t2 else end + (t - t2) * (end - key) / (t2 - t1)
    contacts = {"l": [], "r": []}
    for s, a, b in supports:
        a, b = new(a), min(new(b), dur)
        contacts[s].append([a, b])
        d.plant(s, a, b, ramp=(0.03, 0.03), flat=(a + 0.02, (a + b) / 2) if b - a > 0.05 else None)
    # less bent than the capture (american football), the head finds the goal again before the shoulders
    d.add("chest", [(0, 0, -8, 0), (key, 0, -14, 0), (end, 0, -16, 0), (dur, 0, -16, 0)])
    y = au.yaw_of(d.chest)
    whole = -360 * side
    look = [(0, -16 * side), (f(4), -52 * side), (f(7), -88 * side), (f(9.5), -168 * side), (f(12), -286 * side), (f(14.5), whole + 14 * side), (f(18), whole + 4 * side), (dur, whole)]
    yh = np.clip(au.curve(look, d.t, 0.02)[:, 0], y - 68, y + 68)
    d.head = au.rot(yh, 8, 0)
    # the ball: from the hip to the belly, both hands around it, then on the side of the throwing arm
    ball = [(0, -0.16, -0.30, 0.34), (f(3), -0.06, -0.33, 0.325), (f(6), -0.02, -0.34, 0.31), (f(14), -0.04, -0.33, 0.315), (f(18), -0.14, -0.29, 0.345), (dur, -0.18, -0.28, 0.345)]
    d.set_arm("r", [(t, H(ball=(x, py, z), palm=(0.9, -0.05, 0.32), fingers=(0.25, 0.25, 0.92), pole=(-0.85, -0.75, -0.35))) for t, x, py, z in ball])
    d.set_arm("l", [(0, A(40, 40, 0, 84, 10)), (dur, A(36, 34, 0, 88, 5))])
    b, ch = d.ball_in("r"), d.chest
    d.hold_ball("l", b, au.qrot(ch, [-0.92, 0.1, 0.1]), au.qrot(ch, [-0.25, 0.3, 0.9]), w=window(d.t, f(1), f(17), 0.05, 0.10), pole=au.qrot(ch, [0.85, -0.75, -0.35]))
    d.floor()
    root = follow(d, [f(3), f(6), key, f(12), f(15), end])
    return finish(name, d, key=key, end=end, root=root, contacts=contacts, ball=[[0, "r"]], grip=[[0, "ball", "ball"], [f(18), "ball", "relaxed"]], source=source, views=(0, 90, 180))


@clip
def spin_l():
    """he turns his back on the right side and leaves to his left, left foot as pivot"""
    return spin("spin_l", "102_12", False, (0.02, 0.43, 1.13), [("l", 0.07, 0.20), ("l", 0.36, 0.47), ("r", 0.60, 0.78), ("l", 0.89, 1.04), ("r", 1.18, 1.35)], 0.62, 14, "CMU 102_12 + authored")


@clip
def spin_r():
    """he turns his back on the left side and leaves to his right, right foot as pivot"""
    return spin("spin_r", "102_15", False, (0.05, 0.44, 1.17), [("r", 0.15, 0.32), ("r", 0.45, 0.58), ("l", 0.66, 0.84), ("r", 0.94, 1.08), ("l", 1.28, 1.44)], 0.70, -14, "CMU 102_15 + authored")


@clip
def feint_shot():
    """fake shot: the whole swing of a throw, the arm stops dead at the height of the head and takes the ball back"""
    key, end, dur = f(7), f(15), f(21)
    d = stand(dur, lead=0.17, width=0.16, y=0.96)
    d.go_to([(0, 0, 0.965, -0.05), (f(3), 0, 0.95, -0.07), (f(5.5), 0, 0.945, 0.0), (key, 0, 0.93, 0.05), (f(9), 0, 0.925, 0.05), (end, 0, 0.955, 0.02), (dur, 0, 0.97, 0.01)])
    d.turn_to("pel", [(0, -12, 5, 0), (f(3), -17, 4, 0), (f(5.5), -8, 7, -1), (key, 1, 11, -2), (f(9), 1, 12, -1), (end, 0, 8, 0), (dur, 0, 7, 0)])
    d.turn_to("chest", [(0, -46, 2, 2), (f(3), -61, -4, 3), (f(4.7), -54, -3, 0), (f(6), -28, 7, -6), (key, -12, 15, -8), (f(8.2), -13, 17, -6), (f(11), -16, 14, -2), (end, -10, 12, 0), (dur, -7, 11, 0)])
    d.turn_to("head", [(0, -4, 0, 0), (f(3), -8, -2, 1), (key, 0, 5, -3), (f(10), 0, 6, 0), (dur, 0, 3, 0)], smooth=0.03)
    d.set_arm("r", [(0, A(86, -20, 76, 98, 0, -12)), (f(2.5), A(100, -35, 104, 93, 0, -24)), (f(4.7), A(102, -33, 122, 95, 0, -30)), (f(6), A(103, -12, 128, 88, 2, -30)), (key, A(100, 8, 108, 80, 5, -20)), (f(8), A(96, 14, 94, 84, 6, -14)),
                    (f(9.5), A(86, 24, 82, 100, 8, -10)), (f(11.5), H(ball=(-0.20, -0.10, 0.36), palm=(0.7, -0.15, 0.6), fingers=(0.1, 0.8, 0.5), pole=(-0.8, -0.8, -0.3))), (end, H(ball=(-0.15, -0.26, 0.335), palm=(0.72, -0.3, 0.4), fingers=(0.25, 0.45, 0.85), pole=(-0.75, -0.85, -0.4))), (dur, H(ball=(-0.17, -0.28, 0.33), palm=(0.68, -0.4, 0.42), fingers=(0.26, 0.42, 0.9), pole=(-0.7, -0.9, -0.45)))])
    d.set_arm("l", [(0, A(72, 62, 20, 48, 28)), (f(3), A(88, 58, 26, 28, 40)), (f(5.5), A(68, 42, 14, 62, 20)), (key, A(48, 30, 8, 84, 12)), (f(10), A(42, 44, 2, 88, 10)), (dur, A(34, 40, 0, 90, 5))])
    d.hold_ball("l", d.ball_in("r"), (-0.4, 0.45, -0.7), (-0.85, 0.15, 0.4), w=window(d.t, f(12), f(18), 0.08, 0.08), pole=(0.85, -0.7, -0.2))
    d.set_leg("l", [(0, F(0.16, 0.26, 4, knee=6)), (dur, F(0.16, 0.26, 4, knee=6))])
    d.set_leg("r", [(0, F(-0.16, -0.08, -28, knee=8)), (f(5), F(-0.16, -0.08, -24, pitch=10, knee=6)), (f(8), F(-0.16, -0.08, -14, pitch=24, knee=2)), (end, F(-0.16, -0.08, -14, pitch=6, knee=6)), (dur, F(-0.16, -0.08, -14, knee=6))])
    d.plant("l", 0, dur, x=0.16, z=0.26, flat=(0, dur)).plant("r", 0, dur, x=-0.16, z=-0.08).floor()
    return finish("feint_shot", d, key=key, end=end, contacts={"l": [[0, dur]], "r": [[0, dur]]}, ball=[[0, "r"]], upper=True, grip=[[0, "ball", "relaxed"], [f(12), "ball", "ball"], [f(18), "ball", "relaxed"]], source="authored", views=(90, 0, 270))


if __name__ == "__main__":
    for n in sys.argv[1:] or ALL:
        ALL[n]()
