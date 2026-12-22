"""Eyes, teeth, tongue, eyelashes and brow cards, plus the painted brow masks.

    face.py   -> work/face.pkl: {"eyes": Part, "mouth": Part, "lashes": Card, "brows": [Card ...]} and work/face_tiles.npz (strand tiles)

Cards carry a uv inside their own tile (0..1); hair.py places the tiles in the common strand atlas.
"""
import pickle

import numpy as np
from PIL import Image

import geom
import lod
import mh
import morphs
import weights
from part import Part

BROWS = (1, 2, 4, 5, 8, 10, 12)
EYE_RINGS = np.radians([0, 7, 13, 18, 21.5, 25, 31, 39, 48, 58, 70])     # iris edge at 21.5 degrees (6 mm)
SEG = 20
HEAD_BONE = weights.NAMES.index("head")


def _head_weights(n):
    W = np.zeros((n, len(weights.SKIN)))
    W[:, HEAD_BONE] = 1
    return W


def _deltas(fn, limit=3e-5):
    ref = morphs.reference()
    base = fn(ref)
    D = {}
    for k, d in morphs.deltas().items():
        g = fn(ref + d) - base
        if np.abs(g).max() > limit:
            D[k] = g
    return base, D


def eyes():
    b = mh.base()
    ref = morphs.reference()
    dirs, tri, uv, code = [], [], [], []
    helpers = {s: np.unique([i for k in b.groups[f"helper-{s}-eye"] for i in b.faces[k]]) for s in "lr"}
    unit = {s: (ref[h] - ref[h].mean(0)) for s, h in helpers.items()}
    unit = {s: u / np.linalg.norm(u, axis=1, keepdims=True) for s, u in unit.items()}

    def fn(V):
        out = []
        for s in "lr":
            q = V[helpers[s]]
            c = q.mean(0)
            r = ((q - c) * unit[s]).sum(1).mean()
            for k, a in enumerate(EYE_RINGS):
                # cornea: flat dome in front of the iris, soft step at the limbus
                bulge = .055 * np.clip(1 - (a / np.radians(24)) ** 2, 0, 1)
                m = 1 if k == 0 else SEG
                for i in range(m):
                    ph = 2 * np.pi * i / SEG
                    d = np.array([np.sin(a) * np.cos(ph), np.sin(a) * np.sin(ph), np.cos(a)])
                    out.append(c + d * r * (.992 + bulge))
        return np.array(out)

    n1 = 1 + (len(EYE_RINGS) - 1) * SEG
    for e in range(2):
        o = e * n1
        for k, a in enumerate(EYE_RINGS):
            for i in range(1 if k == 0 else SEG):
                ph = 2 * np.pi * i / SEG
                q = a / EYE_RINGS[-1]
                uv.append((.5 + .5 * q * np.cos(ph), .5 - .5 * q * np.sin(ph)))
        ring = lambda k, i: o if k == 0 else o + 1 + (k - 1) * SEG + i % SEG
        for k in range(1, len(EYE_RINGS)):
            for i in range(SEG):
                if k > 1:
                    tri.append((ring(k - 1, i), ring(k, i), ring(k, i + 1)))
                    tri.append((ring(k - 1, i), ring(k, i + 1), ring(k - 1, i + 1)))
                else:
                    tri.append((o, ring(1, i), ring(1, i + 1)))
    V, D = _deltas(fn)
    n = len(V)
    p = Part("eyes", V, np.array(tri), np.array(uv), np.arange(n), _head_weights(n), D, 0)
    p.aux[:, 1] = np.r_[np.zeros(n1), np.ones(n - n1)]
    p.aux[:, 3] = 255          # read by the far material: neither skin nor cloth
    # coarse levels: whole rings are dropped, so the iris stays round
    def coarse(rings, step):
        t = []
        for e in range(2):
            o = e * n1
            ring = lambda k, i: o if k == 0 else o + 1 + (k - 1) * SEG + (i * step) % SEG
            m = SEG // step
            for a, c in zip(rings[:-1], rings[1:]):
                for i in range(m):
                    if a:
                        t += [(ring(a, i), ring(c, i), ring(c, i + 1)), (ring(a, i), ring(c, i + 1), ring(a, i + 1))]
                    else:
                        t.append((o, ring(c, i), ring(c, i + 1)))
        return np.array(t)
    p.lods = [p.T, coarse([0, 4, 7, 10], 2), coarse([0, 10], 4)]
    print("eyes", n, [len(t) for t in p.lods])
    return p


