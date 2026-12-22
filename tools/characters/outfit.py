"""Clothes ready for the game: light meshes with folded hems, flat panels in one atlas, normal + occlusion maps.

    outfit.py   -> work/outfit_S.pkl (shirt, shorts, socks, shoes) and work/outfit_L.pkl (long shirt, trousers, shoes)
                   work/cloth_S.npz, cloth_L.npz: planes of the atlas (float 0..1)
"""
import pickle
import sys

import numpy as np
import scipy.sparse as sp
from PIL import Image

import garments
import geom
import mh
import morphs
import weights
from part import BACK, BOTTOM, FRONT, SHOE, SLEEVE, SOCK, Part, body_deltas, body_weights, border, segment_distance, smooth_weights, split_seams, weld_of

SIZE = 1024
HEM_DEPTH = .018
SHIRT_TOP = .985      # the shorts are cut above this height: hidden by the shirt


def load(name):
    z = np.load(geom.work(f"g_{name}.npz"), allow_pickle=True)
    S = sp.csr_matrix((z["S_data"], z["S_ind"], z["S_ptr"]), shape=tuple(z["S_shape"]))
    return z, S


def garment_part(name):
    """light mesh of a draped garment, without atlas position: uv in metres on its own panel (v up), panel number"""
    z, S = load(name)
    F, T = [tuple(int(i) for i in f) for f in z["F1"]], [tuple(int(i) for i in t) for t in z["T1"]]
    fine = z["V"]
    if name in ("shorts", "trousers"):
        keep = [fine[list(f), 1].min() < SHIRT_TOP + .03 for f in F]
        F, T = [f for f, k in zip(F, keep) if k], [t for t, k in zip(T, keep) if k]
    # vertices split at the panel borders
    G, pos, tex = split_seams(F, T)
    P = fine[pos]
    body = morphs.reference()
    base = garments.fit(body)
    D = {}
    for k, d in morphs.deltas().items():
        if k.startswith("x:"):
            continue
        g = S[pos] @ (garments.fit(body + d) - base)
        if np.abs(g).max() > 1e-4:
            D[k] = g
    V = P - sum(D[k] * w for k, w in morphs.TYPICAL.items() if k in D)
    W = S @ weights.proxy_weights(garments.proxy())
    W = smooth_weights(W[:len(z["V"])], [tuple(int(i) for i in f) for f in z["F2"]], len(fine), 24)[pos]
    # flat panels
    uv = np.zeros((len(pos), 2))
    panel = np.zeros(len(pos), int)
    mat = np.zeros(len(pos), int)
    J, _ = morphs.joints(morphs.typical())
    NM = weights.NAMES
    comps = geom.components(G, len(pos))
    for n, c in enumerate(comps):
        g, used = geom.compact([G[k] for k in c])
        u = geom.flatten(P[used], g, z["uv0"][tex[used]].copy())
        q = P[used]
        c0 = q.mean(0)
        if name in ("shirt", "longshirt"):
            if abs(c0[0]) > .15:
                s = "l" if c0[0] > 0 else "r"
                o, d, _l = garments.axis(J, NM.index(f"upperarm_{s}"), NM.index(f"lowerarm_{s}"))
                goal = np.column_stack([np.zeros(len(q)), -(q - o) @ d])
                m = SLEEVE
            elif c0[2] > .02:
                goal, m = np.column_stack([q[:, 0], q[:, 1]]), FRONT
            else:
                goal, m = np.column_stack([-q[:, 0], q[:, 1]]), BACK
        else:
            goal, m = np.column_stack([np.zeros(len(q)), q[:, 1]]), BOTTOM
        u = u - u.mean(0)
        g0 = goal - goal.mean(0)
        # best rotation (no mirror): the panel stands upright
        H = u.T @ g0
        if m in (FRONT, BACK):
            a = np.arctan2(H[0, 1] - H[1, 0], H[0, 0] + H[1, 1])
        else:
            a = np.arctan2(H[0, 1], H[1, 1])
        R = np.array([[np.cos(a), -np.sin(a)], [np.sin(a), np.cos(a)]])
        u = u @ R.T
        uv[used] = u - u.min(0)
        panel[used] = n
        mat[used] = m
        print("  ", name, "panel", n, "material", m, "size", np.ptp(u, axis=0).round(3), "angle", round(np.degrees(a), 1))
    # distances to the real borders and to the seams, measured on the flat panel
    bd = border(G, pos)
    d_open, d_seam, kind = np.full(len(pos), 9.0), np.full(len(pos), 9.0), np.zeros(len(pos), int)
    for n in range(len(comps)):
        ids = np.nonzero(panel == n)[0]
        seams = [(a, b) for a, b, o in bd if panel[a] == n and not o]
        if seams:
            s = np.array(seams)
            d_seam[ids] = segment_distance(uv[ids], uv[s[:, 0]], uv[s[:, 1]])
        for k in range(1, 5):
            e = [(a, b) for a, b, o in bd if panel[a] == n and o and edge_kind(name, (P[a] + P[b]) / 2) == k]
            if e:
                s = np.array(e)
                d = segment_distance(uv[ids], uv[s[:, 0]], uv[s[:, 1]])
                m = d < d_open[ids]
                d_open[ids[m]] = d[m]
                kind[ids[m]] = k
    p = Part(name, V, None, uv, weld_of(pos), W, D, mat, faces=G)
    p.extra.update(pos=pos, panel=panel, d_open=d_open, d_seam=d_seam, kind=kind, fine=len(fine), inside=np.zeros(len(pos), int))
    return p, z


