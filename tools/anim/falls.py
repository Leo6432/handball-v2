"""Falls, getting up, stumble: python falls.py [names...]  -> tools/anim/clips/*.npz"""
import sys

import numpy as np
from scipy.ndimage import gaussian_filter1d

import feet
import gait
import ground
import layers as L
import locomotion
import oneshot as S
import rig
from rig import IDX

from retarget import Motion


# Place of the centre of mass of the lying body in front of the player of the simulation: the falls end there and the clips "getup" start from there, so that
# nothing slides on the floor in between. On the belly it is almost above the player, as at the end of the dive shot; on the back he falls away from his feet.
LYING_F, LYING_B = 0.15, -1.0


def carry_to(m, z, t0, t1):
    """centre of mass (floor) from the origin to `z` metres in front of it between t0 and t1, whatever the travel of the capture was"""
    c = L.com(m.fk()[1])
    t = L.times(m)
    want = z * L.smoothstep(t0, t1, t) + (c[:, 2] - gaussian_filter1d(c[:, 2], 0.1 * m.fps, mode="nearest"))
    out = m.moved(0, 0, 0)
    out.pelvis[:, 0] -= gaussian_filter1d(c[:, 0], 0.1 * m.fps, mode="nearest")
    out.pelvis[:, 2] += want - c[:, 2]
    return out


def fall_b():
    """the feet slip forwards, he lands on the seat, then on the back, the arms brake"""
    m = S.piece("90_18", 0.60, 1.68, face=float(np.mean(gait.load("90_18").chest_heading()[:60])))
    t = L.times(m)
    # the raised hand comes down on the chest, the other arm on the floor
    sore = dict(wrist=(0.03, 1.33, 0.20), pole=(1, -0.6, -0.5), fingers=(-0.75, 0.6, -0.1), palm=(0, 0, -1), hand_frame="spine_03")
    m = L.arm_keys(m, "r", [(0.5, None), (0.96, sore), (m.duration, sore)], seed=3, life=0.4)
    m = ground.rest_limbs(m, L.smoothstep(0.6, 0.95, t), only=("arm_l", "leg_l", "leg_r"))
    m = ground.settle(m)
    m = carry_to(m, LYING_B, 0.08, 0.72)
    return S.finish("fall_b", m, 0.43, 1.0, contacts={"l": [[0.0, 0.06]], "r": [[0.0, 0.08]]}, grip=["open", "open"], source="CMU 90_18", hold=True)


def fall_f():
    """pushed or tripped while he runs: a foot stays behind, the body tips over it, the hands reach the floor first, the chest slides, the legs come down last"""
    a = S.cycle(locomotion.run_f(), 1)
    b = S.piece("90_16", 3.56, 4.36, timing=[(3.56, 0.0), (3.72, 0.24), (3.87, 0.42), (4.36, 0.92)], face=float(np.degrees(axis_of("90_16", 3.9))))
    n = int(round(1.06 * 120)) + 1
    t = np.arange(n) / 120
    pa, qa = a.sample(np.minimum(t, 0.3))
    pb, qb = b.sample(np.clip(t - 0.16, 0, None))
    m = Motion(pa, qa, 120, "fall_f")
    m = L.turn(m, "pelvis", x=34 * L.smoothstep(0.02, 0.24, t))
    m = L.bow(m, x=20 * L.smoothstep(0.02, 0.24, t))
    # the arms fly forward before the trunk is horizontal
    ahead = dict(wrist=(0.24, 1.62, 0.46), pole=(1, -0.5, 0.1), fingers=(-0.1, 0.5, 1), palm=(0.1, -0.6, 0.8), hand_frame="spine_03")
    for s in "lr":
        m = L.arm_keys(m, s, [(0.0, None), (0.22, ahead), (n / 120, ahead)], seed=5, life=0.0)
    w = L.smoothstep(0.12, 0.36, t)
    m.q = L.blend_quat(m.q, qb, np.repeat(w[:, None], rig.NB, 1))
    m.pelvis = pa * (1 - w[:, None]) + pb * w[:, None]
    # free fall of the centre of mass once the foot has lost the floor
    c = L.com(m.fk()[1])[:, 1]
    lost, lands = 0.09, 0.45
    y0 = c[int(lost * 120)]
    fall = np.where(t < lost, c, y0 - 0.5 * 9.81 * np.clip(t - lost, 0, None) ** 2)
    k = 1 - L.smoothstep(lands - 0.04, lands + 0.05, t)
    m.pelvis[:, 1] += (np.maximum(fall, 0.16) - c) * k
    m = ground.settle(m)
    m = ground.rest_limbs(m, 0.45 * L.smoothstep(0.24, 0.46, t) + 0.55 * L.smoothstep(0.55, 0.95, t))
    m = carry_to(m, LYING_F, 0.12, 0.8)
    # travel: the speed of the run dies while the chest slides on the floor
    v = 4.4 * (1 - L.smoothstep(0.36, 0.90, t)) ** 1.3
    z = np.concatenate([[0], np.cumsum((v[1:] + v[:-1]) / 2) / 120])
    m.pelvis[:, 2] += z
    m.known = {"l": [[0.0, 0.14]], "r": []}
    return S.finish("fall_f", m, 0.42, 1.0, travel=np.stack([0 * z, z], 1), grip=["open", "open"], source="CMU 78_12 + 90_16", hold=True)