def mouth():
    """teeth (few triangles) and tongue; colour of the source texture stored per vertex"""
    b = mh.base()
    del b
    out = []
    for name, target, tex in (("teeth/teeth_base", 1000, None), ("tongue/tongue01", 130, "tongue/tongue01/tongue01_diffuse.png")):
        px = mh.Proxy(name)
        fn = lambda V, px=px: px.fit(V / mh.DM) * mh.DM
        T, _ = geom.triangles(px.mesh.faces)
        V0 = fn(morphs.reference())
        T = lod.decimate(V0, T, np.arange(len(V0)), [target])[0]
        used = np.unique(T)
        mp = -np.ones(len(V0), int)
        mp[used] = np.arange(len(used))
        V, D = _deltas(lambda X, fn=fn, used=used: fn(X)[used])
        out.append((V, mp[T], D, name, used, px))
    n0 = len(out[0][0])
    V = np.vstack([o[0] for o in out])
    T = np.vstack([out[0][1], out[1][1] + n0])
    keys = set(out[0][2]) | set(out[1][2])
    D = {k: np.vstack([o[2].get(k, np.zeros_like(o[0])) for o in out]) for k in keys}
    p = Part("mouth", V, T, np.full((len(V), 2), .5), np.arange(len(V)), _head_weights(len(V)), D, 0)
    # codes: 2 = tooth, 3 = gum, 4 = tongue. Teeth are the small components of the source, gums the two big ones
    px = out[0][5]
    code = np.full(len(px.verts) if hasattr(px, "verts") else int(max(max(f) for f in px.mesh.faces)) + 1, 2)
    for c in geom.components(px.mesh.faces, len(code)):
        ids = np.unique([i for k in c for i in px.mesh.faces[k]])
        if len(c) > 300:
            code[ids] = 3
    p.aux[:n0, 1] = code[out[0][4]]
    p.aux[n0:, 1] = 4
    p.aux[:, 3] = 255
    # the back of the mouth is dark
    p.aux[:, 0] = np.clip((V[:, 2] - .098) / .052, .06, 1) * 235
    p.lods = [T, np.zeros((0, 3), int), np.zeros((0, 3), int)]
    print("mouth", len(V), len(T), "codes", np.bincount(p.aux[:, 1]))
    return p


def tile(path, box, size):
    """crop of a card texture (uv box u0, v0, u1, v1 with v up) -> (luminance, alpha)"""
    im = Image.open(path).convert("RGBA")
    w, h = im.size
    u0, v0, u1, v1 = box
    im = im.crop((int(u0 * w), int((1 - v1) * h), int(np.ceil(u1 * w)), int(np.ceil((1 - v0) * h)))).resize(size, Image.LANCZOS)
    a = np.asarray(im).astype(np.float32) / 255
    return np.stack([a[..., :3] @ np.array([.3, .59, .11], np.float32), a[..., 3]], -1)


def cards():
    """brow and lash cards of both sides; the right side uses the mirrored tile of the left one"""
    tiles, brows = [], []
    for i in BROWS:
        px = mh.Proxy(f"eyebrows/eyebrow{i:03d}")
        fn = lambda V, px=px: px.fit(V / mh.DM) * mh.DM
        V = fn(morphs.reference())
        comps = geom.components(px.mesh.faces, len(V))
        left = [c for c in comps if V[list(px.mesh.faces[c[0]])][:, 0].mean() > 0][0]
        F, T = [px.mesh.faces[k] for k in left], [px.mesh.fuvs[k] for k in left]
        ids = np.unique([v for f in F for v in f])
        uvof = {}
        for f, t in zip(F, T):
            for a, c in zip(f, t):
                uvof[a] = px.mesh.uvs[c]
        U = np.array([uvof[k] for k in ids])
        lo, hi = U.min(0) - .004, U.max(0) + .004
        tiles.append(tile(f"{mh.MH_DATA}/eyebrows/eyebrow{i:03d}/eyebrow{i:03d}.png", (*np.clip(lo, 0, 1), *np.clip(hi, 0, 1)), (256, 88)))
        mp = {int(v): k for k, v in enumerate(ids)}
        G = [tuple(mp[v] for v in f) for f in F]
        L = V[ids]
        q = (U - lo) / (hi - lo)
        q[:, 1] = 1 - q[:, 1]
        # one row in the middle is enough across the brow
        n = len(ids)
        VV = np.vstack([L, L * [-1, 1, 1]])
        TT, _ = geom.triangles(G + [tuple(v + n for v in f[::-1]) for f in G])
        TT = lod.decimate(VV, TT, np.arange(2 * n), [96])[0]
        brows.append(dict(name=f"brow{i}", V=VV, uv=np.vstack([q, q]), T=TT))
    px = mh.Proxy("eyelashes/eyelashes01")
    V = px.fit(morphs.reference() / mh.DM) * mh.DM
    F, T = px.mesh.faces, px.mesh.fuvs
    from part import split_seams
    G, pos, tex = split_seams(F, T)
    U = px.mesh.uvs[tex]
    lo, hi = px.mesh.uvs.min(0) - .004, px.mesh.uvs.max(0) + .004
    tiles.append(tile(f"{mh.MH_DATA}/eyelashes/eyelashes01/eyelashes01.png", (*np.clip(lo, 0, 1), *np.clip(hi, 0, 1)), (256, 256)))
    q = (U - lo) / (hi - lo)
    q[:, 1] = 1 - q[:, 1]
    TT, _ = geom.triangles(G)
    lashes = dict(name="lashes", V=V[pos], uv=q, T=TT)
    print("brows", len(brows), "triangles", len(brows[0]["T"]), "lashes", len(TT))
    return brows, lashes, tiles


