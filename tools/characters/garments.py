"""Clothes of the athletes: cages of MakeHuman (CC0) cut, enlarged, draped by the cloth solver of Blender on a typical
athlete, then turned into light meshes (level 1 of the subdivision) + a fine mesh (level 2) for the normal map.

    garments.py shorts | trousers | shirt | longshirt [first_frame_count] ...   -> work/g_<name>.npz

Contents of the file: S (stencil of the fine vertices from the MakeHuman proxy vertices, csr), n1 (number of vertices of the
light mesh = first rows), F1, F2 (quads), T1 (quads of uv indices), uv1 (metres), V (draped fine vertices, metres, on the
typical body), panel ids.
"""
import os
import sys
import time

import numpy as np
import scipy.sparse as sp

import geom
import mh
import morphs

SUIT = "clothes/male_casualsuit02"
_proxy = None


def proxy():
    global _proxy
    if _proxy is None:
        _proxy = mh.Proxy(SUIT)
    return _proxy


def fit(V):
    """cage vertices (metres) on a body given in metres"""
    return proxy().fit(V / mh.DM) * mh.DM


def cage(part):
    """faces and uv faces of the top or of the trousers"""
    p = proxy()
    c = geom.components(p.mesh.faces, len(p.mesh.verts))
    ids = c[0] if part == "top" else c[1]
    return [p.mesh.faces[i] for i in ids], [p.mesh.fuvs[i] for i in ids]


def axis(J, a, b):
    d = J[b] - J[a]
    n = np.linalg.norm(d)
    return J[a], d / n, n


class Garment:
    """faces F (welded), uv faces T, stencil S from the proxy vertices"""

    def __init__(self, F, T, uv, S):
        self.F, self.T, self.uv, self.S = F, T, uv, S

    def keep(self, mask):
        F = [f for f, m in zip(self.F, mask) if m]
        T = [t for t, m in zip(self.T, mask) if m]
        F, used = geom.compact(F)
        T, usedt = geom.compact(T)
        return Garment(F, T, self.uv[usedt], self.S[used])

    def subdivide(self, smooth=True):
        F, M = geom.subdivide(self.F, self.S.shape[0], smooth)
        T, Mt = geom.subdivide(self.T, len(self.uv), False)
        return Garment(F, T, Mt @ self.uv, (M @ self.S).tocsr())


def rings(F, loop, count):
    """vertex rings of a quad tube from its boundary loop"""
    nb = {}
    for a, b in geom.edges_of(F):
        nb.setdefault(a, []).append(b)
        nb.setdefault(b, []).append(a)
    seen, out, ring = set(loop), [list(loop)], loop
    for _ in range(count):
        nx = list(dict.fromkeys(b for a in ring for b in nb[a] if b not in seen))
        seen |= set(nx)
        out.append(nx)
        ring = nx
    return out, nb


def trim(g, V, where, coord, target, first):
    """cuts a tube of the cage: removes the rings before number `first` counted from the boundary loop chosen by `where`,
    then slides the new border along the cage onto the plane coord(V) == target (clean, straight hem)"""
    loop = max((l for l in geom.boundary_loops(g.F)), key=lambda l: where(V[l].mean(0)))
    rg, nb = rings(g.F, loop, first + 1)
    t = coord(V)
    S = g.S.tolil()
    rows = {}
    for v in rg[first]:
        for side in (rg[first - 1], rg[first + 1]):
            o = [b for b in nb[v] if b in set(side)]
            if not o:
                continue
            o = o[0]
            if (t[o] - target) * (t[v] - target) <= 0 or abs(t[o] - target) < abs(t[v] - target):
                w = np.clip((target - t[v]) / (t[o] - t[v]), 0, 1)
                rows[v] = (o, w)
                break
    Sc = g.S
    for v, (o, w) in rows.items():
        S[v] = Sc[v] * (1 - w) + Sc[o] * w
    cut = set(i for r in rg[:first] for i in r)
    g2 = Garment(g.F, g.T, g.uv, S.tocsr())
    return g2.keep([not any(i in cut for i in f) for f in g.F])


def start(part):
    F, T = cage(part)
    F, used = geom.compact(F)
    T, usedt = geom.compact(T)
    n = len(proxy().mesh.verts)
    S = sp.csr_matrix((np.ones(len(used)), (np.arange(len(used)), used)), shape=(len(used), n))
    return Garment(F, T, proxy().mesh.uvs[usedt], S)


