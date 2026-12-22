"""Stances that live: python stances.py [names...]  -> tools/anim/clips/*.npz

A stance is a calm piece of a capture turned into a loop: the end melts into the images that come before the beginning."""
import sys

import numpy as np

import feet
import gait
import layers as L
import rig
from rig import IDX

from retarget import Motion


def plant(c):
    """both feet stay on the same place during the whole loop"""
    n = len(c)
    t3 = Motion(np.concatenate([c.pelvis] * 3), np.concatenate([c.q] * 3), c.fps, c.name)
    t3 = feet.clean(t3, {s: [[0.0, t3.duration]] for s in "lr"})
    return Motion(t3.pelvis[n:2 * n], t3.q[n:2 * n], c.fps, c.name)


def loop_piece(take, t0, t1, fade=0.6, turn=True, planted=True):
    """[t0, t1] of a take, closed: the last `fade` seconds go to the pose that precedes t0. Faces +Z, centred on the feet, which are locked"""
    m = gait.load(take) if isinstance(take, str) else take
    f = m.fps
    a, b, k = int(round(t0 * f)), int(round(t1 * f)), int(round(fade * f))
    p, q = m.pelvis[a:b].copy(), m.q[a:b].copy()
    w = L.smoothstep(0, 1, (np.arange(k) + 0.5) / k)
    p[-k:] = p[-k:] * (1 - w[:, None]) + m.pelvis[a - k:a] * w[:, None]
    q[-k:] = L.blend_quat(q[-k:], m.q[a - k:a], np.repeat(w[:, None], rig.NB, 1))
    c = Motion(p, q, f, m.name)
    if turn:
        c = c.turned(-float(np.mean(c.chest_heading())))
    if planted:
        c = plant(c)
    _, P = c.fk()
    mid = P[:, [IDX["foot_l"], IDX["foot_r"]]].mean((0, 1))
    c.pelvis[:, [0, 2]] -= mid[[0, 2]]
    return c


def finish(name, c, hook=None, clean=None, contacts=None, both=True, centre=True, **meta):
    """closed motion -> loop at 30 images/s, feet locked; both: the two feet never leave the floor; centre: mean centre of mass above the origin"""
    n = len(c)
    T = n / c.fps
    N = int(round(T * rig.FPS))
    t3 = Motion(np.concatenate([c.pelvis] * 3), np.concatenate([c.q] * 3), c.fps, name)
    con = contacts or ({s: [[0.0, t3.duration]] for s in "lr"} if both else feet.detect(t3))
    if hook:
        t3 = hook(t3)
    t3 = feet.clean(t3, con, **(clean or {}))
    if centre:
        g = L.com(t3.fk()[1]).mean(0)
        t3 = t3.moved(-g[0], 0, -g[2])
    mid = Motion(t3.pelvis[n:2 * n + 1], t3.q[n:2 * n + 1], c.fps * (N / rig.FPS) ** -1 * T, name)
    p, q = mid.sample(np.arange(N) / rig.FPS)
    out = {}
    for s in "lr":
        out[s] = [[round(max(0.0, a - T), 3), round(min(T, b - T), 3)] for a, b in con[s] if b - T > 0.02 and a - T < T - 0.02]
    clip = rig.Clip(name, p, q, True, speed=0.0, contacts=out, **meta)
    clip.dense = mid
    return clip


def hands(c, targets, fingers, palm, pole=(0.6, -1, -0.3), frame="body", noise=0.02, seed=1, weight=1.0, keep=0.0):
    """both wrists near a target given for the left hand (x to the outside), slightly different on the right, always alive.

    keep: part of the captured movement of the wrist around its mean that is added to the target"""
    n = len(c)
    W, P = c.fk()
    H = L.heading_quat(W)
    for k, s in enumerate("lr"):
        t = np.asarray(targets[s] if isinstance(targets, dict) else targets, float) * [L.SG[s], 1, 1]
        w = rig.qrot(rig.qinv(H), P[:, IDX[f"hand_{s}"]] - c.pelvis * [1, 0, 1])
        t = t + (w - w.mean(0)) * keep + L.drift(n, seed * 10 + k, noise)
        c = L.reach(c, s, t, frame, pole=pole, weight=weight)
        f = fingers[s] if isinstance(fingers, dict) else fingers
        p = palm[s] if isinstance(palm, dict) else palm
        turn = L.drift(n, seed * 10 + k + 5, 0.08)
        c = L.orient_hand(c, s, np.asarray(f, float) + turn, np.asarray(p, float) + turn[:, ::-1] * 0.7, "body", weight=weight)
    return c


