"""People of the hall (spectators, photographers, officials): MakeHuman bodies, dressed and posed.

build(spec)            -> Person: bind geometry of the body, clothes and hair, with the skin weights of the game skeleton
pose(person, name)     -> 58 bone matrices (rotation, position) of a pose of POSES
Person.meshes(pose)    -> list of posed parts, ready for Blender (render_crowd.py, build_staff.py)

Units: metres, Y up, facing +Z, left side on +X (same frame as src/shared/skeleton.json).
A seated person has his origin on the floor of his row, under the middle of the seat.
"""
import os
import sys

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "../characters"))
import mh  # noqa: E402
import weights  # noqa: E402

DM = mh.DM
SEAT = 0.45  # height of the seats of the stands
NAMES = weights.SKIN
B = {n: i for i, n in enumerate(NAMES)}
PARENTS = {b["name"]: (weights.SKELETON["bones"][b["parent"]]["name"] if b["parent"] >= 0 else None) for b in weights.SKELETON["bones"]}
FINGERS = ("index", "middle", "ring", "pinky")


# ------------------------------------------------------------------ small math

def norm(v):
    v = np.asarray(v, float)
    return v / max(np.linalg.norm(v), 1e-9)


def rot(axis, deg):
    a = norm(axis)
    t = np.radians(deg)
    k = np.array([[0, -a[2], a[1]], [a[2], 0, -a[0]], [-a[1], a[0], 0]])
    return np.eye(3) + np.sin(t) * k + (1 - np.cos(t)) * (k @ k)


def euler(bow=0, turn=0, roll=0):
    """bow forward, turn to the left, lean (positive = the left side goes up)"""
    return rot([0, 1, 0], turn) @ rot([1, 0, 0], bow) @ rot([0, 0, 1], roll)


def frame(d, h):
    d = norm(d)
    h = np.asarray(h, float)
    h = norm(h - d * (h @ d))
    return np.stack([d, h, np.cross(d, h)], 1)


def align(d0, h0, d1, h1):
    """rotation that brings the direction d0 (with the hint h0) on d1 (with the hint h1)"""
    return frame(d1, h1) @ frame(d0, h0).T


def rotvec(r):
    from scipy.spatial.transform import Rotation
    return Rotation.from_matrix(r).as_rotvec()


def from_rotvec(v):
    from scipy.spatial.transform import Rotation
    return Rotation.from_rotvec(v).as_matrix()


def part_of(a, b, t):
    """rotation between a (t = 0) and b (t = 1)"""
    return a @ from_rotvec(rotvec(a.T @ b) * t)


def twist_part(rel, axis, t):
    """keeps the swing of a relative rotation and only the fraction t of its twist about `axis`"""
    axis = norm(axis)
    v = rel @ axis
    c = float(np.clip(v @ axis, -1, 1))
    k = np.cross(axis, v)
    s = np.linalg.norm(k)
    swing = np.eye(3) if s < 1e-7 else rot(k, np.degrees(np.arctan2(s, c)))
    tw = rotvec(swing.T @ rel)
    return swing @ from_rotvec(axis * float(tw @ axis) * t)


# ------------------------------------------------------------------ body

SKINS = {
    "mL1": "young_lightskinned_male_diffuse", "mL2": "young_lightskinned_male_diffuse2", "mL3": "young_lightskinned_male_diffuse3",
    "mM1": "middleage_lightskinned_male_diffuse", "mM2": "middleage_lightskinned_male_diffuse2",
    "mO1": "old_lightskinned_male_diffuse", "mO2": "old_lightskinned_male_diffuse2",
    "mD1": "young_darkskinned_male_diffuse", "mD2": "middleage_darkskinned_male_diffuse", "mD3": "old_darkskinned_male_diffuse",
    "fL1": "young_lightskinned_female_diffuse", "fL2": "young_lightskinned_female_diffuse2", "fL3": "young_lightskinned_female_diffuse3",
    "fM1": "middleage_lightskinned_female_diffuse", "fM2": "middleage_lightskinned_female_diffuse2",
    "fO1": "old_lightskinned_female_diffuse", "fO2": "old_lightskinned_female_diffuse2",
    "fD1": "young_darkskinned_female_diffuse", "fD2": "middleage_darkskinned_female_diffuse",
}

EXPRESSIONS = {
    "calm": [("mouth-corner-puller", 0.12)],
    "smile": [("mouth-corner-puller", 0.75), ("mouth-open", 0.12), ("eye-left-closure", 0.18), ("eye-right-closure", 0.18)],
    "shout": [("mouth-open", 0.95), ("mouth-corner-puller", 0.5), ("eyebrows-left-up", 0.4), ("eyebrows-right-up", 0.4),
              ("eye-left-closure", 0.15), ("eye-right-closure", 0.15)],
    "sad": [("mouth-depression", 0.7), ("mouth-open", 0.22), ("eyebrows-left-inner-up", 0.9), ("eyebrows-right-inner-up", 0.9)],
}


