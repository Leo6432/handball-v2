"""Geometry helpers of the character build (numpy / scipy only): subdivision with stencils, flattening, baking in UV space.

Meshes are given as lists of quads / triangles (tuples of vertex indices). A "stencil" is a sparse matrix M so that
new = M @ old: positions, morph deltas and skin weights of a derived mesh all come from the same matrix.
"""
import collections
import os

import numpy as np
import scipy.sparse as sp
import scipy.sparse.linalg as spla

WORK = os.environ.get("CHAR_WORK", "/tmp/claude-0/s/692326871268/scratchpad/characters/work")
os.makedirs(WORK, exist_ok=True)


def work(name):
    return os.path.join(WORK, name)


def triangles(faces):
    """fan triangulation -> (n,3) array, and the index of the source face of each triangle"""
    t, src = [], []
    for k, f in enumerate(faces):
        for i in range(1, len(f) - 1):
            t.append((f[0], f[i], f[i + 1]))
            src.append(k)
    return np.array(t, dtype=np.int64).reshape(-1, 3), np.array(src, dtype=np.int64)


def compact(faces, *more):
    """renumbers the vertices used by `faces`: (faces, used ids)"""
    used = np.unique([i for f in faces for i in f])
    mp = {int(o): n for n, o in enumerate(used)}
    return [tuple(mp[i] for i in f) for f in faces], used


def edges_of(faces):
    """edge (a < b) -> list of face ids"""
    e = collections.defaultdict(list)
    for k, f in enumerate(faces):
        for i in range(len(f)):
            a, b = f[i], f[(i + 1) % len(f)]
            e[(a, b) if a < b else (b, a)].append(k)
    return e


def boundary_loops(faces):
    """closed loops of boundary vertices, oriented like the faces"""
    cnt = edges_of(faces)
    nxt = {}
    for f in faces:
        for i in range(len(f)):
            a, b = f[i], f[(i + 1) % len(f)]
            if len(cnt[(a, b) if a < b else (b, a)]) == 1:
                nxt[a] = b
    loops, seen = [], set()
    for s in list(nxt):
        if s in seen:
            continue
        loop, a = [], s
        while a not in seen and a in nxt:
            seen.add(a)
            loop.append(a)
            a = nxt[a]
        loops.append(loop)
    return sorted(loops, key=len, reverse=True)


def components(faces, n):
    """connected components -> list of lists of face ids, biggest first"""
    par = list(range(n))

    def find(a):
        while par[a] != a:
            par[a] = par[par[a]]
            a = par[a]
        return a
    for f in faces:
        for a in f[1:]:
            par[find(a)] = find(f[0])
    c = collections.defaultdict(list)
    for k, f in enumerate(faces):
        c[find(f[0])].append(k)
    return sorted(c.values(), key=len, reverse=True)


def subdivide(faces, n, smooth=True):
    """one Catmull-Clark step (or linear when smooth is False). Returns (quads, stencil).
    Order of the new vertices: old ones first, then one per edge, then one per face."""
    em = edges_of(faces)
    ekeys = list(em)
    eid = {e: k for k, e in enumerate(ekeys)}
    ne, nf = len(ekeys), len(faces)
    rows, cols, vals = [], [], []

    def put(r, c, v):
        rows.append(r); cols.append(c); vals.append(v)
    # face points
    fp = [(f, 1.0 / len(f)) for f in faces]
    for k, (f, w) in enumerate(fp):
        for i in f:
            put(n + ne + k, i, w)
    # edge points
    vfaces, vedges = collections.defaultdict(list), collections.defaultdict(list)
    for k, f in enumerate(faces):
        for i in f:
            vfaces[i].append(k)
    for k, (a, b) in enumerate(ekeys):
        vedges[a].append(k); vedges[b].append(k)
        fs = em[(a, b)]
        if smooth and len(fs) == 2:
            put(n + k, a, .25); put(n + k, b, .25)
            for q in fs:
                f, w = fp[q]
                for i in f:
                    put(n + k, i, .25 * w)
        else:
            put(n + k, a, .5); put(n + k, b, .5)
    # old vertices
    for v in range(n):
        es = vedges.get(v, [])
        if not smooth or not es:
            put(v, v, 1.0)
            continue
        bd = [e for e in es if len(em[ekeys[e]]) != 2]
        if bd:
            if len(bd) == 2 and len(vfaces[v]) > 1:
                put(v, v, .75)
                for e in bd:
                    a, b = ekeys[e]
                    put(v, b if a == v else a, .125)
            else:
                put(v, v, 1.0)
            continue
        k = len(es)
        put(v, v, (k - 3) / k)
        for q in vfaces[v]:
            f, w = fp[q]
            for i in f:
                put(v, i, w / k / k)
        for e in es:
            a, b = ekeys[e]
            put(v, a, 1.0 / k / k); put(v, b, 1.0 / k / k)
    M = sp.csr_matrix((vals, (rows, cols)), shape=(n + ne + nf, n))
    out = []
    for k, f in enumerate(faces):
        m = len(f)
        for i in range(m):
            a, b, z = f[i], f[(i + 1) % m], f[i - 1]
            e1 = eid[(a, b) if a < b else (b, a)]
            e0 = eid[(z, a) if z < a else (a, z)]
            out.append((a, n + e1, n + ne + k, n + e0))
    return out, M