NECK, CUFF, HEM, WAIST = 1, 2, 3, 4


def edge_kind(name, m):
    if name in ("shirt", "longshirt"):
        if m[1] > 1.55:
            return NECK
        return CUFF if abs(m[0]) > .3 else HEM
    return WAIST if m[1] > .9 else HEM


def add_hems(p, depth=HEM_DEPTH):
    """folds every visible border inwards: gives the cloth a thickness and hides its inner side"""
    G, pos = p.faces, p.extra["pos"]
    P = p.P
    N = geom.vertex_normals(P, G, p.weld)
    tri = geom.edges_of(G)
    nb = {}
    for a, b in tri:
        nb.setdefault(a, set()).add(b)
        nb.setdefault(b, set()).add(a)
    opened = [(a, b) for a, b, o in border(G, pos) if o]
    # orientation of the border edges in their face
    dirs = {}
    for f in G:
        for i in range(len(f)):
            dirs[(f[i], f[(i + 1) % len(f)])] = 1
    kinds = p.extra["kind"]
    src, inner, new_faces, ids = [], [], [], {}
    n = len(P)
    ends = {i for e in opened for i in e}
    for a, b in opened:
        if kinds[a] == WAIST and kinds[b] == WAIST:
            continue
        if (a, b) not in dirs:
            a, b = b, a
        for v in (a, b):
            if v not in ids:
                ids[v] = n + len(src)
                # direction into the cloth: towards the neighbours that are not on the border
                q = [i for i in nb[v] if i not in ends]
                d = (P[q].mean(0) - P[v]) if q else np.zeros(3)
                d = d - N[v] * (d @ N[v])
                d = d / max(np.linalg.norm(d), 1e-9)
                src += [v, v]
                inner += [d * .0015 - N[v] * .0016, d * depth - N[v] * .0042]
        i, j = ids[a], ids[b]
        new_faces += [(b, a, i, j), (j, i, i + 1, j + 1)]
    src, inner = np.array(src), np.array(inner)
    m = len(src)
    p.V = np.vstack([p.V, p.V[src] + inner])
    p.W = np.vstack([p.W, p.W[src]])
    p.D = {k: np.vstack([d, d[src]]) for k, d in p.D.items()}
    p.uv = np.vstack([p.uv, p.uv[src]])
    p.mat = np.r_[p.mat, p.mat[src]]
    e = p.extra
    # the folded vertices weld with the fold of the same border point
    first, w = {}, list(p.weld)
    for k, v in enumerate(src):
        key = (int(p.weld[v]), k % 2)
        w.append(first.setdefault(key, n + k))
    p.weld = np.array(w)
    for k in ("panel", "kind", "d_seam"):
        e[k] = np.r_[e[k], e[k][src]]
    e["d_open"] = np.r_[e["d_open"], np.where(np.arange(m) % 2 == 0, .0, .004)]
    e["inside"] = np.r_[e["inside"], np.where(np.arange(m) % 2 == 0, 1, 2)]
    e["pos"] = np.r_[pos, -1 - np.arange(m)]
    p.extra["shell"] = len(G)
    p.faces = G + new_faces
    return p


def collar(p, width=.0185, thick=.0016):
    """the neck band is a little thicker than the shirt"""
    e = p.extra
    N = geom.vertex_normals(p.P, p.faces, p.weld)
    k = (e["kind"] == NECK) & (e["inside"] == 0)
    t = np.clip((width - e["d_open"]) / .004, 0, 1) * k
    p.V = p.V + N * (thick * t)[:, None]


# ------------------------------------------------------------------ socks and shoes

