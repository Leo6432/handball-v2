"""Authoring helpers for the handball gestures (throws.py, feints.py, defence.py, keeper.py).

A gesture is worked on as `Dense`: a control rig sampled at 120 images/s (pelvis, chest and head in the world, upper arms in the frame of
the chest, elbows and knees as real hinges, hands, feet). It comes from key poses (curves + inverse kinematics), from motion
capture (`mocap`), or from a mix of both (`blend`, `Dense.turn_part`). Then come the constraints that make a body believable: feet locked on the
floor, hands on the ball, centre of mass that follows a parabola in the air. `finish` samples it at 30 images/s and saves the clip.

Conventions (degrees, metres, seconds; the world of a clip is +Z forward, +X to his left):
  yaw  + = turns to his left        bow + = bends forward        side + = leans to his right
  arm:  abd 0 = arm hanging, 90 = horizontal, 180 = up; hor 0 = to the side, 90 = in front, negative = behind the back;
        ext = rotation of the upper arm: 0 = forearm towards the front, 90 = forearm up, 170 = laid back behind the head, -90 = forearm down;
        elbow 0 = straight; pron + = pronation (palm down when the forearm points to the front), - = supination; flex + = palm towards the forearm; dev + = towards the thumb
  leg:  flex + = thigh to the front, abd + = to the outside, rot + = toes outwards, knee 0 = straight, ankle + = toes down
Key poses are written in a world where the planted feet do not move; `finish` removes the travel of the body (`Gesture.root`), because the
simulation moves the player.

Motion capture: CMU database, folder CMU_MOCAP (partial git clone, files fetched on demand).
"""
import os
import subprocess
import sys

import numpy as np
from scipy.interpolate import Akima1DInterpolator, PchipInterpolator
from scipy.ndimage import gaussian_filter1d
from scipy.spatial.transform import Rotation

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import rig  # noqa: E402
from rig import IDX, NB, REST, axis_angle, between, continuous, qinv, qmul, qnorm, qrot, slerp  # noqa: E402

RATE = 120
CMU = os.environ.get("CMU_MOCAP", "/home/user/una-dinosauria/cmu-mocap")
WORK = os.environ.get("ANIM_WORK", "/tmp/claude-0/s/692326871268/scratchpad/gestes")
SHEETS = os.path.join(WORK, "sheets")
ID = np.array([0, 0, 0, 1.0])
UP = np.array([0, 1.0, 0])
SIDES = "lr"
SX = {"l": 1.0, "r": -1.0}
G = 9.81


def unit(v):
    v = np.asarray(v, float)
    return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-9)


def seg(a, b):
    return REST[IDX[b]] - REST[IDX[a]]


def frame_map(d0, n0, d1, n1):
    """rotation(s) that bring direction d0 on d1 exactly and the normal n0 on n1 as well as possible"""
    def fr(d, n):
        d = unit(d)
        n = unit(n - (n * d).sum(-1, keepdims=True) * d)
        return np.stack([d, n, np.cross(d, n)], -1)
    a = fr(np.asarray(d0, float), np.asarray(n0, float))
    b = fr(*np.broadcast_arrays(np.asarray(d1, float), np.asarray(n1, float)))
    m = b @ np.swapaxes(a, -1, -2)
    return Rotation.from_matrix(m.reshape(-1, 3, 3)).as_quat().reshape(m.shape[:-2] + (4,))


def rot(yaw=0, bow=0, side=0):
    """world orientation of the trunk or of the head"""
    return rig.euler(np.asarray(bow, float), np.asarray(yaw, float), np.asarray(side, float), "YXZ")


def ax(axis, deg):
    return axis_angle(axis, np.radians(np.asarray(deg, float)))


# ---------------------------------------------------------------- anatomy of the reference skeleton

U_B = {s: unit(seg(f"upperarm_{s}", f"lowerarm_{s}")) for s in SIDES}
F_B = {s: unit(seg(f"lowerarm_{s}", f"hand_{s}")) for s in SIDES}
ELBOW_AX = {s: unit(np.cross(U_B[s], F_B[s])) for s in SIDES}
ELBOW_0 = {s: float(np.degrees(np.arccos(U_B[s] @ F_B[s]))) for s in SIDES}
L_UA, L_FA = np.linalg.norm(seg("upperarm_r", "lowerarm_r")), np.linalg.norm(seg("lowerarm_r", "hand_r"))
T_B = {s: unit(seg(f"thigh_{s}", f"calf_{s}")) for s in SIDES}
C_B = {s: unit(seg(f"calf_{s}", f"foot_{s}")) for s in SIDES}
KNEE_AX = {s: unit(np.cross(T_B[s], C_B[s])) for s in SIDES}
KNEE_0 = {s: float(np.degrees(np.arccos(T_B[s] @ C_B[s]))) for s in SIDES}
L_TH, L_CA = np.linalg.norm(seg("thigh_r", "calf_r")), np.linalg.norm(seg("calf_r", "foot_r"))
PALM = {s: rig.palm_normal(s) for s in SIDES}
KNUCKLES = {s: unit(seg(f"hand_{s}", f"middle_01_{s}") - (seg(f"hand_{s}", f"middle_01_{s}") @ PALM[s]) * PALM[s]) for s in SIDES}
WRIST_AX = {s: unit(np.cross(KNUCKLES[s], PALM[s])) for s in SIDES}  # + = palmar flexion
BALL_R = 0.0945
HOLD = {s: rig.palm_point(s, BALL_R) - REST[IDX[f"hand_{s}"]] for s in SIDES}  # wrist -> centre of the ball held in this hand
# canonical arm: hanging, forearm to the front when the elbow is bent; canonical leg: standing straight
ARM_0 = {s: frame_map(U_B[s], ELBOW_AX[s], [0, -1, 0], [-1, 0, 0]) for s in SIDES}
LEG_0 = {s: frame_map(T_B[s], KNEE_AX[s], [0, -1, 0], [1, 0, 0]) for s in SIDES}
BALL_JOINT = {s: REST[IDX[f"ball_{s}"]] for s in SIDES}
ANKLE = {s: REST[IDX[f"foot_{s}"]] for s in SIDES}
HEEL = {s: np.array([ANKLE[s][0], 0.0, ANKLE[s][2] - 0.055]) for s in SIDES}
HIPS = (REST[IDX["thigh_l"]] + REST[IDX["thigh_r"]]) / 2 - REST[0]


def arm_quat(s, abd=0, hor=0, ext=0):
    """upper arm in the frame of the chest"""
    k = SX[s]
    return qmul(qmul(qmul(ax(UP, -k * np.asarray(hor, float)), ax([0, 0, 1], k * np.asarray(abd, float))), ax(UP, k * np.asarray(ext, float))), ARM_0[s])


def hand_quat(s, pron=0, flex=0, dev=0):
    """hand relative to the forearm (bind pose = neutral, thumb up)"""
    k = SX[s]
    return qmul(qmul(ax(F_B[s], k * np.asarray(pron, float)), ax(PALM[s], -k * np.asarray(dev, float))), ax(WRIST_AX[s], flex))


def arm_angles(s, q):
    """inverse of arm_quat: abd, hor, ext [..., 3] in degrees (abd in 0..180)"""
    k = SX[s]
    e = Rotation.from_quat(qmul(q, qinv(ARM_0[s])).reshape(-1, 4)).as_euler("YZY", degrees=True)
    y1, z, y2 = e[:, 0], e[:, 1] * k, e[:, 2]
    neg = z < 0
    y1, z, y2 = np.where(neg, y1 + 180, y1), np.abs(z), np.where(neg, y2 + 180, y2)
    w = lambda a: (a + 180) % 360 - 180
    hor, ext = w(-k * y1), w(k * y2)
    return np.stack([z, hor, ext], -1).reshape(np.shape(q)[:-1] + (3,))


def leg_quat(s, flex=0, abd=0, rot=0):
    k = SX[s]
    return qmul(qmul(qmul(ax([1, 0, 0], -np.asarray(flex, float)), ax([0, 0, 1], k * np.asarray(abd, float))), ax(UP, k * np.asarray(rot, float))), LEG_0[s])


