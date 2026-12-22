"""Rework of captured motions: hands on targets, trunk and head, key poses mixed with the capture. Everything works on a whole `Motion` at once.

A target can be attached to a bone: it is then a point of the BIND pose that follows this bone. (0, 1.35, 0.45) attached to spine_03 is a
point 45 cm in front of the chest, whatever the chest does. `frame`: a bone, 'body' (floor under the pelvis, heading of the body, metres) or 'world'.
"""
import numpy as np
from scipy.interpolate import CubicSpline, PchipInterpolator
from scipy.ndimage import gaussian_filter1d

import rig
from rig import IDX, NB, REST, axis_angle, qinv, qmul, qnorm, qrot, slerp

from retarget import UP, Motion, clavicle_pose

ID = np.array([0, 0, 0, 1.0])
SG = {"l": 1.0, "r": -1.0}


def smoothstep(a, b, x):
    t = np.clip((np.asarray(x, float) - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def curve(keys, t, period=None, sharp=False):
    """keys: {time: value or vector} -> values at t. Smooth cubic; periodic when `period` is given; sharp: no overshoot"""
    k = sorted(keys)
    v = np.array([np.asarray(keys[x], float) for x in k])
    t = np.asarray(t, float)
    if len(k) == 1:
        return np.broadcast_to(v[0], t.shape + v[0].shape).copy()
    if period:
        k = np.array(k)
        kk = np.concatenate([k + period * i for i in range(-2, 4)])
        vv = np.concatenate([v] * 6)
        f = PchipInterpolator(kk, vv) if sharp else CubicSpline(kk, vv)
        return f(np.mod(t, period))
    f = PchipInterpolator(k, v) if sharp else CubicSpline(k, v, bc_type="clamped")
    return f(np.clip(t, k[0], k[-1]))


def times(m):
    return np.arange(len(m)) / m.fps


def heading_quat(W):
    f = qrot(W[:, 0], np.array([0, 0, 1.0])) + qrot(W[:, IDX["spine_03"]], np.array([0, 0, 1.0]))
    return axis_angle(UP, np.arctan2(f[:, 0], f[:, 2]))


def frame_point(m, W, P, frame, point):
    point = np.broadcast_to(np.asarray(point, float), (len(m), 3))
    if frame == "world":
        return point
    if frame == "body":
        return m.pelvis * [1, 0, 1] + qrot(heading_quat(W), point)
    i = IDX[frame]
    return P[:, i] + qrot(W[:, i], point - REST[i])


def frame_dir(m, W, frame, d):
    d = np.broadcast_to(np.asarray(d, float), (len(m), 3))
    if frame == "world":
        return d
    if frame == "body":
        return qrot(heading_quat(W), d)
    return qrot(W[:, IDX[frame]], d)


def w_array(m, weight):
    return np.broadcast_to(np.asarray(weight, float), (len(m),))


def blend_quat(a, b, w):
    return slerp(a, b, np.broadcast_to(w, a.shape[:-1]))


# ---------------------------------------------------------------- arms


def clavicles(m, side, weight=1.0):
    """clavicle that fits the present direction of the arm; the upper arm keeps its world rotation"""
    W, _ = m.fk()
    a, c, k = IDX[f"upperarm_{side}"], IDX["spine_03"], IDX[f"clavicle_{side}"]
    d = REST[IDX[f"lowerarm_{side}"]] - REST[a]
    u = qrot(qinv(W[:, c]), qrot(W[:, a], d / np.linalg.norm(d)))
    q = blend_quat(m.q[:, k], clavicle_pose(u, side), w_array(m, weight))
    m.q[:, k] = q
    m.q[:, a] = qmul(qinv(qmul(W[:, c], q)), W[:, a])
    return m


def reach(m, side, target, frame="spine_03", pole=(0.4, -1, -0.5), pole_frame="spine_03", weight=1.0, keep_hand=False, rounds=3):
    """wrist on a target. pole = direction of the elbow (x to the outside for both arms). The hand keeps its rotation relative to the forearm,
    or its world rotation with keep_hand"""
    m = m.copy()
    w = w_array(m, weight)
    if w.max() <= 0:
        return m
    p = np.broadcast_to(np.asarray(pole, float), (len(m), 3)) * [SG[side], 1, 1]
    full = m.copy()
    for _ in range(rounds):
        W, P = full.fk()
        T = frame_point(full, W, P, frame, target)
        full.q = rig.ik_limb(full.pelvis, full.q, "arm", side, T, pole=frame_dir(full, W, pole_frame, p), keep_end=keep_hand)
        clavicles(full, side)
    for b in ("clavicle", "upperarm", "lowerarm", "hand"):
        i = IDX[f"{b}_{side}"]
        m.q[:, i] = blend_quat(m.q[:, i], full.q[:, i], w)
    return m


def orient_hand(m, side, fingers, palm, frame="body", weight=1.0, limit=75.0):
    """hand with the fingers towards `fingers` and the palm facing `palm` (directions; x to the outside for both hands).

    The twist of the forearm is limited (degrees from the neutral pose) to keep the wrist clean."""
    m = m.copy()
    W, _ = m.fk()
    n = len(m)
    mir = np.array([SG[side], 1, 1])
    f = frame_dir(m, W, frame, np.broadcast_to(np.asarray(fingers, float), (n, 3)) * mir)
    p = frame_dir(m, W, frame, np.broadcast_to(np.asarray(palm, float), (n, 3)) * mir)
    h, a = IDX[f"hand_{side}"], IDX[f"lowerarm_{side}"]
    d0 = REST[IDX[f"middle_01_{side}"]] - REST[h]
    d0 = d0 / np.linalg.norm(d0)
    n0 = rig.palm_normal(side)
    want = qmul(_frames(f, p), qinv(_frames(d0[None], n0[None])))
    local = qmul(qinv(W[:, a]), want)
    axis = REST[h] - REST[a]
    axis = axis / np.linalg.norm(axis)
    swing, twist = rig.swing_twist(local, axis)
    ang = 2 * np.degrees(np.arctan2((twist[..., :3] * axis).sum(-1), twist[..., 3]))
    ang = (ang + 180) % 360 - 180
    ang = np.clip(ang, -limit, limit)
    s = 2 * np.arccos(np.clip(np.abs(swing[..., 3]), 0, 1))
    top = np.radians(68)
    swing = np.where((s > top)[:, None], slerp(np.broadcast_to(ID, swing.shape), swing, np.where(s > top, top / np.maximum(s, 1e-6), 1.0)), swing)
    local = qmul(swing, axis_angle(axis, np.radians(ang)))
    m.q[:, h] = blend_quat(m.q[:, h], local, w_array(m, weight))
    return m


def untwist(m, limit=75.0, sides="lr", sigma=0.05):
    """arm nearly straight: the capture does not know whether the shoulder or the wrist turns. The twist of the hand beyond `limit` degrees
    goes back to the shoulder: the arm turns about the line shoulder - wrist, the hand does not move"""
    m = m.copy()
    W, P = m.fk()
    for s in sides:
        up, fore, hand = (IDX[f"{b}_{s}"] for b in ("upperarm", "lowerarm", "hand"))
        axis = REST[hand] - REST[fore]
        axis = axis / np.linalg.norm(axis)
        q = rig.continuous(m.q[:, hand])
        angle = np.unwrap(2 * np.arctan2(q[:, :3] @ axis, q[:, 3]))
        angle = np.degrees(angle - 2 * np.pi * np.round(np.median(angle) / (2 * np.pi)))
        over = gaussian_filter1d(angle - np.clip(angle, -limit, limit), sigma * m.fps, mode="nearest")
        if np.abs(over).max() < 1:
            continue
        line = P[:, hand] - P[:, up]
        r = qnorm(np.concatenate([line / np.linalg.norm(line, axis=1, keepdims=True) * np.sin(np.radians(over) / 2)[:, None], np.cos(np.radians(over) / 2)[:, None]], 1))
        m.q[:, up] = qmul(qinv(W[:, rig.PARENT[up]]), qmul(r, W[:, up]))
        m.q[:, hand] = qmul(qinv(qmul(r, W[:, fore])), W[:, hand])
    return m


def _frames(d, n):
    from scipy.spatial.transform import Rotation
    d = d / np.linalg.norm(d, axis=-1, keepdims=True)
    n = n - (n * d).sum(-1, keepdims=True) * d
    n = n / np.maximum(np.linalg.norm(n, axis=-1, keepdims=True), 1e-9)
    return Rotation.from_matrix(np.stack([d, n, np.cross(d, n)], -1)).as_quat()


def scale_joint(m, bone, gain, center=None):
    """amplifies (gain > 1) or calms (gain < 1) the motion of a joint around its mean"""
    m = m.copy()
    i = IDX[bone]
    q = m.q[:, i]
    q = q * np.where((q * q[:1]).sum(-1, keepdims=True) < 0, -1, 1)
    c = qnorm(q.mean(0)) if center is None else center
    d = qmul(qinv(c), q)
    d = d * np.where(d[:, 3:4] < 0, -1, 1)
    a = 2 * np.arctan2(np.linalg.norm(d[:, :3], axis=1), d[:, 3])
    ax = d[:, :3] / np.maximum(np.linalg.norm(d[:, :3], axis=1, keepdims=True), 1e-9)
    ax = np.where(a[:, None] < 1e-6, [1.0, 0, 0], ax)
    m.q[:, i] = qmul(c, axis_angle(ax, a * gain))
    return m


def arms_from(m, other, weight=1.0, sides="lr", chest=False):
    """copies the arms of another motion of the same length (local rotations: they follow the chest)"""
    m = m.copy()
    w = w_array(m, weight)
    bones = [f"{b}_{s}" for s in sides for b in ("clavicle", "upperarm", "lowerarm", "hand")]
    if chest:
        bones += ["spine_02", "spine_03", "neck_01", "head"]
    for b in bones:
        i = IDX[b]
        m.q[:, i] = blend_quat(m.q[:, i], other.q[:, i], w)
    return m


# ---------------------------------------------------------------- trunk and head


def turn(m, bone, x=0, y=0, z=0, carry=()):
    """adds a rotation in the axes of the heading of the body: x bow forward, y to the left, z left side up (degrees, numbers or arrays).

    The children follow, except the bones of `carry`, which keep their world rotation."""
    m = m.copy()
    n = len(m)
    W, _ = m.fk()
    H = heading_quat(W)
    r = lambda v: np.radians(np.broadcast_to(np.asarray(v, float), (n,)))
    k = qmul(qmul(axis_angle(UP, r(y)), axis_angle([1.0, 0, 0], r(x))), axis_angle([0, 0, 1.0], r(z)))
    k = qmul(qmul(H, k), qinv(H))
    i = IDX[bone]
    par = rig.PARENT[i]
    Wi = qmul(k, W[:, i])
    m.q[:, i] = Wi if par < 0 else qmul(qinv(W[:, par]), Wi)
    if carry:
        W2, _ = m.fk()
        for b in carry:
            j = IDX[b]
            m.q[:, j] = qmul(qinv(W2[:, rig.PARENT[j]]), W[:, j])
            W2, _ = m.fk()
    return m


def bow(m, x=0, y=0, z=0, share=(0.35, 0.3, 0.35), head=True):
    """bends or turns the trunk above the pelvis, spread over the three vertebrae; head: the head keeps its orientation"""
    for b, k in zip(("spine_01", "spine_02", "spine_03"), share):
        m = turn(m, b, np.asarray(x) * k, np.asarray(y) * k, np.asarray(z) * k, carry=("head",) if head and b == "spine_03" else ())
    if head:
        m = relax_neck(m)
    return m


def lean_of(m):
    """inclination of the back (pelvis to neck) in the heading of the body, degrees, + = forward"""
    W, P = m.fk()
    d = qrot(qinv(heading_quat(W)), P[:, IDX["neck_01"]] - P[:, 0])
    return np.degrees(np.arctan2(d[:, 2], d[:, 1]))


def lean_to(m, angle, keep=1.0, hips=0.4, planted=True):
    """mean inclination of the back at `angle` degrees (number or array); keep: part of the captured swing around the mean that stays;
    hips: share of the correction made by the pelvis, the vertebrae do the rest (rounded or hollow back); planted: the feet do not move"""
    W, P = m.fk()
    a = lean_of(m)
    want = angle + (a - a.mean()) * keep
    for _ in range(3):
        x = want - lean_of(m)
        m = turn(m, "pelvis", x=x * hips)
        m = bow(m, x=x * (1 - hips) * 1.25)
    return on_feet(m, W, P) if planted else m


def on_feet(m, W, P):
    """puts the feet back where they were in the pose W, P (after a rework of the pelvis)"""
    import feet
    return feet.legs(m, {s: P[:, IDX[f"foot_{s}"]].copy() for s in "lr"}, {s: W[:, IDX[f"foot_{s}"]].copy() for s in "lr"})


def relax_neck(m, share=0.45):
    """spreads the angle between the chest and the head over the neck and the head"""
    m = m.copy()
    n, h = IDX["neck_01"], IDX["head"]
    q = qmul(m.q[:, n], m.q[:, h])
    a = blend_quat(np.broadcast_to(ID, q.shape), q, np.full(len(m), share))
    m.q[:, n] = a
    m.q[:, h] = qmul(qinv(a), q)
    return m


def gaze(m, pitch=0.0, yaw=0.0, roll=0.0, keep=0.35, weight=1.0):
    """head towards a direction given in the heading of the body (pitch + = down), keeping a part of the captured motion around its mean"""
    m = m.copy()
    W, _ = m.fk()
    H = heading_quat(W)
    h = IDX["head"]
    rel = qmul(qinv(H), W[:, h])
    rel = rel * np.where((rel * rel[:1]).sum(-1, keepdims=True) < 0, -1, 1)
    mean = qnorm(rel.mean(0))
    n = len(m)
    r = lambda v: np.radians(np.broadcast_to(np.asarray(v, float), (n,)))
    aim = qmul(qmul(axis_angle(UP, r(yaw)), axis_angle([1.0, 0, 0], r(pitch))), axis_angle([0, 0, 1.0], r(roll)))
    dev = qmul(rel, qinv(mean))
    dev = blend_quat(np.broadcast_to(ID, dev.shape), dev, np.full(n, keep))
    want = qmul(H, qmul(dev, aim))
    want = blend_quat(W[:, h], want, w_array(m, weight))
    m.q[:, h] = qmul(qinv(W[:, IDX["neck_01"]]), want)
    return relax_neck(m)


def breathe(m, period, depth=1.0, phase=0.0):
    """breathing: the chest opens and rises, the shoulders follow, the head stays still. `period` seconds"""
    t = times(m)
    s = np.sin(2 * np.pi * (t / period + phase))
    b = np.where(s > 0, s, s * 0.8) * depth
    m = turn(m, "spine_02", x=0.5 * b)
    m = turn(m, "spine_03", x=-1.6 * b, carry=("head",))
    m = relax_neck(m)
    for side in "lr":
        i = IDX[f"clavicle_{side}"]
        m.q[:, i] = qmul(m.q[:, i], axis_angle([0, 0, 1.0], np.radians(SG[side] * 1.3 * b)))
        a = IDX[f"upperarm_{side}"]
        m.q[:, a] = qmul(axis_angle([0, 0, 1.0], np.radians(-SG[side] * 1.0 * b)), m.q[:, a])
    return m


# ---------------------------------------------------------------- mixes


def mix(a, b, weight):
    """a -> b with a weight per image; same length"""
    w = w_array(a, weight)
    q = blend_quat(a.q, b.q, np.repeat(w[:, None], NB, 1))
    return Motion(a.pelvis * (1 - w[:, None]) + b.pelvis * w[:, None], q, a.fps, a.name, a.known)


def push(a, b, k):
    """goes on from a to b by a factor k beyond b (k = 0 gives b): extrapolates a style or a speed. Same instants of the cycle"""
    out = b.copy()
    d = qmul(qinv(a.q), b.q)
    d = d * np.where(d[..., 3:4] < 0, -1, 1)
    ang = 2 * np.arctan2(np.linalg.norm(d[..., :3], axis=-1), d[..., 3])
    ax = d[..., :3] / np.maximum(np.linalg.norm(d[..., :3], axis=-1, keepdims=True), 1e-9)
    ax = np.where(ang[..., None] < 1e-6, [1.0, 0, 0], ax)
    out.q = qnorm(qmul(b.q, axis_angle(ax, ang * k)))
    out.pelvis = b.pelvis + (b.pelvis - a.pelvis) * k
    return out


def add_difference(base, a, b, k):
    """adds to `base` the difference between two motions a -> b (same phases), with a factor k"""
    out = base.copy()
    d = qmul(qinv(a.q), b.q)
    d = d * np.where(d[..., 3:4] < 0, -1, 1)
    ang = 2 * np.arctan2(np.linalg.norm(d[..., :3], axis=-1), d[..., 3])
    ax = d[..., :3] / np.maximum(np.linalg.norm(d[..., :3], axis=-1, keepdims=True), 1e-9)
    ax = np.where(ang[..., None] < 1e-6, [1.0, 0, 0], ax)
    out.q = qnorm(qmul(base.q, axis_angle(ax, ang * k)))
    out.pelvis = base.pelvis + (b.pelvis - a.pelvis) * k * [1, 1, 1]
    return out


# ---------------------------------------------------------------- balance and life

# part of the mass of the body, between two joints, place of its centre between them (Dempster / Winter)
MASS = [("pelvis", "spine_02", .216, .5), ("spine_02", "neck_01", .281, .5), ("head", None, .081, 0.0)] + [
    m for s in "lr" for m in ((f"upperarm_{s}", f"lowerarm_{s}", .028, .436), (f"lowerarm_{s}", f"hand_{s}", .022, .6), (f"thigh_{s}", f"calf_{s}", .1, .433),
                              (f"calf_{s}", f"foot_{s}", .0465, .433), (f"foot_{s}", f"ball_{s}", .0145, .5))]


def com(P):
    """centre of mass from the joints [n, bones, 3]"""
    c, total = 0.0, 0.0
    for a, b, k, u in MASS:
        p = P[:, IDX[a]] + ([0, 0.09, 0.02] if b is None else (P[:, IDX[b]] - P[:, IDX[a]]) * u)
        c, total = c + p * k, total + k
    return c / total


def shift(m, d):
    """moves the pelvis by d ([3] or [n, 3], metres) while the feet stay where they are"""
    W, P = m.fk()
    out = m.copy()
    out.pelvis = out.pelvis + np.asarray(d, float)
    return on_feet(out, W, P)


def balance(m, forward=0.05, side=0.0, keep=1.0):
    """slides the pelvis above the planted feet so that the mean centre of mass stands `forward` metres in front of the ankles, in the middle.

    keep < 1 also calms the sway around this place"""
    for _ in range(2):
        _, P = m.fk()
        c = com(P)
        f = (P[:, IDX["foot_l"]] + P[:, IDX["foot_r"]]) / 2
        d = c - f
        err = (np.array([side, 0, forward]) - d.mean(0)) * [1, 0, 1] + (keep - 1) * (d - d.mean(0)) * [1, 0, 1]
        m = shift(m, err)
        keep = 1.0
    return m


def drift(n, seed, size=1.0, slow=1, fast=4):
    """periodic slow noise [n, 3] (n images = one loop), around zero, amplitude about `size`: hands and head are never frozen"""
    r = np.random.default_rng(seed)
    u = 2 * np.pi * np.arange(n) / n
    out = np.zeros((n, 3))
    for k in range(slow, fast + 1):
        a, ph = r.normal(0, 1, 3) / k ** 0.8, r.uniform(0, 2 * np.pi, 3)
        out += a * np.sin(k * u[:, None] + ph)
    return out / np.maximum(np.abs(out).max(0), 1e-6) * size


# ---------------------------------------------------------------- key poses of the arms

ARM = ("clavicle", "upperarm", "lowerarm", "hand")
# frequency (Hz) and damping of each joint: the shoulder is firm, the wrist follows with a little delay and settles
SPRING = {"clavicle": (6.5, 0.95), "upperarm": (6.0, 0.86), "lowerarm": (5.4, 0.8), "hand": (4.8, 0.72)}


def rotvec(q):
    from scipy.spatial.transform import Rotation
    return Rotation.from_quat(np.reshape(q, (-1, 4))).as_rotvec().reshape(np.shape(q)[:-1] + (3,))


def from_rotvec(v):
    from scipy.spatial.transform import Rotation
    return Rotation.from_rotvec(np.reshape(v, (-1, 3))).as_quat().reshape(np.shape(v)[:-1] + (4,))


def spring(x, fps, freq, damp, advance=True):
    """second order response of a signal [n, k]; the mean delay is compensated so that the key poses stay on time"""
    w = 2 * np.pi * freq
    lag = int(round(2 * damp / w * fps)) if advance else 0
    src = np.concatenate([x[lag:], np.repeat(x[-1:], lag, 0)]) if lag else x
    y, v, dt = src[0].copy(), np.zeros(x.shape[1]), 1 / fps / 4
    out = np.empty_like(x)
    for i in range(len(x)):
        for _ in range(4):
            v += (w * w * (src[i] - y) - 2 * damp * w * v) * dt
            y += v * dt
        out[i] = y
    return out


def arm_pose(m, side, t, wrist=None, frame="spine_03", pole=(0.5, -1, -0.4), pole_frame="spine_03", fingers=None, palm=None, hand_frame="body", limit=80, like=None):
    """local rotations of the arm that put the hand in a place at the instant t of the motion [4, 4]; x to the outside for both arms.

    like: other instant whose captured arm is taken as it is"""
    f = min(max(int(round((t if like is None else like) * m.fps)), 0), len(m) - 1)
    k = Motion(m.pelvis[f:f + 1].copy(), m.q[f:f + 1].copy(), m.fps, m.name)
    if wrist is not None:
        k = reach(k, side, np.asarray(wrist, float) * [SG[side], 1, 1], frame, pole=pole, pole_frame=pole_frame, rounds=5)
    if fingers is not None:
        k = orient_hand(k, side, fingers, palm, hand_frame, limit=limit)
    return k.q[0, [IDX[f"{b}_{side}"] for b in ARM]]


def arm_keys(m, side, keys, life=1.2, seed=3, soft=1.0, fade=0.12):
    """arm driven by key poses: [(time, None | dict for arm_pose | {side: dict})]; None = the arm of the motion itself (start and end of a gesture).

    The poses are joined in the space of the joints (natural arcs), then every joint follows them like a spring. life: degrees of
    small movement during the holds; soft < 1: slower, heavier arm"""
    m = m.copy()
    n, tt = len(m), times(m)
    keys = [(t, k[side] if k and side in k else k) for t, k in sorted(keys, key=lambda k: k[0])]
    poses = [arm_pose(m, side, t, **(s or {})) for t, s in keys]
    kt = np.array([k[0] for k in keys])
    free = np.array([k[1] is None for k in keys])
    # weight of the key poses against the captured arm
    w = np.ones(n)
    if free[0]:
        w *= smoothstep(kt[0], max(kt[1], kt[0] + fade), tt)
    else:
        w *= 1.0
    if free[-1]:
        w *= 1 - smoothstep(min(kt[-2], kt[-1] - fade), kt[-1], tt)
    r = np.random.default_rng(seed)
    for j, b in enumerate(ARM):
        i = IDX[f"{b}_{side}"]
        q = rig.continuous(np.array([p[j] for p in poses]))
        ref = qnorm(q.mean(0))
        v = rotvec(qmul(qinv(ref), q))
        if len(kt) > 2:
            x = PchipInterpolator(kt, v)(np.clip(tt, kt[0], kt[-1]))
        else:
            x = v[0] + (v[-1] - v[0]) * smoothstep(kt[0], kt[-1], tt)[:, None]
        fr, dm = SPRING[b]
        x = spring(x, m.fps, fr * soft, dm)
        a = np.radians(life) * (0.35 if b == "clavicle" else 1.0)
        for f0 in (0.45, 0.9, 1.7, 2.6):
            x = x + a / (1 + f0) * r.normal(0, 1, 3) * np.sin(2 * np.pi * f0 * tt[:, None] + r.uniform(0, 6.28, 3))
        m.q[:, i] = blend_quat(m.q[:, i], qmul(ref, from_rotvec(x)), w)
    return m


def arm_path(m, side, keys, step=1 / 30, **kw):
    """like arm_keys, but between two key poses the wrist follows a line near the body: the elbow stays bent when the fist goes from the
    chest to above the head. All the poses must have the same frames; None only at both ends"""
    given = [(t, k) for t, k in keys if k is not None]
    times_, names = [t for t, _ in given], [n for n in ("wrist", "pole", "fingers", "palm") if n in given[0][1]]
    lines = {n: PchipInterpolator(times_, np.array([k[n] for _, k in given], float)) for n in names}
    rest = {n: v for n, v in given[0][1].items() if n not in names}
    dense = [(t, dict(rest, **{n: line(t) for n, line in lines.items()})) for t in np.arange(times_[0], times_[-1], step).tolist() + [times_[-1]]]
    return arm_keys(m, side, [k for k in keys if k[1] is None] + dense, **kw)


def track(keys, t, freq=4.0, damp=0.9):
    """numbers that follow keys {time: value} through a spring (trunk, head, pelvis)"""
    x = curve(keys, t, sharp=True)
    x2 = x.reshape(len(t), -1)
    y = spring(x2, 1 / (t[1] - t[0]), freq, damp)
    return y.reshape(x.shape)
