"""MakeHuman asset loader (base mesh, morph targets, fitted clothes, rig, weights).

Sources (not stored in this repository):
  MH_REPO : clone of https://github.com/makehumancommunity/makehuman (base mesh, targets: CC0)
  MH_DATA : data folder of MakeHuman 1.1.1 (skins, hair, clothes, eyes; core assets re-released as CC0 in Sept. 2020)
Units: MakeHuman uses decimetres, Y up, character facing +Z. This module returns METRES.
"""
import json
import os
import numpy as np

MH_REPO = os.environ.get("MH_REPO", "/home/user/makehumancommunity/makehuman/makehuman/data")
MH_DATA = os.environ.get("MH_DATA", "/tmp/claude-0/s/692326871268/scratchpad/mh/deb/usr/share/makehuman/data")
DM = 0.1  # decimetre -> metre


class Mesh:
    """verts (n,3), uvs (m,2), faces: list of vertex index tuples, fuvs: same with uv indices, groups: name -> face ids"""

    def __init__(self, verts, uvs, faces, fuvs, groups):
        self.verts, self.uvs, self.faces, self.fuvs, self.groups = verts, uvs, faces, fuvs, groups


def load_obj(path):
    v, vt, f, ft, groups, cur = [], [], [], [], {}, None
    with open(path, encoding="utf8") as fh:
        for line in fh:
            p = line.split()
            if not p:
                continue
            if p[0] == "v":
                v.append([float(x) for x in p[1:4]])
            elif p[0] == "vt":
                vt.append([float(x) for x in p[1:3]])
            elif p[0] == "g":
                cur = p[1]
                groups.setdefault(cur, [])
            elif p[0] == "f":
                idx = [q.split("/") for q in p[1:]]
                f.append(tuple(int(q[0]) - 1 for q in idx))
                ft.append(tuple(int(q[1]) - 1 for q in idx) if len(idx[0]) > 1 and idx[0][1] else None)
                groups.setdefault(cur, []).append(len(f) - 1)
    return Mesh(np.array(v), np.array(vt), f, ft, groups)


_base = None


def base():
    global _base
    if _base is None:
        _base = load_obj(os.path.join(MH_REPO, "3dobjs/base.obj"))
    return _base


_targets = {}


def target(name):
    """name relative to data/targets without extension -> (indices, deltas) in decimetres"""
    if name not in _targets:
        idx, d = [], []
        with open(os.path.join(MH_REPO, "targets", name + ".target"), encoding="utf8") as fh:
            for line in fh:
                if line.startswith("#") or not line.strip():
                    continue
                p = line.split()
                idx.append(int(p[0]))
                d.append([float(x) for x in p[1:4]])
        _targets[name] = (np.array(idx, dtype=int), np.array(d).reshape(-1, 3))
    return _targets[name]


def _split(v, lo, mid, hi):
    """0..1 slider -> weights of the lo / mid / hi targets"""
    return [(hi, 2 * v - 1), (mid, 2 - 2 * v)] if v >= 0.5 else [(mid, 2 * v), (lo, 1 - 2 * v)]


def macro(muscle=0.75, weight=0.5, height=0.5, proportions=0.7, race=(0.34, 0.33, 0.33), gender="male", age="young"):
    """list of (target, weight) reproducing MakeHuman's macro sliders. race = (african, asian, caucasian)"""
    out = []
    for r, w in zip(("african", "asian", "caucasian"), race):
        if w > 0:
            out.append((f"macrodetails/{r}-{gender}-{age}", w))
    for m, wm in _split(muscle, "minmuscle", "averagemuscle", "maxmuscle"):
        for g, wg in _split(weight, "minweight", "averageweight", "maxweight"):
            if wm * wg <= 0:
                continue
            out.append((f"macrodetails/universal-{gender}-{age}-{m}-{g}", wm * wg))
            h = height * 2 - 1
            if h:
                out.append((f"macrodetails/height/{gender}-{age}-{m}-{g}-{'maxheight' if h > 0 else 'minheight'}", wm * wg * abs(h)))
            p = proportions * 2 - 1
            if p:
                out.append((f"macrodetails/proportions/{gender}-{age}-{m}-{g}-{'idealproportions' if p > 0 else 'uncommonproportions'}", wm * wg * abs(p)))
    return out