def alive(c, breath=2.0, depth=1.0, sway=0.012, bounce=0.0, seed=1):
    """breathing (about every `breath` seconds), weight that goes from one foot to the other, small bounce on the knees"""
    n = len(c)
    T = n / c.fps
    k = max(1, round(T / breath))
    if sway or bounce:
        d = L.drift(n, seed, sway, 1, 2) * [1.0, 0, 0.5]
        d[:, 1] = -bounce * 0.5 * (1 - np.cos(2 * np.pi * 2 * k * np.arange(n) / n))
        c = L.shift(c, d)
    return L.breathe(c, T / k, depth)


def tread(c, marks, lift=0.04, heel=16.0, sway=0.028, dip=0.012):
    """small steps in place: marks = [(side, start, end, dx, dz)] in seconds and metres; the moves of each foot add up to zero over the loop.

    The hips go above the foot that stays before the other one leaves the floor, then follow the feet. The steps are longer than 11.5 cm:
    below, the animator keeps the feet where they are. Returns the motion and its contacts, for `finish`"""
    n, T = len(c), len(c) / c.fps
    t = np.arange(n) / c.fps
    W, P = c.fk()
    ankles, soles, toes, con = {}, {}, {}, {}
    follow, load, low = np.zeros((n, 3)), np.zeros(n), np.zeros(n)
    for s in "lr":
        k = [m for m in marks if m[0] == s]
        move, phi = np.zeros((n, 3)), np.zeros(n)
        for _, a, b, dx, dz in k:
            x = np.clip((t - a) / (b - a), 0, 1)
            move += np.outer(L.smoothstep(0.08, 0.96, x), [dx, 0, dz])
            move[:, 1] += lift * np.sin(np.pi * x ** 0.9) ** 1.4
            phi += heel * L.smoothstep(a - 0.10, a + 0.25 * (b - a), t) * (1 - L.smoothstep(0.3, 0.95, x))
            follow += np.outer(L.smoothstep(a - 0.05, b + 0.10, t), [dx / 2, 0, dz / 2])
            mid = (a + b) / 2
            load -= L.SG[s] * np.exp(-(((t - mid + 0.05) / (0.75 * (b - a))) ** 2))
            low += np.exp(-(((t - b - 0.03) / 0.09) ** 2))
        W0, P0 = W[:, IDX[f"foot_{s}"]], P[:, IDX[f"foot_{s}"]]
        psi, _, _ = feet.split(W0)
        rel, toes[s] = feet._rolling(s, phi)
        flat, _ = feet._rolling(s, 0 * phi)
        ankles[s] = P0 + move + rig.qrot(feet.yaw_quat(psi), rel - flat)
        soles[s] = rig.qmul(W0, rig.axis_angle([1.0, 0, 0], np.radians(phi)))
        ends = [(b, a + T if i == len(k) - 1 else None) for i, (_, a, b, _, _) in enumerate(k)]
        starts = [m[1] for m in k] + [k[0][1] + T]
        con[s] = [[b + T * r, starts[i + 1] + T * r] for r in range(-1, 3) for i, (b, _) in enumerate(ends)]
        con[s] = [[max(0.0, a), min(3 * T, b)] for a, b in con[s] if b > 0 and a < 3 * T]
    out = c.copy()
    out.pelvis = out.pelvis + follow - follow.mean(0) + np.stack([sway * load, -dip * low, 0 * low], 1)
    for s in "lr":
        ankles[s] = ankles[s] - follow.mean(0)
    return feet.legs(out, ankles, soles, toes), con


def idle():
    """standing at ease, arms down"""
    c = loop_piece("77_02", 1.0, 6.0)
    c = L.balance(c, 0.035)
    c = L.gaze(c, pitch=4, keep=0.45)
    return finish("idle", alive(c, 2.5, 0.8, 0), grip=["relaxed", "relaxed"], source="CMU 77_02")


def idle_2():
    """hands on the hips, the weight changes leg"""
    c = loop_piece("137_41", 31.2, 36.7, 0.8)
    c = L.balance(c, 0.03, keep=0.75)
    c = L.gaze(c, pitch=5, yaw=0, keep=0.6)
    return finish("idle_2", alive(c, 2.7, 1.0, 0), grip=["relaxed", "relaxed"], source="CMU 137_41")


def idle_tired():
    """out of breath: bent forward, hands on the thighs just above the knees, the shoulders go up and down"""
    c = loop_piece("140_06", 6.0, 10.8)
    n = len(c)
    c = L.lean_to(c, 45, 0.5, hips=0.55)
    c = L.shift(c, [0, 0.06, 0])
    c = alive(c, 1.2, 2.6, 0.008, seed=5)
    c = L.balance(c, 0.055, keep=0.5)
    look = L.curve({0: 20, 1.2: 24, 2.0: 4, 3.1: 0, 3.9: 17}, L.times(c), period=n / c.fps)
    c = L.gaze(c, pitch=look, yaw=L.drift(n, 9, 9)[:, 0], keep=0.3)
    # the hands follow the thighs
    for s in "lr":
        c = L.reach(c, s, np.array([L.SG[s] * 0.165, 0.665, 0.155]) + (0, 0.02 * (s == "l"), 0), f"thigh_{s}", pole=(1, 0.1, -0.7), rounds=4)
        c = L.orient_hand(c, s, (-0.45, -0.75, 0.45), (-0.1, -0.55, -0.85), limit=85)
    return finish("idle_tired", c, grip=["relaxed", "relaxed"], source="CMU 140_06 + key poses")