def clavicle(s, u):
    """scapulo-humeral rhythm: the shoulder follows the arm. u = direction of the upper arm in the chest frame"""
    u = unit(u)
    el = np.degrees(np.arccos(np.clip(-u[..., 1], -1, 1)))
    up = np.interp(el, [0, 45, 90, 135, 180], [-4, 0, 9, 22, 32])
    fwd = np.where(u[..., 2] > 0, 17 * u[..., 2], 15 * u[..., 2])
    k = SX[s]
    return qmul(ax(UP, -k * fwd), ax([0, 0, 1], k * up))


# ---------------------------------------------------------------- curves


def curve(keys, t, smooth=0.0, period=None):
    """keys [(time, v0, v1...)] -> values at t [T, n]; flat before the first and after the last key, no overshoot between two keys. period: loop"""
    k = sorted(keys, key=lambda r: r[0])
    x = np.array([r[0] for r in k], float)
    y = np.array([np.asarray(r[1:], float).reshape(-1) for r in k])
    if len(x) == 1:
        return np.repeat(y, len(t), 0)
    if period:
        x2 = np.concatenate([x + period * i for i in range(-2, 3)])
        v = Akima1DInterpolator(x2, np.concatenate([y] * 5), method="makima")(t)
        return gaussian_filter1d(v, smooth * RATE, axis=0, mode="wrap") if smooth else v
    h = max(0.12, (x[-1] - x[0]) / len(x))
    x2 = np.concatenate([[x[0] - 2 * h, x[0] - h], x, [x[-1] + h, x[-1] + 2 * h]])
    y2 = np.concatenate([y[:1], y[:1], y, y[-1:], y[-1:]])
    v = Akima1DInterpolator(x2, y2, method="makima")(np.clip(t, x2[0], x2[-1]))
    return gaussian_filter1d(v, smooth * RATE, axis=0, mode="nearest") if smooth else v


def quat_curve(keys, t, smooth=0.0, period=None):
    """keys [(time, quaternion)]"""
    k = sorted(keys, key=lambda r: r[0])
    q = continuous(np.array([r[1] for r in k], float))
    return qnorm(curve([(r[0], *v) for r, v in zip(k, q)], t, smooth, period))


def window(t, a, b, up=0.05, down=0.05):
    """1 between a and b, smooth ramps outside"""
    w = np.clip(np.minimum((t - (a - up)) / max(up, 1e-6), ((b + down) - t) / max(down, 1e-6)), 0, 1)
    return w * w * (3 - 2 * w)


def smooth_quat(q, sigma):
    return qnorm(gaussian_filter1d(continuous(q), sigma * RATE, axis=0, mode="nearest"))


# ---------------------------------------------------------------- control rig

QUATS = ["pel", "chest", "head"] + [f"{n}_{s}" for s in SIDES for n in ("cl", "ua", "hd", "th", "ft", "toe")]
SCALARS = ["pos"] + [f"{n}_{s}" for s in SIDES for n in ("el", "kn")]
TRUNK, HEAD = ["pos", "pel", "chest"], ["head"]
ARM = {s: [f"{n}_{s}" for n in ("cl", "ua", "el", "hd")] for s in SIDES}
LEG = {s: [f"{n}_{s}" for n in ("th", "kn", "ft", "toe")] for s in SIDES}