def mods(spec, expression):
    """MakeHuman targets of this person; spec.age: 0 child, 1 young adult, 2 old"""
    age = spec["age"]
    lo, hi, t = ("child", "young", age) if age <= 1 else ("young", "old", age - 1)
    out = []
    for name, w in ((lo, 1 - t), (hi, t)):
        if w > 0.001:
            out += [(n, x * w) for n, x in mh.macro(muscle=spec.get("muscle", 0.5), weight=spec.get("weight", 0.5), height=spec["macro_height"],
                                                    proportions=spec.get("proportions", 0.55), race=spec["race"], gender=spec["gender"], age=name)]
    out += list(spec.get("targets", ()))
    for n, w in EXPRESSIONS[expression]:
        for r, x in zip(("african", "asian", "caucasian"), spec["race"]):
            if x > 0:
                out.append((f"expression/units/{r}/{n}", w * x))
    return out


_body_ids = None


def body_ids():
    global _body_ids
    if _body_ids is None:
        b = mh.base()
        _body_ids = np.array(sorted({i for f in b.groups["body"] for i in b.faces[f]}))
    return _body_ids


def solve_height(spec):
    """MakeHuman height slider that gives spec['height'] metres"""
    lo, hi = 0.0, 1.0
    for _ in range(18):
        m = (lo + hi) / 2
        v = mh.shape(mods({**spec, "macro_height": m}, "calm"))[body_ids(), 1]
        if (v.max() - v.min()) * DM > spec["height"]:
            hi = m
        else:
            lo = m
    return (lo + hi) / 2


class Part:
    """one mesh of a person: bind vertices, faces, uvs, weights and the name of its look (see materials() of the scripts)"""

    def __init__(self, name, verts, faces, uvs, fuvs, w, look, attr=None):
        self.name, self.verts, self.faces, self.uvs, self.fuvs, self.w, self.look = name, verts, faces, uvs, fuvs, w, look
        self.attr = attr or {}


def compact(verts, faces, w, attr):
    """drops the vertices that no face uses"""
    used = np.unique(np.concatenate([np.asarray(f) for f in faces]))
    m = -np.ones(len(verts), int)
    m[used] = np.arange(len(used))
    return verts[used], [tuple(m[list(f)]) for f in faces], w[used], {k: v[used] for k, v in attr.items()}


def components(mesh):
    """connected components of a garment, as lists of face ids, biggest first"""
    par = np.arange(len(mesh.verts))

    def find(a):
        while par[a] != a:
            par[a] = par[par[a]]
            a = par[a]
        return a

    for f in mesh.faces:
        r = find(f[0])
        for q in f[1:]:
            par[find(q)] = r
    out = {}
    for i, f in enumerate(mesh.faces):
        out.setdefault(find(f[0]), []).append(i)
    return sorted(out.values(), key=len, reverse=True)


