"""Writes public/assets/characters/characters.bin (meshes) and the WebP textures.

    pack.py lods      -> work/lod_<part>.pkl     levels of detail (slow, cached)
    pack.py mesh      -> characters.bin
    pack.py textures  -> *.webp

characters.bin = uint32 length of the JSON header, header, padding to 4 bytes, sections. Every section of the header is [offset, count]
of a typed array whose type is fixed by its name (see src/render/characters/assets.ts).

Morph deltas are stored without the part that follows the joints: delta = skinning of the joint displacements + residual (int8). The
residuals are small, so 8 bits are enough and a body, its clothes and its skeleton move together.
"""
import json
import os
import pickle
import sys

import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter

import geom
import lod
import morphs
import weights
from part import BACK, BOTTOM, FRONT, SHOE, SLEEVE, SOCK, Part, top4

OUT = os.environ.get("CHAR_OUT", os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "../../public/assets/characters")))
Q = 16000.0           # positions: 1/16 mm
KIT = 16384.0         # cloth coordinates: +- 2 m
HEAD, NECK, ARM, HAND, LEG, MOUTH = range(6)

# triangles of each region of the skin and of each garment, for the levels 0, 1, 2
SKIN_LODS = {HEAD: (10200, 2700, 640), NECK: (1300, 330, 90), ARM: (2300, 520, 170), HAND: (5000, 960, 240), LEG: (1700, 360, 140), MOUTH: (420, 0, 0)}
PART_LODS = {"shirt": (5200, 2100, 780), "longshirt": (6400, 2600, 900), "shorts": (2300, 820, 300), "trousers": (4200, 1500, 480), "socks": (1150, 380, 150),
             "shoes": (2500, 860, 300)}


def load(name):
    with open(geom.work(name + ".pkl"), "rb") as fh:
        return pickle.load(fh)


def skin_lods(p):
    G, reg = p.faces, p.extra["face_region"]
    P = p.P
    out = [[], [], []]
    W = p.W
    T, src = geom.triangles(G)
    treg = reg[src]
    # vertices on the border between two regions stay for ever: no crack between them
    owner = {}
    lock = set()
    for t, r in zip(T, treg):
        for i in t:
            c = int(p.weld[i])
            if owner.setdefault(c, r) != r:
                lock.add(c)
    J, _ = morphs.joints(P)
    face_c = np.array([0, 1.755, .15])
    for r, targets in SKIN_LODS.items():
        t = T[treg == r]
        imp = np.ones(len(P))
        if r == HEAD:
            # eyes, nose, mouth and ears keep their triangles longer than the skull
            d = np.linalg.norm((P - face_c) * [1, .8, 1], axis=1)
            imp = 1 + 7 * np.exp(-(d / .045) ** 2)
            ear = np.exp(-(np.linalg.norm((P - [0, 1.765, .05]) * [0, 1, 1], axis=1) / .03) ** 2) * (np.abs(P[:, 0]) > .07)
            imp = imp + 2 * ear
            for sx in (-1, 1):
                imp += 14 * np.exp(-(np.linalg.norm(P - [sx * .0325, 1.785, .15], axis=1) / .018) ** 2)
        res = lod.decimate(P, t, p.weld, [x for x in targets], importance=imp, weights=W, uv=p.uv, seam=1.5, skin=.35, lock=[i for i in lock])
        for k in range(3):
            if targets[k] > 0:
                out[k].append((r, res[k]))
        print("  skin region", r, "triangles", len(t), "->", [len(x) for x in res])
    lods = [np.vstack([t for _, t in o]) for o in out]
    p.extra["tri_region"] = [np.concatenate([np.full(len(t), r) for r, t in o]) for o in out]
    return lods


def cloth_lods(p):
    P = p.P
    imp = np.ones(len(P))
    e = p.extra
    # hems keep their round shape
    imp += 3 * np.exp(-(e["d_open"] / .01) ** 2)
    res = lod.decimate(P, p.T, p.weld, PART_LODS[p.name], importance=imp, weights=p.W, uv=p.uv, seam=6, border=60, skin=.5)
    print(" ", p.name, len(p.T), "->", [len(x) for x in res])
    return res


