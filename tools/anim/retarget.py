"""Motion capture (CMU database, BVH) -> our 22 body bones.

    take = Take("09_01")            parses the BVH (fetched on demand from the partial git clone, then cached)
    m = retarget(take)              Motion at 120 images/s, metres, floor on y = 0, still travelling through the room
    m = m.cut(a, b).facing(0)       tools to cut, turn, mirror, slow down, mix...
    m = clean(m, contacts)          feet locked on the floor, soft knees, no penetration          (feet.py)
    clip = loop(...) / m.clip(...)  30 images/s                                                    (feet.py)

How the retarget works: frame 0 of every BVH is a T-pose. For a joint, D(t) = G(t) * G(0)^-1 is its rotation in the room since the
T-pose. Our bind pose is another pose of the same body (arms 45 degrees down, elbows bent): A is the fixed rotation that brings our
bone from the bind pose to the T-pose of the actor (bone direction on bone direction, hinge axis of the elbow and of the knee on hinge
axis, palm on palm). The world rotation of our bone is then D(t) * A: angles and twists are those of the actor, whatever the proportions.
"""
import os
import subprocess

import numpy as np

import rig
from rig import BODY, IDX, NB, REST, axis_angle, between, fk, qinv, qmul, qnorm, qrot, slerp, to_local

MOCAP = os.environ.get("CMU_MOCAP", "/home/user/una-dinosauria/cmu-mocap")
CACHE = os.environ.get("MOCAP_CACHE", "/tmp/claude-0/s/692326871268/scratchpad/anim-mocap/cache")
SRC_FPS = 120
# The files say 120 images/s everywhere, but the free fall of the actors in their jumps shows that these subjects were recorded at 60.
RATE = {"75": 60, "141": 60, "143": 60}
ID = np.array([0, 0, 0, 1.0])
UP = np.array([0, 1.0, 0])

# our bone -> joint of the BVH
SOURCE = {
    "pelvis": "Hips", "spine_01": "LowerBack", "spine_02": "Spine", "spine_03": "Spine1", "neck_01": "Neck1", "head": "Head",
    "clavicle_l": "Spine1", "upperarm_l": "LeftArm", "lowerarm_l": "LeftForeArm", "hand_l": "LeftFingerBase",
    "clavicle_r": "Spine1", "upperarm_r": "RightArm", "lowerarm_r": "RightForeArm", "hand_r": "RightFingerBase",
    "thigh_l": "LeftUpLeg", "calf_l": "LeftLeg", "foot_l": "LeftFoot", "ball_l": "LeftToeBase",
    "thigh_r": "RightUpLeg", "calf_r": "RightLeg", "foot_r": "RightFoot", "ball_r": "RightToeBase",
}


# ---------------------------------------------------------------- BVH


def bvh_text(take):
    """content of a take: from the cache, from the work tree of the clone, or from git (the blob is downloaded on demand)"""
    sub = take.split("_")[0]
    rel = f"data/{int(sub):03d}/{take}.bvh"
    for f in (os.path.join(CACHE, "..", "bvh", rel), os.path.join(MOCAP, rel)):
        if os.path.exists(f) and os.path.getsize(f):
            return open(f, encoding="latin1").read()
    return subprocess.run(["git", "-C", MOCAP, "show", f"HEAD:{rel}"], check=True, capture_output=True).stdout.decode("latin1")


def euler_channels(deg, order):
    """rotations of BVH channels, e.g. order 'ZYX' = Rz * Ry * Rx"""
    ax = {"X": [1.0, 0, 0], "Y": [0, 1.0, 0], "Z": [0, 0, 1.0]}
    q = axis_angle(np.array(ax[order[0]]), np.radians(deg[..., 0]))
    for k in (1, 2):
        q = qmul(q, axis_angle(np.array(ax[order[k]]), np.radians(deg[..., k])))
    return q