def leg_faces(lo, hi):
    P = morphs.typical()
    b = mh.base()
    out = []
    for i in b.groups["body"]:
        f = b.faces[i]
        y = P[list(f), 1].mean()
        if lo < y < hi and abs(P[f[0], 0]) < .32 and P[f[0], 1] < .7:
            out.append(i)
    return out


def socks():
    """high socks: the calf of the body, 2 mm thicker, flat top"""
    b = mh.base()
    P0 = morphs.typical()
    N0 = geom.vertex_normals(P0, morphs.body_faces())
    ids = leg_faces(.055, .462)
    F, used = geom.compact([b.faces[i] for i in ids])
    P, N = P0[used], N0[used]
    y = P[:, 1]
    top = .468
    ends = {i for l in geom.boundary_loops(F) for i in l if P[l, 1].mean() > .3}
    d = N * (.0021 + .0012 * np.clip((y - (top - .05)) / .006, 0, 1))[:, None]
    # small folds of the fabric above the ankle
    a = np.arctan2(P[:, 2] - .01, np.abs(P[:, 0]) - .21)
    fold = np.exp(-((y - .135) / .035) ** 2)
    d += N * (.0016 * fold * np.sin(y * 260 + 1.4 * np.sin(a * 2 + P[:, 0] * 9)))[:, None]
    for i in ends:
        d[i, 1] += top - P[i, 1]
    n = len(used)
    # cylinder uv: u around the leg, v = height; seam at the back
    uv = np.zeros((n, 2))
    side = P[:, 0] > 0
    cx = np.where(side, np.interp(y, [.05, .2, .47], [.212, .206, .178]), -np.interp(y, [.05, .2, .47], [.212, .206, .178]))
    cz = np.interp(y, [.05, .2, .47], [.01, .005, .005])
    ang = np.arctan2((P[:, 0] - cx) * np.where(side, 1, -1), P[:, 2] - cz)         # 0 = front, mirrored for the right leg
    uv[:, 0] = (ang / (2 * np.pi) + .5) * .40
    uv[:, 1] = y - .05
    G, pos, U = [], list(range(n)), [tuple(x) for x in uv]
    copy = {}
    for f in F:
        u = uv[list(f), 0]
        if np.ptp(u) > .2:
            q = []
            for i in f:
                if uv[i, 0] < .2:
                    if i not in copy:
                        copy[i] = len(pos)
                        pos.append(i)
                        U.append((uv[i, 0] + .40, uv[i, 1]))
                    q.append(copy[i])
                else:
                    q.append(i)
            G.append(tuple(q))
        else:
            G.append(f)
    pos = np.array(pos)
    src = used[pos]
    V = morphs.reference()[src] + d[pos]
    U = np.array(U)
    p = Part("socks", V, None, U, weld_of(pos), body_weights()[src], body_deltas(src), SOCK, faces=G)
    p.D = {k: x for k, x in p.D.items() if np.abs(x).max() > 1e-4}
    m = len(pos)
    p.extra.update(pos=pos, panel=np.zeros(m, int), d_open=np.where(P[pos, 1] > .3, np.maximum(top - (P[pos] + d[pos])[:, 1], 0), 9.0),
                   d_seam=np.full(m, 9.0), kind=np.full(m, HEM), inside=np.zeros(m, int), shell=len(G))
    return p


def cut_field(F, V, f):
    """splits the faces along the line f = 0: (polygons, new vertices as (i, j, t))"""
    new, ids, out = [], {}, []
    n = len(V)
    for q in F:
        s = [f[i] >= 0 for i in q]
        if all(s) or not any(s):
            out.append(q)
            continue
        a, b = [], []
        m = len(q)
        for k in range(m):
            i, j = q[k], q[(k + 1) % m]
            (a if s[k] else b).append(i)
            if s[k] != s[(k + 1) % m]:
                e = (i, j) if i < j else (j, i)
                if e not in ids:
                    ids[e] = n + len(new)
                    new.append((e[0], e[1], f[e[0]] / (f[e[0]] - f[e[1]])))
                a.append(ids[e])
                b.append(ids[e])
        out += [tuple(a), tuple(b)]
    return out, new


