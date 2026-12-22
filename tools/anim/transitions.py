"""Changes of state: braking from a run, quarter turns on the spot: python transitions.py [names...]  -> tools/anim/clips/*.npz"""
import sys

import numpy as np

import gait
import layers as L
import oneshot as S


def stop_run():
    """three shorter and shorter steps, the hips go down on the braking leg, then he stands"""
    con = gait.load("143_02").known
    t0 = min(a for a, _ in con["l"] if a > 0.6)  # a left strike: the same instant as the start of the loops
    m = S.piece("143_02", t0, t0 + 1.42, timing=[(t0, 0), (t0 + 0.62, 0.54), (t0 + 1.42, 1.2)], face="path")
    m = S.planted(m)
    m = L.gaze(m, pitch=4, keep=0.5)
    t = L.times(m)
    brake = 0.54
    m = L.bow(m, L.track({0: 0, brake - .12: -4, brake + .1: 4, m.duration: 0}, t))
    return S.finish("stop_run", m, brake, m.duration, travel=S.path(m), grip=["relaxed", "relaxed"], source="CMU 143_02")


def quarter(name, take, t0, t1, angle, contacts):
    """quarter turn: the head goes first, then the feet one after the other. The rotation is in the clip; contacts: read by eye, the feet
    pivot so close to the floor that the detection takes the pivot for a support"""
    whole = gait.load(take)
    whole.known = contacts
    m = S.piece(whole, t0, t1, timing=[(t0, 0.0), (t1, 0.95)], face="start")
    m = S.planted(m, clearance=0.03)
    a = m.chest_heading()
    m = L.turn(m, "pelvis", y=L.smoothstep(0, m.duration, L.times(m)) * (angle - (a[-1] - a[0])))
    m = S.planted(L.balance(m, 0.035, keep=0.8), clearance=0.03)
    ahead = L.track({0: 0, .22: 26, .5: 18, m.duration: 0}, L.times(m)) * np.sign(angle)
    m = L.gaze(m, pitch=3, yaw=ahead, keep=0.2)
    return S.finish(name, S.centred(m), 0.45, m.duration, turn=angle, grip=["relaxed", "relaxed"], source=f"CMU {take}")


def turn_l():
    return quarter("turn_l", "69_17", 0.86, 2.2, 90, {"l": [[0.0, 1.0], [1.42, 2.75]], "r": [[0.0, 1.62], [2.1, 3.4]]})


def turn_r():
    return quarter("turn_r", "69_19", 0.8, 2.2, -90, {"l": [[0.0, 1.74], [2.12, 3.4]], "r": [[0.0, 0.92], [1.47, 3.1]]})


ALL = [stop_run, turn_l, turn_r]


if __name__ == "__main__":
    S.run(ALL, sys.argv[1:])