def lods(names):
    done = {}
    if "skin" in names:
        p = load("skin")
        done["skin"] = skin_lods(p), p.extra["tri_region"]
    for kind in ("S", "L"):
        if not os.path.exists(geom.work(f"outfit_{kind}.pkl")):
            continue
        parts, _ = load(f"outfit_{kind}")
        for p in parts:
            if p.name in names and not (kind == "L" and p.name == "shoes"):
                done[p.name] = cloth_lods(p), None
    for k, v in done.items():
        with open(geom.work(f"lod_{k}.pkl"), "wb") as fh:
            pickle.dump(v, fh)


# ------------------------------------------------------------------ attributes

def u8(x):
    return np.clip(np.round(x), 0, 255).astype(np.uint8)


def finger_code(p):
    """1 + finger * 3 + phalanx for the skin of the fingers (used by the finger tape), 0 elsewhere; + 100 for the left hand"""
    NM = weights.NAMES
    code = np.zeros(len(p.V), int)
    best = p.W.argmax(1)
    for s, add in (("r", 0), ("l", 100)):
        for f, n in enumerate(("thumb", "index", "middle", "ring", "pinky")):
            for k in range(3):
                code[best == NM.index(f"{n}_0{k + 1}_{s}")] = add + 1 + f * 3 + k
    return code


def skin_attributes(p):
    """aux = occlusion, finger code, thickness (light goes through ears, nose, fingers), region; kit = bind position and distance along the arm"""
    P = p.P
    N = geom.vertex_normals(P, p.faces, p.weld)
    parts, _ = load("outfit_S")
    V, T, n = [P], [geom.triangles(p.faces)[0]], len(P)
    for q in parts:
        V.append(q.P)
        T.append(q.T + n)
        n += len(q.V)
    push = p.extra["push_s"]
    at = P + N * .002
    ao = geom.occlusion(at, N, np.vstack(V), np.vstack(T), 56, .28)
    ao = np.clip(ao * (1 - .5 * np.clip(push / 7, 0, 1)), 0, 1)
    # thickness: distance through the body along the opposite of the normal
    import bpy  # noqa: F401
    from mathutils import Vector
    from mathutils.bvhtree import BVHTree
    tree = BVHTree.FromPolygons([Vector(v) for v in P], geom.triangles(p.faces)[0].tolist())
    thin = np.zeros(len(P))
    for i in range(len(P)):
        hit = tree.ray_cast(Vector(P[i] - N[i] * .0006), Vector(-N[i]), .05)
        if hit[0] is not None:
            thin[i] = np.exp(-(hit[3] / .009) ** 2)
    e = list(geom.edges_of(p.faces))
    e = np.array(e)
    for _ in range(3):
        s, c = thin.copy(), np.ones(len(P))
        np.add.at(s, e[:, 0], thin[e[:, 1]]); np.add.at(s, e[:, 1], thin[e[:, 0]])
        np.add.at(c, e[:, 0], 1); np.add.at(c, e[:, 1], 1)
        thin = s / c
    region = p.extra["region"]
    aux = np.column_stack([u8(ao * 255), finger_code(p), u8(thin * 255), 128 + region * 20]).astype(np.uint8)
    kit = np.column_stack([P, np.maximum(p.extra["arm"], 0)])
    return aux, kit


def cloth_attributes(p, info):
    """aux = panel, distance to the open border, distance to the seam (0.4 mm steps), kind of border + 8 * inside;
    kit = position on the flat panel (metres from its centre line, height), bind height, bind x"""
    e = p.extra
    P = p.P
    panel = p.mat.copy()
    left = P[:, 0] > 0
    # panel ids: 0 front, 1 back, 2 left sleeve, 3 right sleeve, 4 left leg, 5 right leg, 6 socks, 7 shoes
    code = np.select([panel == FRONT, panel == BACK, panel == SLEEVE, panel == BOTTOM, panel == SOCK, panel == SHOE],
                     [0, 1, np.where(left, 2, 3), np.where(left, 4, 5), 6, 7], 0)
    s = info["scale"]
    a = info["anchors"]
    flat = np.column_stack([p.uv[:, 0] / s, -p.uv[:, 1] / s])
    kit = np.zeros((len(P), 4))
    kit[:, 2], kit[:, 3] = P[:, 1], P[:, 0]
    d_open = e["d_open"]
    for c in range(6):
        m = code == c
        if not m.any():
            continue
        f = flat[m]
        if c < 2:
            o = np.array(a["centre" if c == 0 else "centreBack"])
            kit[m, 0] = f[:, 0] - o[0] / s
            kit[m, 1] = f[:, 1] + o[1] / s + 1.2
        elif c < 4:
            # middle line of the sleeve = top of the shoulder
            N = geom.vertex_normals(P, p.faces, p.weld)[m]
            top = np.exp(N[:, 1] * 9)
            u0 = (f[:, 0] * top).sum() / top.sum()
            kit[m, 0] = f[:, 0] - u0
            kit[m, 1] = f[:, 1] - f[:, 1].min()
        else:
            side = np.exp((np.abs(P[m, 0]) - np.abs(P[m, 0]).max()) * 130)
            u0 = (f[:, 0] * side).sum() / side.sum()
            kit[m, 0] = f[:, 0] - u0
            kit[m, 1] = f[:, 1] - f[:, 1].min()
    if p.name == "socks":
        # panel uv = (angle, height) in metres on the leg
        kit[:, 0] = flat[:, 0] - flat[:, 0].min()
        kit[:, 1] = d_open
    if p.name == "shoes":
        kit[:, 0], kit[:, 1] = e["s"], e["f"]
    aux = np.column_stack([code * 30, u8(d_open / .0004), u8(e["d_seam"] / .0004), e["kind"] + 8 * e["inside"]]).astype(np.uint8)
    return aux, kit