def ring_circumference(V, F, sel, axis_o, axis_d, s):
    """length of the section of the faces `sel` by the plane at distance s along an axis"""
    T, src = geom.triangles([F[i] for i in sel])
    P = V[T]
    h = (P - axis_o) @ axis_d - s
    tot = 0.0
    for t, k in zip(P, h):
        pts = []
        for i in range(3):
            j = (i + 1) % 3
            if k[i] * k[j] < 0:
                pts.append(t[i] + (t[j] - t[i]) * k[i] / (k[i] - k[j]))
        if len(pts) == 2:
            tot += np.linalg.norm(pts[0] - pts[1])
    return tot


def simulate(name, V0, Vrest, F, pin, colliders, frames, quality=7, bending=.08, mass=.16, shrink=0.0, selfcol=False, damping=1.5, friction=6, log=True):
    import bpy
    B = lambda a: np.column_stack([a[:, 0], -a[:, 2], a[:, 1]])
    bpy.ops.wm.read_factory_settings(use_empty=True)
    for k, (cv, cf, thick) in enumerate(colliders):
        me = bpy.data.meshes.new(f"col{k}")
        me.from_pydata([tuple(x) for x in B(cv)], [], [tuple(int(i) for i in f) for f in cf])
        o = bpy.data.objects.new(f"col{k}", me)
        bpy.context.collection.objects.link(o)
        o.modifiers.new("c", "COLLISION")
        o.collision.thickness_outer = thick
        o.collision.cloth_friction = friction
    me = bpy.data.meshes.new(name)
    me.from_pydata([tuple(x) for x in B(V0)], [], [tuple(int(i) for i in f) for f in F])
    o = bpy.data.objects.new(name, me)
    bpy.context.collection.objects.link(o)
    o.shape_key_add(name="Basis")
    k = o.shape_key_add(name="Rest")
    for i, x in enumerate(B(Vrest)):
        k.data[i].co = x
    g = o.vertex_groups.new(name="pin")
    for i in np.nonzero(pin > 0)[0]:
        g.add([int(i)], float(pin[i]), "REPLACE")
    m = o.modifiers.new("cloth", "CLOTH")
    st = m.settings
    st.quality, st.mass, st.bending_stiffness, st.shrink_min = quality, mass, bending, shrink
    st.tension_stiffness = st.compression_stiffness = 15
    st.shear_stiffness = 5
    st.tension_damping = st.compression_damping = 8
    st.air_damping = damping
    st.vertex_group_mass = "pin"
    st.pin_stiffness = 1
    st.rest_shape_key = k
    c = m.collision_settings
    c.collision_quality, c.distance_min = 3, .003
    c.use_self_collision = selfcol
    c.self_distance_min = .003
    sc = bpy.context.scene
    sc.frame_start, sc.frame_end = 1, frames
    m.point_cache.frame_end = frames
    t = time.time()
    for f in range(1, frames + 1):
        sc.frame_set(f)
        if log and f % 10 == 0:
            print(name, "frame", f, round(time.time() - t, 1), "s", flush=True)
    e = o.evaluated_get(bpy.context.evaluated_depsgraph_get()).to_mesh()
    P = np.array([v.co[:] for v in e.vertices])
    return np.column_stack([P[:, 0], P[:, 2], -P[:, 1]])


