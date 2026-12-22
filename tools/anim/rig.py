"""Shared library for the animation scripts: quaternions, forward and inverse kinematics, clips, previews, export.

Quaternions are numpy arrays [..., 4] in x, y, z, w order (same as three.js). Angles in radians.
A clip is a `Clip`: pelvis position [F, 3] + local rotations of the 22 body bones [F, 22, 4] at 30 images/s, in the frame of
docs/ANIM.md (origin on the floor under the player, facing +Z, left on +X, bind pose = identity rotations).

Each script saves its clips one by one in tools/anim/clips/<name>.npz (Clip.save), then `python tools/anim/pack.py` packs every
npz into public/assets/anim. So several people can add clips without touching the same file.
"""
import json
import os

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
CLIPS = os.path.join(HERE, "clips")
SKEL = json.load(open(os.path.join(HERE, "../../src/shared/skeleton.json"), encoding="utf8"))
NAMES = [b["name"] for b in SKEL["bones"]]
PARENT = np.array([b["parent"] for b in SKEL["bones"]])
REST = np.array([b["pos"] for b in SKEL["bones"]], dtype=float)  # 52 x 3, metres
END = np.array([b["end"] for b in SKEL["bones"]], dtype=float)
NB = SKEL["bodyBones"]  # 22
BODY = NAMES[:NB]
IDX = {n: i for i, n in enumerate(NAMES)}
FPS = 30

# ---------------------------------------------------------------- quaternions


def qnorm(q):
    return q / np.linalg.norm(q, axis=-1, keepdims=True)


def qmul(a, b):
    ax, ay, az, aw = np.moveaxis(np.asarray(a, float), -1, 0)
    bx, by, bz, bw = np.moveaxis(np.asarray(b, float), -1, 0)
    return np.stack([aw * bx + ax * bw + ay * bz - az * by, aw * by - ax * bz + ay * bw + az * bx,
                     aw * bz + ax * by - ay * bx + az * bw, aw * bw - ax * bx - ay * by - az * bz], -1)


def qinv(q):
    return np.asarray(q, float) * np.array([-1, -1, -1, 1])


def qrot(q, v):
    """rotates vector(s) v"""
    q, v = np.asarray(q, float), np.asarray(v, float)
    u = q[..., :3]
    t = 2 * np.cross(u, v)
    return v + q[..., 3:4] * t + np.cross(u, t)


def axis_angle(axis, angle):
    axis = np.asarray(axis, float)
    axis = axis / np.linalg.norm(axis, axis=-1, keepdims=True)
    a = np.asarray(angle, float)[..., None] / 2
    return np.concatenate([axis * np.sin(a), np.cos(a) * np.ones(axis.shape[:-1] + (1,))], -1)


def euler(x=0, y=0, z=0, order="YXZ", degrees=True):
    """rotation from angles about the world axes: X = bow forward (+), Y = turn to the left (+), Z = bend to the right side (+ = left side goes up)"""
    k = np.pi / 180 if degrees else 1
    r = {"X": axis_angle([1, 0, 0], x * k), "Y": axis_angle([0, 1, 0], y * k), "Z": axis_angle([0, 0, 1], z * k)}
    q = r[order[0]]
    for c in order[1:]:
        q = qmul(q, r[c])
    return q


def between(a, b):
    """shortest rotation that brings direction a on direction b"""
    a = np.asarray(a, float) / np.linalg.norm(a, axis=-1, keepdims=True)
    b = np.asarray(b, float) / np.linalg.norm(b, axis=-1, keepdims=True)
    w = 1 + (a * b).sum(-1, keepdims=True)
    q = np.concatenate([np.cross(a, b), w], -1)
    bad = w[..., 0] < 1e-6
    if np.any(bad):
        p = np.cross(a, np.where(np.abs(a[..., :1]) < 0.9, [1.0, 0, 0], [0, 1.0, 0]))
        q = np.where(bad[..., None], np.concatenate([p, np.zeros_like(w)], -1), q)
    return qnorm(q)


def frame_quat(x, y, z):
    """rotation whose columns are the orthonormal axes x, y, z"""
    from scipy.spatial.transform import Rotation
    return Rotation.from_matrix(np.stack([x, y, z], -1)).as_quat()


def slerp(a, b, t):
    a, b = np.asarray(a, float), np.asarray(b, float)
    t = np.asarray(t, float)[..., None] if np.ndim(t) else t
    d = (a * b).sum(-1, keepdims=True)
    b = np.where(d < 0, -b, b)
    d = np.clip(np.abs(d), 0, 1)
    th = np.arccos(d)
    s = np.sin(th)
    small = s < 1e-5
    s = np.where(small, 1, s)
    return qnorm(np.where(small, a * (1 - t) + b * t, (np.sin((1 - t) * th) * a + np.sin(t * th) * b) / s))