# ------------------------------------------------------------------ file

class Writer:
    def __init__(self):
        self.data = bytearray()

    def add(self, a, dtype):
        a = np.ascontiguousarray(a, dtype=dtype)
        while len(self.data) % 4:
            self.data.append(0)
        o = len(self.data)
        self.data += a.tobytes()
        return [o, int(a.size)]


def order_by_level(T_levels, n):
    """vertices of the coarse levels first: a device that only draws the levels 1 and 2 loads the beginning of the lists"""
    rank = np.full(n, 3)
    for k in (0, 1, 2):
        rank[np.unique(T_levels[k])] = 2 - k
    order = np.argsort(rank, kind="stable")
    counts = [int((rank <= 2).sum()), int((rank <= 1).sum()), int((rank <= 0).sum())]
    return order[:counts[0]], counts


def joint_skin(W, J0, J1):
    """displacement of the vertices when the joints move from J0 to J1 (52 heads); twist bones follow their limb"""
    NM = weights.SKIN
    d = J1 - J0
    full = np.vstack([d, [d[NM.index(n.replace("_twist", ""))] for n in weights.TWIST]])
    return W @ full


def write_part(w, p, T_levels, aux, kit, names, J0, Jm, extra=None):
    n = len(p.V)
    order, counts = order_by_level(T_levels, n)
    mp = -np.ones(n, int)
    mp[order] = np.arange(len(order))
    h = {"n": counts}
    h["pos"] = w.add(np.round(p.V[order] * Q), np.int16)
    h["uv"] = w.add(np.round(np.clip(p.uv[order], 0, 1) * 65535), np.uint16)
    si, sw = top4(p.W[order])
    h["joints"], h["weights"] = w.add(si, np.uint8), w.add(sw, np.uint8)
    h["aux"] = w.add(aux[order], np.uint8)
    if kit is not None:
        h["kit"] = w.add(np.round(np.clip(kit[order] * KIT, -32767, 32767)), np.int16)
    # canonical vertex of the welded groups: the first one in the new order
    first = {}
    weld = np.array([first.setdefault(int(p.weld[o]), k) for k, o in enumerate(order)])
    h["weld"] = w.add(weld, np.uint16)
    h["tris"] = [w.add(mp[t], np.uint16) for t in T_levels]
    W4 = np.zeros((len(order), len(weights.SKIN)))
    for k in range(4):
        np.add.at(W4, (np.arange(len(order)), si[:, k]), sw[:, k] / 255)
    out = []
    err = 0
    for k, name in enumerate(names):
        d = p.D.get(name)
        d = np.zeros((len(order), 3)) if d is None else d[order]
        r = d - joint_skin(W4, J0, Jm[k])
        m = np.abs(r).max(1)
        hit = np.nonzero(m > (.00012 if k >= names.index("headWidth+") else .0002))[0]
        if len(hit) == 0:
            continue
        s = np.abs(r[hit]).max() / 127
        q = np.round(r[hit] / s)
        err = max(err, s / 2)
        if len(hit) > .6 * len(order):
            q = np.round(r / s)
            out.append([k, round(float(s), 9), w.add(np.clip(q, -127, 127), np.int8), None])
        else:
            out.append([k, round(float(s), 9), w.add(q, np.int8), w.add(hit, np.uint16)])
    h["morphs"] = out
    for k, (a, t) in (extra or {}).items():
        h[k] = w.add(a[order], t)
    print(f"  {p.name:10s} vertices {counts} triangles {[len(t) for t in T_levels]} morphs {len(out)} worst step {err * 1000:.3f} mm")
    return h, order, mp