class Person:
    def __init__(self, spec):
        self.spec = spec = dict(spec)
        spec["macro_height"] = solve_height(spec)
        self.shapes = {e: mh.shape(mods(spec, e)) for e in EXPRESSIONS}
        v = self.shapes["calm"]
        self.floor = v[body_ids(), 1].min()
        rig = mh.rig("game_engine")
        self.rest = np.zeros((len(NAMES), 3))
        self.end = np.zeros((len(NAMES), 3))
        for n in PARENTS:
            d = rig["bones"][n]
            self.rest[B[n]] = self.metres(v[rig["joints"][d["head"]]].mean(0))
            self.end[B[n]] = self.metres(v[rig["joints"][d["tail"]]].mean(0))
        for t in weights.TWIST:
            self.rest[B[t]] = self.rest[B[t.replace("_twist", "")]]
        self.top = float(self.metres(v[body_ids()])[:, 1].max())
        self.static = self.build_parts(v)
        self.heads = {e: self.metres(s) for e, s in self.shapes.items()}

    def metres(self, v):
        return (np.asarray(v) - [0, self.floor, 0]) * DM

    # ---------------- geometry

    def garment(self, folder, v, look, comps=None, inflate=0.0, attr=None):
        """comps: indices of the components to keep (0 = biggest)"""
        p = mh.Proxy(folder)
        pv = p.fit(v)
        faces = range(len(p.mesh.faces))
        if comps is not None:
            c = components(p.mesh)
            faces = [i for k in comps for i in c[k]]
        if inflate:
            pv = pv + vertex_normals(pv, p.mesh.faces) * inflate / DM
        fs = [p.mesh.faces[i] for i in faces]
        verts, fc, w, at = compact(self.metres(pv), fs, weights.proxy_weights(p), attr or {})
        return Part(folder.split("/")[1], verts, fc, p.mesh.uvs, [p.mesh.fuvs[i] for i in faces], w, look, at), p.deleted()

    def build_parts(self, v):
        s = self.spec
        parts, hidden = [], set()
        for folder, comps, look, inflate in s["clothes"]:
            part, dele = self.garment(folder, v, look, comps, inflate)
            parts.append(part)
            hidden |= dele
        for folder in ("eyes/high-poly", "eyebrows/" + s.get("brow", "eyebrow001"), "teeth/teeth_base"):
            part, _ = self.garment(folder, v, {"kind": folder.split("/")[0], **s})
            parts.append(part)
        if s.get("hair"):
            part, _ = self.garment("hair/" + s["hair"], v, {"kind": "hair", "folder": s["hair"], "color": s["hair_color"]})
            parts.append(part)
        self.hidden = hidden
        if s.get("cap"):
            parts.append(self.cap(v))
        if s.get("scarf"):
            parts.append(self.scarf(v))
        return parts

    def head_frame(self, v):
        """centre and half sizes of the skull above the eyebrows"""
        m = self.metres(v)[body_ids()]
        top = m[:, 1].max()
        ring = m[(m[:, 1] > top - 0.115) & (m[:, 1] < top - 0.07)]
        lo, hi = ring.min(0), ring.max(0)
        return top, (lo + hi) / 2, (hi - lo) / 2

    def cap(self, v):
        """baseball cap: half ellipsoid and visor"""
        top, c, r = self.head_frame(v)
        r = r + 0.007
        base = top - 0.078
        nu, nv = 24, 8
        verts, faces, uvs, fuvs = [], [], [], []
        for j in range(nv + 1):
            a = j / nv * np.pi / 2
            for i in range(nu):
                t = i / nu * 2 * np.pi
                verts.append([c[0] + r[0] * np.cos(a) ** 0.92 * np.cos(t), base + (top + 0.007 - base) * np.sin(a) ** 0.9, c[2] + r[2] * np.cos(a) ** 0.92 * np.sin(t)])
                uvs.append([i / nu, j / nv])
        for j in range(nv):
            for i in range(nu):
                q = (j * nu + i, j * nu + (i + 1) % nu, (j + 1) * nu + (i + 1) % nu, (j + 1) * nu + i)
                faces.append(q[::-1])
                fuvs.append(q[::-1])
        k0 = len(verts)
        n = 14
        for i in range(n + 1):
            t = np.pi * (0.5 + 0.30 * (1 - 2 * i / n))
            x, z = np.cos(t), np.sin(t)
            for out, y in ((0.0, 0.006), (1.0, -0.016 - 0.010 * x * x)):
                verts.append([c[0] + x * r[0] * (1 - 0.12 * out), base + y, c[2] + z * r[2] + out * 0.085 * max(0.0, 1 - (x / 0.86) ** 2) ** 0.5])
                uvs.append([0.5, 0.05])
        for i in range(n):
            q = (k0 + 2 * i, k0 + 2 * i + 2, k0 + 2 * i + 3, k0 + 2 * i + 1)
            faces.append(q)
            fuvs.append(q)
        w = np.zeros((len(verts), len(NAMES)))
        w[:, B["head"]] = 1
        return Part("cap", np.array(verts), faces, np.array(uvs), fuvs, w, {"kind": "cap", "mask": "B"})

    def scarf(self, v):
        """thick ring around the neck and two hanging ends"""
        neck, chest = self.rest[B["neck_01"]], self.rest[B["spine_03"]]
        m = self.metres(v)[body_ids()]
        band = m[(m[:, 1] > neck[1] + 0.005) & (m[:, 1] < neck[1] + 0.06) & (np.abs(m[:, 0]) < 0.11)]
        lo, hi = band.min(0), band.max(0)
        c, r = (lo + hi) / 2, (hi - lo) / 2 + 0.02 + 0.3 * self.spec.get("bulk", 0.0)
        nu, nv = 28, 8
        verts, faces, uvs, fuvs = [], [], [], []
        for i in range(nu):
            t = i / nu * 2 * np.pi
            front = max(0.0, np.sin(t))
            for j in range(nv):
                a = j / nv * 2 * np.pi
                th = 0.026 + 0.006 * np.sin(3 * t)
                verts.append([c[0] + (r[0] + th * np.cos(a)) * np.cos(t), neck[1] + 0.012 - 0.035 * front + 0.045 * np.sin(a), c[2] + (r[2] + th * np.cos(a)) * np.sin(t)])
                uvs.append([i / nu * 6, j / nv])
        for i in range(nu):
            for j in range(nv):
                q = (i * nv + j, i * nv + (j + 1) % nv, ((i + 1) % nu) * nv + (j + 1) % nv, ((i + 1) % nu) * nv + j)
                faces.append(q)
                fuvs.append(q)
        # surface of the chest in front of each end
        front_z = lambda x, y: max([p[2] for p in m[(np.abs(m[:, 1] - y) < 0.03) & (np.abs(m[:, 0] - x) < 0.04)]] or [c[2]])
        for side, length in ((1, 0.42), (-1, 0.36)):
            k0, n = len(verts), 9
            for i in range(n + 1):
                y = neck[1] - 0.02 - length * i / n
                x = side * (0.045 + 0.02 * i / n)
                z = front_z(x, y) + 0.022 + self.spec.get("bulk", 0.0)
                for dx, dz in ((-0.055, 0.0), (0.0, 0.014), (0.055, 0.0)):
                    verts.append([x + dx, y, z + dz])
                    uvs.append([i / n * 3.2, 0.5 + dx * 8])
            for i in range(n):
                for j in range(2):
                    q = (k0 + 3 * i + j, k0 + 3 * i + 3 + j, k0 + 3 * i + 4 + j, k0 + 3 * i + 1 + j)
                    faces.append(q)
                    fuvs.append(q)
        verts = np.array(verts)
        w = np.zeros((len(verts), len(NAMES)))
        up = np.clip((verts[:, 1] - (neck[1] - 0.03)) / 0.06, 0, 1) * 0.5
        w[:, B["spine_03"]] = 1 - up
        w[:, B["neck_01"]] = up
        return Part("scarf", verts, faces, np.array(uvs), fuvs, w, {"kind": "scarf", "mask": "G"})

    def body(self, expression):
        b = mh.base()
        v = self.heads[expression]
        fs = [i for i in b.groups["body"] if not all(j in self.hidden for j in b.faces[i])]
        verts, faces, w, attr = compact(v, [b.faces[i] for i in fs], weights.skin_weights(), {"beard": self.beard_mask()})
        return Part("body", verts, faces, b.uvs, [b.fuvs[i] for i in fs], w, {"kind": "skin", **self.spec}, attr)

    def beard_mask(self):
        """1 on the jaw, the chin and the upper lip (measured on the calm face, valid for every expression)"""
        v, ids, head = self.heads["calm"], body_ids(), self.rest[B["head"]]
        h = v[ids, 1].max() - head[1]
        y = (v[:, 1] - head[1]) / h  # eyes 0.27, base of the nose -0.10, mouth -0.25, chin -0.5
        face = v[ids][(np.abs(v[ids, 0]) < 0.02) & (v[ids, 1] > head[1] - 0.02)][:, 2].max()
        d = (face - v[:, 2]) / 0.2  # 0 at the tip of the nose, 0.55 at the ears
        ramp = np.clip((d - 0.2) / 0.32, 0, 1)
        limit = -0.13 + 0.42 * ramp * ramp * (3 - 2 * ramp)
        m = np.clip((limit - y) / 0.05, 0, 1) * np.clip((y + 0.68 - 0.25 * d) / 0.1, 0, 1) * np.clip((0.6 - d) / 0.08, 0, 1)
        lips = np.exp(-((v[:, 0] / 0.024) ** 2 + ((y + 0.25) / 0.05) ** 2) * 1.5) * (d < 0.25)
        return np.clip(m * (1 - 1.2 * lips), 0, 1)

    # ---------------- posing

    def meshes(self, name):
        """posed parts: (part, vertices)"""
        m = POSES[name[0]](self, *name[1:])
        out = []
        for p in [self.body(m.expression)] + self.static:
            out.append((p, skin(p.verts, p.w, m.R, m.P, self.rest)))
        return out + [(p, p.verts) for p in m.props]


