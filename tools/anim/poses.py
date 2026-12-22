"""Bases and key poses shared by the clips of the matches and of the bench: calm legs, easy run, claps, crossed arms, hands at rest."""
import numpy as np

import feet
import layers as L
import locomotion
import oneshot as S
import rig
from rig import IDX

from retarget import Motion

# arms, x to the outside, attached to the chest (see layers.arm_keys)
FIST_UP = dict(wrist=(0.25, 2.12, 0.14), pole=(1, 0.0, -0.1), fingers=(-0.05, 1, 0.12), palm=(-0.8, 0.0, 0.6))
FIST_DOWN = dict(wrist=(0.34, 1.58, 0.29), pole=(0.8, -1, -0.3), fingers=(-0.05, 1, 0.12), palm=(-0.85, 0.0, -0.5))
PASS = dict(wrist=(0.29, 1.86, 0.30), pole=(1, -0.8, 0.1), fingers=(-0.05, 1, 0.2), palm=(-0.9, 0.0, 0.1))


# arms crossed: right forearm in front, its hand under the left arm, the left hand on the right arm
_ON = dict(frame="spine_03", hand_frame="spine_03")
CROSSED = {"l": dict(_ON, wrist=(-0.105, 1.315, 0.205), pole=(0.75, -1, 0.25), fingers=(-0.95, 0.30, 0.0), palm=(0.05, 0.1, -1)),
           "r": dict(_ON, wrist=(-0.085, 1.275, 0.265), pole=(0.75, -1, 0.30), fingers=(-0.90, -0.10, -0.45), palm=(0.3, 0.15, -1))}


def running(cycles=4):
    """an easy run under a gesture of the upper body (the animator replaces the legs by the real run)"""
    m = S.cycle(locomotion.jog_f(), cycles)
    return m, L.times(m)

def upper(name, m, key, **meta):
    return S.finish(name, m, key, m.duration, upper=True, **meta)

def standing(T, t0=1.6, forward=0.035):
    """legs and hips of a man who stands still"""
    m = S.piece("77_02", t0, t0 + T, face="mean")
    m.known = {s: [[0.0, m.duration]] for s in "lr"}
    return S.planted(S.centred(L.balance(m, forward)))

def crouch(take, t0, T, **kw):
    m = S.piece(take, t0, t0 + T, face="mean", **kw)
    m.known = {s: [[0.0, m.duration]] for s in "lr"}
    return S.planted(m)

def clap_pose(gap, y=1.42, z=0.40):
    """hands of a clap, `gap` metres between the wrists beyond the contact"""
    r = dict(wrist=(0.035 + gap * 0.62, y, z - 0.01), pole=(1, -0.9, -0.2), fingers=(-0.42, 0.72, 0.55), palm=(-0.92, -0.28, -0.12), limit=90)
    l = dict(wrist=(0.045 + gap * 0.38, y - 0.02, z), pole=(1, -0.9, -0.2), fingers=(-0.20, 0.55, 0.80), palm=(-0.9, 0.28, -0.05), limit=90)
    return {"r": r, "l": l}

def rest_arms(m, poses, noise=0.006, seed=1):
    """hands that lie somewhere during a whole loop: poses {side: arguments of arm_pose}, always a little alive"""
    n = len(m)
    for k, s in enumerate("lr"):
        if s not in poses:
            continue
        a = dict(poses[s])
        w = np.asarray(a.pop("wrist"), float) * [L.SG[s], 1, 1] + L.drift(n, seed * 10 + k, noise)
        f, p, hf, lim = a.pop("fingers", None), a.pop("palm", None), a.pop("hand_frame", "body"), a.pop("limit", 85)
        m = L.reach(m, s, w, a.pop("frame", "body"), rounds=4, **a)
        if f is not None:
            m = L.orient_hand(m, s, f, p, hf, limit=lim)
    return m

def crossed_arms(m, seed=4):
    """arms crossed on the chest during a whole motion"""
    return rest_arms(m, CROSSED, noise=0.003, seed=seed)


def beats_clap(m, period, y, z, seed, gap=0.17):
    """claps at a steady but human rhythm during a loop"""
    n = len(m)
    T = n / m.fps
    k = int(round(T / period))
    r0 = np.random.default_rng(seed)
    at = (np.arange(k) + 0.5) * T / k + r0.uniform(-.018, .018, k)
    hit, op = clap_pose(0.0, y, z), clap_pose(gap, y, z)
    # three loops in a row, the middle one is kept: no jump at the seam
    m3 = Motion(np.concatenate([m.pelvis] * 3), np.concatenate([m.q] * 3), m.fps, m.name)
    for s in "lr":
        keys = [(0.0, op[s])]
        for j in range(3):
            for i, b in enumerate(at):
                b = b + j * T
                g = 1.0 + 0.25 * np.sin(i * 2.1)
                o = clap_pose(gap * g, y, z)[s]
                keys += [(b - period * .5, o), (b, hit[s])]
        keys = [q for q in keys if q[0] >= 0]
        keys = [q for i, q in enumerate(keys) if i == 0 or q[0] > keys[i - 1][0] + .02]
        m3 = L.arm_keys(m3, s, keys, seed=seed, soft=2.0, life=0.0)
    return Motion(m3.pelvis[n:2 * n], m3.q[n:2 * n], m.fps, m.name)
