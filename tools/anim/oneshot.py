"""Gestures and events (one-shot clips) made from a piece of capture: cutting, timing, floor, travel, markers."""
import numpy as np
from scipy.interpolate import PchipInterpolator
from scipy.ndimage import gaussian_filter1d

import feet
import gait
import layers as L
import rig
from rig import IDX

from retarget import Motion


def piece(take, t0, t1, timing=None, face="start", mirror=False, pad=0.0):
    """[t0, t1] of a take (name or Motion), 120 images/s, facing +Z ('start', 'end', 'mean', 'path' = its travel goes to +Z, or degrees), pelvis above the origin at the start.

    timing: [(time in the take, time in the clip)...] changes the speed of parts of it"""
    m = gait.load(take) if isinstance(take, str) else take
    known = m.known or feet.detect(m)
    if mirror:
        m = m.mirrored()
        known = {"l": known["r"], "r": known["l"]}
    if timing is None:
        timing = [(t0, 0.0), (t1, t1 - t0)]
    a, b = np.array([k[0] for k in timing], float), np.array([k[1] for k in timing], float)
    n = int(round(b[-1] * 120)) + 1
    t = np.arange(n) / 120
    src = PchipInterpolator(b, a)(np.clip(t, b[0], b[-1])) if len(a) > 2 else np.interp(t, b, a)
    p, q = m.sample(np.clip(src, 0, m.duration - 1e-3))
    out = Motion(p, q, 120, m.name)
    h = out.chest_heading()
    k = max(2, int(0.1 * 120))
    d = out.pelvis[-1] - out.pelvis[0]
    ang = {"start": np.mean(h[:k]), "end": np.mean(h[-k:]), "mean": np.mean(h), "path": np.degrees(np.arctan2(d[0], d[2]))}[face] if isinstance(face, str) else face
    out = out.turned(-float(ang))
    out = out.moved(-out.pelvis[0, 0], 0, -out.pelvis[0, 2])
    back = lambda x: float(np.interp(x, src, t))
    out.known = {s: [[back(max(c, src[0])), back(min(d, src[-1]))] for c, d in v if d > src[0] + 0.02 and c < src[-1] - 0.02] for s, v in known.items()}
    return out


def cycle(clip, n):
    """n cycles of a locomotion loop, in place, 120 images/s: legs under a gesture of the upper body"""
    d = clip.dense
    k = len(d) - 1
    T = k / d.fps
    t = np.arange(int(round(n * T * 120)) + 1) / 120
    p, q = d.sample(np.mod(t, T))
    con = {s: sorted([a + i * T, b + i * T] for i in range(n) for a, b in clip.meta["contacts"][s]) for s in "lr"}
    return Motion(p, q, 120, clip.name, con)


def fit(m, T):
    """the same motion stretched to T seconds (small changes only)"""
    k = T / m.duration
    p, q = m.sample(np.arange(int(round(T * m.fps)) + 1) / m.fps / k)
    return Motion(p, q, m.fps, m.name, m.known and {s: [[a * k, b * k] for a, b in v] for s, v in m.known.items()})


def planted(m, contacts=None, **kw):
    """locks the feet again after a rework of the pelvis or of the trunk"""
    c = contacts or m.known
    out = feet.clean(m, c, **kw)
    out.known = c
    return out


def centred(m):
    """mean centre of mass above the origin of the player"""
    c = L.com(m.fk()[1]).mean(0)
    return m.moved(-c[0], 0, -c[2])


def path(m, sigma=0.12):
    """travel of the player under the gesture: smooth path of the pelvis on the floor"""
    p = m.pelvis[:, [0, 2]] - m.pelvis[0, [0, 2]]
    return gaussian_filter1d(p, sigma * m.fps, axis=0, mode="nearest")


def finish(name, m, key, end=None, travel=None, contacts=None, loop=False, **meta):
    """samples at 30 images/s. travel: [n, 2] path given to the simulation (removed from the clip) or None"""
    m = m.copy()
    c = contacts or m.known or {"l": [], "r": []}
    T = (len(m) - 1) / m.fps
    if travel is not None:
        m.pelvis[:, [0, 2]] -= travel
        ts = np.unique(np.append(np.arange(0, T, 0.1), T))
        x = np.stack([np.interp(ts, np.arange(len(m)) / m.fps, travel[:, k]) for k in (0, 1)], 1)
        meta["travel"] = [[round(float(t), 3), round(float(a), 3), round(float(b), 3)] for t, (a, b) in zip(ts, x)]
    N = int(round(T * rig.FPS)) + (0 if loop else 1)
    p, q = m.sample(np.arange(N) / rig.FPS)
    con = {s: [[round(float(a), 3), round(float(b), 3)] for a, b in v if b - a > 0.02] for s, v in c.items()}
    clip = rig.Clip(name, p, rig.continuous(q), loop, key=round(float(key), 4), end=round(float(end if end is not None else T), 4), contacts=con, **meta)
    clip.dense = m
    return clip


def report(clip):
    """what the eye must check, in numbers"""
    m = clip.dense
    W, P = m.fk()
    low = min(feet.lowest(W, P)) if hasattr(feet, "lowest") else float(P[:, [IDX["ball_l"], IDX["ball_r"]], 1].min())
    c = L.com(P)
    print(f"{clip.name:14s} {clip.frames} img {clip.duration:.2f}s key {clip.meta.get('key')} end {clip.meta.get('end')} pelvis {m.pelvis[:, 1].min():.2f}..{m.pelvis[:, 1].max():.2f}"
          f" lowest foot {low * 100:+.1f} cm  com x {c[:, 0].min():+.2f}..{c[:, 0].max():+.2f} z {c[:, 2].min():+.2f}..{c[:, 2].max():+.2f}")


def run(clips, names):
    """builds, saves and reports the clips given by name (all of them without names)"""
    import ground
    for f in clips:
        if names and f.__name__ not in names:
            continue
        clip = f()
        clip.save()
        report(clip)
        if clip.dense.pelvis[:, 1].min() < 0.75:
            print("               lowest points (cm):", ground.report(clip.dense))
