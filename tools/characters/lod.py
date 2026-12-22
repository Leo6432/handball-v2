"""Levels of detail that share the vertices of the full mesh.

decimate() removes vertices one after the other (quadric error, collapse onto an existing neighbour), so every level only
needs its own index buffer: one set of positions, normals and weights per athlete is enough for the three levels.
Vertices duplicated at the texture seams are given by `weld` (canonical index) and collapse together, along the seam.
"""
import heapq

import numpy as np


def _quadric(n, d, w):
    a, b, c = n
    return (w * a * a, w * a * b, w * a * c, w * a * d, w * b * b, w * b * c, w * b * d, w * c * c, w * c * d, w * d * d)


def _add(p, q):
    return tuple(x + y for x, y in zip(p, q))


def _eval(q, v):
    x, y, z = v
    return (q[0] * x * x + 2 * q[1] * x * y + 2 * q[2] * x * z + 2 * q[3] * x + q[4] * y * y + 2 * q[5] * y * z + 2 * q[6] * y
            + q[7] * z * z + 2 * q[8] * z + q[9])


def decimate(V, T, weld, targets, importance=None, weights=None, uv=None, border=40.0, seam=4.0, skin=.6, lock=None):
    """V (n,3), T (m,3) triangles, weld (n) -> [triangles for each target number of triangles] (indices of V)"""
    n = len(V)
    C = np.asarray(weld)
    P = [tuple(map(float, v)) for v in V]
    imp = np.ones(n) if importance is None else np.asarray(importance, float)
    # triangles of zero area (several corners on the same welded point) are dropped at once
    tris = [tuple(int(i) for i in t) for t in T if len({C[t[0]], C[t[1]], C[t[2]]}) == 3]
    alive = [True] * len(tris)
    vf = [set() for _ in range(n)]          # canonical vertex -> faces
    for k, t in enumerate(tris):
        for i in t:
            vf[C[i]].add(k)
    Q = [(0.0,) * 10 for _ in range(n)]

    def normal(a, b, c):
        ux, uy, uz = b[0] - a[0], b[1] - a[1], b[2] - a[2]
        vx, vy, vz = c[0] - a[0], c[1] - a[1], c[2] - a[2]
        return uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx

    edges = {}
    for k, t in enumerate(tris):
        a, b, c = (P[i] for i in t)
        nx, ny, nz = normal(a, b, c)
        l = (nx * nx + ny * ny + nz * nz) ** .5
        if l < 1e-16:
            continue
        nn = (nx / l, ny / l, nz / l)
        q = _quadric(nn, -(nn[0] * a[0] + nn[1] * a[1] + nn[2] * a[2]), l * .5)
        for i in t:
            Q[C[i]] = _add(Q[C[i]], q)
        for i in range(3):
            u, v = t[i], t[(i + 1) % 3]
            e = (C[u], C[v]) if C[u] < C[v] else (C[v], C[u])
            edges.setdefault(e, []).append((k, u, v, nn))
    boundary = set()
    seams = set()
    nbd = {}
    for e, fs in edges.items():
        kind = None
        if len(fs) == 1:
            kind = border
            boundary.update(e)
            nbd.setdefault(e[0], set()).add(e[1])
            nbd.setdefault(e[1], set()).add(e[0])
        elif len(fs) == 2:
            pair = {(fs[0][1], fs[0][2]), (fs[0][2], fs[0][1])}
            if (fs[1][1], fs[1][2]) not in pair:
                kind = seam
                seams.update(e)
        if kind:
            a, b = P[e[0]], P[e[1]]
            d = (b[0] - a[0], b[1] - a[1], b[2] - a[2])
            for _, _, _, nn in fs:
                m = (d[1] * nn[2] - d[2] * nn[1], d[2] * nn[0] - d[0] * nn[2], d[0] * nn[1] - d[1] * nn[0])
                l = (m[0] ** 2 + m[1] ** 2 + m[2] ** 2) ** .5
                if l < 1e-16:
                    continue
                m = (m[0] / l, m[1] / l, m[2] / l)
                q = _quadric(m, -(m[0] * a[0] + m[1] * a[1] + m[2] * a[2]), kind * l * l)
                Q[e[0]] = _add(Q[e[0]], q)
                Q[e[1]] = _add(Q[e[1]], q)
    if weights is not None:
        WT = np.asarray(weights, np.float32)
    locked = set() if lock is None else set(int(C[i]) for i in lock)
    stamp = [0] * n
    heap = []

    def neighbours(c):
        out = set()
        for k in vf[c]:
            for i in tris[k]:
                out.add(int(C[i]))
        out.discard(c)
        return out

    def push(a, b):
        """collapse a -> b"""
        if a in locked:
            return
        pb = P[b]
        pa = P[a]
        d2 = (pa[0] - pb[0]) ** 2 + (pa[1] - pb[1]) ** 2 + (pa[2] - pb[2]) ** 2
        cost = _eval(Q[a], pb) + _eval(Q[b], pb) * .15
        if weights is not None:
            cost += skin * float(np.abs(WT[a] - WT[b]).sum()) * d2 * .5
        cost = (max(cost, 0) + d2 * d2 * 1e-3 + 1e-14) * imp[a]
        heapq.heappush(heap, (cost, a, b, stamp[a], stamp[b]))

    for a, b in edges:
        push(a, b)
        push(b, a)
    count = len(tris)
    out = []

    def try_collapse(a, b):
        nonlocal count
        fa = vf[a]
        shared = [k for k in fa if any(C[i] == b for i in tris[k])]
        if not shared:
            return False
        if a in boundary and (b not in boundary or b not in nbd.get(a, ())):
            return False
        na, nb = neighbours(a), neighbours(b)
        if len(na & nb) != len(shared):
            return False
        # corner of b that replaces each corner of a
        mp = {}
        for k in shared:
            wa = wb = None
            for i in tris[k]:
                if C[i] == a:
                    wa = i
                elif C[i] == b:
                    wb = i
            if mp.get(wa, wb) != wb:
                return False
            mp[wa] = wb
        rest = [k for k in fa if k not in shared]
        pb = P[b]
        for k in rest:
            t = tris[k]
            w = [i for i in t if C[i] == a][0]
            if w not in mp:
                return False
            q0 = [P[i] for i in t]
            q1 = [pb if i == w else P[i] for i in t]
            n0, n1 = normal(*q0), normal(*q1)
            l0 = (n0[0] ** 2 + n0[1] ** 2 + n0[2] ** 2) ** .5
            l1 = (n1[0] ** 2 + n1[1] ** 2 + n1[2] ** 2) ** .5
            if l1 < 1e-14 or l0 < 1e-16:
                if l1 < 1e-14:
                    return False
                continue
            if (n0[0] * n1[0] + n0[1] * n1[1] + n0[2] * n1[2]) < .25 * l0 * l1:
                return False
            # no needle: smallest height against the longest edge
            e = max((q1[i][0] - q1[j][0]) ** 2 + (q1[i][1] - q1[j][1]) ** 2 + (q1[i][2] - q1[j][2]) ** 2 for i, j in ((0, 1), (1, 2), (2, 0)))
            if l1 < .035 * e:
                return False
        for k in shared:
            alive[k] = False
            count -= 1
            for i in tris[k]:
                vf[C[i]].discard(k)
        for k in rest:
            tris[k] = tuple(mp.get(i, i) if C[i] == a else i for i in tris[k])
            vf[b].add(k)
        vf[a] = set()
        Q[b] = _add(Q[b], Q[a])
        if a in boundary:
            o = nbd.pop(a)
            for x in o:
                nbd[x].discard(a)
                if x != b:
                    nbd[x].add(b)
                    nbd[b].add(x)
        stamp[a] += 1
        stamp[b] += 1
        for c in neighbours(b):
            push(b, c)
            push(c, b)
        return True

    for target in targets:
        while count > target and heap:
            cost, a, b, sa, sb = heapq.heappop(heap)
            if stamp[a] != sa or stamp[b] != sb or not vf[a]:
                continue
            try_collapse(a, b)
        out.append(np.array([t for t, k in zip(tris, alive) if k], dtype=np.int64).reshape(-1, 3))
    return out