def smoothstep(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def bottoms(long):
    """shorts or long trousers"""
    body = morphs.typical()
    J, _ = morphs.joints(body)
    N = morphs.weights.NAMES
    g = start("bottom")
    if not long:
        for sg in (1, -1):
            V = g.S @ fit(body)
            g = trim(g, V, lambda m: m[0] * sg - m[1], lambda v: v[:, 1], .688, 12)
    g = g.subdivide().subdivide()
    V = g.S @ fit(body)
    rest = V.copy()
    for s, sg in (("l", 1), ("r", -1)):
        o, d, L = axis(J, N.index(f"thigh_{s}"), N.index(f"calf_{s}"))
        o2, d2, L2 = axis(J, N.index(f"calf_{s}"), N.index(f"foot_{s}"))
        side = V[:, 0] * sg > 0
        h = V[:, 1]
        for lo, hi, oo, dd, prof in ((o2[1], 9, o, d, "thigh"), (-9, o2[1], o2, d2, "calf")):
            m = side & (h > lo) & (h <= hi)
            q = V[m] - oo
            t = q @ dd
            c0 = oo + t[:, None] * dd
            c0[:, 1] = V[m][:, 1]          # horizontal sections
            tt = (oo[1] - V[m][:, 1]) / max(-dd[1], .2)
            c0 = oo + tt[:, None] * dd
            y = V[m][:, 1]
            if long:
                k = np.interp(y, [.06, .10, .16, .3, .56, .75, .93, 1.0], [.98, 1.0, 1.16, 1.22, 1.26, 1.18, 1.07, 1.03])
            else:
                k = np.interp(y, [.62, .69, .76, .85, .93, 1.0], [1.46, 1.44, 1.32, 1.18, 1.08, 1.04])
            rest[m] = c0 + (V[m] - c0) * np.column_stack([k, np.ones_like(k), k])
    if not long:
        rest[:, 1] = np.where(V[:, 1] < .9, .9 + (V[:, 1] - .9) * 1.02, V[:, 1])
    pin = smoothstep(1.045, 1.075, V[:, 1])
    if long:
        ank = V[:, 1] < .105
        pin = np.maximum(pin, ank * .75)
    return g, V, rest, pin


def top(long):
    body = morphs.typical()
    J, _ = morphs.joints(body)
    N = morphs.weights.NAMES
    g = start("top")
    if not long:
        for s, sg in (("l", 1), ("r", -1)):
            o, d, L = axis(J, N.index(f"upperarm_{s}"), N.index(f"lowerarm_{s}"))
            V = g.S @ fit(body)
            g = trim(g, V, lambda m: m[0] * sg, lambda v: (v - o) @ d, .238, 9)
    g = g.subdivide().subdivide()
    V = g.S @ fit(body)
    # sleeves = the two uv islands on the sides; torso = the others
    isl = np.zeros(len(V), int)
    for comp in geom.components(g.T, len(g.uv)):
        ids = np.unique([i for k in comp for i in g.F[k]])
        x = V[ids, 0].mean()
        if abs(x) > .15:
            isl[ids] = 1 if x > 0 else 2
    rest = V.copy()
    # torso: straight tube below the chest
    ts = [k for k, f in enumerate(g.F) if isl[list(f)].min() == 0]
    ys = np.linspace(1.03, 1.36, 12)
    circ = np.array([ring_circumference(V, g.F, ts, np.zeros(3), np.array([0, 1.0, 0]), y) for y in ys])
    target = 1.17
    k = np.interp(V[:, 1], ys, target / circ)
    k = 1 + (k - 1) * (1 - smoothstep(1.34, 1.46, V[:, 1]))
    k = np.maximum(k, 1.045)
    cz = np.interp(V[:, 1], [1.0, 1.2, 1.4], [.02, .035, .03])
    m = isl == 0
    lim = smoothstep(.13, .2, np.abs(V[:, 0])) * smoothstep(1.4, 1.5, V[:, 1])   # shoulders keep their width
    kk = k * (1 - lim) + lim
    rest[m, 0] = V[m, 0] * kk[m]
    rest[m, 2] = cz[m] + (V[m, 2] - cz[m]) * k[m]
    # longer than the cage: covers the hips
    low = V[:, 1] < 1.3
    rest[low & m, 1] = 1.3 + (V[low & m, 1] - 1.3) * (1.22 if not long else 1.18)
    for sid, s in ((1, "l"), (2, "r")):
        o, d, L = axis(J, N.index(f"upperarm_{s}"), N.index(f"lowerarm_{s}"))
        o2, d2, L2 = axis(J, N.index(f"lowerarm_{s}"), N.index(f"hand_{s}"))
        ids = np.nonzero(isl == sid)[0]
        t = (V[ids] - o) @ d
        c1 = o + t[:, None] * d
        w = np.interp(t, [-.02, .05, .12, .24], [1.0, 1.06, 1.16, 1.24]) if not long else np.interp(t, [-.02, .05, .12, .3], [1.0, 1.05, 1.13, 1.17])
        r1 = c1 + (V[ids] - c1) * w[:, None]
        if long:
            t2 = (V[ids] - o2) @ d2
            c2 = o2 + t2[:, None] * d2
            w2 = np.interp(t2, [0, .1, .22, .27, .3], [1.17, 1.18, 1.12, 1.0, .98])
            r2 = c2 + (V[ids] - c2) * w2[:, None]
            b = smoothstep(-.03, .03, t2)[:, None]
            r1 = r1 * (1 - b) + r2 * b
        rest[ids] = r1
    # seams between sleeves and torso: average of both rules
    pin = smoothstep(1.575, 1.60, V[:, 1]) * (np.abs(V[:, 0]) < .1)
    pin = np.maximum(pin, .55 * smoothstep(1.55, 1.6, V[:, 1]) * (np.abs(V[:, 0]) < .17))
    if long:
        for s in "lr":
            o2, d2, L2 = axis(J, N.index(f"lowerarm_{s}"), N.index(f"hand_{s}"))
            t2 = (V - o2) @ d2
            pin = np.maximum(pin, .8 * ((t2 > .27) & (V[:, 0] * (1 if s == "l" else -1) > .3)))
    return g, V, rest, pin


def push_out(P, V, F, gap):
    """moves the points that are inside (or closer than `gap` to) a surface to its outside"""
    import bpy  # noqa: F401  (gives access to mathutils)
    from mathutils import Vector
    from mathutils.bvhtree import BVHTree
    T, _ = geom.triangles(F)
    tree = BVHTree.FromPolygons([tuple(v) for v in V], [tuple(int(i) for i in t) for t in T])
    P = P.copy()
    for _ in range(3):
        for i in range(len(P)):
            q, n, _k, d = tree.find_nearest(Vector(P[i]), .12)
            if q is None:
                continue
            s = (Vector(P[i]) - q).dot(n)
            if s < gap:
                P[i] += np.array(n) * (gap - s)
    return P


def hull_tube(V, y0, y1, gap, slices=16, sides=56):
    """smooth convex tube around a garment (hips): the shirt must not fall into the hollows of the shorts"""
    from scipy.spatial import ConvexHull
    ang = np.linspace(0, 2 * np.pi, sides, endpoint=False)
    c = V[(V[:, 1] > y0) & (V[:, 1] < y1)].mean(0)
    R = []
    ys = np.linspace(y0, y1, slices)
    for y in ys:
        P = V[np.abs(V[:, 1] - y) < .018][:, [0, 2]] - c[[0, 2]]
        H = P[ConvexHull(P).vertices]
        r = []
        for a in ang:
            d = np.array([np.cos(a), np.sin(a)])
            best = 0
            for k in range(len(H)):
                p, q = H[k], H[(k + 1) % len(H)]
                m = np.column_stack([d, p - q])
                if abs(np.linalg.det(m)) < 1e-9:
                    continue
                t, u = np.linalg.solve(m, p)
                if t > 0 and -1e-6 <= u <= 1 + 1e-6:
                    best = max(best, t)
            r.append(best)
        R.append(r)
    R = np.array(R)
    from scipy.ndimage import gaussian_filter1d, maximum_filter1d
    R = gaussian_filter1d(maximum_filter1d(R, 3, axis=0), 1.0, axis=0) + gap
    P = np.stack([c[0] + R * np.cos(ang), np.repeat(ys[:, None], sides, 1), c[2] + R * np.sin(ang)], -1).reshape(-1, 3)
    F = [(i * sides + (j + 1) % sides, i * sides + j, (i + 1) * sides + j, (i + 1) * sides + (j + 1) % sides) for i in range(slices - 1) for j in range(sides)]
    n = np.cross(P[F[0][1]] - P[F[0][0]], P[F[0][2]] - P[F[0][0]])
    if n @ (P[F[0][0]] - c) < 0:
        F = [f[::-1] for f in F]
    return P, F


def body_collider():
    F = morphs.body_faces()
    return morphs.typical(), F, .0035


def light(g2):
    """level 1 quads from the level 2 quads: the order of subdivide() makes 4 consecutive quads per parent"""
    F2 = g2.F
    return [tuple(F2[4 * k + i][0] for i in range(4)) for k in range(len(F2) // 4)], [tuple(g2.T[4 * k + i][0] for i in range(4)) for k in range(len(g2.T) // 4)]


NAMES = ("shorts", "trousers", "shirt", "longshirt")


def run(name, frames):
    out = geom.work(f"g_{name}.npz")
    long = name in ("trousers", "longshirt")
    g, V, rest, pin = (bottoms if name in ("shorts", "trousers") else top)(long)
    col = [body_collider()]
    if name in ("shirt", "longshirt"):
        under = np.load(geom.work("g_shorts.npz" if name == "shirt" else "g_trousers.npz"), allow_pickle=True)
        tube = hull_tube(under["V"], .80, 1.115, .003)
        col.append((tube[0], tube[1], .003))
    V1 = V
    if name in ("shirt", "longshirt"):
        V1 = push_out(np.where(V[:, 1:2] < 1.3, np.column_stack([V[:, 0], rest[:, 1], V[:, 2]]), V), tube[0], tube[1], .007)
    P = simulate(name, V1, rest, g.F, pin, col, frames)
    F1, T1 = light(g)
    np.savez(out, V=P, V0=V, rest=rest, F1=np.array(F1), F2=np.array(g.F), T1=np.array(T1), T2=np.array(g.T), uv0=g.uv,
             S_data=g.S.data, S_ind=g.S.indices, S_ptr=g.S.indptr, S_shape=g.S.shape)
    print(name, "fine", len(P), "quads", len(g.F), "light quads", len(F1), "box", P.min(0).round(3), P.max(0).round(3))


if __name__ == "__main__":
    run(sys.argv[1], int(sys.argv[2]) if len(sys.argv) > 2 else 40)
