"""One mesh of the characters while it is being built, and the helpers to make it from the body or from a draped garment."""
import collections

import numpy as np

import geom
import mh
import morphs
import weights

# material numbers read by the cloth shader (src/render/characters/clothmat.ts)
FRONT, BACK, SLEEVE, BOTTOM, SOCK, SHOE, GEAR = range(7)


class Part:
    """V: vertices on the reference athlete (metres), P: on the typical athlete, T: triangles, uv: 0..1 in the atlas (v down),
    weld: canonical vertex, W: dense skin weights, D: morph -> deltas (metres), aux: (n,4) uint8, mat: material number"""

    def __init__(self, name, V, T, uv, weld, W, D, mat=0, aux=None, faces=None):
        self.name, self.V, self.T, self.uv, self.weld, self.W, self.D = name, V, T, uv, weld, W, D
        n = len(V)
        self.mat = np.full(n, mat) if np.isscalar(mat) else np.asarray(mat)
        self.aux = np.zeros((n, 4), np.uint8) if aux is None else aux
        self.faces = faces
        self.normals = None          # stored normals (hair); None = computed from the triangles
        self.lods = None
        self.extra = {}

    @property
    def P(self):
        p = self.V.copy()
        for k, w in morphs.TYPICAL.items():
            if k in self.D:
                p += self.D[k] * w
        return p

    def subset(self, used):
        p = Part(self.name, self.V[used], None, self.uv[used], None, self.W[used], {k: d[used] for k, d in self.D.items()}, self.mat[used], self.aux[used])
        return p


def top4(W):
    """4 strongest influences: (indices uint8, weights uint8 with an exact sum of 255)"""
    idx = np.argsort(-W, axis=1)[:, :4]
    w = np.take_along_axis(W, idx, 1)
    w = w / np.maximum(w.sum(1, keepdims=True), 1e-12)
    q = np.floor(w * 255 + .5).astype(int)
    q[:, 0] += 255 - q.sum(1)
    idx = np.where(q > 0, idx, 0)
    return idx.astype(np.uint8), q.astype(np.uint8)


def smooth_weights(W, faces, n, steps, keep=.4):
    """blurs the skin weights along the edges of the mesh"""
    import scipy.sparse as sp
    e = np.array(list(geom.edges_of(faces)))
    A = sp.csr_matrix((np.ones(len(e) * 2), (np.r_[e[:, 0], e[:, 1]], np.r_[e[:, 1], e[:, 0]])), shape=(n, n))
    d = np.asarray(A.sum(1)).ravel()
    A = sp.diags(1 / np.maximum(d, 1)) @ A
    for _ in range(steps):
        W = np.where(d[:, None] > 0, keep * W + (1 - keep) * (A @ W), W)
    return W / np.maximum(W.sum(1, keepdims=True), 1e-12)


def split_seams(faces, fuvs):
    """one vertex per (position, uv) pair -> (faces, position index of each vertex, uv index of each vertex)"""
    ids, pos, tex, out = {}, [], [], []
    for f, t in zip(faces, fuvs):
        q = []
        for a, b in zip(f, t):
            k = (a, b)
            if k not in ids:
                ids[k] = len(pos)
                pos.append(a)
                tex.append(b)
            q.append(ids[k])
        out.append(tuple(q))
    return out, np.array(pos), np.array(tex)


def weld_of(pos):
    """canonical index = first vertex with the same source position"""
    first = {}
    return np.array([first.setdefault(int(p), k) for k, p in enumerate(pos)])


def border(faces, pos):
    """border edges of a split mesh: list of (a, b, open) with open = the garment really ends there"""
    welded = geom.edges_of([tuple(int(pos[i]) for i in f) for f in faces])
    out = []
    for (a, b), fs in geom.edges_of(faces).items():
        if len(fs) == 1:
            p, q = int(pos[a]), int(pos[b])
            out.append((a, b, len(welded[(p, q) if p < q else (q, p)]) == 1))
    return out


def segment_distance(P, A, B):
    """distance of each point (n,k) to the closest of the segments A-B (m,k)"""
    if len(A) == 0:
        return np.full(len(P), 9.0)
    d = B - A
    l = np.maximum((d * d).sum(1), 1e-18)
    out = np.full(len(P), 9.0)
    for i in range(0, len(P), 512):
        q = P[i:i + 512, None] - A[None]
        t = np.clip((q * d).sum(2) / l, 0, 1)
        out[i:i + 512] = np.linalg.norm(q - t[:, :, None] * d, axis=2).min(1)
    return out


def body_weights():
    return weights.skin_weights()


def body_deltas(ids, only=None):
    return {k: d[ids] for k, d in morphs.deltas().items() if only is None or k in only}


def from_body(name, faces, offset, uv, mat, head=False):
    """shell that follows the skin: faces of the base mesh, offset = (n,3) displacement for the used vertices or a function
    (typical positions, normals, ids) -> displacement"""
    F, used = geom.compact(faces)
    P0 = morphs.typical()
    N = geom.vertex_normals(P0, morphs.body_faces())
    d = offset(P0[used], N[used], used) if callable(offset) else offset
    T, _ = geom.triangles(F)
    return Part(name, morphs.reference()[used] + d, T, uv, np.arange(len(used)), body_weights()[used], body_deltas(used), mat, faces=F), used


_ = (collections, mh)