class Dense:
    """control rig sampled at RATE; world orientation: pel, chest, head; chest frame: cl, ua; pelvis frame: th; the rest is local"""

    def __init__(self, T, period=None, **arrays):
        """T images; period (s): the motion is a loop"""
        self.T, self.period = T, period
        for n in QUATS:
            setattr(self, n, np.tile(ID, (T, 1)))
        self.pos = np.tile(REST[0], (T, 1))
        for s in SIDES:
            setattr(self, f"el_{s}", np.full(T, 25.0))
            setattr(self, f"kn_{s}", np.full(T, 8.0))
        for k, v in arrays.items():
            setattr(self, k, v)

    @property
    def t(self):
        return np.arange(self.T) / RATE

    def copy(self):
        return Dense(self.T, self.period, **{n: getattr(self, n).copy() for n in QUATS + SCALARS})

    # ---- conversions
    @staticmethod
    def from_local(pelvis, q):
        W, _ = rig.fk(pelvis, q)
        w = lambda n: W[:, IDX[n]]
        d = Dense(len(q), pos=np.array(pelvis, float), pel=w("pelvis").copy(), chest=w("spine_03").copy(), head=w("head").copy())
        ic, ip = qinv(d.chest), qinv(d.pel)
        for s in SIDES:
            setattr(d, f"cl_{s}", qmul(ic, w(f"clavicle_{s}")))
            setattr(d, f"ua_{s}", qmul(ic, w(f"upperarm_{s}")))
            r = qmul(qinv(w(f"upperarm_{s}")), w(f"lowerarm_{s}"))
            setattr(d, f"el_{s}", ELBOW_0[s] + hinge_angle(r, ELBOW_AX[s]))
            setattr(d, f"hd_{s}", qmul(qinv(w(f"lowerarm_{s}")), w(f"hand_{s}")))
            setattr(d, f"th_{s}", qmul(ip, w(f"thigh_{s}")))
            r = qmul(qinv(w(f"thigh_{s}")), w(f"calf_{s}"))
            setattr(d, f"kn_{s}", KNEE_0[s] + hinge_angle(r, KNEE_AX[s]))
            setattr(d, f"ft_{s}", qmul(qinv(w(f"calf_{s}")), w(f"foot_{s}")))
            setattr(d, f"toe_{s}", qmul(qinv(w(f"foot_{s}")), w(f"ball_{s}")))
        for n in QUATS:
            setattr(d, n, continuous(getattr(d, n)))
        return d

    def world(self):
        """world rotations of the 22 bones"""
        T = self.T
        W = np.zeros((T, NB, 4))
        W[:, 0] = self.pel
        one = np.tile(ID, (T, 1))
        sw, tw = rig.swing_twist(qmul(qinv(self.pel), self.chest), UP)
        for bone, ks, kt in (("spine_01", 0.36, 0.22), ("spine_02", 0.70, 0.55)):
            W[:, IDX[bone]] = qmul(self.pel, qmul(slerp(one, sw, np.full(T, ks)), slerp(one, tw, np.full(T, kt))))
        W[:, IDX["spine_03"]] = self.chest
        W[:, IDX["neck_01"]] = qmul(self.chest, slerp(one, qmul(qinv(self.chest), self.head), np.full(T, 0.45)))
        W[:, IDX["head"]] = self.head
        for s in SIDES:
            W[:, IDX[f"clavicle_{s}"]] = qmul(self.chest, getattr(self, f"cl_{s}"))
            ua = qmul(self.chest, getattr(self, f"ua_{s}"))
            la = qmul(ua, ax(ELBOW_AX[s], getattr(self, f"el_{s}") - ELBOW_0[s]))
            W[:, IDX[f"upperarm_{s}"]], W[:, IDX[f"lowerarm_{s}"]] = ua, la
            W[:, IDX[f"hand_{s}"]] = qmul(la, getattr(self, f"hd_{s}"))
            th = qmul(self.pel, getattr(self, f"th_{s}"))
            ca = qmul(th, ax(KNEE_AX[s], getattr(self, f"kn_{s}") - KNEE_0[s]))
            ft = qmul(ca, getattr(self, f"ft_{s}"))
            for n, v in (("thigh", th), ("calf", ca), ("foot", ft), ("ball", qmul(ft, getattr(self, f"toe_{s}")))):
                W[:, IDX[f"{n}_{s}"]] = v
        return qnorm(W)

    def local(self):
        return self.pos.copy(), rig.to_local(self.world())

    def fk(self):
        return rig.fk(*self.local())

    # ---- edits of the whole motion
    def warp(self, pairs, dur):
        """new timing: pairs [(source time, new time)], returns a motion of `dur` seconds"""
        T = int(round(dur * RATE)) + 1
        a = np.array(sorted((b, a) for a, b in pairs), float)
        t = np.arange(T) / RATE
        src = PchipInterpolator(a[:, 0], a[:, 1], extrapolate=True)(np.clip(t, a[0, 0], a[-1, 0])) if len(a) > 2 else np.interp(t, a[:, 0], a[:, 1])
        slope = lambda i, j: (a[j, 1] - a[i, 1]) / (a[j, 0] - a[i, 0])
        src = np.where(t < a[0, 0], a[0, 1] + (t - a[0, 0]) * slope(0, 1), np.where(t > a[-1, 0], a[-1, 1] + (t - a[-1, 0]) * slope(-2, -1), src))
        return self.sample(src)

    def sample(self, src):
        f = np.clip(np.asarray(src) * RATE, 0, self.T - 1)
        i = np.minimum(f.astype(int), self.T - 2)
        k = f - i
        out = Dense(len(f))
        for n in QUATS:
            v = getattr(self, n)
            setattr(out, n, slerp(v[i], v[i + 1], k))
        for n in SCALARS:
            v = getattr(self, n)
            kk = k if v.ndim == 1 else k[:, None]
            setattr(out, n, v[i] * (1 - kk) + v[i + 1] * kk)
        return out

    def turn(self, yaw, about=(0, 0)):
        """turns the whole motion about the vertical (degrees)"""
        r = ax(UP, yaw)
        c = np.array([about[0], 0, about[1]])
        self.pos = qrot(r, self.pos - c) + c
        for n in ("pel", "chest", "head"):
            setattr(self, n, qmul(r, getattr(self, n)))
        return self

    def shift(self, x=0, y=0, z=0):
        self.pos = self.pos + [x, y, z]
        return self

    def mirror(self):
        p, q = self.local()
        return Dense.from_local(p * [-1, 1, 1], q[:, rig.MIRROR[:NB]] * np.array([1, -1, -1, 1]))

    def smoothed(self, trunk=0.02, arms=0.01, legs=0.015):
        for n in QUATS:
            setattr(self, n, smooth_quat(getattr(self, n), arms if n[:2] in ("cl", "ua", "hd") else legs if n[:2] in ("th", "ft", "to") else trunk))
        for n in SCALARS:
            setattr(self, n, gaussian_filter1d(getattr(self, n), RATE * (trunk if n == "pos" else arms if n[:2] == "el" else legs), axis=0, mode="nearest"))
        return self

    def mix(self, other, w, parts):
        """replaces `parts` by those of another motion where w = 1"""
        w = np.broadcast_to(np.asarray(w, float), (self.T,))
        for n in parts:
            a, b = getattr(self, n), getattr(other, n)
            setattr(self, n, slerp(a, b, w) if n in QUATS else a * (1 - (w if a.ndim == 1 else w[:, None])) + b * (w if a.ndim == 1 else w[:, None]))
        return self

    def turn_to(self, part, keys, w=1.0, smooth=0.012):
        """orientation of pel, chest or head in the world: keys [(t, yaw, bow, side)]"""
        v = curve(keys, self.t, smooth, self.period)
        setattr(self, part, slerp(getattr(self, part), rot(v[:, 0], v[:, 1], v[:, 2]), np.broadcast_to(np.asarray(w, float), (self.T,))))
        return self

    def go_to(self, keys, w=1.0, smooth=0.012):
        """place of the pelvis in the world: keys [(t, x, y, z)]"""
        w = np.broadcast_to(np.asarray(w, float), (self.T,))[:, None]
        self.pos = self.pos * (1 - w) + curve(keys, self.t, smooth, self.period) * w
        return self

    def add(self, part, keys, smooth=0.015, carry=True):
        """adds a rotation (yaw, bow, side) in the frame of the player to pel, chest or head: keys [(t, yaw, bow, side)].
        carry: the chest follows the pelvis, the head follows the chest"""
        v = curve(keys, self.t, smooth, self.period)
        r = rot(v[:, 0], v[:, 1], v[:, 2])
        parts = {"pel": ["pel", "chest", "head"], "chest": ["chest", "head"], "head": ["head"]}[part] if carry else [part]
        for n in parts:
            setattr(self, n, qmul(r, getattr(self, n)))
        return self

    def move(self, keys, smooth=0.015):
        """adds a displacement of the pelvis: keys [(t, x, y, z)]"""
        self.pos = self.pos + curve(keys, self.t, smooth, self.period)
        return self

    # ---- arms
    def shoulder(self, s):
        """world position of the base of the clavicle"""
        W, P = self.fk()
        return P[:, IDX[f"clavicle_{s}"]]

    def set_arm(self, s, keys, w=1.0, smooth=0.0, late=0.0):
        """keys [(t, spec)], spec = A(...) or H(...); w = weight (array) of the new arm on the present one; late: seconds added to the keys inside the clip"""
        keys = [(t + late if 0 < t < (self.T - 1) / RATE else t, sp) for t, sp in keys]
        P = None
        if any("ball" in k[1] or "wrist" in k[1] for k in keys):
            P = self.shoulder(s)
        ua, el, hd = [], [], []
        for t, sp in keys:
            i = int(np.clip(round(t * RATE), 0, self.T - 1))
            if "abd" in sp:
                ua.append((t, arm_quat(s, sp["abd"], sp["hor"], sp["ext"])))
                el.append((t, sp["elbow"]))
                hd.append((t, hand_quat(s, sp["pron"], sp["flex"], sp["dev"])))
            else:
                a, e, h = solve_hand(s, self.chest[i], P[i], sp, self.pel[i], self.pos[i])
                ua.append((t, a)), el.append((t, e)), hd.append((t, h))
        o = Dense(self.T)
        u = quat_curve(ua, self.t, smooth, self.period)
        setattr(o, f"ua_{s}", u)
        setattr(o, f"el_{s}", np.clip(curve(el, self.t, smooth, self.period)[:, 0], 2, 150))
        setattr(o, f"hd_{s}", quat_curve(hd, self.t, smooth, self.period))
        setattr(o, f"cl_{s}", clavicle(s, qrot(u, U_B[s])))
        return self.mix(o, w, ARM[s])

    def reach(self, s, target, w=1.0, hand=None, pole=None, relax=1.0):
        """inverse kinematics on the whole motion: brings the wrist on `target` [T, 3] (world), the hand on the world rotation `hand` [T, 4], with weight w [T].
        pole: direction of the elbow (world); default: the present one. relax < 1 lets the elbow bend at least a little when the target is far"""
        w = np.broadcast_to(np.asarray(w, float), (self.T,))
        W, P = self.fk()
        i = [IDX[f"{n}_{s}"] for n in ("clavicle", "upperarm", "lowerarm", "hand")]
        now = P[:, i[3]]
        tg = now + (np.asarray(target, float) - now) * w[:, None]
        if pole is None:
            pole = P[:, i[2]] - (P[:, i[1]] + now) / 2
            line = unit(now - P[:, i[1]])
            pole = pole - (pole * line).sum(-1, keepdims=True) * line
            weak = np.linalg.norm(pole, axis=-1, keepdims=True) < 0.02
            pole = np.where(weak, qrot(self.chest, [SX[s] * 0.5, -0.8, -0.2]), pole)
        a, e, cl = solve_arm(s, self.chest, P[:, i[0]], tg, np.broadcast_to(np.asarray(pole, float), (self.T, 3)), relax)
        o = Dense(self.T)
        setattr(o, f"ua_{s}", a), setattr(o, f"el_{s}", e), setattr(o, f"cl_{s}", cl)
        # w = 0 leaves the arm untouched, whatever the clavicle of the source
        self.mix(o, np.clip(w * 4, 0, 1), [f"ua_{s}", f"el_{s}", f"cl_{s}"])
        la = qmul(qmul(self.chest, getattr(self, f"ua_{s}")), ax(ELBOW_AX[s], getattr(self, f"el_{s}") - ELBOW_0[s]))
        keep = W[:, i[3]] if hand is None else slerp(W[:, i[3]], np.broadcast_to(np.asarray(hand, float), (self.T, 4)), w)
        setattr(self, f"hd_{s}", slerp(getattr(self, f"hd_{s}"), qmul(qinv(la), keep), np.clip(w * 4, 0, 1)))
        return self

    def hold_ball(self, s, ball, palm, fingers, w=1.0, gap=0.0, pole=None):
        """puts one hand on a ball: ball [T, 3] centre in the world; palm = direction from the hand to the ball, fingers = direction of the fingers (world)"""
        # the palm keeps its exact direction, the fingers follow as well as possible
        q = frame_map(PALM[s], KNUCKLES[s], np.broadcast_to(np.asarray(palm, float), (self.T, 3)), np.broadcast_to(np.asarray(fingers, float), (self.T, 3)))
        return self.reach(s, ball - qrot(q, HOLD[s] + PALM[s] * gap), w, q, pole)

    def ball_in(self, s):
        """centre of a ball held in this hand"""
        W, P = self.fk()
        i = IDX[f"hand_{s}"]
        return P[:, i] + qrot(W[:, i], HOLD[s])

    # ---- legs
    def set_leg(self, s, keys, w=1.0, smooth=0.0):
        """keys [(t, spec)], spec = L(...) (angles) or F(...) (foot on a point of the world)"""
        th, kn, ft, toe = [], [], [], []
        for t, sp in keys:
            i = int(np.clip(round(t * RATE), 0, self.T - 1))
            if "flex" in sp:
                q = leg_quat(s, sp["flex"], sp["abd"], sp["rot"])
                k = sp["knee"]
                f = qmul(ax([0, 0, 1], SX[s] * sp["inv"]), ax([1, 0, 0], sp["ankle"]))
                b = ax([1, 0, 0], sp["toe"])
            else:
                q, k, f, b = solve_foot(s, self.pel[i], self.pos[i], sp)
            th.append((t, q)), kn.append((t, k)), ft.append((t, f)), toe.append((t, b))
        o = Dense(self.T)
        setattr(o, f"th_{s}", quat_curve(th, self.t, smooth, self.period))
        setattr(o, f"kn_{s}", np.clip(curve(kn, self.t, smooth, self.period)[:, 0], 2, 150))
        setattr(o, f"ft_{s}", quat_curve(ft, self.t, smooth, self.period))
        setattr(o, f"toe_{s}", quat_curve(toe, self.t, smooth, self.period))
        return self.mix(o, w, LEG[s])

    def step_leg(self, s, target, foot=None, w=1.0, pole=None):
        """inverse kinematics on the whole motion: ankle on `target`, foot with the world rotation `foot`; keeps the plane of the knee"""
        w = np.broadcast_to(np.asarray(w, float), (self.T,))
        W, P = self.fk()
        a, b, c = (IDX[f"{n}_{s}"] for n in ("thigh", "calf", "foot"))
        tg = P[:, c] + (np.asarray(target, float) - P[:, c]) * w[:, None]
        if pole is None:
            pole = np.cross(unit(tg - P[:, a]), qrot(W[:, a], KNEE_AX[s]))
        q, k = solve_leg(s, self.pel, P[:, a], tg, pole)
        o = Dense(self.T)
        setattr(o, f"th_{s}", q), setattr(o, f"kn_{s}", k)
        k4 = np.clip(w * 4, 0, 1)
        self.mix(o, k4, [f"th_{s}", f"kn_{s}"])
        ca = qmul(qmul(self.pel, getattr(self, f"th_{s}")), ax(KNEE_AX[s], getattr(self, f"kn_{s}") - KNEE_0[s]))
        keep = W[:, c] if foot is None else slerp(W[:, c], np.broadcast_to(np.asarray(foot, float), (self.T, 4)), w)
        setattr(self, f"ft_{s}", slerp(getattr(self, f"ft_{s}"), qmul(qinv(ca), keep), k4))
        return self

    def plant(self, s, a, b, x=None, z=None, yaw=None, flat=None, ramp=(0.06, 0.06)):
        """locks the ball of the foot on the floor between a and b seconds (default: at its mean place); flat = (a, b): the whole sole touches the floor"""
        t = self.t
        W, P = self.fk()
        f, c = IDX[f"ball_{s}"], IDX[f"foot_{s}"]
        inside = (t >= a - 1e-6) & (t <= b + 1e-6)
        m = np.median(P[inside, f], 0)
        x, z = (m[0] if x is None else x), (m[2] if z is None else z)
        w = window(t, a, b, *ramp)
        Wf = W[:, c]
        fwd = qrot(Wf, [0, 0, 1.0])
        y0 = np.degrees(np.arctan2(fwd[:, 0], fwd[:, 2]))
        pitch = np.degrees(np.arcsin(np.clip(-fwd[:, 1], -1, 1)))
        yw = np.degrees(np.angle(np.exp(1j * np.radians(y0[inside])).mean())) if yaw is None else yaw
        fl = np.zeros(self.T) if flat is None else window(t, flat[0], flat[1], 0.05, 0.05)
        pitch = pitch * (1 - fl)
        q = rot(np.full(self.T, yw), pitch, 0)
        ankle = foot_ankle(s, np.array([x, 0, z]), q, pitch, yw)
        self.step_leg(s, ankle, q, w)
        # toes stay flat when the heel goes up
        toe = ax([1, 0, 0], -np.clip(pitch, 0, 58))
        setattr(self, f"toe_{s}", slerp(getattr(self, f"toe_{s}"), toe, w))
        return self

    def floor(self, soft=0.0):
        """raises the feet that go through the floor"""
        for s in SIDES:
            W, P = self.fk()
            low = np.minimum.reduce([sole_point(s, W, P, k)[:, 1] for k in ("heel", "ball", "tip")])
            d = np.clip(soft - low, 0, None)
            if d.max() > 1e-4:
                d = np.maximum(d, gaussian_filter1d(d, 0.012 * RATE, mode="nearest"))
                self.step_leg(s, P[:, IDX[f"foot_{s}"]] + d[:, None] * UP, None, np.clip(d * 1e4, 0, 1))
        return self