def swing_twist(q, axis):
    """q = swing * twist, twist about `axis`"""
    axis = np.asarray(axis, float) / np.linalg.norm(axis)
    p = (q[..., :3] * axis).sum(-1, keepdims=True)
    tw = np.concatenate([p * axis, q[..., 3:4]], -1)
    n = np.linalg.norm(tw, axis=-1, keepdims=True)
    tw = np.where(n < 1e-8, np.array([0, 0, 0, 1.0]), tw / np.maximum(n, 1e-8))
    return qmul(q, qinv(tw)), tw


def continuous(q):
    """hemisphere continuity along axis 0"""
    q = q.copy()
    for f in range(1, len(q)):
        s = np.sign((q[f] * q[f - 1]).sum(-1, keepdims=True))
        q[f] *= np.where(s == 0, 1, s)
    return q


# ---------------------------------------------------------------- kinematics


def fk(pelvis, q):
    """pelvis [..., 3], q [..., n, 4] (n = 22 or 52) -> world rotations [..., n, 4], positions [..., n, 3]"""
    n = q.shape[-2]
    W, P = np.zeros(q.shape), np.zeros(q.shape[:-1] + (3,))
    for i in range(n):
        p = PARENT[i]
        if p < 0:
            W[..., i, :], P[..., i, :] = q[..., i, :], pelvis
        else:
            W[..., i, :] = qmul(W[..., p, :], q[..., i, :])
            P[..., i, :] = P[..., p, :] + qrot(W[..., p, :], REST[i] - REST[p])
    return W, P


def to_local(W):
    """world rotations [..., n, 4] -> local rotations"""
    q = W.copy()
    for i in range(W.shape[-2]):
        if PARENT[i] >= 0:
            q[..., i, :] = qmul(qinv(W[..., PARENT[i], :]), W[..., i, :])
    return qnorm(q)


def tip(W, P, bone, point=None):
    """world position of a point given in the bind pose (default: the end of the bone)"""
    i = IDX[bone]
    return P[..., i, :] + qrot(W[..., i, :], (END[i] if point is None else np.asarray(point, float)) - REST[i])


def ik_limb(pelvis, q, limb, side, target, pole=None, keep_end=True, weight=1.0):
    """two-bone inverse kinematics on q [n, 4] or [F, n, 4]; limb = 'arm' | 'leg'.

    Brings the wrist / ankle on `target`; `pole` = direction towards which the elbow / knee points (default: keeps the present plane).
    keep_end: the hand / foot keeps its world rotation. Returns new local rotations. Targets too far are clamped.
    """
    names = ("upperarm", "lowerarm", "hand") if limb == "arm" else ("thigh", "calf", "foot")
    a, b, c = (IDX[f"{n}_{side}"] for n in names)
    q = np.array(q, float)
    W, P = fk(pelvis, q)
    A, B, C = P[..., a, :], P[..., b, :], P[..., c, :]
    T = C + (np.asarray(target, float) - C) * weight
    l1, l2 = np.linalg.norm(REST[b] - REST[a]), np.linalg.norm(REST[c] - REST[b])
    d = T - A
    L = np.linalg.norm(d, axis=-1, keepdims=True)
    Lc = np.clip(L, abs(l1 - l2) + 1e-3, l1 + l2 - 1e-3)
    n = d / np.maximum(L, 1e-9)
    side_dir = (B - A) if pole is None else np.broadcast_to(np.asarray(pole, float), A.shape)
    h = side_dir - (side_dir * n).sum(-1, keepdims=True) * n
    h = h / np.maximum(np.linalg.norm(h, axis=-1, keepdims=True), 1e-9)
    ca = (l1 * l1 + Lc * Lc - l2 * l2) / (2 * l1 * Lc)
    B2 = A + n * (l1 * ca) + h * (l1 * np.sqrt(np.clip(1 - ca * ca, 0, 1)))
    C2 = A + n * Lc
    Wa = qmul(between(B - A, B2 - A), W[..., a, :])
    fore = qrot(qmul(between(B - A, B2 - A), W[..., b, :]), REST[c] - REST[b])
    Wb = qmul(between(fore, C2 - B2), qmul(between(B - A, B2 - A), W[..., b, :]))
    Wp = W[..., PARENT[a], :]
    q[..., a, :] = qmul(qinv(Wp), Wa)
    q[..., b, :] = qmul(qinv(Wa), Wb)
    if keep_end:
        q[..., c, :] = qmul(qinv(Wb), W[..., c, :])
    return qnorm(q)


# ---------------------------------------------------------------- clips

MIRROR = np.array([IDX[n[:-2] + ("_r" if n.endswith("_l") else "_l")] if n[-2:] in ("_l", "_r") else IDX[n] for n in NAMES])