def shoe_side():
    """left shoe with a real sole, built from the MakeHuman shoe; returns arrays on the typical body + stencils"""
    px = mh.Proxy("clothes/shoes06")
    typ, ref = morphs.typical(), morphs.reference()
    P = px.fit(typ / mh.DM) * mh.DM
    comps = geom.components(px.mesh.faces, len(P))
    shoe = [c for c in comps if len(c) > 400 and P[list(px.mesh.faces[c[0]])][:, 0].mean() > 0][0]
    F, T = [px.mesh.faces[i] for i in shoe], [px.mesh.fuvs[i] for i in shoe]
    G, pos, tex = split_seams(F, T)
    n = len(pos)
    S = sp.csr_matrix((np.ones(n), (np.arange(n), pos)), shape=(n, len(P)))
    uv = px.mesh.uvs[tex]
    Q = P[pos]
    # ground: the sole of the source goes 19 mm below the floor
    lo = Q[:, 1].min()
    y = Q[:, 1] - lo
    k = np.clip(y / .075, 0, 1)
    Q = Q.copy()
    Q[:, 1] = y + lo * (k * k * (3 - 2 * k))
    zmin, zmax = Q[:, 2].min(), Q[:, 2].max()
    s = (Q[:, 2] - zmin) / (zmax - zmin)          # 0 heel .. 1 toe
    line = lambda s: np.interp(s, [0, .12, .3, .5, .7, .86, .95, 1], [.034, .031, .027, .0235, .021, .0205, .025, .031])
    f = Q[:, 1] - line(s)
    N = geom.vertex_normals(Q, G, weld_of(pos))
    under = N[:, 1] < -.75
    f = np.where(under, -np.abs(f) - .004, f)
    G, new = cut_field(G, Q, f)
    if new:
        a, b, t = np.array([x[0] for x in new]), np.array([x[1] for x in new]), np.array([x[2] for x in new])[:, None]
        m = len(new)
        M = sp.vstack([sp.identity(n), sp.csr_matrix((np.r_[1 - t[:, 0], t[:, 0]], (np.r_[np.arange(m), np.arange(m)], np.r_[a, b])), shape=(m, n))]).tocsr()
        Q, uv, S, f = M @ Q, M @ uv, (M @ S).tocsr(), np.r_[f, np.zeros(m)]
        w = weld_of(pos)
        keyed = {}
        wn = [keyed.setdefault((min(w[i], w[j]), max(w[i], w[j]), round(float(x), 5)), n + r) for r, (i, j, x) in enumerate(new)]
        weld = np.r_[w, wn]
    else:
        weld = weld_of(pos)
    s = (Q[:, 2] - zmin) / (zmax - zmin)
    N = geom.vertex_normals(Q, G, weld)
    # split the line: upper / sole get their own vertices, joined by a small ledge
    low = [all(f[i] <= 1e-9 for i in q) for q in G]
    on = np.nonzero(np.abs(f) <= 1e-9)[0]
    dup = {int(i): len(Q) + r for r, i in enumerate(on)}
    G2 = [tuple(dup.get(i, i) for i in q) if l else q for q, l in zip(G, low)]
    side = {}
    for q, l in zip(G, low):
        if not l:
            for i in range(len(q)):
                a, b = q[i], q[(i + 1) % len(q)]
                if a in dup and b in dup:
                    side[(a, b)] = 1
    ledge = [(b, a, dup[a], dup[b]) for a, b in side]
    Q, uv, S = np.vstack([Q, Q[on]]), np.vstack([uv, uv[on]]), sp.vstack([S, S[on]]).tocsr()
    f, N = np.r_[f, f[on]], np.vstack([N, N[on]])
    weld = np.r_[weld, [dup[int(weld[i])] if int(weld[i]) in dup else dup[int(i)] for i in on]]
    s = np.r_[s, s[on]]
    sole = np.zeros(len(Q), bool)
    for q, l in zip(G2, low):
        if l:
            sole[list(q)] = True
    H = N * [1, 0, 1]
    H /= np.maximum(np.linalg.norm(H, axis=1, keepdims=True), 1e-6)
    wall = np.clip(1 + N[:, 1] * 1.05, 0, 1)
    Q0 = Q.copy()
    Q = Q + (H * (.0052 * wall)[:, None]) * sole[:, None]
    # flat outsole with a light spring at the toe
    spring = .011 * np.clip((s - .8) / .2, 0, 1) ** 2 + .003 * np.clip((.06 - s) / .06, 0, 1)
    bottom = sole & (N[:, 1] < -.35)
    Q[bottom, 1] = spring[bottom]
    Q[sole & ~bottom, 1] = np.maximum(Q[sole & ~bottom, 1], spring[sole & ~bottom] + .002)
    del Q0
    return dict(Q=Q, F=G2 + ledge, uv=uv, S=S, weld=weld, sole=sole, s=s, f=f, px=px, typ=typ, ref=ref, N=N)