def stand(dur, period=None, y=0.985, width=0.17, lead=0.06, bow=8, knee=6, turn=0):
    """athlete at rest, knees soft: base of the gestures of the upper body. lead: left foot in front by 2 x lead"""
    T = int(round(dur * RATE)) + (0 if period else 1)
    d = Dense(T, period)
    d.go_to([(0, 0, y, -0.01)])
    d.turn_to("pel", [(0, turn, bow * 0.6, 0)]).turn_to("chest", [(0, turn, bow, 0)]).turn_to("head", [(0, turn, 2, 0)])
    return feet(d, width, lead, knee)


def feet(d, width=0.17, lead=0.06, knee=6):
    """both soles flat on the floor whatever the pelvis does: to be called again after the pelvis has moved"""
    for s, k in (("l", 1), ("r", -1)):
        d.set_leg(s, [(t, F(k * width, 0.09 + k * lead, k * 8, knee=knee)) for t in d.t[::4]])
    return d


# ---------------------------------------------------------------- key pose specifications


def A(abd, hor=0, ext=0, elbow=60, pron=0, flex=0, dev=0):
    """arm by angles, relative to the chest"""
    return dict(abd=abd, hor=hor, ext=ext, elbow=elbow, pron=pron, flex=flex, dev=dev)


def H(ball=None, wrist=None, palm=(0, 0, 1), fingers=(0, 1, 0), pole=(0, -1, -0.3), frame="chest", gap=0.0):
    """arm by the place of the hand. frame: 'chest' = origin at the base of the neck, axes of the chest; 'pelvis'; 'world'.
    palm = direction out of the palm (towards the ball), fingers = direction of the fingers, pole = direction of the elbow; same axes"""
    return dict(ball=ball, palm=palm, fingers=fingers, pole=pole, frame=frame, gap=gap) if wrist is None else dict(wrist=wrist, palm=palm, fingers=fingers, pole=pole, frame=frame, gap=gap)


def L(flex=0, abd=4, rot=5, knee=10, ankle=0, inv=0, toe=0):
    """leg by angles, relative to the pelvis"""
    return dict(flex=flex, abd=abd, rot=rot, knee=knee, ankle=ankle, inv=inv, toe=toe)