def skin_means():
    """mean colours (linear light) of the bare skin of the face in both textures: the runtime divides by them and multiplies by the wanted tone"""
    z = np.load(geom.work("skin_maps.npz"))
    m = z["valid"] & (z["region"] == HEAD) & (z["scalp"] < -.012) & (z["lips"] < .05)
    out = {}
    for k, n in (("light", "meanLight"), ("dark", "meanDark")):
        c = z[k][m]
        lin = np.where(c <= .04045, c / 12.92, ((np.maximum(c, 0) + .055) / 1.055) ** 2.4)
        out[n] = [round(float(v), 5) for v in np.median(lin, axis=0)]
    print("mean skin", out)
    return out


def volume_table(ref, body):
    """litres of the naked body as a second degree polynomial of the weights of the body morphs: gives the weight of an athlete without
    building him. v = base + sum(lin[i] w[i]) + sum(quad[i][j] w[i] w[j], i <= j)"""
    T, _ = geom.triangles(morphs.body_faces())
    d = morphs.deltas()

    def vol(V):
        a, b, c = V[T[:, 0]], V[T[:, 1]], V[T[:, 2]]
        return float((np.cross(a, b) * c).sum() / 6 * 1000)
    v0 = vol(ref)
    plus = [vol(ref + d[k]) - v0 for k in body]
    minus = [vol(ref - d[k]) - v0 for k in body]
    lin = [(p - m) / 2 for p, m in zip(plus, minus)]
    quad = {}
    for i in range(len(body)):
        quad[i, i] = (plus[i] + minus[i]) / 2
        for j in range(i + 1, len(body)):
            quad[i, j] = vol(ref + d[body[i]] + d[body[j]]) - v0 - plus[i] - plus[j]
    print("volume of the reference body", round(v0, 2), "litres")
    return {"base": round(v0, 3), "lin": [round(x, 3) for x in lin], "quad": [[i, j, round(q, 3)] for (i, j), q in quad.items() if abs(q) > .02]}