def vertex_normals(v, faces):
    n = np.zeros_like(v)
    for f in faces:
        q = np.cross(v[f[1]] - v[f[0]], v[f[2]] - v[f[0]])
        for i in f:
            n[i] += q
    return n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-9)


def skin(v, w, R, P, rest):
    out = np.zeros_like(v)
    for b in range(len(NAMES)):
        k = w[:, b]
        ids = np.nonzero(k > 1e-4)[0]
        if len(ids):
            out[ids] += k[ids, None] * ((v[ids] - rest[b]) @ R[b].T + P[b])
    return out


class Rigged:
    """builds the 58 world rotations and positions of a pose, limb by limb"""

    def __init__(self, person, pelvis, bow=0.0, turn=0.0, roll=0.0, tilt=0.0, look=(0, 0), expression="calm", shrug=0.0, forward=0.0):
        self.p, self.expression, self.props = person, expression, []
        self.R, self.P = np.repeat(np.eye(3)[None], len(NAMES), 0), np.zeros((len(NAMES), 3))
        rest = person.rest
        self.R[0], self.P[0] = euler(tilt, turn * 0.25), np.asarray(pelvis, float)
        chest = euler(bow, turn, roll)
        for k, n in enumerate(("spine_01", "spine_02", "spine_03")):
            self.put(n, part_of(self.R[0], chest, (k + 1) / 3))
        head = euler(look[1], look[0])
        self.put("neck_01", part_of(chest, head, 0.45))
        self.put("head", head)
        self.chest = chest
        for s, k in (("l", 1), ("r", -1)):
            self.put(f"clavicle_{s}", chest @ rot([0, 0, 1], k * shrug) @ rot([0, 1, 0], -k * forward))
            self.put(f"upperarm_{s}", self.R[B[f"clavicle_{s}"]])
        self.scale = person.spec["height"] / 1.75

    def put(self, n, R):
        i, q = B[n], PARENTS[n]
        self.R[i] = R
        if q:
            j = B[q]
            self.P[i] = self.P[j] + self.R[j] @ (self.p.rest[i] - self.p.rest[j])

    def limb(self, names, target, pole, n0):
        """two-bone inverse kinematics; n0 = hinge axis in the bind pose. Returns the direction of the second bone."""
        a, b, c = (B[n] for n in names)
        rest = self.p.rest
        u0, f0 = rest[b] - rest[a], rest[c] - rest[b]
        l1, l2 = np.linalg.norm(u0), np.linalg.norm(f0)
        d = np.asarray(target, float) - self.P[a]
        L = np.clip(np.linalg.norm(d), abs(l1 - l2) + 0.01, l1 + l2 - 0.003)
        n = norm(d)
        h = norm(np.asarray(pole, float) - n * (np.asarray(pole, float) @ n))
        ca = (l1 * l1 + L * L - l2 * l2) / (2 * l1 * L)
        e = self.P[a] + n * l1 * ca + h * l1 * np.sqrt(max(0, 1 - ca * ca))
        w = self.P[a] + n * L
        hinge = np.cross(h, n)
        self.R[a] = align(u0, n0, e - self.P[a], hinge)
        self.R[b] = align(f0, n0, w - e, hinge)
        self.P[b], self.P[c] = e, w
        self.R[c] = self.R[b]
        return norm(w - e)

    def arm(self, s, wrist, pole, fingers=None, palm=None, grip=(12, 14, 10), spread=0.0, thumb=0.0):
        """fingers, palm: directions of the fingers and of the palm in the world; grip = bend of the three phalanges (degrees)"""
        rest = self.p.rest
        a, b, c = (B[f"{n}_{s}"] for n in ("upperarm", "lowerarm", "hand"))
        self.limb((f"upperarm_{s}", f"lowerarm_{s}", f"hand_{s}"), wrist, pole, np.cross(rest[b] - rest[a], rest[c] - rest[b]))
        f0 = rest[B[f"middle_01_{s}"]] - rest[c]
        k0 = rest[B[f"index_01_{s}"]] - rest[B[f"pinky_01_{s}"]]  # knuckles, from the little finger to the index
        p0 = np.cross(k0, f0)
        if p0 @ (rest[B[f"thumb_02_{s}"]] - rest[c]) < 0:
            p0 = -p0
        if fingers is not None:
            self.R[c] = align(f0, p0, fingers, palm)
        axis = norm(np.cross(f0, p0))  # positive angle closes the hand
        for k, f in enumerate(FINGERS):
            acc = self.R[c] @ rot(p0, (1.5 - k) * spread * (1 if s == "l" else -1))
            for j in range(3):
                acc = acc @ rot(axis, grip[j])
                self.put(f"{f}_0{j + 1}_{s}", acc)
        # the thumb first swings in front of the palm, then bends
        acc = self.R[c] @ rot(f0, np.sign(np.cross(f0, k0) @ p0) * thumb * 1.3)
        for j in range(3):
            acc = acc @ rot(axis, thumb * (0.5 if j == 0 else 0.9))
            self.put(f"thumb_0{j + 1}_{s}", acc)

    def leg(self, s, ankle, pole=(0, 0, 1), toe=8.0, pitch=0.0):
        k = 1 if s == "l" else -1
        self.put(f"thigh_{s}", self.R[0])
        self.limb((f"thigh_{s}", f"calf_{s}", f"foot_{s}"), ankle, np.asarray(pole, float) + [k * 0.12, 0, 0], np.array([1.0, 0, 0]))
        self.R[B[f"foot_{s}"]] = euler(pitch, k * toe)
        self.put(f"ball_{s}", self.R[B[f"foot_{s}"]])

    def finish(self):
        """twist bones"""
        rest = self.p.rest
        for s in "lr":
            for t, of, parent, child, k in (("upperarm_twist", "upperarm", "clavicle", "lowerarm", 0.25), ("thigh_twist", "thigh", "pelvis", "calf", 0.25)):
                pa = B[parent] if parent == "pelvis" else B[f"{parent}_{s}"]
                i, j = B[f"{t}_{s}"], B[f"{of}_{s}"]
                axis = rest[B[f"{child}_{s}"]] - rest[j]
                self.R[i] = self.R[pa] @ twist_part(self.R[pa].T @ self.R[j], axis, k)
                self.P[i] = self.P[j]
            i, j, h = B[f"lowerarm_twist_{s}"], B[f"lowerarm_{s}"], B[f"hand_{s}"]
            axis = norm(rest[h] - rest[j])
            rel = rotvec(self.R[j].T @ self.R[h])
            self.R[i] = self.R[j] @ from_rotvec(axis * float(rel @ axis) * 0.55)
            self.P[i] = self.P[j]
        return self