def face_normals(V, T):
    return np.cross(V[T[:, 1]] - V[T[:, 0]], V[T[:, 2]] - V[T[:, 0]])


def vertex_normals(V, faces, weld=None):
    """angle weighted normals, the same formula as the runtime (src/render/characters/bake.ts). `weld`: canonical index of each vertex"""
    T = faces if isinstance(faces, np.ndarray) else triangles(faces)[0]
    W = weld if weld is not None else np.arange(len(V))
    P = V[T]
    fn = np.cross(P[:, 1] - P[:, 0], P[:, 2] - P[:, 0])
    fn /= np.maximum(np.linalg.norm(fn, axis=1, keepdims=True), 1e-20)
    N = np.zeros_like(V)
    for k in range(3):
        a = P[:, (k + 1) % 3] - P[:, k]
        b = P[:, (k + 2) % 3] - P[:, k]
        c = (a * b).sum(1) / np.maximum(np.linalg.norm(a, axis=1) * np.linalg.norm(b, axis=1), 1e-20)
        ang = np.arccos(np.clip(c, -1, 1))
        np.add.at(N, W[T[:, k]], fn * ang[:, None])
    N /= np.maximum(np.linalg.norm(N, axis=1, keepdims=True), 1e-20)
    return N[W]


def flatten(V, faces, uv0, iterations=30, straight=None):
    """as-rigid-as-possible flattening of ONE island (vertices already split at the seams), in the unit of V.
    uv0 = start. `straight` = ids of vertices that must stay on a vertical line (centre of a panel)."""
    T, _ = triangles(faces)
    n = len(V)
    # local 2D frame of each triangle
    a, b, c = V[T[:, 0]], V[T[:, 1]], V[T[:, 2]]
    e1 = b - a
    l1 = np.maximum(np.linalg.norm(e1, axis=1), 1e-12)
    x = e1 / l1[:, None]
    nn = np.cross(e1, c - a)
    nn /= np.maximum(np.linalg.norm(nn, axis=1, keepdims=True), 1e-20)
    y = np.cross(nn, x)
    q = np.zeros((len(T), 3, 2))
    q[:, 1, 0] = l1
    q[:, 2, 0] = ((c - a) * x).sum(1)
    q[:, 2, 1] = ((c - a) * y).sum(1)
    # cotangent weights of the edge opposite to each corner
    cot = np.zeros((len(T), 3))
    for k in range(3):
        u = q[:, (k + 1) % 3] - q[:, k]
        w = q[:, (k + 2) % 3] - q[:, k]
        cot[:, k] = (u * w).sum(1) / np.maximum(np.abs(u[:, 0] * w[:, 1] - u[:, 1] * w[:, 0]), 1e-12)
    cot = np.clip(cot, .02, 20)
    rows, cols, vals = [], [], []
    for k in range(3):
        i, j = T[:, (k + 1) % 3], T[:, (k + 2) % 3]
        w = cot[:, k]
        rows += [i, j, i, j]; cols += [i, j, j, i]; vals += [w, w, -w, -w]
    L = sp.csr_matrix((np.concatenate(vals), (np.concatenate(rows), np.concatenate(cols))), shape=(n, n))
    pen = sp.lil_matrix((n, n))
    pen[0, 0] = 1e-3
    if straight is not None:
        for s in straight:
            pen[s, s] = 50.0
    Lx = spla.splu((L + (pen if straight is not None else sp.lil_matrix((n, n)) + pen)).tocsc())
    Ly = spla.splu((L + _anchor(n)).tocsc())
    uv = uv0 - uv0.mean(0)
    # scale the start to the real size
    area3 = .5 * np.linalg.norm(np.cross(b - a, c - a), axis=1).sum()
    p = uv[T]
    area2 = .5 * ((p[:, 1, 0] - p[:, 0, 0]) * (p[:, 2, 1] - p[:, 0, 1]) - (p[:, 2, 0] - p[:, 0, 0]) * (p[:, 1, 1] - p[:, 0, 1]))
    if area2.sum() < 0:
        uv[:, 0] *= -1
    uv = uv * np.sqrt(area3 / max(abs(area2.sum()), 1e-12))
    if straight is not None:
        uv[:, 0] -= uv[straight, 0].mean()
    for _ in range(iterations):
        p = uv[T]
        S = np.zeros((len(T), 2, 2))
        for k in range(3):
            i, j = (k + 1) % 3, (k + 2) % 3
            S += cot[:, k, None, None] * (p[:, i] - p[:, j])[:, :, None] * (q[:, i] - q[:, j])[:, None, :]
        ang = np.arctan2(S[:, 1, 0] - S[:, 0, 1], S[:, 0, 0] + S[:, 1, 1])
        R = np.stack([np.stack([np.cos(ang), -np.sin(ang)], 1), np.stack([np.sin(ang), np.cos(ang)], 1)], 1)
        rhs = np.zeros((n, 2))
        for k in range(3):
            i, j = (k + 1) % 3, (k + 2) % 3
            d = cot[:, k, None] * np.einsum("tab,tb->ta", R, q[:, i] - q[:, j])
            np.add.at(rhs, T[:, i], d)
            np.add.at(rhs, T[:, j], -d)
        uv = np.column_stack([Lx.solve(rhs[:, 0]), Ly.solve(rhs[:, 1])])
        uv[:, 1] -= uv[:, 1].mean()
        if straight is None:
            uv[:, 0] -= uv[:, 0].mean()
    return uv