def shoes():
    """both shoes (the right one mirrors the left one and shares its texture)"""
    d = shoe_side()
    px, S = d["px"], d["S"]
    V0 = px.fit(d["ref"] / mh.DM) * mh.DM
    raw = S @ (px.fit(d["typ"] / mh.DM) * mh.DM)
    off = d["Q"] - raw                    # changes made on the typical body
    parts = []
    W = weights.proxy_weights(px)
    # the foot of the right side: mirrored proxy vertices found through the mirrored positions
    from scipy.spatial import cKDTree
    PT = px.fit(d["typ"] / mh.DM) * mh.DM
    tree = cKDTree(PT)
    dist, mir = tree.query(PT * [-1, 1, 1])
    for sg in (1, -1):
        idx = np.arange(len(PT)) if sg == 1 else mir
        Vr = V0[idx] if sg == 1 else V0[idx]
        o = off * [sg, 1, 1]
        D = {}
        for k, x in morphs.deltas().items():
            if k.startswith("x:"):
                continue
            g = S @ ((px.fit((d["ref"] + x) / mh.DM) * mh.DM)[idx] - V0[idx])
            if np.abs(g).max() > 1e-4:
                D[k] = g
        V = S @ Vr + o
        F = d["F"] if sg == 1 else [q[::-1] for q in d["F"]]
        w = S @ W[idx]
        parts.append((V, F, w, D))
    n = len(d["Q"])
    keys = set(parts[0][3]) | set(parts[1][3])
    z = np.zeros((n, 3))
    V = np.vstack([parts[0][0], parts[1][0]])
    D = {k: np.vstack([parts[0][3].get(k, z), parts[1][3].get(k, z)]) for k in keys}
    W = np.vstack([parts[0][2], parts[1][2]])
    F = parts[0][1] + [tuple(i + n for i in q) for q in parts[1][1]]
    # feet and shoes stay on the floor for every body
    for k, x in D.items():
        x[:, 1] *= .35
    uv = np.vstack([d["uv"], d["uv"]])
    p = Part("shoes", V, None, uv, np.r_[d["weld"], d["weld"] + n], W, D, SHOE, faces=F)
    m = 2 * n
    p.extra.update(panel=np.zeros(m, int), d_open=np.full(m, 9.0), d_seam=np.full(m, 9.0), kind=np.zeros(m, int), inside=np.zeros(m, int), pos=np.arange(m), shell=len(F),
                   sole=np.r_[d["sole"], d["sole"]], s=np.r_[d["s"], d["s"]], f=np.r_[d["f"], d["f"]])
    print("   shoes quads", len(F), "mirror error", dist.max().round(4), "lowest", p.P[:, 1].min().round(4))
    return p


def shoe_texture(p, size):
    """planes of the shoe: R detail (0.5 = neutral), G accent, B sole (0 upper, .5 midsole, 1 outsole), from the photo of shoes06"""
    im = np.asarray(Image.open(f"{mh.MH_DATA}/clothes/shoes06/shoes06_diffuse.png").convert("RGB").resize((size * 2, size * 2), Image.LANCZOS)).astype(float) / 255
    h = size * 2
    # removes the small printed mark of the toe: replaced by the fabric just beside it
    cx, cy, r = int(.481 * h), int(.812 * h), int(.034 * h)
    patch = im[cy - r:cy + r, cx - r + int(.075 * h):cx + r + int(.075 * h)].copy()
    yy, xx = np.mgrid[-1:1:2j * r, -1:1:2j * r]
    m = np.clip(2.2 - 2.2 * np.hypot(xx, yy), 0, 1)[:, :, None]
    im[cy - r:cy + r, cx - r:cx + r] = im[cy - r:cy + r, cx - r:cx + r] * (1 - m) + patch * m
    lum = im @ [.3, .55, .15]
    blue = np.clip((im[:, :, 2] - im[:, :, 0]) * 6, 0, 1)
    light = np.clip((lum - .38) * 5, 0, 1) * (1 - blue)
    n = len(p.V) // 2
    T, _ = geom.triangles(p.faces)
    T = T[T.max(1) < n]
    uvp = np.column_stack([p.uv[:n, 0], 1 - p.uv[:n, 1]]) * h
    e = p.extra
    P = p.P[:n]
    N = geom.vertex_normals(p.P, p.faces, p.weld)[:n]
    mask, (A,) = geom.raster(T, uvp, (h, h), np.column_stack([P, e["s"][:n], e["f"][:n], e["sole"][:n].astype(float), N]))
    x, y, z, s, f, sole, nx, ny = A[..., 0], A[..., 1], A[..., 2], A[..., 3], A[..., 4], A[..., 5], A[..., 6], A[..., 7]
    # detail of the photo, normalised by its local average; laces and seams keep their contrast
    base = geom.blur(np.where(mask, lum, 0), h * .03) / np.maximum(geom.blur(mask.astype(float), h * .03), .05)
    det = np.clip(.5 + (lum - base) / np.maximum(base, .12) * .42, .08, .98)
    # overlays drawn from the shape: heel counter, toe guard, two slanted bands on the sides
    smooth = lambda a, b, v: np.clip((v - a) / (b - a), 0, 1)
    heel = smooth(.24, .23, s + (y - .05) * .9) * smooth(.045, .044, np.abs(y - .045) * .6)
    toe = smooth(.0, .001, .046 - y) * smooth(.905, .91, s)
    sideways = smooth(.35, .45, np.abs(nx))
    t = s + (y - .05) * 1.35
    band = np.maximum(smooth(.018, .015, np.abs(t - .455)), smooth(.018, .015, np.abs(t - .53))) * smooth(.112, .108, y) * smooth(.0, .002, f) * sideways
    accent = np.clip(np.maximum.reduce([heel, toe, band, light * .0]), 0, 1)
    lining = smooth(.0, .5, light) * smooth(.62, .5, s)
    solev = np.where(sole > .5, np.where((ny < -.5) | (y < .0065), 1.0, .5), 0.0)
    groove = np.exp(-((y - .0125) / .0012) ** 2) * (solev == .5)
    det = np.where(solev > 0, .5 - .16 * groove + .05 * np.sin(s * 160) * (solev == 1), det)
    det = np.where(np.abs(f) < .0011, det * .62, det)                     # dark line between the upper and the sole
    edge = np.abs(accent - geom.blur(accent, 1.6)) * 2.2                  # stitched border of the overlays
    det = np.clip(det - .22 * edge, 0, 1)
    planes = np.stack([det, accent, solev, np.clip(lining, 0, 1)], -1)
    planes = geom.dilate(mask, planes, 14)
    return planes.reshape(size, 2, size, 2, 4).mean((1, 3))