def axis_of(take, t):
    """heading of the lying body (pelvis to neck), radians"""
    m = gait.load(take)
    _, P = m.fk()
    d = P[int(t * 120), IDX["neck_01"]] - P[int(t * 120), 0]
    return np.arctan2(d[0], d[2])


def getup_f():
    """push-up, both feet jump forward under the body, stands"""
    m = S.piece("139_16", 1.62, 3.66, timing=[(1.62, 0.0), (2.2, 0.26), (2.95, 0.60), (3.66, 1.12)], face="end")
    m = ground.settle(m)
    c = L.com(m.fk()[1])
    m = m.moved(-c[-1, 0], 0, -c[-1, 2])
    t = L.times(m)
    # the actor goes back to his feet; here the feet come to him: the body stays above the player
    k = 1 - L.smoothstep(0.10, 0.50, t)
    m.pelvis[:, 2] += (LYING_F - (c[0, 2] - c[-1, 2])) * k
    m.pelvis[:, 0] -= (c[0, 0] - c[-1, 0]) * k
    W, P = m.fk()
    hop = 0.075 * np.sin(np.pi * np.clip((t - 0.16) / 0.36, 0, 1)) ** 1.2
    m = feet.legs(m, {s: P[:, IDX[f"foot_{s}"]] + np.stack([0 * t, hop, 0 * t], 1) for s in "lr"}, {s: W[:, IDX[f"foot_{s}"]].copy() for s in "lr"})
    # hands flat on the same place of the floor until the feet carry him
    w = L.smoothstep(0.0, 0.2, t) * (1 - L.smoothstep(0.56, 0.72, t))
    for s in "lr":
        g = L.SG[s]
        m = L.reach(m, s, np.array([g * 0.34, 0.075, 0.40]), "world", pole=(1, 0.2, -0.8), pole_frame="world", weight=w)
        m = L.orient_hand(m, s, (0.15, 0.0, 1), (0, -1, 0), "world", weight=w, limit=95)
    m = L.gaze(m, L.track({0: 20, .3: 18, .6: 12, 1.12: 6}, t), 0, keep=0.4, weight=L.smoothstep(0.1, 0.4, t))
    m = ground.lift_limbs(ground.settle(L.untwist(m, 90)), only=("arm_l", "arm_r"))
    return S.finish("getup_f", m, 0.56, 1.12, grip=["flat", "flat"], source="CMU 139_16 + IK")


def getup_b():
    """sits up with a swing of the arms, a hand on the floor, stands"""
    m = S.piece("140_08", 1.55, 5.15, timing=[(1.55, 0.0), (2.75, 0.32), (4.1, 0.68), (5.15, 1.2)], face="end")
    m = ground.lift_limbs(ground.settle(L.untwist(m)), only=("arm_l", "arm_r"))
    m = to_origin(m, LYING_B)
    return S.finish("getup_b", m, 0.62, 1.2, grip=["open", "open"], source="CMU 140_08")


def to_origin(m, start):
    """standing at the end with the centre of mass on the origin of the player, lying at the beginning at the place where the falls end"""
    c = L.com(m.fk()[1])
    m = m.moved(-c[-1, 0], 0, -c[-1, 2])
    late = 1 - L.smoothstep(0, 0.5 * m.duration, L.times(m))
    m.pelvis[:, 2] += (start - (c[0, 2] - c[-1, 2])) * late
    m.pelvis[:, 0] -= (c[0, 0] - c[-1, 0]) * late
    return m


def stumble():
    """pushed: a long lunge, the trunk falls forward, two quick steps catch it"""
    m = S.piece("104_13", 3.58, 4.38, face="path")
    m = S.planted(m)
    m = L.gaze(m, pitch=16, keep=0.6)
    return S.finish("stumble", m, 0.2, 0.75, travel=S.path(m), grip=["open", "open"], source="CMU 104_13")


ALL = [fall_b, fall_f, getup_f, getup_b, stumble]


if __name__ == "__main__":
    S.run(ALL, sys.argv[1:])