def paint_brows(brows, tiles):
    """alpha of every brow projected on the skin atlas (upright head), so that far heads need no brow card"""
    z = np.load(geom.work("skin_maps.npz"))
    P, valid, region = z["P"], z["valid"], z["region"]
    # skin_maps was baked on the typical body: move the cards there
    shift = _typical_shift()
    masks = []
    zone = valid & (np.arange(P.shape[1])[None] < 1385) & (region == 0) & (np.abs(P[..., 0]) > .003) & (np.abs(P[..., 0]) < .07) & (P[..., 1] > 1.77) & (P[..., 1] < 1.84) & (P[..., 2] > .09)
    ys, xs = np.nonzero(zone)
    Q = P[ys, xs]
    for b, t in zip(brows, tiles):
        V = b["V"] + shift
        T = b["T"]
        best = np.full(len(Q), 1e9)
        val = np.zeros(len(Q), np.float32)
        for tri in T:
            a, c, d = V[tri]
            n = np.cross(c - a, d - a)
            l = np.linalg.norm(n)
            if l < 1e-12:
                continue
            n /= l
            lo, hi = V[tri].min(0) - .004, V[tri].max(0) + .004
            m = np.nonzero(((Q > lo) & (Q < hi)).all(1))[0]
            if len(m) == 0:
                continue
            q = Q[m]
            h = (q - a) @ n
            r = q - h[:, None] * n
            w1 = np.cross(r - a, d - a) @ n / l
            w2 = np.cross(c - a, r - a) @ n / l
            ok = (w1 >= -.02) & (w2 >= -.02) & (w1 + w2 <= 1.02) & (np.abs(h) < best[m])
            if not ok.any():
                continue
            i = m[ok]
            best[i] = np.abs(h[ok])
            uv = b["uv"][tri]
            u = (1 - w1[ok] - w2[ok])[:, None] * uv[0] + w1[ok][:, None] * uv[1] + w2[ok][:, None] * uv[2]
            x = np.clip((u[:, 0] * t.shape[1]).astype(int), 0, t.shape[1] - 1)
            y = np.clip((u[:, 1] * t.shape[0]).astype(int), 0, t.shape[0] - 1)
            val[i] = t[y, x, 1]
        im = np.zeros(P.shape[:2], np.float32)
        im[ys, xs] = val
        masks.append(im)
    y0, y1, x0, x1 = ys.min() - 2, ys.max() + 3, xs.min() - 2, xs.max() + 3
    print("brow window", (x0, y0, x1, y1))
    return np.stack([m[y0:y1, x0:x1] for m in masks]), (x0, y0, x1, y1)


def _typical_shift():
    """the head of the typical athlete is only moved by the neck and shoulder morphs: mean displacement"""
    b = mh.base()
    ids = np.unique([i for k in b.groups["helper-l-eye"] for i in b.faces[k]] + [i for k in b.groups["helper-r-eye"] for i in b.faces[k]])
    return (morphs.typical() - morphs.reference())[ids].mean(0)


if __name__ == "__main__":
    brows, lashes, tiles = cards()
    masks, window = paint_brows(brows, tiles)
    out = dict(eyes=eyes(), mouth=mouth(), lashes=lashes, brows=brows, window=window)
    with open(geom.work("face.pkl"), "wb") as fh:
        pickle.dump(out, fh)
    np.savez(geom.work("face_tiles.npz"), masks=masks, brows=np.stack(tiles[:-1]), lashes=tiles[-1])