def F(x, z, yaw=0, y=0.0, pitch=0, roll=0, knee=0, toe=None):
    """leg by the place of the foot: ball of the foot at (x, y, z) of the world, yaw + = to the left, pitch + = heel up, knee + = knee turned outwards"""
    return dict(x=x, z=z, yaw=yaw, y=y, pitch=pitch, roll=roll, knee=knee, toe=toe)


# the whip of the throwing arm: (images from the release, abd, hor, ext, elbow, pron, flex)
_WHIP = [(-16, 38, 35, 30, 95, 0, 0), (-13, 54, -10, 34, 90, 5, 0), (-10, 82, -28, 58, 82, 5, -12), (-7, 98, -35, 88, 86, 0, -20), (-4, 102, -37, 114, 93, 0, -28),
         (-3, 103, -34, 130, 96, 0, -32), (-2, 105, -25, 157, 95, 0, -35), (-1, 108, -10, 164, 82, 2, -32), (0, 111, 10, 137, 43, 6, -4), (1, 107, 30, 76, 13, 32, 30),
         (2, 97, 51, 34, 12, 58, 37), (4, 71, 86, 8, 30, 60, 22), (7, 48, 92, 4, 46, 45, 12), (11, 36, 62, 0, 62, 20, 5), (16, 26, 20, 0, 78, 10, 0)]


def whip(key, lift=0.0, back=1.0, cock=1.0, lay=1.0, first=-16, last=16, pre=1.0, post=1.0, across=1.0, snap=1.0, tempo=1.0, inside=0.0, early=0.0):
    """keys of a throwing arm released at `key`. lift: degrees added to the elevation of the arm at the release; back: share of the pull of the elbow behind
    the shoulders; cock: share of the bend of the elbow; lay: share of the external rotation (forearm laid back); pre, post: time scale before and after the
    whip itself; across: share of the follow-through across the body; snap: share of the work of the wrist; tempo: > 1 = slower whip (passes); inside: degrees that bring the elbow in front of the shoulder at the release; early: images between the release and the usual instant of the whip
    (the ball leaves upwards)"""
    out = []
    for n, abd, hor, ext, el, pron, flex in _WHIP:
        if n < first or n > last:
            continue
        t = n if -2 <= n <= 1 else (-2 + (n + 2) * pre if n < -2 else 1 + (n - 1) * post)
        near = np.interp(n, [-13, -5, 2, 6], [0.4, 1, 1, 0.2])
        hor = (hor * back if hor < 0 else hor * (across if n > 1 else 1)) + inside * np.interp(n, [-3, 0, 1, 3], [0, 1, 1, 0])
        ext = 90 + (ext - 90) * lay if ext > 90 else ext
        el = 90 + (el - 90) * cock if n < 0 and el > 90 else el
        out.append((key + t * tempo / 30, A(abd + lift * near, hor, ext, el, pron, flex * snap)))
    return [(t + early / 30, a) for t, a in out]


def neck_base(Wch, Pcl, s):
    """middle point between the two clavicles, from one of them"""
    return Pcl - qrot(Wch, [REST[IDX[f"clavicle_{s}"]][0], 0, 0])


def solve_hand(s, Wch, Pcl, sp, pel, pos):
    if sp["frame"] == "chest":
        R, o = Wch, neck_base(Wch, Pcl, s)
    elif sp["frame"] == "pelvis":
        R, o = pel, pos
    else:
        R, o = ID, np.zeros(3)
    q = qmul(R, frame_map(PALM[s], KNUCKLES[s], np.asarray(sp["palm"], float), np.asarray(sp["fingers"], float)))
    if "wrist" in sp:
        tg = o + qrot(R, sp["wrist"])
    else:
        tg = o + qrot(R, sp["ball"]) - qrot(q, HOLD[s] + PALM[s] * sp["gap"])
    a, e, _ = solve_arm(s, Wch[None], Pcl[None], tg[None], qrot(R, sp["pole"])[None])
    la = qmul(qmul(Wch, a[0]), ax(ELBOW_AX[s], e[0] - ELBOW_0[s]))
    return a[0], float(e[0]), qmul(qinv(la), q)


def two_bone(A_, T_, pole, l1, l2, most=0.999):
    d = T_ - A_
    Ln = np.linalg.norm(d, axis=-1, keepdims=True)
    n = d / np.maximum(Ln, 1e-9)
    Lc = np.clip(Ln, abs(l1 - l2) + 0.02, (l1 + l2) * most)
    h = unit(pole - (pole * n).sum(-1, keepdims=True) * n)
    ca = np.clip((l1 * l1 + Lc * Lc - l2 * l2) / (2 * l1 * Lc), -1, 1)
    u = n * ca + h * np.sqrt(1 - ca * ca)
    f = unit(A_ + n * Lc - (A_ + u * l1))
    bend = np.degrees(np.arccos(np.clip((u * f).sum(-1), -1, 1)))
    return u, f, np.cross(h, n), bend


def solve_arm(s, Wch, Pcl, target, pole, most=1.0):
    """-> upper arm in the chest frame, elbow angle, clavicle. The elbow bends about its real axis."""
    off = REST[IDX[f"upperarm_{s}"]] - REST[IDX[f"clavicle_{s}"]]
    cl = np.tile(ID, (len(target), 1))
    ic = qinv(Wch)
    for _ in range(5):
        S = Pcl + qrot(qmul(Wch, cl), off)
        u, f, hinge, bend = two_bone(S, target, pole, L_UA, L_FA, 0.9985 * most)
        cl = slerp(cl, clavicle(s, qrot(ic, u)), 0.7)
    q = frame_map(U_B[s], ELBOW_AX[s], u, hinge)
    return continuous(qmul(ic, q)), bend, cl


def solve_leg(s, pel, hip, target, pole):
    u, f, hinge, bend = two_bone(hip, target, pole, L_TH, L_CA, 0.9985)
    q = frame_map(T_B[s], KNEE_AX[s], u, hinge)
    return continuous(qmul(qinv(pel), q)), bend


def foot_ankle(s, p, q, pitch, yaw):
    """ankle for a foot whose ball would be at p when flat; turns on the ball when the heel is up, on the heel when the toes are up"""
    pitch = np.asarray(pitch, float)
    a = p + [0, BALL_JOINT[s][1], 0] + qrot(q, ANKLE[s] - BALL_JOINT[s])
    h = p + [0, 0, 0] + qrot(rot(yaw), HEEL[s] - BALL_JOINT[s] * [1, 0, 1]) + qrot(q, ANKLE[s] - HEEL[s])
    return np.where((pitch >= 0)[..., None], a, h)


def solve_foot(s, pel, pos, sp):
    q = rot(sp["yaw"], sp["pitch"], sp["roll"])
    p = np.array([sp["x"], sp["y"], sp["z"]], float)
    ankle = foot_ankle(s, p, q, sp["pitch"], sp["yaw"])
    hip = pos + qrot(pel, REST[IDX[f"thigh_{s}"]] - REST[0])
    pf = qrot(pel, [0, 0, 1.0])
    ff = qrot(rot(sp["yaw"]), [0, 0, 1.0])
    fwd = unit(unit(pf * [1, 0, 1]) * 0.45 + ff * 0.55)
    pole = qrot(ax(UP, SX[s] * sp["knee"]), fwd)
    # when the thigh is lifted the knee points up as well as to the front
    pole = unit(pole + UP * np.clip((ankle[1] - 0.1) * 1.2, 0, 1.0))
    a, k = solve_leg(s, pel[None], hip[None], ankle[None], pole[None])
    ca = qmul(qmul(pel, a[0]), ax(KNEE_AX[s], k[0] - KNEE_0[s]))
    toe = -np.clip(sp["pitch"], 0, 55) if sp["toe"] is None and sp["y"] < 0.03 else (sp["toe"] or 0)
    return a[0], float(k[0]), qmul(qinv(ca), q), ax([1, 0, 0], toe)