# ------------------------------------------------------------------ poses

UP = np.array([0, 1.0, 0])


def seated(p, bow=-6.0, spread=0.11, feet=0.40, **k):
    hip = SEAT + 0.105 * p.spec["height"] / 1.75
    r = Rigged(p, (0, hip, -0.10), bow=bow, tilt=-14, **k)
    ankle = p.rest[B["foot_l"]][1]
    # children: the feet do not reach the floor
    y = max(ankle, hip - np.linalg.norm(p.rest[B["calf_l"]] - p.rest[B["foot_l"]]) - 0.03)
    for s, k2 in (("l", 1), ("r", -1)):
        r.leg(s, (k2 * (spread + 0.02), y, feet - 0.10), pole=(k2 * 0.25, 0.6, 1))
    return r


def standing(p, bow=0.0, stance=0.12, bend=0.02, lift=0.0, **k):
    hip = p.rest[B["pelvis"]][1] - bend + lift
    r = Rigged(p, (0, hip, 0.12), bow=bow, tilt=bow * 0.3, **k)
    a = p.rest[B["foot_l"]]
    for s, k2 in (("l", 1), ("r", -1)):
        r.leg(s, (k2 * stance, a[1] + lift, 0.12 + a[2] - p.rest[B["pelvis"]][2] + 0.03 * k2))
    return r