DEF_FINGERS, DEF_PALM = (0.35, 1.0, 0.35), (-0.15, -0.25, 1.0)


def idle_def():
    """low stance, arms wide at the height of the shoulders, palms to the attacker"""
    c = loop_piece("140_07", 2.0, 6.0)
    c = L.lean_to(c, 27, 0.8)
    c = L.balance(c, 0.085)
    c = L.gaze(c, pitch=4, keep=0.5)
    c = alive(c, 1.35, 0.7, 0.02, 0.008, seed=2)
    c, con = tread(c, [("r", .70, .95, -.15, .02), ("l", 1.01, 1.26, -.15, 0), ("l", 2.55, 2.80, .15, 0), ("r", 2.86, 3.11, .15, -.02)])
    c = hands(c, {"l": (0.60, 1.34, 0.44), "r": (0.57, 1.28, 0.47)}, DEF_FINGERS, DEF_PALM, pole=(0.35, -1, -0.35), noise=0.03, keep=0.25)
    return finish("idle_def", c, contacts=con, grip=["open", "open"], source="CMU 140_07, arms by IK")


def idle_def_high():
    """block ready: both arms up in front of the shooter"""
    c = loop_piece("140_07", 2.0, 6.0)
    c = L.shift(c, [0, 0.075, 0])
    c = L.lean_to(c, 13, 0.7)
    c = L.balance(c, 0.075)
    c = L.gaze(c, pitch=-1, keep=0.4)
    c = alive(c, 1.35, 0.7, 0.02, 0.008, seed=3)
    c = hands(c, {"l": (0.34, 1.93, 0.30), "r": (0.29, 1.96, 0.27)}, (0.12, 1.0, 0.12), (-0.12, -0.05, 1.0), pole=(1, -0.5, 0.1), noise=0.03, keep=0.15)
    return finish("idle_def_high", c, grip=["open", "open"], source="CMU 140_07, arms by IK")


def idle_att():
    """ready to receive: knees soft, hands open in front of the chest"""
    c = loop_piece("140_06", 6.0, 10.0)
    c = L.shift(c, [0, 0.055, 0])
    c = L.lean_to(c, 19, 0.6)
    c = L.balance(c, 0.07, keep=0.5)
    c = L.gaze(c, pitch=3, keep=0.5)
    c = alive(c, 2.0, 0.8, 0.018, 0.004, seed=4)
    c, con = tread(c, [("l", .45, .73, .13, .05), ("r", 1.35, 1.63, .14, -.02), ("r", 2.55, 2.83, -.14, .02), ("l", 3.25, 3.53, -.13, -.05)], sway=0.035)
    c = hands(c, {"l": (0.215, 1.20, 0.48), "r": (0.20, 1.15, 0.50)}, (0.0, 1.0, 0.8), (-0.75, -0.3, 0.75), pole=(0.8, -1, -0.45), noise=0.022, keep=0.12)
    return finish("idle_att", c, contacts=con, grip=["open", "open"], source="CMU 140_06, arms by IK")


def idle_gk():
    """goalkeeper: feet light, knees soft, hands open at the height of the head, elbows bent"""
    c = loop_piece("140_06", 6.0, 10.0)
    c = L.shift(c, [0, 0.045, 0])
    c = L.lean_to(c, 14, 0.5)
    c = L.balance(c, 0.075, keep=0.5)
    c = L.gaze(c, pitch=2, keep=0.3)
    c = alive(c, 1.0, 0.5, 0.028, 0.013, seed=6)
    c, con = tread(c, [("l", .40, .61, .14, 0), ("r", .67, .88, .14, .02), ("r", 2.35, 2.56, -.14, -.02), ("l", 2.62, 2.83, -.14, 0)], lift=0.03, sway=0.02)
    c = hands(c, {"l": (0.475, 1.60, 0.36), "r": (0.46, 1.56, 0.38)}, (0.22, 1.0, 0.12), (-0.1, -0.1, 1.0), pole=(0.55, -1, -0.15), noise=0.026, keep=0.1)
    return finish("idle_gk", c, contacts=con, grip=["open", "open"], source="CMU 140_06, arms by IK")


ALL = [idle, idle_2, idle_tired, idle_att, idle_def, idle_def_high, idle_gk]


if __name__ == "__main__":
    want = sys.argv[1:]
    for f in ALL:
        if not want or f.__name__ in want:
            clip = f()
            clip.save()
            gait.report(clip)