def sole_point(s, W, P, which):
    """points under the foot in the bind pose, 'heel', 'ball' and 'tip' of the toes"""
    f, b = IDX[f"foot_{s}"], IDX[f"ball_{s}"]
    if which == "heel":
        return P[..., f, :] + qrot(W[..., f, :], HEEL[s] - REST[f])
    if which == "ball":
        return P[..., b, :] + qrot(W[..., b, :], [0, -BALL_JOINT[s][1], 0])
    e = rig.END[b]
    return P[..., b, :] + qrot(W[..., b, :], np.array([e[0], 0.004, e[2]]) - REST[b])


def hinge_angle(q, axis):
    """signed angle (degrees) of a rotation about its hinge"""
    return np.degrees(2 * np.arctan2((q[..., :3] * axis).sum(-1) * np.sign(q[..., 3] + 1e-12), np.abs(q[..., 3])))


# ---------------------------------------------------------------- motion capture

_PAIR = {"pelvis": "Hips", "spine_01": "LowerBack", "spine_02": "Spine", "spine_03": "Spine1", "neck_01": "Neck1", "head": "Head"}
for _a, _b in (("l", "Left"), ("r", "Right")):
    _PAIR.update({f"clavicle_{_a}": _b + "Shoulder", f"upperarm_{_a}": _b + "Arm", f"lowerarm_{_a}": _b + "ForeArm", f"hand_{_a}": _b + "Hand",
                  f"thigh_{_a}": _b + "UpLeg", f"calf_{_a}": _b + "Leg", f"foot_{_a}": _b + "Foot", f"ball_{_a}": _b + "ToeBase"})


def _read_bvh(text):
    names, parent, off, stack, end = [], [], [], [], False
    lines = iter(text.splitlines())
    for line in lines:
        p = line.split()
        if not p:
            continue
        if p[0] in ("ROOT", "JOINT"):
            names.append(p[1]), parent.append(stack[-1] if stack else -1), off.append([0, 0, 0])
        elif p[0] == "End":
            end = True
        elif p[0] == "{":
            stack.append(len(names) - 1)
        elif p[0] == "}":
            stack.pop()
            end = False
        elif p[0] == "OFFSET" and not end:
            off[-1] = [float(x) for x in p[1:4]]
        elif p[0] == "MOTION":
            break
    next(lines), next(lines)
    return names, parent, np.array(off), np.array([[float(x) for x in s.split()] for s in lines if s.strip()])


_cache = {}


def mocap(name, t0=0.0, t1=None, mirror=False, smooth=0.008):
    """motion of the CMU database ('124_01') on our skeleton as a Dense, feet on the floor, between t0 and t1 seconds"""
    if name not in _cache:
        path = f"data/{int(name.split('_')[0]):03d}/{name}.bvh"
        f = os.path.join(WORK, "mocap", path)
        if not os.path.exists(f):
            os.makedirs(os.path.dirname(f), exist_ok=True)
            with open(f, "wb") as fh:
                fh.write(subprocess.run(["git", "-C", CMU, "show", "HEAD:" + path], check=True, capture_output=True).stdout)
        names, parent, off, M = _read_bvh(open(f, encoding="latin1").read())
        F = len(M)
        W, P, c = np.zeros((F, len(names), 4)), np.zeros((F, len(names), 3)), 3
        for i, pa in enumerate(parent):
            q = Rotation.from_euler("ZYX", M[:, c:c + 3], degrees=True).as_quat()
            c += 3
            W[:, i] = q if pa < 0 else qmul(W[:, pa], q)
            P[:, i] = M[:, :3] if pa < 0 else P[:, pa] + qrot(W[:, pa], off[i])
        at = {k: i for i, k in enumerate(names)}
        al = _tpose()
        out = np.stack([qmul(qmul(W[:, at[_PAIR[b]]], qinv(W[0, at[_PAIR[b]]])), al[b]) for b in rig.BODY], 1)
        k = (L_TH + L_CA) / (np.linalg.norm(off[at["LeftLeg"]]) + np.linalg.norm(off[at["LeftFoot"]]))
        hip = (P[:, at["LeftUpLeg"]] + P[:, at["RightUpLeg"]]) / 2 * k
        pel, q = (hip - qrot(out[:, 0], HIPS))[1:], continuous(rig.to_local(out))[1:]
        W2, P2 = rig.fk(pel, q)
        low = np.minimum(sole_point("l", W2, P2, "ball")[:, 1], sole_point("r", W2, P2, "ball")[:, 1])
        _cache[name] = pel - [0, np.percentile(low, 8), 0], q
    pel, q = _cache[name]
    a, b = int(round(t0 * RATE)), (len(q) if t1 is None else int(round(t1 * RATE)) + 1)
    d = Dense.from_local(pel[a:b], q[a:b])
    if mirror:
        d = d.mirror()
    for s in SIDES:  # the capture has rigid shoulders
        setattr(d, f"cl_{s}", clavicle(s, qrot(getattr(d, f"ua_{s}"), U_B[s])))
    return d.smoothed(smooth * 1.5, smooth, smooth) if smooth else d


def _tpose():
    """constant rotations: our bind pose -> T-pose of the CMU skeleton (elbow axis of its model: 60 degrees up, 30 back)"""
    al = {n: ID for n in rig.BODY}
    for s in SIDES:
        k = SX[s]
        ht, d = np.array([0, -0.866 * k, 0.5 * k]), np.array([k, 0, 0.0])
        al[f"upperarm_{s}"], al[f"lowerarm_{s}"] = frame_map(U_B[s], ELBOW_AX[s], d, ht), frame_map(F_B[s], ELBOW_AX[s], d, ht)
        al[f"hand_{s}"] = frame_map(KNUCKLES[s], PALM[s], d, [0, -1, 0])
        al[f"thigh_{s}"] = frame_map(T_B[s], [1, 0, 0], [0, -1, 0], [1, 0, 0])
        al[f"calf_{s}"] = frame_map(C_B[s], [1, 0, 0], [0, -1, 0], [1, 0, 0])
        f = seg(f"foot_{s}", f"ball_{s}")
        al[f"foot_{s}"] = al[f"ball_{s}"] = axis_angle(UP, -np.arctan2(f[0], f[2]))
    return al


# ---------------------------------------------------------------- physics

# share of the mass of the body and centre of each segment (0 = joint, 1 = next joint), after Winter
_MASS = [("pelvis", "spine_01", 0.142, 0.4), ("spine_01", "spine_03", 0.139, 0.5), ("spine_03", "neck_01", 0.216, 0.45), ("neck_01", "head", 0.081, 1.3)]
for _s in SIDES:
    _MASS += [(f"upperarm_{_s}", f"lowerarm_{_s}", 0.028, 0.44), (f"lowerarm_{_s}", f"hand_{_s}", 0.016, 0.43), (f"hand_{_s}", f"hand_{_s}", 0.006, 0.0),
              (f"thigh_{_s}", f"calf_{_s}", 0.100, 0.43), (f"calf_{_s}", f"foot_{_s}", 0.0465, 0.43), (f"foot_{_s}", f"ball_{_s}", 0.0145, 0.5)]


def com(P):
    """centre of mass of the body [T, 3]"""
    tot = sum(m for _, _, m, _ in _MASS)
    return sum(m * (P[..., IDX[a], :] * (1 - k) + P[..., IDX[b], :] * k) for a, b, m, k in _MASS) / tot


def flight(d, up, down, travel=None, rise=0.0):
    """between take-off and landing the centre of mass moves in a straight line in the frame of the player (the parabola itself is `PlayerFrame.y`):
    the pelvis answers the swing of the arms and legs, as in a real jump. travel(t) -> [T, 3] path of the root. rise: hang time, extra height in the middle"""
    t = d.t
    _, P = d.fk()
    c = com(P) - (travel if travel is not None else 0)
    a, b = (int(round(x * RATE)) for x in (up, down))
    k = np.clip((t - up) / (down - up), 0, 1)[:, None]
    line = c[a] * (1 - k) + c[b] * k
    err = np.where(((t >= up) & (t <= down))[:, None], line - c, 0)
    err[:, 1] += rise * np.sin(np.pi * k[:, 0]) * ((t >= up) & (t <= down))
    d.pos = d.pos + gaussian_filter1d(err, 0.012 * RATE, axis=0, mode="nearest")
    return d