def hands_clap(r, centre, gap, lift=0.72):
    f = norm([0, lift, 0.7])
    for s, k in (("l", 1), ("r", -1)):
        tilt = np.array([k * 0.25 * (gap > 0.06), 0, 0])
        r.arm(s, (centre[0] + k * (gap + 0.028), centre[1] - 0.05, centre[2] - 0.07), pole=(k * 0.75, -1, -0.25), fingers=f + tilt, palm=(-k, 0.05 * k, 0.0),
              grip=(6, 8, 5), spread=3)


def chest_point(r, up, ahead, side=0.0):
    """point in front of the chest, relative to the shoulders, that follows the bust"""
    mid = (r.P[B["clavicle_l"]] + r.P[B["clavicle_r"]]) / 2
    return mid + r.chest @ (np.array([side, up, ahead]) * r.scale)


def sit(p, variant=0):
    """seated, quiet: 0 hands on the thighs, 1 arms crossed, 2 hands joined, 3 chin in the hand, 4 looks at a phone, 5 talks to the neighbour, 6 cup in the hand"""
    v = variant % 7
    bow = (-7, -5, 14, 27, 8, -5, -3)[v]
    look = ((0, 2), (4, 0), (-3, 4), (5, 3), (0, 30), (38, 2), (-6, 1))[v]
    r = seated(p, bow=bow, look=look, expression="smile" if v == 5 else "calm", turn=8 if v == 5 else 0, spread=0.11 if v != 2 else 0.16)
    knee = (r.P[B["calf_l"]] + r.P[B["calf_r"]]) / 2
    if v in (0, 5):
        for s, k in (("l", 1), ("r", -1)):
            r.arm(s, (k * 0.135, knee[1] + 0.095, knee[2] - 0.13), pole=(k, -0.2, -0.6), fingers=(-k * 0.25, -0.12, 1), palm=(0, -1, 0), grip=(14, 16, 10), spread=3)
    elif v == 1:
        c = chest_point(r, -0.27, 0.20)
        r.arm("l", c + [-0.13, 0.01, 0.03], pole=(1, -0.6, 0.2), fingers=(-1, 0.25, -0.1), palm=(0, 0, -1), grip=(20, 25, 15))
        r.arm("r", c + [0.11, -0.03, 0.075], pole=(-1, -0.6, 0.2), fingers=(1, 0.1, -0.25), palm=(0, -0.2, -1), grip=(20, 25, 15))
    elif v == 2:
        for s, k in (("l", 1), ("r", -1)):
            r.arm(s, (k * 0.045, knee[1] + 0.10, knee[2] - 0.03), pole=(k, 0.1, -0.3), fingers=(-k * 0.45, -0.45, 1), palm=(-k, -0.2, -0.2), grip=(45, 40, 20), thumb=20)
    elif v == 3:
        chin = r.P[B["head"]] + r.R[B["head"]] @ np.array([0, -0.055, 0.095])
        r.arm("r", chin + [-0.035, -0.085, -0.01], pole=(-0.5, -1, 0.2), fingers=(0.3, 1, 0.1), palm=(0.3, 0.3, -1), grip=(35, 45, 30))
        r.arm("l", (0.03, knee[1] + 0.09, knee[2] - 0.05), pole=(1, 0, -0.3), fingers=(-1, -0.1, 0.4), palm=(0, -1, 0), grip=(16, 18, 12))
    elif v == 4:
        c = chest_point(r, -0.26, 0.30)
        phone(r, c + [0, 0.045, 0.035], euler(bow=38))
        for s, k in (("l", 1), ("r", -1)):
            r.arm(s, c + [k * 0.055, -0.05, -0.03], pole=(k * 0.6, -1, -0.2), fingers=(-k * 0.35, 0.75, 0.6), palm=(-k * 0.6, 0.2, -0.5), grip=(35, 35, 20), thumb=20)
    else:
        r.arm("l", (0.135, knee[1] + 0.095, knee[2] - 0.13), pole=(1, -0.2, -0.6), fingers=(-0.25, -0.12, 1), palm=(0, -1, 0), grip=(14, 16, 10))
        c = chest_point(r, -0.34, 0.27, -0.10)
        r.arm("r", c, pole=(-0.5, -1, -0.3), fingers=(0.5, 0.1, 0.9), palm=(1, 0.0, -0.2), grip=(38, 40, 25), thumb=15)
        cup(r, r.P[B["middle_01_r"]] + np.array([0.035, 0.0, 0.01]))
    return r.finish()


def sit_clap(p, closed, variant=0):
    r = seated(p, bow=-1 + 5 * (variant % 2), look=(0, 3), expression="smile")
    hands_clap(r, chest_point(r, -0.17 + 0.05 * (variant % 3), 0.31), 0.0 if closed else 0.10 + 0.02 * (variant % 3))
    if variant == 3:
        clapper(r)
    return r.finish()


