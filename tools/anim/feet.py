"""Feet: contacts with the floor, locking, soft knees, loops.

During a contact the shoe is a rigid sole that rolls on the floor: around the heel while the toes are up, flat, then around the ball of the
foot while the heel rises (the toes stay flat and bend), at last around the tip of the toes. The ankle is computed from this rolling,
the leg follows with inverse kinematics; between two contacts the correction is spread over the swing. So there is no sliding and no
penetration by construction, and the timing of the actor is kept.
"""
import numpy as np
from scipy.ndimage import gaussian_filter1d, maximum_filter1d

import rig
from rig import IDX, NB, REST, axis_angle, qinv, qmul, qnorm, qrot, slerp

from retarget import UP, Motion

ID = np.array([0, 0, 0, 1.0])
X = np.array([1.0, 0, 0])
Z = np.array([0, 0, 1.0])
SOLE = {s: {"heel": np.array([g * 0.205, 0, -0.045]), "ball": np.array([g * 0.2156, 0, 0.1499]), "toe": np.array([g * 0.211, 0, 0.214])}
        for s, g in (("l", 1), ("r", -1))}
LEG = np.linalg.norm(REST[IDX["calf_l"]] - REST[IDX["thigh_l"]]) + np.linalg.norm(REST[IDX["foot_l"]] - REST[IDX["calf_l"]])
TOE_BEND = 48.0  # degrees: the toes bend no more than that, then the foot rolls on their tip


