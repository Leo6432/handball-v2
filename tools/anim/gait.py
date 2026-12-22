"""Loops of locomotion: cycles of one or several takes -> mean cycle, symmetric, closed, feet locked, in place, 30 images/s."""
import functools

import numpy as np

import feet
import rig
from rig import IDX, NB, axis_angle, qmul, qrot, slerp

from retarget import UP, Motion, Take, retarget

# quiet take of each actor: gives the orientation of his soles when he stands
CALIBRATION = {"09": "09_12", "16": "16_47", "35": "35_01", "78": "78_24", "102": "78_24", "127": "127_03", "07": "07_01", "08": "08_01"}
_bias = {}


def bias_of(subject):
    if subject not in _bias:
        t = CALIBRATION.get(subject)
        _bias[subject] = feet.foot_bias(retarget(Take(t))) if t else None
    return _bias[subject]


@functools.lru_cache(maxsize=24)
def _load(take):
    m = retarget(Take(take))
    m = feet.apply_bias(m, bias_of(take.split("_")[0]) or feet.foot_bias(m))
    m.known = feet.detect(m)
    m.pelvis[:, 1] -= feet.floor_level(m)
    return m


def load(take, t0=None, t1=None):
    """retargeted take with flat soles; `known` = contacts of the feet (whole take only)"""
    m = _load(take)
    if t0 is None and t1 is None:
        return m.copy()
    return m.cut(t0 or 0, t1 if t1 is not None else m.duration)


def cycles(m, contacts=None, first="l"):
    """list of (left strike, right strike, next left strike) in seconds"""
    c = contacts or m.known or feet.detect(m)
    other = "r" if first == "l" else "l"
    # a contact that begins with the take is not a strike
    a = [x[0] for x in c[first] if x[0] > 0.02]
    b = [x[0] for x in c[other] if x[0] > 0.02]
    out = []
    for t0, t1 in zip(a[:-1], a[1:]):
        mid = [t for t in b if t0 < t < t1]
        if len(mid) == 1:
            out.append((t0, mid[0], t1))
    return out


def straighten(m, direction):
    """turns a cycle so that its travel goes to `direction` (degrees, 0 = +Z, 90 = +X), and puts its start on the origin"""
    d = m.pelvis[-1] - m.pelvis[0]
    a = np.degrees(np.arctan2(d[0], d[2]))
    m = m.turned(direction - a)
    return m.moved(-m.pelvis[0, 0], 0, -m.pelvis[0, 2])


def _lift(contacts, strike, limit):
    """end of the contact that begins at `strike`"""
    c = min(contacts, key=lambda x: abs(x[0] - strike))
    return min(c[1], limit)


def _stance(contacts, strike, T):
    """duration of the support that begins at `strike`, or of the previous one when it lasts more than 60 % of the cycle"""
    i = min(range(len(contacts)), key=lambda j: abs(contacts[j][0] - strike))
    d = contacts[i][1] - contacts[i][0]
    return contacts[i - 1][1] - contacts[i - 1][0] if d > 0.6 * T and i else min(d, 0.7 * T)


def mean_cycle(parts, direction=0.0, samples=96, sym=1.0):
    """parts: list of (Motion, (left strike, right strike, left strike)[, weight]).

    Returns a closed cycle of `samples` images, its travel [x, z], its duration and its contacts in fractions of the cycle.
    sym = 1: the two halves are made symmetric (walk, run); 0 keeps the rhythm of the actor (side steps)."""
    ms, durations, travels, ws, con = [], [], [], [], []
    half = 0.5 if sym else float(np.mean([(p[1][1] - p[1][0]) / (p[1][2] - p[1][0]) for p in parts]))
    n1 = int(round(half * samples))
    half = n1 / samples
    for part in parts:
        m, (t0, tr, t1) = part[0], part[1]
        c = straighten(feet.warp(m, (t0, tr, t1), [n1, samples - n1]), direction)
        d = c.pelvis[-1] - c.pelvis[0]
        # only keep the oscillation around the uniform travel
        u = np.linspace(0, 1, len(c))[:, None]
        c.pelvis = c.pelvis - u * (d * [1, 0, 1])
        ms.append(c)
        durations.append(t1 - t0); travels.append(np.hypot(d[0], d[2])); ws.append(part[2] if len(part) > 2 else 1.0)
        k = m.known or feet.detect(m)
        phase = lambda t: half * (t - t0) / (tr - t0) if t < tr else half + (1 - half) * (t - tr) / (t1 - tr) if t < t1 else 1 + half * (t - t1) / (tr - t0)
        # a support that goes on because the actor stops after this cycle is replaced by the one before
        con.append((phase(_lift(k["l"], t0, t1)), phase(tr + _stance(k["r"], tr, t1 - t0))))
    w = np.array(ws) / np.sum(ws)
    T, D = float(w @ durations), float(w @ travels)
    lift_l, lift_r = (float(x) for x in w @ np.array(con))
    c, _ = feet.close(feet.average(ms, w))
    if sym:
        o = c.mirrored()
        o = Motion(np.roll(o.pelvis, n1, 0), np.roll(o.q, n1, 0), c.fps, c.name)
        c = feet.average([c, o], [1 - sym / 2, sym / 2])
        long = (lift_l + lift_r - half) / 2
        lift_l, lift_r = lift_l + (long - lift_l) * sym, lift_r + (long + half - lift_r) * sym
    c.pelvis[:, [0, 2]] -= c.pelvis[:, [0, 2]].mean(0)
    a = np.radians(direction)
    c.fps = samples / T
    return c, np.array([np.sin(a), np.cos(a)]) * D, T, {"l": [[0.0, lift_l]], "r": [[half, lift_r]]}