def mesh():
    os.makedirs(OUT, exist_ok=True)
    w = Writer()
    body, face, expr = morphs.groups()
    names = list(body) + list(face) + list(expr)
    ref = morphs.reference()
    J0, E0 = morphs.joints(ref)
    Jm, jd = [], np.zeros((len(names), 52, 6), np.float32)
    for k, n in enumerate(names):
        a, b = morphs.joints(ref + morphs.deltas()[n])
        Jm.append(a)
        jd[k, :, :3], jd[k, :, 3:] = a - J0, b - E0
    head = {"version": 1, "height": morphs.HEIGHT, "quant": Q, "kitQuant": KIT, "bones": weights.SKIN, "morphs": names, "bodyMorphs": len(body), "faceMorphs": len(face),
            "expressions": list(expr), "typical": morphs.TYPICAL}
    head["volume"] = volume_table(ref, body)
    used = [k for k in range(len(names)) if np.abs(jd[k]).max() > 2e-5]
    head["jointMorphs"] = used
    head["rest"] = w.add(np.hstack([J0, E0]), np.float32)
    head["jointDeltas"] = w.add(jd[used], np.float32)
    parts = {}
    skin = load("skin")
    (lv, reg) = load("lod_skin")
    aux, kit = skin_attributes(skin)
    N = geom.vertex_normals(skin.P, skin.faces, skin.weld)
    del N
    h, order, mp = write_part(w, skin, lv, aux, kit, names, J0, Jm, {"push": (np.column_stack([skin.extra["push_s"], skin.extra["push_l"]]) * 30, np.uint8)})
    h["regions"] = [[[int(r), int((x == r).sum())] for r in range(6) if (x == r).any()] for x in reg]
    parts["skin"] = h
    head["skin"] = {"headBox": [round(float(v), 2) for v in skin.extra["head_box"]], **skin_means()}
    f = load("face")
    for n in ("eyes", "mouth"):
        p = f[n]
        parts[n] = write_part(w, p, p.lods, p.aux, None, names, J0, Jm)[0]
    head["browWindow"] = [int(v) for v in f["window"]]
    head["outfits"] = {}
    for kind in ("S", "L"):
        ps, info = load(f"outfit_{kind}")
        for p in ps:
            if kind == "L" and p.name == "shoes":
                continue          # same mesh, other place in the atlas (header "shoe")
            aux, kit = cloth_attributes(p, info)
            parts[p.name] = write_part(w, p, load(f"lod_{p.name}")[0], aux, kit, names, J0, Jm)[0]
        head["outfits"][kind] = {"parts": [p.name for p in ps], "scale": info["scale"], "anchors": info["anchors"], "shoe": info["shoe"]}
    if os.path.exists(geom.work("gear.pkl")):
        import gear
        gear.write(w, parts, head, skin, order, mp)
    if os.path.exists(geom.work("hair.pkl")):
        import hair
        hair.write(w, head, skin, order, mp, f)
    head["parts"] = parts
    js = json.dumps(head, separators=(",", ":")).encode()
    js += b" " * (-len(js) % 4)
    with open(os.path.join(OUT, "characters.bin"), "wb") as fh:
        fh.write(np.uint32(len(js)).tobytes())
        fh.write(js)
        fh.write(bytes(w.data))
    print("characters.bin", round(os.path.getsize(os.path.join(OUT, "characters.bin")) / 1e6, 2), "MB, header", len(js) // 1024, "KB")


# ------------------------------------------------------------------ textures

def save(name, a, q=86):
    im = Image.fromarray(u8(np.clip(a, 0, 1) * 255))
    path = os.path.join(OUT, name + ".webp")
    im.save(path, "WEBP", quality=q, method=6)
    print("  ", name, im.size, im.mode, os.path.getsize(path) // 1024, "KB")


def planes(name, list_, q=86):
    """four grey planes in one picture, two by two: put together again in one RGBA texture by the loader (no chroma loss, no alpha)"""
    top, bottom = np.hstack(list_[:2]), np.hstack(list_[2:])
    save(name, np.vstack([top, bottom]), q)


def half(a):
    h, w = a.shape[:2]
    return a.reshape(h // 2, 2, w // 2, 2, *a.shape[2:]).mean((1, 3))


def slope(height, strength):
    gy, gx = np.gradient(height)
    return -gx * strength, -gy * strength


def textures():
    os.makedirs(OUT, exist_ok=True)
    z = np.load(geom.work("skin_maps.npz"))
    save("skin_light", z["light"], 93)
    save("skin_dark", z["dark"], 93)
    lips, flush = half(z["lips"]), half(z["flush"])
    planes("skin_masks", [half(z["scalp"]) / .08 + .5, half(z["beard"]) / .05 + .5, flush, lips], 90)
    rel = half(z["relief"])
    nx, ny = slope(gaussian_filter(z["relief"], .6), .9)
    cavity = np.clip(.5 + gaussian_filter(rel, .6) * .5, 0, 1)
    planes("skin_relief", [half(nx) * .5 + .5, half(ny) * .5 + .5, cavity, np.zeros_like(cavity) + .5], 92)
    f = np.load(geom.work("face_tiles.npz"))
    m = f["masks"]
    tiles = [np.asarray(Image.fromarray(u8(x * 255)).resize((256, 96), Image.LANCZOS)) / 255 for x in m]
    tiles.append(np.zeros((96, 256)))
    save("brows", np.vstack([np.hstack([tiles[2 * i], tiles[2 * i + 1]]) for i in range(4)]), 88)
    for kind in ("S", "L"):
        c = np.load(geom.work(f"cloth_{kind}.npz"))["planes"]
        info = load(f"outfit_{kind}")[1]
        x, y, q = (int(round(v * c.shape[0])) for v in info["shoe"])
        shoe = np.zeros(c.shape[:2], bool)
        shoe[max(0, y - 3):y + q + 3, max(0, x - 3):x + q + 3] = True
        a = np.where(shoe, c[..., 0], c[..., 0] * .5 + .5)
        b = np.where(shoe, c[..., 1], c[..., 1] * .5 + .5)
        planes(f"cloth_{kind.lower()}", [a, b, c[..., 2], np.where(shoe, c[..., 3], 0)], 92)


if __name__ == "__main__":
    args = sys.argv[1:] or ["lods", "mesh", "textures"]
    if args[0] == "lods":
        lods(args[1:] or ["skin", *PART_LODS])
        args = [] if len(args) > 1 else args[1:]
    for step in args:
        {"mesh": mesh, "textures": textures}[step]()