# ------------------------------------------------------------------ atlas and maps

def tangent_frame(P, uv, T):
    """per triangle dP/du, dP/dv"""
    e1, e2 = P[T[:, 1]] - P[T[:, 0]], P[T[:, 2]] - P[T[:, 0]]
    a, b = uv[T[:, 1]] - uv[T[:, 0]], uv[T[:, 2]] - uv[T[:, 0]]
    det = a[:, 0] * b[:, 1] - a[:, 1] * b[:, 0]
    det = np.where(np.abs(det) < 1e-14, 1e-14, det)
    du = (e1 * b[:, 1:2] - e2 * a[:, 1:2]) / det[:, None]
    dv = (e2 * a[:, 0:1] - e1 * b[:, 0:1]) / det[:, None]
    return du, dv


def bake(p, z, uvpx, occluders, size):
    """normal (tangent space of the runtime: x along u, y along v, v down) and occlusion of the fine draped mesh"""
    F2 = [tuple(int(i) for i in f) for f in z["F2"]]
    fine = z["V"]
    T2, src = geom.triangles(F2)
    N2 = geom.vertex_normals(fine, T2)
    # uv of the fine corners: middle points of the light quads (order of geom.subdivide)
    F1 = [tuple(int(i) for i in f) for f in z["F1"]]
    T1 = [tuple(int(i) for i in t) for t in z["T1"]]
    lookup = {(int(a), int(b)): k for k, (a, b) in enumerate(zip(p.extra["pos"][:p.extra["n_shell"]], p.extra["tex"]))}
    ao = geom.occlusion(fine, N2, occluders[0], occluders[1], 40, .30)
    ao = np.clip(ao, 0, 1)
    img = np.zeros((size, size, 4), np.float32)
    mask = np.zeros((size, size), bool)
    P = p.P
    G = p.faces[:p.extra["shell"]]
    tri1, _ = geom.triangles(G)
    N1 = geom.vertex_normals(P, p.faces, p.weld)
    du, dv = tangent_frame(P, uvpx, tri1)
    # per texel: smooth normal of the light mesh and its tangents
    corners = np.arange(len(tri1) * 3).reshape(-1, 3)
    cuv = uvpx[tri1.ravel()]
    m1, (A,) = geom.raster(corners, cuv, (size, size), np.column_stack([N1[tri1.ravel()], np.repeat(du, 3, 0), np.repeat(dv, 3, 0)]))
    # fine mesh in the same uv space
    quads, quv, qid = [], [], []
    for k, (f, t) in enumerate(zip(F1, T1)):
        c = [lookup.get((a, b)) for a, b in zip(f, t)]
        if any(x is None for x in c):
            continue
        u = uvpx[c]
        mid = u.mean(0)
        for i in range(4):
            quads.append(F2[4 * k + i])
            quv.append([u[i], (u[i] + u[(i + 1) % 4]) / 2, mid, (u[i - 1] + u[i]) / 2])
    quv = np.array(quv).reshape(-1, 2)
    qv = np.array(quads).reshape(-1)
    qt, _ = geom.triangles([tuple(range(4 * k, 4 * k + 4)) for k in range(len(quads))])
    m2, (B,) = geom.raster(qt, quv, (size, size), np.column_stack([N2[qv], ao[qv]]))
    ok = m1 & m2
    n1 = A[..., :3] / np.maximum(np.linalg.norm(A[..., :3], axis=2, keepdims=True), 1e-9)
    n2 = B[..., :3] / np.maximum(np.linalg.norm(B[..., :3], axis=2, keepdims=True), 1e-9)
    t = A[..., 3:6] - n1 * (A[..., 3:6] * n1).sum(2, keepdims=True)
    t /= np.maximum(np.linalg.norm(t, axis=2, keepdims=True), 1e-9)
    b = A[..., 6:9] - n1 * (A[..., 6:9] * n1).sum(2, keepdims=True)
    b /= np.maximum(np.linalg.norm(b, axis=2, keepdims=True), 1e-9)
    x, y = (n2 * t).sum(2), (n2 * b).sum(2)
    img[ok] = np.stack([x, y, B[..., 3], np.ones_like(x)], -1)[ok]
    mask |= ok
    return mask, img