def turn_local(m, bone, x=0, y=0, z=0, weight=None):
    """adds a rotation (degrees, world axes seen by the bind pose: X bow, Y left, Z left side up) to a bone, in the frame of its parent; the children follow"""
    m = m.copy()
    n = len(m)
    r = lambda v: np.broadcast_to(np.asarray(v, float), (n,)) * (1 if weight is None else weight)
    k = qmul(qmul(axis_angle(UP, np.radians(r(y))), axis_angle([1.0, 0, 0], np.radians(r(x)))), axis_angle([0, 0, 1.0], np.radians(r(z))))
    i = IDX[bone]
    m.q[:, i] = qmul(k, m.q[:, i])
    return m


def finish(name, c, travel, T, contacts, frames=None, clean=None, hook=None, **meta):
    """closed cycle -> cleaned loop at 30 images/s (Clip). contacts: fractions of the cycle; hook(Motion, contacts in seconds) may rework
    the three tiled cycles before the clean-up"""
    n = len(c)
    N = frames or max(2, int(round(T * rig.FPS)))
    T2 = N / rig.FPS
    travel = np.asarray(travel, float) * T2 / T  # the speed is kept when the length is rounded to whole images
    c = Motion(c.pelvis, c.q, n / T2, name)
    u = np.arange(3 * n) / n
    t3 = feet.tile(c, 3, travel)
    t3.pelvis[:, [0, 2]] += (u - np.floor(u))[:, None] * travel
    con = {}
    for s, v in contacts.items():
        k = sorted([(a + i) * T2, (b + i) * T2] for i in range(-1, 4) for a, b in v)
        con[s] = [[max(0.0, a), min(3 * T2 - 1 / c.fps, b)] for a, b in k if b > 0 and a < 3 * T2 - 2 / c.fps]
    if hook:
        t3 = hook(t3, con)
    t3 = feet.clean(t3, con, **(clean or {}))
    t3.pelvis[:, [0, 2]] -= u[:, None] * travel
    mid = Motion(t3.pelvis[n:2 * n + 1], t3.q[n:2 * n + 1], c.fps, name)
    mid.pelvis[:, [0, 2]] += travel
    mid.pelvis[:, [0, 2]] -= mid.pelvis[:-1, [0, 2]].mean(0)
    p, q = mid.sample(np.arange(N) / rig.FPS)
    v = np.hypot(*travel) / T2
    out = {}
    for s in "lr":  # a contact that goes through the end of the loop is written in two parts
        k = []
        for a, b in contacts[s]:
            a, b = a % 1.0, a % 1.0 + (b - a)
            k += [[a, 1.0], [0.0, b - 1]] if b > 1 + 1e-6 else [[a, b]]
        out[s] = sorted([round(a * T2, 3), round(b * T2, 3)] for a, b in k)
    clip = rig.Clip(name, p, q, True, speed=round(float(v), 3), dir=round(float(np.degrees(np.arctan2(travel[0], travel[1]))), 1), contacts=out, **meta)
    clip.dense = mid
    return clip


def report(clip):
    m = clip.meta
    W, P = rig.fk(clip.pelvis, clip.q)
    v = np.array([np.sin(np.radians(m.get("dir", 0))), np.cos(np.radians(m.get("dir", 0)))]) * m.get("speed", 0)
    out = []
    for s in "lr":
        i = IDX[f"ball_{s}"]
        worst = 0
        for a, b in m["contacts"].get(s, []):
            k = [f for f in range(clip.frames) if a + 0.02 <= f / rig.FPS <= b - 0.02]
            if len(k) > 1:
                q = P[k, i][:, [0, 2]] + np.outer(np.array(k) / rig.FPS, v)
                worst = max(worst, np.linalg.norm(q - q.mean(0), axis=1).max())
        out.append(f"{s} {m['contacts'].get(s)} slide {worst * 100:.1f} cm")
    print(f"{clip.name:14s} {clip.frames} img {clip.duration:.2f}s speed {m.get('speed')} dir {m.get('dir')} pelvis {clip.pelvis[:, 1].min():.3f}..{clip.pelvis[:, 1].max():.3f} | " + " | ".join(out))