def follow(d, times, up=None, down=None, k=1.0):
    """travel of the player under the gesture: path of the centre of mass at `times`, straight between take-off and landing -> [(t, x, z)]"""
    _, P = d.fk()
    c = gaussian_filter1d(com(P), 0.05 * RATE, axis=0, mode="nearest")
    at = sorted(set([0.0, *times, (d.T - 1) / RATE] + ([up, down] if up is not None else [])))
    if up is not None:
        at = [t for t in at if t <= up or t >= down]
    return [(round(t, 4), *(c[0, [0, 2]] + (c[int(round(t * RATE))] - c[0])[[0, 2]] * k)) for t in at]


def travel_at(root, t):
    """path of the root [T, 3]: smooth, straight where only two keys are given"""
    r = np.zeros((len(t), 3))
    if root:
        a = np.array(root, float)
        v = PchipInterpolator(a[:, 0], a[:, 1:])(np.clip(t, a[0, 0], a[-1, 0])) if len(a) > 2 else np.stack([np.interp(t, a[:, 0], a[:, i]) for i in (1, 2)], 1)
        r[:, 0], r[:, 2] = v[:, 0], v[:, 1]
    return r


def speed(x):
    """speed of a point path [T, 3] sampled at RATE"""
    return np.linalg.norm(np.gradient(x, 1 / RATE, axis=0), axis=1)


def spin(q):
    """angular speed of a rotation path, degrees per second"""
    r = qmul(q[1:], qinv(q[:-1]))
    return np.concatenate([[0], np.degrees(2 * np.arctan2(np.linalg.norm(r[:, :3], axis=1), np.abs(r[:, 3]))) * RATE])


# ---------------------------------------------------------------- finishing


def yaw_of(q):
    f = qrot(q, [0, 0, 1.0])
    return np.degrees(np.unwrap(np.arctan2(f[..., 0], f[..., 2])))


def finish(name, d, *, key, end, contacts=None, root=None, ball=None, grip=None, views=(90, 0), quiet=False, sheet=True, times=None, cell=(150, 215), n=12, **meta):
    """removes the travel `root` [(t, x, z)], samples at 30 images/s, saves the clip, prints the physical check and draws the contact sheet.
    ball: 'r' | 'l' | [[t, 'r' | 'l' | 'b' | '']] = hands that hold the ball"""
    r = travel_at(root, d.t)
    d = d.copy()
    d.pos = d.pos - r
    p, q = d.local()
    step = RATE // rig.FPS
    p30, q30 = p[::step], continuous(q)[::step]
    m = dict(key=round(key, 4), **{k: (round(v, 4) if isinstance(v, float) else v) for k, v in meta.items() if v is not None}, end=round(end, 4))
    if contacts:
        m["contacts"] = {s: [[round(a, 3), round(b, 3)] for a, b in contacts.get(s, [])] for s in SIDES}
    if root:
        m["travel"] = [[round(float(k[0]), 3), round(float(k[1] - root[0][1]), 3), round(float(k[2] - root[0][2]), 3)] for k in root]
    if grip:
        m["grip"] = grip
    if ball:
        m["ball"] = ball if isinstance(ball, list) else [[0, ball], [round(key, 4), ""]]
    clip = rig.Clip(name, p30, q30, meta.get("loop", False), **{k: v for k, v in m.items() if k != "loop"})
    clip.save()
    if not quiet:
        report(name, d, r, key, contacts, meta, m.get("ball"))
    if sheet:
        os.makedirs(SHEETS, exist_ok=True)
        draw_sheet(clip, os.path.join(SHEETS, name + ".png"), views=views, times=times, cell=cell, n=n)
    return clip


def report(name, d, r, key, contacts, meta, ball):
    W, P = d.fk()
    P = P + r[:, None]
    i = int(round(key * RATE))
    out = [f"{name:14s} dur {(d.T - 1) / RATE:.2f}  key {key:.3f}"]
    b = d.ball_in("r")
    v = speed(gaussian_filter1d(b + r, 0.004 * RATE, axis=0))
    g = np.gradient(b + r, axis=0)[i]
    ch, pe = np.gradient(yaw_of(d.chest)) * RATE, np.gradient(yaw_of(d.pel)) * RATE
    el = np.gradient(d.el_r) * RATE
    hum = spin(d.ua_r)
    a, z = max(0, i - 36), min(d.T, i + 20)
    pk = lambda x: (round((a + int(np.argmax(np.abs(x[a:z])))) / RATE - key, 3), int(np.abs(x[a:z]).max()))
    out.append(f"   ball at key (forward, up, right) = {b[i, 2]:.2f} {b[i, 1]:.2f} {-b[i, 0]:.2f}   hand speed at key {v[i]:.1f} m/s, peak {v[a:z].max():.1f} at {(a + np.argmax(v[a:z])) / RATE - key:+.3f}, direction up {np.degrees(np.arctan2(g[1], np.hypot(g[0], g[2]))):.0f} left {np.degrees(np.arctan2(g[0], g[2])):.0f}")
    out.append(f"   peaks (time from key, deg/s): pelvis {pk(pe)}  chest {pk(ch)}  upper arm {pk(hum)}  elbow {pk(el)}")
    for s in SIDES:
        for c in (contacts or {}).get(s, []):
            k = slice(int(c[0] * RATE), int(c[1] * RATE) + 1)
            x = P[k, IDX[f"ball_{s}"]]
            out.append(f"   foot {s} {c}: slide {np.ptp(x[:, 0]) * 100:.1f} / {np.ptp(x[:, 2]) * 100:.1f} cm, height {x[:, 1].min() * 100:.1f}..{x[:, 1].max() * 100:.1f} cm")
    out += ["   ! " + w for w in limits(d, np.array([jump_height(t, meta) for t in d.t]))] + [f"   ! {n}: {x * 100:.0f} cm at {t:.2f}" for n, x, t in clashes(d) if not n.startswith("ball") or _held(ball, t)]
    print("\n".join(out))


def _held(ball, t):
    """true when the right hand holds the ball at t"""
    own = [h for h in (ball or []) if h[0] <= t + 1e-6]
    return bool(own) and own[-1][1] in ("r", "b")


def clashes(d):
    """hands, forearms and ball that go through the trunk, the head or the thighs; knees and shins through each other: [(name, depth m, time)]"""
    W, P = d.fk()
    at = lambda n: P[:, IDX[n]]
    out = []

    def add(name, depth, least=0.02):
        i = int(np.argmax(depth))
        if depth[i] > least:
            out.append((name, float(depth[i]), i / RATE))

    def in_trunk(p, r):
        e = np.zeros(d.T)
        for bone, y0, y1, a in (("spine_03", 1.30, 1.55, 0.165), ("spine_01", 1.09, 1.30, 0.15), ("pelvis", 0.95, 1.09, 0.15)):
            v = qrot(qinv(W[:, IDX[bone]]), p - at(bone)) + REST[IDX[bone]]
            k = np.sqrt((v[:, 0] / (a + r)) ** 2 + ((v[:, 2] - 0.03) / (0.105 + r)) ** 2)
            e = np.maximum(e, np.where((v[:, 1] > y0) & (v[:, 1] < y1), (1 - k) * (0.105 + r), 0))
        return e

    def in_head(p, r):
        v = qrot(qinv(W[:, IDX["head"]]), p - at("head")) - [0, 0.036, 0.015]
        return (1 - np.linalg.norm(v / (np.array([0.088, 0.122, 0.112]) + r), axis=1)) * (0.1 + r)

    def line(p, a, b, r):
        u = np.clip(((p - a) * (b - a)).sum(1) / ((b - a) ** 2).sum(1), 0, 1)[:, None]
        return r - np.linalg.norm(p - (a + (b - a) * u), axis=1)

    ball = d.ball_in("r")
    for s in SIDES:
        e, h = at(f"lowerarm_{s}"), at(f"hand_{s}")
        tip = h + qrot(W[:, IDX[f"hand_{s}"]], KNUCKLES[s] * 0.17)
        pts = [(e + (h - e) * k, 0.042) for k in (0.35, 0.6, 0.85, 1.0)] + [(h + (tip - h) * k, 0.02) for k in (0.5, 1.0)]
        add(f"arm {s} in the trunk", np.max([in_trunk(p, r) for p, r in pts], 0))
        add(f"arm {s} in the head", np.max([in_head(p, r) for p, r in pts], 0))
        for q in SIDES:
            add(f"hand {s} in the thigh {q}", np.max([line(p, at(f"thigh_{q}"), at(f"calf_{q}"), 0.075 + r) for p, r in pts[3:]], 0), 0.03)
    add("ball in the trunk", in_trunk(ball, BALL_R), 0.03)
    add("ball in the head", in_head(ball, BALL_R), 0.03)
    k = lambda s, u: at(f"calf_{s}") * (1 - u) + at(f"foot_{s}") * u
    add("shins", np.max([line(k("l", u), at("calf_r"), at("foot_r"), 0.095) for u in (0, 0.3, 0.6, 1)], 0))
    add("knee in the thigh", np.maximum(line(at("calf_l"), at("thigh_r"), at("calf_r"), 0.11), line(at("calf_r"), at("thigh_l"), at("calf_l"), 0.11)))
    return out