def assemble(names, atlas):
    parts, zs, items = [], {}, []
    for n in names:
        p, z = garment_part(n)
        p.extra["n_shell"] = len(p.V)
        # uv index of each split vertex, to find the corners of the fine mesh again
        F, T = [tuple(int(i) for i in f) for f in z["F1"]], [tuple(int(i) for i in t) for t in z["T1"]]
        if n in ("shorts", "trousers"):
            keep = [z["V"][list(f), 1].min() < SHIRT_TOP + .03 for f in F]
            F, T = [f for f, k in zip(F, keep) if k], [t for t, k in zip(T, keep) if k]
        p.extra["tex"] = split_seams(F, T)[2]
        parts.append(p)
        zs[n] = z
    if "shorts" in names:
        parts.append(socks())
    shoe = shoes()
    parts.append(shoe)
    for p in parts:
        for k in range(p.extra["panel"].max() + 1):
            m = p.extra["panel"] == k
            u = p.uv[m]
            if p.name == "shoes":
                items.append((p, k, (.56, .56)))
            else:
                items.append((p, k, tuple(np.ptp(u, axis=0))))
    s, pos = geom.best_scale([i[2] for i in items], SIZE, SIZE, 8)
    print("atlas", atlas, "scale", round(s, 1), "pixels per metre")
    planes = np.zeros((SIZE, SIZE, 4), np.float32)
    planes[..., 2] = 1
    planes[..., 3] = 1
    filled = np.zeros((SIZE, SIZE), bool)
    info = {"scale": s / SIZE, "panels": []}
    for (p, k, (w, h)), (x, y) in zip(items, pos):
        m = p.extra["panel"] == k
        px = p.extra.setdefault("uvpx", np.zeros((len(p.V), 2)))
        if p.name == "shoes":
            q = int(w * s)
            tex = shoe_texture(p, q)
            planes[y:y + q, x:x + q] = tex
            filled[y:y + q, x:x + q] = True
            px[m] = np.column_stack([p.uv[m, 0], 1 - p.uv[m, 1]]) * q + [x, y]
            info["shoe"] = [x / SIZE, y / SIZE, q / SIZE]
        else:
            u = p.uv[m] - p.uv[m].min(0)
            px[m] = np.column_stack([u[:, 0], np.ptp(u[:, 1]) - u[:, 1]]) * s + [x, y]
        info["panels"].append({"part": p.name, "panel": k, "x": x, "y": y, "w": w * s, "h": h * s})
    for p in parts:
        px = p.extra["uvpx"]
        if p.name in ("shirt", "longshirt", "shorts", "trousers"):
            add = p
            add_hems(add)
            if p.name in ("shirt", "longshirt"):
                collar(p)
            extra = p.extra["uvpx"]
            m = len(p.V) - len(extra)
            # the folded hem reuses the pixels of the border
            src = np.arange(len(extra))
            del src
            p.extra["uvpx"] = np.vstack([extra, _hem_uv(p, extra)]) if m else extra
        elif p.name == "socks":
            add_hems(p, .02)
            p.extra["uvpx"] = np.vstack([px, _hem_uv(p, px)])
        p.uv = p.extra["uvpx"] / SIZE
        p.T, _ = geom.triangles(p.faces)
    return parts, zs, planes, filled, info