def shape(mods):
    """full base mesh vertices (helpers included) in decimetres after applying [(target, weight)]"""
    v = base().verts.copy()
    for name, w in mods:
        i, d = target(name)
        v[i] += d * w
    return v


def load_npz_mesh(path):
    """compiled MakeHuman mesh (.npz) -> Mesh"""
    z = np.load(path, allow_pickle=False)
    faces = z["fvert"]
    fuv = z["fuvs"] if "fuvs" in z else None
    nf = z["nfaces"] if "nfaces" in z else None
    fs, ft = [], []
    for k in range(len(faces)):
        q = tuple(int(x) for x in faces[k])
        t = tuple(int(x) for x in fuv[k]) if fuv is not None else None
        if len(q) == 4 and q[3] == q[0]:
            q, t = q[:3], (t[:3] if t else None)
        fs.append(q)
        ft.append(t)
    return Mesh(z["coord"].astype(float), z["texco"].astype(float) if "texco" in z else np.zeros((0, 2)), fs, ft, {})


class Proxy:
    """clothes / hair / eyes fitted on the base mesh (.mhclo)"""

    def __init__(self, folder, name=None, ext=".mhclo"):
        folder = os.path.join(MH_DATA, folder)
        name = name or os.path.basename(folder)
        self.folder = folder
        self.mesh = load_npz_mesh(os.path.join(folder, name + ".npz"))
        self.ref, self.w, self.off, self.scale, self.delete = [], [], [], {}, []
        mode = None
        for line in open(os.path.join(folder, name + ext), encoding="utf8"):
            p = line.split()
            if not p or p[0].startswith("#"):
                continue
            if p[0] in ("x_scale", "y_scale", "z_scale"):
                self.scale["xyz".index(p[0][0])] = (int(p[1]), int(p[2]), float(p[3]))
            elif p[0] == "verts":
                mode = "verts"
            elif p[0] == "delete_verts":
                mode = "delete"
            elif mode == "verts" and (p[0].lstrip("-").isdigit()):
                if len(p) == 1:
                    self.ref.append((int(p[0]),) * 3); self.w.append((1, 0, 0)); self.off.append((0, 0, 0))
                else:
                    self.ref.append(tuple(int(x) for x in p[:3])); self.w.append(tuple(float(x) for x in p[3:6]))
                    self.off.append(tuple(float(x) for x in p[6:9]) if len(p) >= 9 else (0, 0, 0))
            elif mode == "delete" and p[0].isdigit():
                self.delete += p
        self.ref, self.w, self.off = np.array(self.ref), np.array(self.w), np.array(self.off)

    def fit(self, body):
        """vertices of the proxy on the given body (full base mesh vertices, decimetres)"""
        s = np.ones(3)
        for ax, (a, b, den) in self.scale.items():
            s[ax] = abs(body[a, ax] - body[b, ax]) / den
        return (body[self.ref] * self.w[:, :, None]).sum(1) + self.off * s

    def deleted(self):
        """set of base vertices hidden by this garment"""
        out, k = set(), 0
        t = self.delete
        while k < len(t):
            if k + 2 < len(t) and t[k + 1] == "-":
                out.update(range(int(t[k]), int(t[k + 2]) + 1)); k += 3
            else:
                out.add(int(t[k])); k += 1
        return out


def rig(name="game_engine"):
    return json.load(open(os.path.join(MH_DATA, "rigs", name + ".mhskel"), encoding="utf8"))


def default_weights():
    """bone -> [(vertex, weight)] of the MakeHuman default rig"""
    return json.load(open(os.path.join(MH_DATA, "rigs", "default_weights.mhw"), encoding="utf8"))["weights"]