class Clip:
    def __init__(self, name, pelvis, q, loop=False, **meta):
        """meta: key, up, down, speed, dir, contacts={'l': [[a, b]], 'r': [...]}, grip=[right, left], upper, source"""
        self.name, self.pelvis, self.q, self.loop, self.meta = name, np.asarray(pelvis, float), qnorm(np.asarray(q, float)), loop, meta

    @property
    def frames(self):
        return len(self.q)

    @property
    def duration(self):
        return (self.frames if self.loop else self.frames - 1) / FPS

    def at(self, t):
        """pose at time t (s): pelvis, q"""
        f = t * FPS
        if self.loop:
            i = int(np.floor(f)) % self.frames; j = (i + 1) % self.frames
        else:
            f = min(max(f, 0), self.frames - 1); i = int(f); j = min(i + 1, self.frames - 1)
        k = f - np.floor(f)
        return self.pelvis[i] * (1 - k) + self.pelvis[j] * k, slerp(self.q[i], self.q[j], k)

    def mirrored(self, name=None):
        q = self.q[:, MIRROR[:NB]] * np.array([1, -1, -1, 1])
        m = dict(self.meta)
        if "contacts" in m:
            m["contacts"] = {"l": m["contacts"].get("r", []), "r": m["contacts"].get("l", [])}
        if "dir" in m:
            m["dir"] = -m["dir"]
        return Clip(name or self.name + "_mirror", self.pelvis * [-1, 1, 1], q, self.loop, **m)

    def save(self):
        os.makedirs(CLIPS, exist_ok=True)
        np.savez_compressed(os.path.join(CLIPS, self.name + ".npz"), pelvis=self.pelvis.astype(np.float32), q=continuous(self.q).astype(np.float32),
                            meta=json.dumps({"loop": self.loop, **self.meta}))

    @staticmethod
    def load(name):
        z = np.load(os.path.join(CLIPS, name + ".npz"), allow_pickle=False)
        m = json.loads(str(z["meta"]))
        loop = m.pop("loop")
        return Clip(name, z["pelvis"], z["q"], loop, **m)


# ---------------------------------------------------------------- finger poses (local rotations of the 30 finger bones)


def grips():
    """name -> [30, 4]; edited in tools/anim/grips.json (degrees of flexion per finger joint)"""
    g = json.load(open(os.path.join(HERE, "grips.json"), encoding="utf8"))
    out = {}
    for name, spec in g.items():
        q = np.zeros((30, 4)); q[:, 3] = 1
        for si, s in enumerate("lr"):
            hand = IDX[f"hand_{s}"]
            # axis of flexion of the four fingers: from the little finger to the index, across the knuckles
            across = REST[IDX[f"index_01_{s}"]] - REST[IDX[f"pinky_01_{s}"]]
            along = REST[IDX[f"middle_01_{s}"]] - REST[hand]
            palm = np.cross(across, along) * (-1 if s == "l" else 1)  # out of the palm
            for fi, f in enumerate(("thumb", "index", "middle", "ring", "pinky")):
                for k in range(3):
                    i = IDX[f"{f}_0{k + 1}_{s}"]
                    d = END[i] - REST[i]
                    flex, spread = spec[f][k], (spec.get("spread", {}).get(f, 0) if k == 0 else 0)
                    if f == "thumb":
                        ax = np.cross(d, palm)
                        r = axis_angle(ax, np.radians(flex))
                        r = qmul(axis_angle(palm, np.radians(spread) * (1 if s == "l" else -1)), r)
                    else:
                        r = axis_angle(np.cross(d, palm), np.radians(flex))
                        r = qmul(axis_angle(palm, np.radians(spread) * (1 if s == "l" else -1)), r)
                    q[i - NB] = r
        out[name] = qnorm(q)
    return out


def palm_normal(side):
    """direction out of the palm, in the bind pose"""
    s = side
    across = REST[IDX[f"index_01_{s}"]] - REST[IDX[f"pinky_01_{s}"]]
    along = REST[IDX[f"middle_01_{s}"]] - REST[IDX[f"hand_{s}"]]
    n = np.cross(across, along) * (-1 if s == "l" else 1)
    return n / np.linalg.norm(n)


def palm_point(side, out=0.095):
    """point of the bind pose at `out` metres from the middle of the palm: centre of a ball held in this hand"""
    m = (REST[IDX[f"middle_01_{side}"]] * 0.75 + REST[IDX[f"hand_{side}"]] * 0.25)
    return m + palm_normal(side) * (out + 0.012)


# ---------------------------------------------------------------- preview

_body = None


def _load_body():
    global _body
    if _body is None:
        f = os.path.join(HERE, "preview_body.npz")
        z = np.load(f, allow_pickle=False)
        _body = z["verts"].astype(float), z["faces"], z["weights"].astype(float), z["colors"].astype(float)
    return _body