def _anchor(n):
    m = sp.lil_matrix((n, n))
    m[0, 0] = 1e-3
    return m


def raster(T, uv, size, *attrs):
    """rasterises triangles given in pixels (uv: x right, y down, already scaled) -> (mask, [images]) at pixel centres.
    T indexes uv and every attribute (n, k)."""
    w, h = size
    mask = np.zeros((h, w), bool)
    out = [np.zeros((h, w, a.shape[1]), np.float32) for a in attrs]
    P = uv[T]
    for t in range(len(T)):
        (x0, y0), (x1, y1), (x2, y2) = P[t]
        det = (y1 - y2) * (x0 - x2) + (x2 - x1) * (y0 - y2)
        if abs(det) < 1e-12:
            continue
        ax, bx = max(0, int(np.floor(min(x0, x1, x2) - .5))), min(w - 1, int(np.ceil(max(x0, x1, x2) - .5)))
        ay, by = max(0, int(np.floor(min(y0, y1, y2) - .5))), min(h - 1, int(np.ceil(max(y0, y1, y2) - .5)))
        if bx < ax or by < ay:
            continue
        X, Y = np.meshgrid(np.arange(ax, bx + 1) + .5, np.arange(ay, by + 1) + .5)
        l0 = ((y1 - y2) * (X - x2) + (x2 - x1) * (Y - y2)) / det
        l1 = ((y2 - y0) * (X - x2) + (x0 - x2) * (Y - y2)) / det
        l2 = 1 - l0 - l1
        e = -1e-6
        m = (l0 >= e) & (l1 >= e) & (l2 >= e)
        if not m.any():
            continue
        yy, xx = np.nonzero(m)
        yy2, xx2 = yy + ay, xx + ax
        mask[yy2, xx2] = True
        for o, a in zip(out, attrs):
            v = a[T[t]]
            o[yy2, xx2] = l0[yy, xx, None] * v[0] + l1[yy, xx, None] * v[1] + l2[yy, xx, None] * v[2]
    return mask, out


