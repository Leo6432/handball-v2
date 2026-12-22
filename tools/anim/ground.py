"""Body on the floor (falls, getting up, slides): the skinned preview body tells what touches or goes through the floor.

The trunk is lifted as a whole; the arms and the legs then turn around the shoulder and the hip by the few degrees that are missing."""
import numpy as np
from scipy.ndimage import gaussian_filter1d, maximum_filter1d

import rig
from rig import IDX, NB, REST, axis_angle, fk, qinv, qmul, qrot

ROOT = {"arm_l": "upperarm_l", "arm_r": "upperarm_r", "leg_l": "thigh_l", "leg_r": "thigh_r"}
_parts = None


def parts():
    """vertices (indices, thinned) of the trunk and of each limb"""
    global _parts
    if _parts is None:
        v, _, w, _ = rig._load_body()
        main = w.argmax(1)
        out = {}
        for i, b in enumerate(main):
            n = rig.NAMES[b]
            if n.startswith(("lowerarm", "hand", "thumb", "index", "middle", "ring", "pinky")):
                g = "arm_" + n[-1]
            elif n.startswith(("calf", "foot", "ball")):
                g = "leg_" + n[-1]
            else:  # thighs and upper arms go with the trunk: they cannot be lifted without it
                g = "trunk"
            out.setdefault(g, []).append(i)
        _parts = {k: np.array(x) for k, x in out.items()}
    return _parts


def vertices(p, q, idx):
    """skinned vertices idx of many poses: [n, len(idx), 3]"""
    v, _, w, _ = rig._load_body()
    n = len(q)
    full = np.zeros((n, 52, 4)); full[..., 3] = 1; full[:, :NB] = q
    g = rig.grips()["relaxed"]
    full[:, NB:] = g
    W, P = fk(p, full)
    out = np.zeros((n, len(idx), 3))
    for b in range(52):
        k = w[idx, b]
        m = k > 1e-3
        if m.any():
            out[:, m] += k[m, None] * (qrot(W[:, b, None], v[idx][m] - REST[b]) + P[:, b, None])
    return out


def lowest(m, step=4):
    """height of the lowest vertex of each part, every `step` images"""
    f = np.arange(0, len(m), step)
    return f, {k: vertices(m.pelvis[f], m.q[f], i)[..., 1].min(1) for k, i in parts().items()}


def settle(m, low=0.34, high=0.5, press=0.006, soft=0.05, limbs=True):
    """lying body: the trunk lies exactly on the floor (pressed by `press`), nothing goes through it.

    Below the pelvis height `low` the trunk is put on the floor, above `high` it is only lifted when it goes through."""
    m = m.copy()
    t = np.arange(len(m))
    k = max(1, int(soft * m.fps))
    lying = np.clip((high - m.pelvis[:, 1]) / (high - low), 0, 1)
    lying = lying * lying * (3 - 2 * lying)
    for turn in range(3):
        f, y = lowest(m, 2)
        pen = np.interp(t, f, -y["trunk"]) - press
        if turn == 0:  # down to the floor as well as up
            m.pelvis[:, 1] += gaussian_filter1d(np.where(pen > 0, pen, pen * lying), k, mode="nearest")
        else:  # what still goes through: a lift that covers the whole penetration
            m.pelvis[:, 1] += gaussian_filter1d(maximum_filter1d(np.maximum(pen, 0), 2 * k + 1), k * 0.5, mode="nearest")
        if limbs:
            m = lift_limbs(m, soft)
    return m


def rest_limbs(m, weight, only=("leg_l", "leg_r"), clear=0.004):
    """limbs that stayed in the air come down until something of them touches the floor (weight per image)"""
    m = m.copy()
    f = np.arange(0, len(m), 3)
    t = np.arange(len(m))
    end = {"leg_l": "foot_l", "leg_r": "foot_r", "arm_l": "hand_l", "arm_r": "hand_r"}
    for g in only:
        W, P = m.fk()
        i = IDX[ROOT[g]]
        V = vertices(m.pelvis[f], m.q[f], parts()[g])
        d = P[:, IDX[end[g]]] - P[:, i]
        d = d * [1, 0, 1]
        d = d / np.maximum(np.linalg.norm(d, axis=1, keepdims=True), 1e-6)
        far = ((V - P[f, i][:, None]) * d[f][:, None]).sum(-1)
        room = np.where(far > 0.2, (V[..., 1] - clear) / np.maximum(far, 0.2), 9.0).min(1)
        a = np.interp(t, f, np.clip(room, 0, 0.6)) * weight
        r = axis_angle(np.stack([d[:, 2], 0 * t, -d[:, 0]], 1), a)
        m.q[:, i] = qmul(qinv(W[:, rig.PARENT[i]]), qmul(r, W[:, i]))
    return m


def lift_limbs(m, soft=0.05, clear=0.0, only=None):
    m = m.copy()
    f = np.arange(0, len(m), 4)
    t = np.arange(len(m))
    W, P = m.fk()
    for g, bone in ROOT.items():
        if only and g not in only:
            continue
        V = vertices(m.pelvis[f], m.q[f], parts()[g])
        k = V[..., 1].argmin(1)
        low = V[np.arange(len(f)), k]
        i = IDX[bone]
        d = low - P[f, i]
        reach = np.maximum(np.hypot(d[:, 0], d[:, 2]), 0.12)
        ang = np.clip(clear - low[:, 1], 0, None) / reach
        if ang.max() < 1e-4:
            continue
        ang = np.minimum(ang, 0.6)
        a = np.interp(t, f, ang)
        s = soft * m.fps
        a = np.maximum(gaussian_filter1d(maximum_filter1d(a, int(s)), s * 0.6, mode="nearest"), 0)
        dx = np.stack([np.interp(t, f, d[:, 0]), np.interp(t, f, d[:, 2])], 1)
        ax = np.stack([-dx[:, 1], np.zeros(len(t)), dx[:, 0]], 1)  # horizontal axis that lifts the end of the limb
        ax = gaussian_filter1d(ax, s, axis=0, mode="nearest")
        ax = np.where(np.linalg.norm(ax, axis=1, keepdims=True) < 1e-4, [1.0, 0, 0], ax)
        r = axis_angle(ax, a)
        par = rig.PARENT[i]
        m.q[:, i] = qmul(qinv(W[:, par]), qmul(r, W[:, i]))
    return m


def report(m):
    _, y = lowest(m, 2)
    return "  ".join(f"{k} {v.min() * 100:+.1f}" for k, v in y.items())