def _hem_uv(p, px):
    """uv of the folded rows = uv of the border vertex they come from (same order as in add_hems)"""
    n = len(px)
    # the border vertex has the same panel uv in metres (p.uv was copied from it)
    from scipy.spatial import cKDTree
    key = np.column_stack([p.uv[:n], p.extra["panel"][:n] * 10.0])
    q = np.column_stack([p.uv[n:], p.extra["panel"][n:] * 10.0])
    return px[cKDTree(key).query(q)[1]]


def occluders(parts):
    """triangles that throw the baked occlusion: the typical body and its clothes"""
    V, T, n = [morphs.typical()], [geom.triangles(morphs.body_faces())[0]], len(morphs.typical())
    for p in parts:
        V.append(p.P)
        T.append(p.T + n)
        n += len(p.V)
    return np.vstack(V), np.vstack(T)


def run(kind):
    names = ("shirt", "shorts") if kind == "S" else ("longshirt", "trousers")
    parts, zs, planes, filled, info = assemble(names, kind)
    occ = occluders([p for p in parts if p.name not in names])
    # the garments themselves occlude with their fine mesh
    V, T, n = [occ[0]], [occ[1]], len(occ[0])
    for nme in names:
        t, _ = geom.triangles([tuple(int(i) for i in f) for f in zs[nme]["F2"]])
        V.append(zs[nme]["V"])
        T.append(t + n)
        n += len(zs[nme]["V"])
    occ = np.vstack(V), np.vstack(T)
    for p in parts:
        if p.name in names:
            m, img = bake(p, zs[p.name], p.extra["uvpx"], occ, SIZE)
            planes[m] = img[m]
            filled |= m
    keep = planes.copy()
    out = geom.dilate(filled, planes, 12)
    grown = geom.dilate(filled, filled.astype(np.float32), 12) > 0
    planes = np.where(grown[:, :, None], out, keep)
    np.savez(geom.work(f"cloth_{kind}.npz"), planes=planes.astype(np.float32), filled=filled)
    info["anchors"] = anchors(parts, info)
    with open(geom.work(f"outfit_{kind}.pkl"), "wb") as fh:
        pickle.dump((parts, info), fh)
    for p in parts:
        print(p.name, "vertices", len(p.V), "triangles", len(p.T))
    print(info["anchors"])


def locate(p, mat, x, y):
    """atlas position (0..1) of the point (x, y) of the typical body on the front or back panel"""
    P = p.P
    T = p.T[(p.mat[p.T] == mat).all(1) & (p.extra["inside"][p.T] == 0).all(1)]
    a, b, c = P[T[:, 0], :2], P[T[:, 1], :2], P[T[:, 2], :2]
    d = (b[:, 1] - c[:, 1]) * (a[:, 0] - c[:, 0]) + (c[:, 0] - b[:, 0]) * (a[:, 1] - c[:, 1])
    d = np.where(np.abs(d) < 1e-14, 1e-14, d)
    l0 = ((b[:, 1] - c[:, 1]) * (x - c[:, 0]) + (c[:, 0] - b[:, 0]) * (y - c[:, 1])) / d
    l1 = ((c[:, 1] - a[:, 1]) * (x - c[:, 0]) + (a[:, 0] - c[:, 0]) * (y - c[:, 1])) / d
    l2 = 1 - l0 - l1
    ok = np.nonzero((l0 >= -1e-6) & (l1 >= -1e-6) & (l2 >= -1e-6))[0]
    if len(ok) == 0:
        return None
    zc = P[T[ok]].mean(1)[:, 2]
    k = ok[np.argmax(zc if mat != BACK else -zc)]
    t = T[k]
    return [round(float(v), 5) for v in l0[k] * p.uv[t[0]] + l1[k] * p.uv[t[1]] + l2[k] * p.uv[t[2]]]


def anchors(parts, info):
    top = [p for p in parts if p.name in ("shirt", "longshirt")][0]
    low = [p for p in parts if p.name in ("shorts", "trousers")][0]
    return {"backName": locate(top, BACK, 0, 1.505), "backNumber": locate(top, BACK, 0, 1.345), "chest": locate(top, FRONT, 0, 1.36),
            "badge": locate(top, FRONT, .085, 1.43), "badgeRight": locate(top, FRONT, -.085, 1.43), "centre": locate(top, FRONT, 0, 1.2), "centreBack": locate(top, BACK, 0, 1.2),
            "thighL": locate(low, BOTTOM, .165, .80), "thighR": locate(low, BOTTOM, -.165, .80)}


if __name__ == "__main__":
    for k in (sys.argv[1:] or ["S", "L"]):
        run(k)