class Take:
    """names, parent, offset [J, 3], G [F, J, 4] world rotations and P [F, J, 3] world positions (units of the file); index 0 = T-pose"""

    def __init__(self, name):
        self.name = name
        cache = os.path.join(CACHE, name + ".npz")
        if os.path.exists(cache):
            z = np.load(cache)
            self.names, self.parent, self.offset = [str(n) for n in z["names"]], z["parent"], z["offset"]
            self.G, self.P = z["G"].astype(float), z["P"].astype(float)
        else:
            self._parse(bvh_text(name))
            os.makedirs(CACHE, exist_ok=True)
            np.savez(cache, names=np.array(self.names), parent=self.parent, offset=self.offset, G=self.G.astype(np.float32), P=self.P.astype(np.float32))
        self.J = {n: i for i, n in enumerate(self.names)}
        if RATE.get(name.split("_")[0], SRC_FPS) == 60:
            self._double()
        legs = [np.linalg.norm(self.offset[self.J[s + "Leg"]]) + np.linalg.norm(self.offset[self.J[s + "Foot"]]) for s in ("Left", "Right")]
        ours = np.linalg.norm(REST[IDX["calf_l"]] - REST[IDX["thigh_l"]]) + np.linalg.norm(REST[IDX["foot_l"]] - REST[IDX["calf_l"]])
        self.scale = ours / np.mean(legs)

    @property
    def frames(self):
        return len(self.G) - 1

    @property
    def duration(self):
        return (self.frames - 1) / SRC_FPS

    def _double(self):
        """60 -> 120 images/s; image 0 stays the T-pose"""
        G, P = self.G[1:], self.P[1:]
        g, p = np.repeat(G, 2, 0)[:-1], np.repeat(P, 2, 0)[:-1]
        g[1::2] = slerp(G[:-1], G[1:], np.full(G[:-1].shape[:-1], 0.5))
        p[1::2] = (P[:-1] + P[1:]) / 2
        self.G, self.P = np.concatenate([self.G[:1], g]), np.concatenate([self.P[:1], p])

    def _parse(self, text):
        head, motion = text.split("MOTION", 1)
        names, parent, offset, chans, stack, end = [], [], [], [], [], False
        for line in head.split("\n"):
            t = line.split()
            if not t:
                continue
            if t[0] in ("ROOT", "JOINT"):
                parent.append(stack[-1] if stack else -1); names.append(t[1]); offset.append([0, 0, 0]); chans.append([])
                stack.append(len(names) - 1)
            elif t[0] == "End":
                end = True
            elif t[0] == "OFFSET" and not end:
                offset[stack[-1]] = [float(x) for x in t[1:4]]
            elif t[0] == "CHANNELS":
                chans[stack[-1]] = t[2:]
            elif t[0] == "}":
                if end:
                    end = False
                else:
                    stack.pop()
        lines = motion.strip().split("\n")
        n = int(lines[0].split()[1])
        data = np.array(" ".join(lines[2:2 + n]).split(), float).reshape(n, -1)
        self.names, self.parent, self.offset = names, np.array(parent), np.array(offset, float)
        G, P = np.zeros((n, len(names), 4)), np.zeros((n, len(names), 3))
        c = 0
        for j, ch in enumerate(chans):
            col = data[:, c:c + len(ch)]
            c += len(ch)
            rot = [k for k, x in enumerate(ch) if x.endswith("rotation")]
            q = euler_channels(col[:, rot], "".join(ch[k][0] for k in rot))
            if parent[j] < 0:
                G[:, j], P[:, j] = q, col[:, [ch.index(a + "position") for a in "XYZ"]] + self.offset[j]
            else:
                p = parent[j]
                G[:, j] = qmul(G[:, p], q)
                P[:, j] = P[:, p] + qrot(G[:, p], self.offset[j])
        self.G, self.P = qnorm(G), P

    def hinge(self, joint):
        """axis of a one-axis joint (elbow, knee) in the frame of its parent; positive = flexion"""
        j = self.J[joint]
        q = qmul(qinv(self.G[1:, self.parent[j]]), self.G[1:, j])
        q = q * np.where(q[:, 3:4] < 0, -1, 1)
        v = q[:, :3]
        a = np.linalg.svd(v, full_matrices=False)[2][0]
        return a * (1 if (v @ a).sum() >= 0 else -1)


# ---------------------------------------------------------------- motion on our skeleton


def frame_of(direction, axis):
    """rotation whose Y axis is `direction` and whose X axis is `axis` made perpendicular"""
    y = np.asarray(direction, float) / np.linalg.norm(direction)
    x = np.asarray(axis, float) - np.dot(axis, y) * y
    x /= np.linalg.norm(x)
    return rig.frame_quat(x, y, np.cross(x, y))


def bend_axis(side, limb):
    """hinge axis in our bind pose, positive = flexion"""
    if limb == "leg":
        return np.array([1.0, 0, 0])
    a, b, c = (REST[IDX[f"{n}_{side}"]] for n in ("upperarm", "lowerarm", "hand"))
    k = np.cross(b - a, c - b)
    return k / np.linalg.norm(k)