def limits(d, height=0.0):
    """joint angles beyond human limits, hands or knees through the floor; height: height of the jump at every instant"""
    w = []
    for s in SIDES:
        for n, lo, hi in ((f"el_{s}", 0, 148), (f"kn_{s}", 0, 145)):
            v = getattr(d, n)
            if v.min() < lo or v.max() > hi:
                w.append(f"{n} {v.min():.0f}..{v.max():.0f}")
        h = getattr(d, f"hd_{s}")
        sw, tw = rig.swing_twist(h, F_B[s])
        pr = np.abs(np.degrees(2 * np.arctan2((tw[:, :3] * F_B[s]).sum(-1) * np.sign(tw[:, 3]), np.abs(tw[:, 3]))))
        be = np.degrees(2 * np.arccos(np.clip(np.abs(sw[:, 3]), 0, 1)))
        if pr.max() > 95:
            w.append(f"forearm twist {s} {pr.max():.0f} at {pr.argmax() / RATE:.2f}")
        if be.max() > 80:
            w.append(f"wrist {s} {be.max():.0f} at {be.argmax() / RATE:.2f}")
        f = getattr(d, f"ft_{s}")
        an = np.degrees(2 * np.arccos(np.clip(np.abs(f[:, 3]), 0, 1)))
        if an.max() > 58:
            w.append(f"ankle {s} {an.max():.0f} at {an.argmax() / RATE:.2f}")
    r = qmul(qinv(d.pel), d.chest)
    sw, tw = rig.swing_twist(r, UP)
    y = np.degrees(2 * np.arctan2(np.abs(tw[:, 1]), np.abs(tw[:, 3])))
    b = np.degrees(2 * np.arccos(np.clip(np.abs(sw[:, 3]), 0, 1)))
    if y.max() > 58:
        w.append(f"trunk twist {y.max():.0f} at {y.argmax() / RATE:.2f}")
    if b.max() > 62:
        w.append(f"trunk bend {b.max():.0f} at {b.argmax() / RATE:.2f}")
    r = qmul(qinv(d.chest), d.head)
    sw, tw = rig.swing_twist(r, UP)
    y = np.degrees(2 * np.arctan2(np.abs(tw[:, 1]), np.abs(tw[:, 3])))
    b = np.degrees(2 * np.arccos(np.clip(np.abs(sw[:, 3]), 0, 1)))
    if y.max() > 85:
        w.append(f"head turn {y.max():.0f} at {y.argmax() / RATE:.2f}")
    if b.max() > 60:
        w.append(f"head tilt {b.max():.0f} at {b.argmax() / RATE:.2f}")
    W, P = d.fk()
    tips = {f"fingers_{s}": P[:, IDX[f"hand_{s}"]] + qrot(W[:, IDX[f"hand_{s}"]], KNUCKLES[s] * 0.17) + [0, 0.022, 0] for s in SIDES}
    for n in ("calf_l", "calf_r", "hand_l", "hand_r", "lowerarm_l", "lowerarm_r", *tips):
        y = (tips[n] if n in tips else P[:, IDX[n]])[:, 1] + height
        if y.min() < 0.03:
            w.append(f"{n} at {y.min() * 100:.0f} cm of the floor at {y.argmin() / RATE:.2f}")
    return w


def jump_height(t, m):
    """height of the feet given by the simulation during a jump"""
    a, b = m.get("up"), m.get("down")
    return 0.0 if a is None or not a < t < b else G / 2 * (t - a) * (b - t)


def ball_at(clip, t):
    """centre of the ball in the frame of the clip: in the hand(s), then on its flight for a tenth of a second after a throw"""
    hold = clip.meta.get("ball")
    own = [h for h in hold or [] if h[0] <= t + 2e-3]
    if not own:
        return None

    def held(who, at):
        W, P = rig.fk(*clip.at(at))
        c = {s: P[IDX[f"hand_{s}"]] + qrot(W[IDX[f"hand_{s}"]], HOLD[s]) for s in SIDES}
        return c[who] if who in ("r", "l") else (c["l"] + c["r"]) / 2
    if own[-1][1]:
        return held(own[-1][1], t)
    if len(own) < 2 or t - own[-1][0] > 0.105:
        return None
    t0, who = own[-1][0], own[-2][1]
    return held(who, t0) + (held(who, t0) - held(who, t0 - 0.01)) / 0.01 * (t - t0)


def draw_sheet(clip, path, views=(90, 0), times=None, cell=(150, 215), n=12, cols=13):
    """contact sheet, with the ballistic height of the jumps added; `times` default: denser around the key"""
    from PIL import Image, ImageDraw
    m = clip.meta
    k = m.get("key", 0.0)
    if times is None:
        if clip.loop:
            times = np.linspace(0, clip.duration, n, endpoint=False)
        else:
            e, fr = m.get("end", clip.duration), 1 / rig.FPS
            near = [k - 2 * fr, k - fr, k, k + fr, k + 3 * fr]
            before = list(np.linspace(0, k - 2 * fr, max(2, min(6, int(round(k * 9)) + 1)), endpoint=False))
            pick = [t for t in before + near if 0 <= t <= clip.duration]
            pick = [t for i, t in enumerate(pick) if i == 0 or t - pick[i - 1] > 0.02]
            pick += list(np.linspace(k + 3 * fr, e, cols - len(pick) + 1)[1:])
            times = sorted(pick)
    extra = 60 if m.get("up") is not None else 0
    img = Image.new("RGB", (cell[0] * len(times), (cell[1] + extra) * len(views) + 16), (238, 240, 244))
    g = ImageDraw.Draw(img)
    g.text((4, 2), f"{clip.name}  {clip.duration:.2f}s key={m.get('key')} up={m.get('up')} down={m.get('down')} end={m.get('end')}  {m.get('source', '')}", fill=(20, 20, 30))
    for c, t in enumerate(times):
        p, q = clip.at(t)
        grip = m.get("grip")
        if grip and isinstance(grip[0], list):
            grip = [x for x in grip if x[0] <= t + 1e-6][-1][1:]
        h = jump_height(t, m)
        b = ball_at(clip, t)
        for r, vw in enumerate(views):
            rig.draw(img, p + [0, h, 0], q, (c * cell[0], 16 + r * (cell[1] + extra), cell[0], cell[1] + extra), vw, scale=cell[1] / 2.45, ball=None if b is None else b + [0, h, 0], grip=grip)
        g.text((c * cell[0] + 4, 18), f"{t:.2f}" + (" KEY" if abs(t - k) < 0.01 else ""), fill=(200, 30, 30) if abs(t - k) < 0.01 else (90, 90, 100))
    img.save(path)
    return path