def skin(pelvis, q, grip=None):
    """vertices of the preview body for one pose (q: [22, 4]); grip = (right name, left name)"""
    v, _, w, _ = _load_body()
    full = np.zeros((52, 4)); full[:, 3] = 1; full[:NB] = q
    if grip:
        g = grips()
        full[NB:NB + 15] = g[grip[1]][:15]
        full[NB + 15:] = g[grip[0]][15:]
    W, P = fk(pelvis, full)
    out = np.zeros_like(v)
    for i in range(52):
        k = w[:, i]
        m = k > 1e-3
        if m.any():
            out[m] += k[m, None] * (qrot(W[i], v[m] - REST[i]) + P[i])
    return out


def draw(img, pelvis, q, box, view=90, scale=None, ball=None, grip=None, ground=True, cam_height=0.35, zoom=1.0):
    """draws one pose in the rectangle box = (x, y, w, h) of a PIL image. view = angle of the camera in degrees: 0 = from the front (+Z), 90 = from his left (+X), 180 = back, 270 = from his right"""
    from PIL import ImageDraw
    v, faces, _, colors = _load_body()
    V = skin(pelvis, q, grip)
    a = np.radians(view)
    right = np.array([np.cos(a), 0, -np.sin(a)])
    fwd = np.array([-np.sin(a), 0, -np.cos(a)])  # from the camera into the scene
    tilt = cam_height * 0.5
    d2 = fwd * np.cos(tilt) + np.array([0, -np.sin(tilt), 0])
    up = np.cross(right, d2)
    s = (scale or box[3] / 2.75) * zoom
    cx, cy = box[0] + box[2] / 2, box[1] + box[3] * 0.93

    def proj(p):
        p = np.asarray(p, float)
        return np.stack([cx + p @ right * s, cy - p @ up * s], -1), p @ d2

    g = ImageDraw.Draw(img)
    if ground:
        for k in range(-3, 4):
            for m in (0, 1):
                e = [[k * 0.5, 0, -1.5], [k * 0.5, 0, 1.5]] if m else [[-1.5, 0, k * 0.5], [1.5, 0, k * 0.5]]
                p, _ = proj(e)
                g.line([tuple(p[0]), tuple(p[1])], fill=(205, 208, 214))
    S, D = proj(V)
    tri = V[faces[:, :3]]
    n = np.cross(tri[:, 1] - tri[:, 0], tri[:, 2] - tri[:, 0])
    n /= np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-9)
    light = 0.45 + 0.55 * np.clip(n @ (np.array([0.35, 0.8, 0.3]) * 0.6 - d2 * 0.6), 0, 1)
    depth = D[faces].mean(1)
    items = [(depth[i], 0, i) for i in range(len(faces)) if n[i] @ d2 < 0.05]
    if ball is not None:
        bp, bd = proj(ball)
        items.append((float(bd) - 0.05, 1, 0))
    for _, kind, i in sorted(items, reverse=True):
        if kind:
            r = 0.095 * s
            g.ellipse([bp[0] - r, bp[1] - r, bp[0] + r, bp[1] + r], fill=(230, 140, 30), outline=(120, 60, 0))
        else:
            c = tuple(int(x) for x in np.clip(colors[i] * light[i], 0, 255))
            g.polygon([tuple(S[j]) for j in faces[i]], fill=c, outline=c)


def sheet(clip, path, times=None, views=(90, 0), cell=(210, 300), ball=None, n=8, title=None):
    """contact sheet of a clip: one row per view, one column per instant. ball: function(t, W, P) -> position or None"""
    from PIL import Image, ImageDraw
    if times is None:
        times = np.linspace(0, clip.duration, n + (1 if clip.loop else 0))[:n]
    img = Image.new("RGB", (cell[0] * len(times), cell[1] * len(views) + 18), (238, 240, 244))
    d = ImageDraw.Draw(img)
    m = clip.meta
    d.text((4, 3), f"{title or clip.name}  {clip.duration:.2f}s  key={m.get('key')} up={m.get('up')} down={m.get('down')} speed={m.get('speed')}  {m.get('source', '')}", fill=(20, 20, 30))
    grip = m.get("grip")
    for c, t in enumerate(times):
        p, q = clip.at(t)
        g = grip
        if grip and isinstance(grip[0], list):
            g = [x for x in grip if x[0] <= t + 1e-6][-1][1:]
        W, P = fk(p, q)
        b = ball(t, W, P) if ball else None
        for r, vw in enumerate(views):
            draw(img, p, q, (c * cell[0], 18 + r * cell[1], *cell), vw, ball=b, grip=g)
        d.text((c * cell[0] + 4, 20), f"{t:.2f}", fill=(90, 90, 100))
    img.save(path)
    return path