class Motion:
    """dense motion: pelvis [F, 3], q [F, 22, 4] local rotations, fps. known: contacts of the feet {"l": [[start, end]], "r": ...} in seconds, or None"""

    def __init__(self, pelvis, q, fps=SRC_FPS, name="", known=None):
        self.pelvis, self.q, self.fps, self.name, self.known = np.asarray(pelvis, float), np.asarray(q, float), fps, name, known

    def __len__(self):
        return len(self.q)

    @property
    def duration(self):
        return (len(self) - 1) / self.fps

    def copy(self):
        return Motion(self.pelvis.copy(), self.q.copy(), self.fps, self.name, self.known)

    def fk(self):
        return fk(self.pelvis, self.q)

    def cut(self, t0, t1):
        a, b = int(round(t0 * self.fps)), int(round(t1 * self.fps)) + 1
        k = self.known and {s: [[max(0.0, c - t0), min(t1, d) - t0] for c, d in v if d > t0 and c < t1] for s, v in self.known.items()}
        return Motion(self.pelvis[a:b], self.q[a:b], self.fps, self.name, k)

    def sample(self, times):
        """motion at the given instants (s), interpolated; clamped at both ends"""
        f = np.clip(np.asarray(times, float) * self.fps, 0, len(self) - 1)
        i = np.minimum(np.floor(f).astype(int), max(len(self) - 2, 0))
        j = np.minimum(i + 1, len(self) - 1)
        k = f - i
        return self.pelvis[i] * (1 - k[:, None]) + self.pelvis[j] * k[:, None], slerp(self.q[i], self.q[j], np.repeat(k[:, None], NB, 1))

    def at(self, times, fps=None):
        p, q = self.sample(times)
        return Motion(p, q, fps or self.fps, self.name)

    def turned(self, degrees, about=(0, 0)):
        """the whole motion turned about the vertical axis (positive = to the left)"""
        r = axis_angle(UP, np.radians(degrees))
        c = np.array([about[0], 0, about[1]])
        q = self.q.copy()
        q[:, 0] = qmul(r, q[:, 0])
        return Motion(qrot(r, self.pelvis - c) + c, q, self.fps, self.name, self.known)

    def moved(self, dx=0, dy=0, dz=0):
        return Motion(self.pelvis + [dx, dy, dz], self.q, self.fps, self.name, self.known)

    def mirrored(self):
        q = self.q[:, rig.MIRROR[:NB]] * np.array([1, -1, -1, 1])
        return Motion(self.pelvis * [-1, 1, 1], q, self.fps, self.name, self.known and {"l": self.known["r"], "r": self.known["l"]})

    def reversed(self):
        """played backwards: the end of a support becomes its beginning"""
        T = self.duration
        k = self.known and {s: [[T - b, T - a] for a, b in reversed(v)] for s, v in self.known.items()}
        return Motion(self.pelvis[::-1].copy(), self.q[::-1].copy(), self.fps, self.name, k)

    def smoothed(self, sigma, bones=None, wrap=False):
        """gaussian smoothing, sigma in seconds"""
        from scipy.ndimage import gaussian_filter1d
        s = sigma * self.fps
        mode = "wrap" if wrap else "nearest"
        m = self.copy()
        idx = range(NB) if bones is None else [IDX[b] for b in bones]
        for b in idx:
            m.q[:, b] = qnorm(gaussian_filter1d(rig.continuous(self.q[:, b][:, None])[:, 0], s, axis=0, mode=mode))
        if bones is None:
            m.pelvis = gaussian_filter1d(self.pelvis, s, axis=0, mode=mode)
        return m

    def heading(self, bone="pelvis"):
        """angle of the direction faced by a bone about the vertical axis, degrees (0 = +Z, positive = to the left), unwrapped"""
        W, _ = self.fk()
        f = qrot(W[:, IDX[bone]], np.array([0, 0, 1.0]))
        return np.degrees(np.unwrap(np.arctan2(f[:, 0], f[:, 2])))

    def chest_heading(self):
        """mean heading of the pelvis and of the chest"""
        W, _ = self.fk()
        f = sum(qrot(W[:, IDX[b]], np.array([0, 0, 1.0])) for b in ("pelvis", "spine_03"))
        return np.degrees(np.unwrap(np.arctan2(f[:, 0], f[:, 2])))

    def clip(self, name, loop=False, **meta):
        """resampled at 30 images/s"""
        n = int(round(self.duration * rig.FPS)) + (0 if loop else 1)
        t = np.arange(n) * (self.duration / (n if loop else max(n - 1, 1)))
        p, q = self.sample(t)
        return rig.Clip(name, p, q, loop, **meta)