def dilate(mask, img, steps=16):
    """extends the content of the islands into the empty gutter (average of the known neighbours)"""
    m = mask.copy()
    a = img.astype(np.float32).copy()
    if a.ndim == 2:
        a = a[:, :, None]
    for _ in range(steps):
        if m.all():
            break
        s = np.zeros_like(a)
        c = np.zeros(m.shape, np.float32)
        for dy, dx in ((0, 1), (0, -1), (1, 0), (-1, 0), (1, 1), (1, -1), (-1, 1), (-1, -1)):
            mm = np.roll(m, (dy, dx), (0, 1))
            aa = np.roll(a, (dy, dx), (0, 1))
            if dy == 1:
                mm[0] = False
            if dy == -1:
                mm[-1] = False
            if dx == 1:
                mm[:, 0] = False
            if dx == -1:
                mm[:, -1] = False
            s += aa * mm[:, :, None]
            c += mm
        new = ~m & (c > 0)
        a[new] = s[new] / c[new][:, None]
        m |= new
    return a if img.ndim == 3 else a[:, :, 0]


def blur(img, sigma):
    from scipy.ndimage import gaussian_filter
    return gaussian_filter(img, (sigma, sigma, 0) if img.ndim == 3 else sigma)


def sphere_dirs(n):
    """n directions evenly spread on the unit sphere (Fibonacci)"""
    k = np.arange(n) + .5
    ph = np.arccos(1 - 2 * k / n)
    th = np.pi * (1 + 5 ** .5) * k
    return np.column_stack([np.cos(th) * np.sin(ph), np.cos(ph), np.sin(th) * np.sin(ph)])


def occlusion(P, N, V, T, rays=48, radius=.35, bias=.0015):
    """cosine weighted ambient occlusion of the points (1 = open sky) against the triangles (V, T)"""
    import bpy  # noqa: F401  (gives access to mathutils)
    from mathutils import Vector
    from mathutils.bvhtree import BVHTree
    tree = BVHTree.FromPolygons([tuple(v) for v in V], [tuple(int(i) for i in t) for t in T])
    D = sphere_dirs(rays)
    out = np.zeros(len(P))
    for i in range(len(P)):
        c = D @ N[i]
        o = P[i] + N[i] * bias
        s, w = 0.0, 0.0
        ov = Vector(o)
        for d, k in zip(D, c):
            if k <= .05:
                continue
            w += k
            hit = tree.ray_cast(ov, Vector(d), radius)
            if hit[0] is None:
                s += k
            else:
                s += k * (hit[3] / radius) ** 1.5
        out[i] = s / max(w, 1e-9)
    return out


def pack(items, width, height, gap=6):
    """skyline packing of rectangles (w, h) in pixels -> list of (x, y) or None when they do not fit"""
    order = sorted(range(len(items)), key=lambda i: (-items[i][1], -items[i][0]))
    sky = [(0, 0, width)]          # x, y, length
    pos = [None] * len(items)
    for i in order:
        w, h = items[i][0] + gap, items[i][1] + gap
        best = None
        for k in range(len(sky)):
            x = sky[k][0]
            if x + w > width:
                break
            y, j, left = 0, k, w
            while left > 0:
                y = max(y, sky[j][1])
                left -= sky[j][2]
                j += 1
            if y + h <= height and (best is None or (y + h, x) < best[:2]):
                best = (y + h, x, y)
        if best is None:
            return None
        top, x, y = best
        pos[i] = (x + gap // 2, y + gap // 2)
        new = []
        for sx, sy, sl in sky:
            if sx + sl <= x or sx >= x + w:
                new.append((sx, sy, sl))
                continue
            if sx < x:
                new.append((sx, sy, x - sx))
            if sx + sl > x + w:
                new.append((x + w, sy, sx + sl - x - w))
        new.append((x, top, w))
        new.sort()
        sky = [new[0]]
        for s in new[1:]:
            if s[1] == sky[-1][1]:
                sky[-1] = (sky[-1][0], s[1], sky[-1][2] + s[2])
            else:
                sky.append(s)
    return pos


def best_scale(sizes, width, height, gap=6, steps=24):
    """largest scale (pixels per unit) that packs all the sizes; returns (scale, positions)"""
    lo, hi, out = 0.0, 1e5, None
    for _ in range(steps * 2):
        m = (lo + hi) / 2
        p = pack([(int(np.ceil(w * m)), int(np.ceil(h * m))) for w, h in sizes], width, height, gap)
        if p is None:
            hi = m
        else:
            lo, out = m, (m, p)
    return out