def smoothstep(a, b, x):
    t = np.clip((np.asarray(x, float) - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def yaw_quat(deg):
    return axis_angle(UP, np.radians(deg))


def split(W):
    """world rotation of a foot -> heading, pitch (+ = heel up), roll, in degrees"""
    f = qrot(W, Z)
    psi = np.arctan2(f[..., 0], f[..., 2])
    phi = np.arcsin(np.clip(-f[..., 1], -1, 1))
    r = qmul(qinv(qmul(axis_angle(UP, psi), axis_angle(X, phi))), W)
    r = r * np.where(r[..., 3:4] < 0, -1, 1)
    return np.degrees(psi), np.degrees(phi), np.degrees(2 * np.arctan2(r[..., 2], r[..., 3]))


def join(psi, phi, rho):
    return qmul(qmul(yaw_quat(psi), axis_angle(X, np.radians(phi))), axis_angle(Z, np.radians(rho)))


def sole_points(W, P, s):
    i = IDX[f"foot_{s}"]
    return {k: P[:, i] + qrot(W[:, i], p - REST[i]) for k, p in SOLE[s].items()}


def speed(p, fps, horizontal=True):
    v = np.gradient(p, 1 / fps, axis=0)
    return np.hypot(v[:, 0], v[:, 2]) if horizontal else np.linalg.norm(v, axis=1)


# ---------------------------------------------------------------- calibration of an actor


def foot_bias(m, quiet=0.12):
    """rotation (frame of the foot) that makes the soles flat when the actor stands, per side, measured on quiet instants of a take"""
    W, P = m.fk()
    out = {}
    for s in "lr":
        i = IDX[f"foot_{s}"]
        pts = sole_points(W, P, s)
        v = np.maximum(speed(pts["heel"], m.fps), speed(pts["ball"], m.fps))
        low = (pts["heel"][:, 1] + pts["ball"][:, 1]) / 2
        near = low < np.percentile(low, 2) + 0.05
        lim = max(quiet, np.percentile(v[near], 15))
        ok = near & (v <= lim)
        psi, phi, rho = split(W[ok][:, i])
        out[s] = qinv(join(0, np.median(phi), np.median(rho)))
        out[s + "_angles"] = (float(np.median(phi)), float(np.median(rho)))
    return out


def apply_bias(m, bias):
    m = m.copy()
    for s in "lr":
        m.q[:, IDX[f"foot_{s}"]] = qmul(m.q[:, IDX[f"foot_{s}"]], bias[s])
        m.q[:, IDX[f"ball_{s}"]] = ID
    return m


# ---------------------------------------------------------------- contacts


def _runs(mask):
    d = np.diff(np.concatenate([[0], mask.astype(int), [0]]))
    return list(zip(np.where(d == 1)[0], np.where(d == -1)[0]))  # [a, b)


def detect(m, v_limit=None, h_limit=0.045, gap=0.05, least=0.05):
    """contacts of each foot: {'l': [[t0, t1], ...], 'r': ...} in seconds"""
    W, P = m.fk()
    out = {}
    for s in "lr":
        pts = sole_points(W, P, s)
        vh, vb = speed(pts["heel"], m.fps), speed(pts["ball"], m.fps)
        v = np.minimum(vh, vb)
        low = np.minimum(pts["heel"][:, 1], pts["ball"][:, 1])
        lim = v_limit if v_limit is not None else np.clip(0.13 * np.percentile(np.maximum(vh, vb), 95), 0.3, 1.4)
        # floor under this foot: height of its slow instants (the floor of some captures is not perfectly level)
        slow = v < lim
        if not slow.any():
            out[s] = []
            continue
        floor = np.percentile(low[slow], 10)
        c = slow & (low < floor + h_limit)
        for a, b in _runs(~c):  # fills short holes
            if 0 < a and b < len(c) and (b - a) / m.fps < gap:
                c[a:b] = True
        out[s] = [[a / m.fps, (b - 1) / m.fps] for a, b in _runs(c) if (b - a) / m.fps >= least]
    return out


# ---------------------------------------------------------------- clean-up


def floor_level(m):
    """median height of the lowest point of the soles during the contacts (0 when the feet never touch the floor)"""
    W, P = m.fk()
    out = []
    for s in "lr":
        y = np.min([p[:, 1] for p in sole_points(W, P, s).values()], axis=0)
        for a, b in (m.known or detect(m))[s]:
            out.append(y[int(round(a * m.fps)):int(round(b * m.fps)) + 1])
    return float(np.median(np.concatenate(out))) if out else 0.0


def _rolling(s, phi):
    """ankle seen from the ball of the foot (or from the heel when phi < 0), in the frame of the heading, and bend of the toes"""
    ank = REST[IDX[f"foot_{s}"]]
    so = SOLE[s]
    r = lambda a, v: qrot(axis_angle(X, np.radians(a)), v)
    heel = (so["heel"] - so["ball"]) + r(phi, np.broadcast_to(ank - so["heel"], phi.shape + (3,)))
    bend = np.clip(phi, 0, TOE_BEND)
    tip = (so["toe"] - so["ball"]) + r(np.maximum(phi - bend, 0), np.broadcast_to(so["ball"] - so["toe"], phi.shape + (3,)))
    ball = tip + r(phi, np.broadcast_to(ank - so["ball"], phi.shape + (3,)))
    return np.where(phi[:, None] < 0, heel, ball), bend


def clean(m, contacts=None, flat=2.0, knee=0.9985, level=True, clearance=0.012, sink=0.0, roll_keep=0.35, blend=0.09, wrap=False):
    """locks the feet during the contacts.

    flat: pitch (degrees) under which the sole is laid flat; knee: longest leg allowed (1 = straight); level: moves the pelvis up or down so
    that the average leg keeps the flexion of the actor; clearance: least height of the sole during the swing; sink: lowers the pelvis (m)
    """
    contacts = contacts or detect(m)
    m = m.copy()
    F, fps = len(m), m.fps
    W, P = m.fk()
    goal, rot, bend, held = {}, {}, {}, {}
    for s in "lr":
        i = IDX[f"foot_{s}"]
        raw_p, raw_w = P[:, i], W[:, i]
        psi, phi, rho = split(raw_w)
        pts = sole_points(W, P, s)
        vb, vh = speed(pts["ball"], fps), speed(pts["heel"], fps)
        off = np.full((F, 3), np.nan)
        dq = np.tile(ID, (F, 1))
        w = np.zeros(F)
        bd = np.zeros(F)
        for t0, t1 in contacts[s]:
            a, b = int(round(t0 * fps)), min(int(round(t1 * fps)), F - 1)
            k = np.arange(a, b + 1)
            ph = phi[k] * smoothstep(flat * 0.4, flat * 2.2, np.abs(phi[k]))
            flatness = np.exp(-(phi[k] / 7) ** 2) + 1e-3
            c = np.average(np.unwrap(np.radians(psi[k])), weights=flatness / (0.05 + vb[k]))
            c = np.degrees(c)
            free = smoothstep(8, 40, ph)
            ps = c + free * ((psi[k] - c + 180) % 360 - 180)
            ro = rho[k] * roll_keep * smoothstep(4, 25, np.abs(ph))
            # anchor of the ball of the foot; for an instant on the heel, the ball is where it will be once the foot is flat
            lay = pts["heel"][k] + qrot(yaw_quat(np.full(len(k), c)), SOLE[s]["ball"] - SOLE[s]["heel"])
            est = np.where((ph < 0)[:, None], lay, pts["ball"][k])
            wt = (flatness + 0.15) / (0.06 + np.where(ph < 0, vh[k], vb[k])) ** 2
            anchor = np.average(est, axis=0, weights=wt) * [1, 0, 1]
            rel, bd[k] = _rolling(s, ph)
            q = join(ps, ph, ro)
            off[k] = anchor + qrot(yaw_quat(ps), rel) - raw_p[k]
            dq[k] = qmul(q, qinv(raw_w[k]))
            w[k] = 1
        held[s] = w > 0
        goal[s], rot[s], bend[s] = off, dq, bd
    lift = 0.0
    if level:
        d = np.concatenate([goal[s][held[s]][:, 1] for s in "lr" if held[s].any()] or [np.zeros(1)])
        lift = float(np.median(d))
    m.pelvis[:, 1] += lift - sink
    for s in "lr":
        off = goal[s] - [0, lift - sink, 0]
        goal[s] = _bridge(off, held[s], fps, wrap)
        rot[s] = _fade(rot[s], held[s], fps, blend, wrap)
        bend[s] = _fade_scalar(bend[s], held[s], fps, 0.1, wrap)
    W, P = m.fk()
    ankles = {}
    for s in "lr":
        i = IDX[f"foot_{s}"]
        ankles[s] = P[:, i] + goal[s]
        wf = qnorm(qmul(rot[s], W[:, i]))
        low = np.min([(qrot(wf, SOLE[s][k] - REST[i]))[:, 1] for k in ("heel", "ball")], axis=0) + ankles[s][:, 1]
        # the foot in the air never brushes the floor
        need = np.where(held[s], 0, np.maximum(0, clearance * _air(held[s], fps, wrap) - low))
        ankles[s][:, 1] += need
        rot[s] = wf
    # soft knees: the pelvis goes down when a leg on the floor would be too long
    drop = np.zeros(F)
    for s in "lr":
        h = P[:, IDX[f"thigh_{s}"]]
        d = ankles[s] - h
        flat_d = np.hypot(d[:, 0], d[:, 2])
        lim = LEG * knee
        reach = np.sqrt(np.maximum(lim ** 2 - flat_d ** 2, 0.05))
        on = maximum_filter1d(held[s].astype(float), max(1, int(0.03 * fps)) * 2 + 1, mode="wrap" if wrap else "nearest") > 0
        drop = np.maximum(drop, np.where(on, -d[:, 1] - reach, 0))
    if drop.max() > 0:
        md = "wrap" if wrap else "nearest"
        k = max(1, int(0.045 * fps))
        drop = gaussian_filter1d(maximum_filter1d(drop, 2 * k + 1, mode=md), k * 0.6, mode=md)
        m.pelvis[:, 1] -= drop
    m = legs(m, ankles, rot, bend)
    m.contacts = contacts
    m.lift, m.drop = lift, float(drop.max())
    return m


def legs(m, ankles, feet, bend=None):
    """legs by inverse kinematics: ankles[s] world positions, feet[s] world rotations, bend[s] flexion of the toes (degrees)"""
    m = m.copy()
    W, _ = m.fk()
    for s in "lr":
        t, c, f, b = (IDX[f"{n}_{s}"] for n in ("thigh", "calf", "foot", "ball"))
        pole = qrot(W[:, t], Z)
        m.q[:, f] = qmul(qinv(W[:, c]), feet[s])
        m.q = rig.ik_limb(m.pelvis, m.q, "leg", s, ankles[s], pole=pole)
        if bend is not None:
            m.q[:, b] = axis_angle(X, np.radians(-bend[s]))
    return m


def _bridge(off, held, fps, wrap):
    """correction of the ankle: given during the contacts, smooth cubic in between"""
    F = len(off)
    if not held.any():
        return np.zeros_like(off)
    if wrap:
        r = _bridge(np.tile(off, (3, 1)), np.tile(held, 3), fps, False)
        return r[F:2 * F]
    k = np.where(held)[0]
    out = off.copy()
    for a, b in _runs(~held):
        if a == 0:
            out[a:b] = off[k[0]]
        elif b == F:
            out[a:b] = off[k[-1]]
        else:
            u = (np.arange(a, b) - (a - 1)) / (b - a + 1)
            e = (u * u * (3 - 2 * u))[:, None]
            out[a:b] = off[a - 1] * (1 - e) + off[b] * e
    return gaussian_filter1d(out, 0.006 * fps, axis=0, mode="nearest")


def _fade(dq, held, fps, time, wrap):
    """correction of the rotation of the foot: vanishes within `time` seconds around the contacts"""
    F = len(dq)
    if wrap:
        return _fade(np.tile(dq, (3, 1)), np.tile(held, 3), fps, time, False)[F:2 * F]
    out = dq.copy()
    n = max(1, int(time * fps))
    for a, b in _runs(~held):
        ka = np.arange(a, b)
        wa = 1 - smoothstep(0, n, ka - (a - 1)) if a > 0 else np.zeros(b - a)
        wb = 1 - smoothstep(0, n, b - ka) if b < F else np.zeros(b - a)
        if b - a < 2 * n:  # short flight: plain blend from one contact to the next
            u = (ka - (a - 1)) / (b - a + 1)
            g = np.clip((b - a) / (2 * n), 0, 1)
            wa, wb = np.maximum(wa, (1 - g) * (1 - u)) if a > 0 else wa, np.maximum(wb, (1 - g) * u) if b < F else wb
            s_ = np.maximum(wa + wb, 1)
            wa, wb = wa / s_, wb / s_
        q = np.zeros((b - a, 4)) + ID * (1 - wa - wb)[:, None]
        if a > 0:
            q += dq[a - 1] * np.where(dq[a - 1][3] < 0, -1, 1) * wa[:, None]
        if b < F:
            q += dq[b] * np.where(dq[b][3] < 0, -1, 1) * wb[:, None]
        out[a:b] = qnorm(q)
    return out


def _fade_scalar(v, held, fps, time, wrap):
    F = len(v)
    if wrap:
        return _fade_scalar(np.tile(v, 3), np.tile(held, 3), fps, time, False)[F:2 * F]
    out = v.copy()
    n = max(1, int(time * fps))
    for a, b in _runs(~held):
        k = np.arange(a, b)
        x = np.zeros(b - a)
        if a > 0:
            x = v[a - 1] * (1 - smoothstep(0, n, k - (a - 1)))
        out[a:b] = x
    return out


def _air(held, fps, wrap):
    """0 at the contacts, 1 in the middle of the swing"""
    F = len(held)
    if wrap:
        return _air(np.tile(held, 3), fps, False)[F:2 * F]
    out = np.zeros(F)
    for a, b in _runs(~held):
        k = np.arange(a, b)
        n = 0.05 * fps
        out[a:b] = np.minimum(smoothstep(0, n, k - a + 1) if a > 0 else 1, smoothstep(0, n, b - k) if b < F else 1)
    return out


# ---------------------------------------------------------------- loops


def tile(m, n, travel):
    """n copies of a closed cycle (without its last image) one after the other, `travel` = displacement of one cycle [x, z]"""
    k = len(m)
    d = np.array([travel[0], 0, travel[1]])
    p = np.concatenate([m.pelvis + d * i for i in range(n)])
    return Motion(p, np.tile(m.q, (n, 1, 1)), m.fps, m.name) if k else m


def close(m):
    """m: one cycle, last image = first image of the next cycle. Spreads the difference; returns the cycle without its last image and the travel"""
    n = len(m) - 1
    u = np.linspace(-0.5, 0.5, n + 1)
    travel = (m.pelvis[-1] - m.pelvis[0])[[0, 2]]
    p = m.pelvis.copy()
    p[:, 1] -= u * (m.pelvis[-1, 1] - m.pelvis[0, 1])
    err = qmul(qinv(m.q[0]), m.q[-1])
    err = err * np.where(err[:, 3:4] < 0, -1, 1)
    q = m.q.copy()
    for i in range(NB):
        half = slerp(ID, qinv(err[i]), np.abs(u))
        half = np.where((u < 0)[:, None], qinv(half), half)
        q[:, i] = qmul(m.q[:, i], half)
    return Motion(p[:-1], qnorm(q[:-1]), m.fps, m.name), travel


def warp(m, marks, samples):
    """resamples a motion so that the instants `marks` (s) fall on fixed images; samples = number of images between two marks (int or list)"""
    n = [samples] * (len(marks) - 1) if np.isscalar(samples) else list(samples)
    t = np.concatenate([np.linspace(a, b, k, endpoint=False) for a, b, k in zip(marks[:-1], marks[1:], n)] + [[marks[-1]]])
    p, q = m.sample(t)
    return Motion(p, q, m.fps, m.name)


def average(ms, weights=None):
    """mean of motions with the same number of images (aligned instants)"""
    w = np.ones(len(ms)) if weights is None else np.asarray(weights, float)
    w = w / w.sum()
    p = sum(k * x.pelvis for k, x in zip(w, ms))
    ref = ms[0].q
    q = sum(k * x.q * np.where((x.q * ref).sum(-1, keepdims=True) < 0, -1, 1) for k, x in zip(w, ms))
    return Motion(p, qnorm(q), ms[0].fps, ms[0].name)