def retarget(take, t0=None, t1=None):
    """Motion of a take (name or Take) on our skeleton, in metres, floor roughly on y = 0 (feet.py makes it exact)"""
    if isinstance(take, str):
        take = Take(take)
    a = 1 + (0 if t0 is None else int(round(t0 * SRC_FPS)))
    b = len(take.G) if t1 is None else 1 + int(round(t1 * SRC_FPS)) + 1
    G, G0, J = take.G, take.G[0], take.J
    W = np.zeros((b - a, NB, 4))
    for name in BODY:
        j = J[SOURCE[name]]
        i = IDX[name]
        A = ID
        side = "Left" if name.endswith("_l") else "Right"
        s = name[-1]
        if name[:-2] in ("upperarm", "lowerarm", "thigh", "calf"):
            limb = "arm" if "arm" in name else "leg"
            up, low, end = ("Arm", "ForeArm", "Hand") if limb == "arm" else ("UpLeg", "Leg", "Foot")
            axis = qrot(G0[J[side + up]], take.hinge(side + low))
            child = J[side + (low if name[:-2] in ("upperarm", "thigh") else end)]
            src = qrot(G0[j], take.offset[child])
            kid = {"upperarm": "lowerarm", "lowerarm": "hand", "thigh": "calf", "calf": "foot"}[name[:-2]]
            dst = REST[IDX[f"{kid}_{s}"]] - REST[i]
            A = qmul(frame_of(src, axis), qinv(frame_of(dst, bend_axis(s, limb))))
        elif name[:-2] == "hand":
            src = qrot(G0[j], take.offset[J[side + "HandIndex1"]])
            dst = REST[IDX[f"middle_01_{s}"]] - REST[i]
            A = qmul(frame_of(src, [0, -1, 0]), qinv(frame_of(dst, rig.palm_normal(s))))
        W[:, i] = qmul(qmul(G[a:b, j], qinv(G0[j])), A)
    q = to_local(W)
    hips = (take.P[a:b, J["LeftUpLeg"]] + take.P[a:b, J["RightUpLeg"]]) / 2 * take.scale
    mid = (REST[IDX["thigh_l"]] + REST[IDX["thigh_r"]]) / 2 - REST[0]
    m = Motion(hips - qrot(W[:, 0], mid), q, SRC_FPS, take.name)
    return shoulders(m)


# ---------------------------------------------------------------- shoulders


def _smoothstep(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def clavicle_pose(u, side):
    """rotation of the clavicle in the frame of the chest for an arm that points to `u` (unit, frame of the chest).

    The shoulder girdle does about one third of the elevation of the arm above 30 degrees; it goes forward when the arm reaches forward.
    """
    sg = 1 if side == "l" else -1
    el = np.degrees(np.arcsin(np.clip(u[..., 1], -1, 1)))  # -90 = hanging, 0 = horizontal, 90 = vertical
    # the elevation counts less when the arm is only pushed across or back
    raise_ = -3 * _smoothstep(-50, -85, el) + 26 * _smoothstep(-45, 80, el)
    reach = np.clip(u[..., 2], -1, 1) * np.sqrt(np.clip(1 - np.maximum(u[..., 1], 0) ** 2, 0, 1))
    protract = np.where(reach > 0, 17 * reach, 16 * reach)
    across = np.clip(-sg * u[..., 0], 0, 1) * 10
    y = axis_angle(UP, np.radians(-sg * (protract + across)))
    z = axis_angle(np.array([0, 0, 1.0]), np.radians(sg * raise_))
    return qmul(y, z)


def shoulders(m, gain=1.0):
    """gives the clavicles the motion that the capture does not contain; the upper arms keep their world rotation"""
    W, _ = m.fk()
    c = IDX["spine_03"]
    m = m.copy()
    for s in "lr":
        a = IDX[f"upperarm_{s}"]
        d = REST[IDX[f"lowerarm_{s}"]] - REST[a]
        u = qrot(qinv(W[:, c]), qrot(W[:, a], d / np.linalg.norm(d)))
        k = clavicle_pose(u, s)
        if gain != 1:
            k = slerp(np.broadcast_to(ID, k.shape), k, np.full(len(k), gain))
        m.q[:, IDX[f"clavicle_{s}"]] = k
        m.q[:, a] = qmul(qinv(qmul(W[:, c], k)), W[:, a])
    return m