def sit_sad(p, variant=0):
    """0 hands on the head, 1 face in the hands, 2 arms open, 3 one hand on the forehead"""
    v = variant % 4
    r = seated(p, bow=(-4, 24, 2, 10)[v], look=((0, 6), (0, 26), (6, 2), (0, 18))[v], expression="sad", shrug=(10, 4, 6, 4)[v])
    head, hr = r.P[B["head"]], r.R[B["head"]]
    if v == 0:
        for s, k in (("l", 1), ("r", -1)):
            r.arm(s, head + hr @ np.array([k * 0.105, 0.115, 0.005]), pole=(k, 0.12, 0.25), fingers=(-k * 0.55, 0.62, 0.1), palm=(-k * 0.7, -0.6, 0), grip=(18, 22, 12), spread=4)
    elif v == 1:
        for s, k in (("l", 1), ("r", -1)):
            r.arm(s, head + hr @ np.array([k * 0.05, -0.055, 0.135]), pole=(k * 0.5, -1, 0.3), fingers=(-k * 0.1, 1, -0.12), palm=(-k * 0.2, 0, -1), grip=(10, 14, 10), spread=3)
    elif v == 2:
        for s, k in (("l", 1), ("r", -1)):
            c = chest_point(r, -0.20, 0.30, k * 0.30)
            r.arm(s, c, pole=(k * 0.4, -1, -0.4), fingers=(k * 0.55, 0.25, 0.8), palm=(-k * 0.1, 1, -0.1), grip=(12, 16, 10), spread=5)
    else:
        r.arm("r", head + hr @ np.array([-0.075, 0.055, 0.125]), pole=(-1, -0.6, 0.3), fingers=(0.75, 0.5, -0.1), palm=(0.1, -0.1, -1), grip=(12, 16, 10), spread=3)
        knee = r.P[B["calf_l"]]
        r.arm("l", (knee[0], knee[1] + 0.095, knee[2] - 0.12), pole=(1, -0.2, -0.6), fingers=(-0.25, -0.12, 1), palm=(0, -1, 0), grip=(14, 16, 10))
    return r.finish()


def up_idle(p, variant=0):
    """standing, quiet: 0 arms down, 1 hands in the pockets, 2 arms crossed, 3 films with a phone"""
    v = variant % 4
    r = standing(p, bow=(-1, -2, -3, 0)[v], look=((3, 3), (-5, 2), (0, 2), (0, 4))[v], roll=(1.5, -1.5, 0, 0)[v], expression="calm" if v != 3 else "smile")
    hip = r.P[0]
    if v == 0:
        for s, k in (("l", 1), ("r", -1)):
            r.arm(s, hip + [k * 0.275 * r.scale, -0.13, 0.03], pole=(k * 0.5, 0, -1), fingers=(-k * 0.05, -1, 0.12), palm=(-k, 0, -0.3), grip=(20, 24, 16))
    elif v == 1:
        for s, k in (("l", 1), ("r", -1)):
            r.arm(s, hip + [k * 0.215 * r.scale, 0.045, 0.075], pole=(k, 0.1, -0.8), fingers=(-k * 0.35, -1, 0.25), palm=(-k * 0.9, 0, -0.5), grip=(16, 20, 12))
    elif v == 2:
        c = chest_point(r, -0.27, 0.20)
        r.arm("l", c + [-0.13, 0.01, 0.03], pole=(1, -0.6, 0.2), fingers=(-1, 0.25, -0.1), palm=(0, 0, -1), grip=(20, 25, 15))
        r.arm("r", c + [0.11, -0.03, 0.075], pole=(-1, -0.6, 0.2), fingers=(1, 0.1, -0.25), palm=(0, -0.2, -1), grip=(20, 25, 15))
    else:
        c = r.P[B["head"]] + np.array([0, 0.06, 0.34]) * r.scale
        phone(r, c, euler(bow=2), landscape=True)
        for s, k in (("l", 1), ("r", -1)):
            r.arm(s, c + [k * 0.105, -0.075, -0.03], pole=(k * 0.6, -1, 0), fingers=(-k * 0.55, 0.85, 0.2), palm=(-k * 0.5, 0.1, -0.7), grip=(30, 35, 20), thumb=10)
    return r.finish()


def up_clap(p, closed, variant=0):
    v = variant % 3
    r = standing(p, bow=(2, 5, -3)[v], look=(0, (3, 4, -4)[v]), expression=("smile", "shout", "smile")[v], shrug=(0, 2, 14)[v])
    c = chest_point(r, (-0.12, -0.02, 0.0)[v], (0.32, 0.33, 0.3)[v]) if v < 2 else r.P[B["head"]] + np.array([0, 0.27, 0.12]) * r.scale
    hands_clap(r, c, 0.0 if closed else (0.11, 0.13, 0.12)[v], lift=0.72 if v < 2 else 2.0)
    return r.finish()


