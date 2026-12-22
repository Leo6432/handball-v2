"""Loops of locomotion: cycles of one or several takes -> mean cycle, symmetric, closed, feet locked, in place, 30 images/s."""
import functools

import numpy as np
from scipy.ndimage import gaussian_filter1d, maximum_filter1d, median_filter

import feet
import rig
from rig import IDX, axis_angle, qmul, qnorm, slerp

from retarget import UP, Motion, Take, retarget

# quiet take of each actor: gives the orientation of his soles when he stands
CALIBRATION = {"09": "09_12", "16": "16_47", "35": "35_01", "78": "78_24", "102": "78_24", "127": "127_03", "07": "07_01", "08": "08_01",
               "90": "90_22", "104": "104_19", "139": "139_30", "140": "140_06", "143": "143_32"}
# takes of men who stand, sit or make gestures, with small jumps of the markers
QUIET = {"77_02", "14_27", "13_05", "137_41", "140_06", "140_07", "18_10", "21_11", "79_71", "79_74", "69_17", "69_19", "75_18"}
_bias = {}


def bias_of(subject):
    if subject not in _bias:
        t = CALIBRATION.get(subject)
        _bias[subject] = feet.foot_bias(retarget(Take(t))) if t else None
    return _bias[subject]


def without_jumps(m, sigma=0.075, times=6.0, least_turn=25.0, least_move=12.0):
    """calm takes: when a marker is hidden for an instant the body jumps by a few millimetres. These instants, far above what the bone does
    around them, are smoothed; all the rest is untouched. least_turn (rad/s2) and least_move (m/s2): smallest acceleration that counts"""
    m = m.copy()
    f = m.fps

    def weight(x, least):
        x = gaussian_filter1d(x, 1.0, axis=0, mode="nearest")
        a = np.linalg.norm(np.gradient(np.gradient(x, axis=0), axis=0), axis=1) * f * f
        jump = a > np.maximum(times * median_filter(a, int(0.9 * f) | 1, mode="nearest"), least)
        return gaussian_filter1d(maximum_filter1d(jump.astype(float), int(0.14 * f) | 1), 0.03 * f, mode="nearest")

    q = rig.continuous(m.q)
    each = [weight(2 * q[:, i], least_turn) for i in range(rig.NB)]
    arm = {s: [IDX[f"{b}_{s}"] for b in ("clavicle", "upperarm", "lowerarm", "hand")] for s in "lr"}
    head = [IDX["neck_01"], IDX["head"]]
    # the bones of a chain compensate each other: they are smoothed together. A jump of the trunk or of a leg concerns the whole body
    body = np.max([weight(m.pelvis, least_move)] + [each[i] for i in range(rig.NB) if i not in arm["l"] + arm["r"] + head], axis=0)
    w = np.repeat(body[:, None], rig.NB, 1)
    for chain in (arm["l"], arm["r"], head):
        w[:, chain] = np.max([body] + [each[i] for i in chain], axis=0)[:, None]
    m.pelvis = m.pelvis * (1 - body[:, None]) + gaussian_filter1d(m.pelvis, sigma * f, axis=0, mode="nearest") * body[:, None]
    m.q = slerp(q, qnorm(gaussian_filter1d(q, sigma * f, axis=0, mode="nearest")), w)
    return m


def without_flips(m, flex=(-55, 78), side=36, turn=58, margin=0.025):
    """a hidden marker of the toes turns the foot over during a few images of a swing: where the ankle goes beyond what a joint can do, it
    goes directly from the last possible position to the next one. Angles in degrees; + = toes down"""
    m = m.copy()
    k = int(margin * m.fps)
    for s in "lr":
        q = rig.continuous(m.q[:, IDX[f"foot_{s}"]])
        down = rig.qrot(rig.qinv(q), rig.REST[IDX[f"foot_{s}"]] - rig.REST[IDX[f"calf_{s}"]])  # the calf seen from the foot
        down = down / np.linalg.norm(down, axis=1, keepdims=True)
        ahead = rig.qrot(q, np.array([0, 0, 1.0]))
        a = np.degrees(np.arctan2(down[:, 2], -down[:, 1]))
        b = np.degrees(np.arcsin(np.clip(down[:, 0], -1, 1)))
        c = np.degrees(np.arctan2(ahead[:, 0], np.hypot(ahead[:, 1], ahead[:, 2])))
        bad = maximum_filter1d(((a < flex[0]) | (a > flex[1]) | (np.abs(b) > side) | (np.abs(c) > turn)).astype(int), 2 * k + 1) > 0
        for i, j in feet._runs(bad):
            if i == 0 or j == len(q):
                q[i:j] = q[j if i == 0 else i - 1] if not bad.all() else q[i:j]
                continue
            u = np.linspace(0, 1, j - i + 2)[1:-1]
            near = q[j] if q[i - 1] @ q[j] > 0 else -q[j]
            q[i:j] = slerp(np.repeat(q[i - 1][None], j - i, 0), np.repeat(near[None], j - i, 0), u * u * (3 - 2 * u))
        m.q[:, IDX[f"foot_{s}"]] = q
    return m


@functools.lru_cache(maxsize=24)
def _load(take):
    m = retarget(Take(take))
    if take in QUIET:
        m = without_jumps(m)
    m = feet.apply_bias(m, bias_of(take.split("_")[0]) or feet.foot_bias(m))
    m = without_flips(m)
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
    _, P = rig.fk(clip.pelvis, clip.q)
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