def cheer(p, variant=0):
    """standing for a goal: 0 both arms high, 1 open V, 2 fist up, 3 scarf above the head, 4 two fists, 5 arms bent, hands open"""
    v = variant % 6
    r = standing(p, bow=(-6, -8, -3, -5, 4, -4)[v], look=((0, -8), (0, -12), (8, -4), (0, -5), (0, 2), (-6, -4))[v], turn=(0, 0, 10, 0, 0, -6)[v], roll=(0, 3, 4, 0, 0, -3)[v],
                 expression="shout", shrug=(24, 20, 6, 16, 4, 10)[v], stance=0.15)
    sh = {s: r.P[B[f"upperarm_{s}"]].copy() for s in "lr"}
    fist = dict(grip=(70, 80, 50), thumb=38)
    q = r.scale
    if v == 0:
        for s, k in (("l", 1), ("r", -1)):
            r.arm(s, sh[s] + np.array([k * 0.05, 0.51, 0.05 + 0.03 * k]) * q, pole=(k, 0, -0.2), fingers=(k * 0.05, 1, 0.05), palm=(-k * 0.7, 0, 0.7), **fist)
    elif v == 1:
        for s, k in (("l", 1), ("r", -1)):
            r.arm(s, sh[s] + np.array([k * 0.27, 0.44, 0.03]) * q, pole=(k * 0.4, -0.6, -0.8), fingers=(k * 0.35, 1, 0.05), palm=(-k * 0.2, -0.05, 1), grip=(6, 8, 6), spread=8)
    elif v == 2:
        r.arm("r", sh["r"] + np.array([-0.07, 0.50, 0.08]) * q, pole=(-1, 0, 0), fingers=(0, 1, 0.1), palm=(0.4, 0, 0.9), **fist)
        r.arm("l", sh["l"] + np.array([0.06, -0.16, 0.29]) * q, pole=(0.6, -1, -0.5), fingers=(-0.2, 0.75, 0.6), palm=(-0.8, 0.1, -0.5), **fist)
    elif v == 3:
        for s, k in (("l", 1), ("r", -1)):
            r.arm(s, sh[s] + np.array([k * 0.19, 0.46, 0.07]) * q, pole=(k * 0.7, 0, -0.8), fingers=(k * 0.1, 1, 0.1), palm=(0, 0, 1), **fist)
        raised_scarf(r)
    elif v == 4:
        for s, k in (("l", 1), ("r", -1)):
            r.arm(s, sh[s] + np.array([k * 0.05, 0.10, 0.27]) * q, pole=(k * 0.75, -1, -0.1), fingers=(-k * 0.1, 1, -0.15), palm=(-k * 0.6, 0, -0.8), **fist)
    else:
        for s, k in (("l", 1), ("r", -1)):
            r.arm(s, sh[s] + np.array([k * 0.22, 0.24, 0.16]) * q, pole=(k * 0.5, -1, -0.4), fingers=(k * 0.2, 1, 0.1), palm=(-k * 0.2, 0, 1), grip=(8, 10, 8), spread=7)
    return r.finish()


# ------------------------------------------------------------------ objects in the hands

def box(name, centre, size, R, look):
    x, y, z = np.asarray(size) / 2
    v = np.array([[sx * x, sy * y, sz * z] for sx in (-1, 1) for sy in (-1, 1) for sz in (-1, 1)])
    f = [(0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3)]
    uv = np.array([[0, 0], [1, 0], [1, 1], [0, 1]])
    return Part(name, v @ R.T + centre, f, uv, [(0, 1, 2, 3)] * 6, None, look)


def phone(r, centre, R, landscape=False):
    r.props.append(box("phone", centre, (0.155, 0.078, 0.009) if landscape else (0.078, 0.155, 0.009), R, {"kind": "phone"}))


def cup(r, centre):
    n, v, f = 12, [], []
    for y, rad in ((-0.055, 0.028), (0.055, 0.038)):
        for i in range(n):
            a = 2 * np.pi * i / n
            v.append([rad * np.cos(a), y, rad * np.sin(a)])
    for i in range(n):
        f.append((i, n + i, n + (i + 1) % n, (i + 1) % n))
    v = np.array(v) + centre
    r.props.append(Part("cup", v, f, np.array([[0, 0]]), [(0, 0, 0, 0)] * n, None, {"kind": "cup"}))


def clapper(r):
    """folded cardboard given at the entrance: held in the right hand"""
    h = B["hand_r"]
    c = r.P[h] + r.R[h] @ (r.p.rest[B["middle_01_r"]] - r.p.rest[h]) * 1.7
    f = norm(r.R[h] @ (r.p.rest[B["middle_01_r"]] - r.p.rest[h]))
    R = np.stack([np.array([0, 0, 1.0]), f, np.cross([0, 0, 1.0], f)], 1)
    R[:, 0] = norm(np.cross(R[:, 1], R[:, 2]))
    r.props.append(box("clapper", c + f * 0.08, (0.20, 0.30, 0.012), R, {"kind": "clapper", "mask": "G"}))


def raised_scarf(r):
    a, b = (r.P[B[f"middle_01_{s}"]] for s in "rl")
    n, h, v, f, uv = 14, 0.17, [], [], []
    for i in range(n + 1):
        t = -0.12 + 1.24 * i / n
        c = a + (b - a) * t + np.array([0, -0.05 * np.sin(np.pi * np.clip(t, 0, 1)) - 0.5 * max(0, -t, t - 1), 0.03])
        for j, y in enumerate((0.0, -h / 2, -h)):
            v.append(c + [0, y + 0.05, 0.012 * np.sin(6 * t) * j])
            uv.append([t * 5, j / 2])
    for i in range(n):
        for j in range(2):
            f.append((3 * i + j, 3 * i + 1 + j, 3 * i + 4 + j, 3 * i + 3 + j))
    r.props.append(Part("raised", np.array(v), f, np.array(uv), f, None, {"kind": "scarf", "mask": "G"}))


POSES = {"sit": sit, "sit_clap": sit_clap, "sit_sad": sit_sad, "up_idle": up_idle, "up_clap": up_clap, "cheer": cheer}
