"""Visible skin of the athletes: mesh (head, neck, arms, hands, legs), atlas 2048 x 1024 and its maps.

    skin.py mesh      -> work/skin.pkl   (Part with fine head, arms and legs; regions; push under the clothes)
    skin.py textures  -> work/skin_maps.npz (light, dark, masks, relief)

Sources (CC0): young_lightskinned_male_diffuse2 and young_darkskinned_male_diffuse of MakeHuman. The hair painted on both is removed
(bald scalp); hairline, beard and brows become masks, so that every athlete can have his own.
"""
import pickle
import sys

import numpy as np
import scipy.sparse as sp
import scipy.sparse.linalg as spla
from PIL import Image
from scipy.ndimage import binary_dilation, distance_transform_edt, gaussian_filter, map_coordinates, zoom
from scipy.signal import fftconvolve
from scipy.spatial import cKDTree

import garments
import geom
import mh
import morphs
import weights
from part import Part, body_weights, split_seams, weld_of

W, H = 2048, 1024
SRC = 2048
HEAD, NECK, ARM, HAND, LEG, MOUTH = range(6)
SLEEVE_S, CUFF_L, HEM_S, SOCK_TOP = .238, .47, .676, .468


def arm_t(P, J):
    """distance along the arm from the shoulder joint (the arm of the bind pose is almost straight)"""
    NM = weights.NAMES
    t = np.full(len(P), -1.0)
    for s, sg in (("l", 1), ("r", -1)):
        a, b, c = J[NM.index(f"upperarm_{s}")], J[NM.index(f"lowerarm_{s}")], J[NM.index(f"hand_{s}")]
        la, lb = np.linalg.norm(b - a), np.linalg.norm(c - b)
        ta = (P - a) @ (b - a) / la
        tb = (P - b) @ (c - b) / lb
        near = np.linalg.norm(P - (a + np.clip(ta, 0, la)[:, None] * (b - a) / la), axis=1) < .13
        m = (P[:, 0] * sg > .16) & (near | (P[:, 0] * sg > .36)) & (P[:, 1] > .85)
        t[m] = np.where(ta < la, ta, la + np.maximum(tb, 0))[m]
    return t


def smoothstep(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def mesh():
    b = mh.base()
    ids = b.groups["body"]
    F, T = [b.faces[i] for i in ids], [b.fuvs[i] for i in ids]
    n = len(b.verts)
    P = morphs.typical()
    J, _ = morphs.joints(P)
    comps = geom.components(T, len(b.uvs))
    island = np.zeros(len(F), int)
    for k, c in enumerate(comps):
        island[c] = k
    # 0 main, 1 head, 2-3 hands, 4-5 feet, 6 mouth, 7-8 eye sockets
    C = np.array([P[list(f)].mean(0) for f in F])
    size = np.array([max(np.linalg.norm(P[f[i]] - P[f[(i + 1) % len(f)]]) for i in range(len(f))) for f in F])
    t = arm_t(C, J)
    region = np.full(len(F), -1)
    region[island == 1] = HEAD
    region[(island == 0) & (C[:, 1] > 1.53) & (np.abs(C[:, 0]) < .135)] = NECK
    region[(island == 0) & (t > .085)] = ARM
    region[(island == 2) | (island == 3)] = HAND
    region[(island == 0) & (C[:, 1] > .405) & (C[:, 1] < .845) & (t < 0) & (np.abs(C[:, 0]) < .34)] = LEG
    region[island == 6] = MOUTH
    # inner side of the eyelids: only the two first rows behind the edge of the lid
    rim = {i for k in np.nonzero(island == 1)[0] for i in F[k]}
    for _ in range(2):
        row = [k for k in np.nonzero(island >= 7)[0] if region[k] < 0 and any(i in rim for i in F[k])]
        region[row] = HEAD
        rim |= {i for k in row for i in F[k]}
    fine = ((region == HEAD) & (size > .0085) & (island == 1)) | ((region == NECK) & (size > .013)) | ((region == ARM) & (size > .017)) | (region == LEG)
    quads, S = geom.subdivide(F, n, smooth=True)
    em = {}
    # corners: child quads of the fine faces, polygons with the middle points of their fine neighbours for the others
    edge_fine = geom.edges_of(F)
    faces, fuv, reg = [], [], []
    uvs = [tuple(x) for x in b.uvs]
    uvid = {}

    def add_uv(key, value):
        if key not in uvid:
            uvid[key] = len(uvs)
            uvs.append(tuple(value))
        return uvid[key]

    for k, (f, u) in enumerate(zip(F, T)):
        if region[k] < 0:
            continue
        m = len(f)
        q = quads[4 * k:4 * k + 4] if m == 4 else None
        mids = []
        for i in range(m):
            a, c = u[i], u[(i + 1) % m]
            mids.append(add_uv((min(a, c), max(a, c)), (b.uvs[a] + b.uvs[c]) / 2))
        if fine[k] and q is not None:
            centre = add_uv(("f", k), b.uvs[list(u)].mean(0))
            for i in range(4):
                faces.append(q[i])
                fuv.append((u[i], mids[i], centre, mids[i - 1]))
                reg.append(region[k])
        else:
            poly, pu = [], []
            for i in range(m):
                a, c = f[i], f[(i + 1) % m]
                poly.append(a)
                pu.append(u[i])
                if any(fine[x] for x in edge_fine[(min(a, c), max(a, c))]):
                    poly.append(q[i][1])
                    pu.append(mids[i])
            # starts the fan on a middle point: better triangles
            s = next((i for i in range(len(poly)) if poly[i] >= n), 0)
            faces.append(tuple(poly[s:] + poly[:s]))
            fuv.append(tuple(pu[s:] + pu[:s]))
            reg.append(region[k])
    del em
    G, pos, tex = split_seams(faces, fuv)
    uv = np.array(uvs)[tex]
    M = S[pos]
    V = M @ morphs.reference()
    D = {}
    for k, d in morphs.deltas().items():
        g = M @ d
        if np.abs(g).max() > 1e-4:
            D[k] = g
    p = Part("skin", V, None, uv, weld_of(pos), M @ body_weights(), D, 0, faces=G)
    TP = p.P
    ta = arm_t(TP, J)
    reg = np.array(reg)
    vr = np.zeros(len(V), int)
    for f, r in zip(G, reg):
        vr[list(f)] = r
    # millimetres to push the skin inwards below each outfit, 0 at the border of the garment
    y = TP[:, 1]
    push_s = np.where((vr == ARM), smoothstep(SLEEVE_S - .008, SLEEVE_S - .05, ta) * 7, 0)
    push_s = np.where(vr == LEG, np.maximum(smoothstep(HEM_S + .012, HEM_S + .06, y) * 7, smoothstep(SOCK_TOP - .004, SOCK_TOP - .03, y) * 3), push_s)
    r = np.hypot(TP[:, 0], (TP[:, 2] + .02) * .9)
    neck_in = smoothstep(1.625, 1.585, y) * smoothstep(.066, .082, r)
    push_s = np.where(vr == NECK, neck_in * 7, push_s)
    push_l = np.where(vr == NECK, neck_in * 7, 0)
    wrist = J[weights.NAMES.index("hand_l")]
    la = arm_t(wrist[None], J)[0]
    push_l = np.where((vr == ARM) | (vr == HAND), smoothstep(la - .012, la - .05, ta) * 6 * (ta > 0), push_l)
    p.extra.update(region=vr, face_region=reg, push_s=push_s, push_l=push_l, arm=ta, wrist=la, pos=pos, tex=tex)
    print("skin vertices", len(V), "triangles by region", {n: int(sum(len(f) - 2 for f, r in zip(G, reg) if r == k)) for k, n in enumerate(("head", "neck", "arm", "hand", "leg", "mouth"))}, "wrist", la)
    atlas(p, comps, fuv, faces)
    with open(geom.work("skin.pkl"), "wb") as fh:
        pickle.dump(p, fh)
    return p


# ------------------------------------------------------------------ atlas

def atlas(p, comps, fuv, faces):
    """moves the pieces of the MakeHuman layout into 2048 x 1024: the head keeps its full resolution"""
    G, reg = p.faces, p.extra["face_region"]
    src = np.column_stack([p.uv[:, 0] * SRC, (1 - p.uv[:, 1]) * SRC])      # pixels of the source image
    pieces = geom.components(G, len(p.V))
    items = []
    for c in pieces:
        ids = np.unique([i for k in c for i in G[k]])
        r = np.bincount(reg[c]).argmax()
        items.append((r, ids))
    # head upright (the source is lying on its side)
    place = np.zeros((len(p.V), 2))
    head = [i for i in items if i[0] == HEAD and len(i[1]) > 1500][0]
    q = np.column_stack([SRC - src[head[1], 1], src[head[1], 0]])
    q -= q.min(0)
    hw, hh = np.ptp(q, axis=0)
    place[head[1]] = q + 5
    others = [i for i in items if i is not head]
    scale = {NECK: 1.0, ARM: 1.05, LEG: .82, HAND: 1.0, MOUTH: .35, HEAD: .35}
    sizes = []
    pts = []
    for r, ids in others:
        q = src[ids].copy()
        q -= q.min(0)
        pts.append(q * scale[r])
        sizes.append(np.ptp(q, axis=0) * scale[r])
    lo, hi, best = .3, 1.6, None
    for _ in range(18):
        m = (lo + hi) / 2
        # the head is a wall in the top left corner: skyline that starts under it
        pos = _pack_beside([(int(np.ceil(a * m)), int(np.ceil(b * m))) for a, b in sizes], int(hw) + 10, int(hh) + 10)
        if pos is None:
            hi = m
        else:
            lo, best = m, (m, pos)
    m, pos = best
    for (r, ids), q, (x, y) in zip(others, pts, pos):
        place[ids] = q * m + [x, y]
    p.extra["src"] = src
    p.uv = place / [W, H]
    p.extra["head_box"] = (5, 5, hw, hh)
    print("atlas: head", round(hw), "x", round(hh), "other pieces at", {k: round(v * m, 2) for k, v in scale.items()})


def _pack_beside(sizes, hw, hh, gap=8):
    order = sorted(range(len(sizes)), key=lambda i: (-sizes[i][1], -sizes[i][0]))
    sky = [(0, hh, hw), (hw, 0, W - hw)]
    pos = [None] * len(sizes)
    for i in order:
        w, h = sizes[i][0] + gap, sizes[i][1] + gap
        best = None
        for k in range(len(sky)):
            x = sky[k][0]
            if x + w > W:
                break
            y, j, left = 0, k, w
            while left > 0:
                y = max(y, sky[j][1])
                left -= sky[j][2]
                j += 1
            if y + h <= H and (best is None or (y + h, x) < best[:2]):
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
        sky = sorted(new)
    return pos


# ------------------------------------------------------------------ textures

def _source(name):
    im = Image.open(f"{mh.MH_DATA}/skins/textures/{name}.png").convert("RGB")
    return np.asarray(im).astype(np.float32) / 255


def _sample(img, xy):
    c = [xy[..., 1] - .5, xy[..., 0] - .5]
    return np.stack([map_coordinates(img[..., k], c, order=1, mode="nearest") for k in range(img.shape[2])], -1)


def _membrane(img, hole, valid, step=4):
    """smooth surface that fills `hole` from its border (Laplace equation on a reduced grid)"""
    h, w = hole.shape
    hs, ws = h // step, w // step
    crop = lambda a: a[:hs * step, :ws * step]
    known = crop(valid & ~hole).reshape(hs, step, ws, step).mean((1, 3))
    small = np.stack([(crop(img[..., k] * (valid & ~hole))).reshape(hs, step, ws, step).mean((1, 3)) for k in range(img.shape[2])], -1)
    small = small / np.maximum(known, 1e-6)[..., None]
    fixed = known > .5
    inside = crop(valid | hole).reshape(hs, step, ws, step).mean((1, 3)) > .01
    unknown = ~fixed & inside
    idx = -np.ones((hs, ws), int)
    idx[unknown] = np.arange(unknown.sum())
    n = unknown.sum()
    yy, xx = np.nonzero(unknown)
    rows, cols, vals, rhs, diag = [], [], [], np.zeros((n, img.shape[2])), np.zeros(n)
    for dy, dx in ((0, 1), (0, -1), (1, 0), (-1, 0)):
        y2, x2 = yy + dy, xx + dx
        ok = (y2 >= 0) & (y2 < hs) & (x2 >= 0) & (x2 < ws)
        ok[ok] &= inside[y2[ok], x2[ok]]
        i = np.nonzero(ok)[0]
        diag[i] += 1
        f = fixed[y2[i], x2[i]]
        rhs[i[f]] += small[y2[i[f]], x2[i[f]]]
        j = i[~f]
        rows.append(j); cols.append(idx[y2[j], x2[j]]); vals.append(-np.ones(len(j)))
    A = sp.csc_matrix((np.concatenate(vals + [diag + 1e-6]), (np.concatenate(rows + [np.arange(n)]), np.concatenate(cols + [np.arange(n)]))), shape=(n, n))
    lu = spla.splu(A)
    sol = small.copy()
    for k in range(img.shape[2]):
        sol[..., k][unknown] = lu.solve(rhs[:, k])
    out = np.stack([zoom(sol[..., k], step, order=1) for k in range(img.shape[2])], -1)
    full = img.copy()
    full[:hs * step, :ws * step] = np.where(crop(hole)[..., None], out[:hs * step, :ws * step], full[:hs * step, :ws * step])
    return full


def _signed(mask, P, valid, limit=.07):
    """signed distance in metres (measured in 3D) to the border of a mask, positive inside"""
    m = mask & valid
    edge = m & binary_dilation(valid & ~m, iterations=1)
    tree = cKDTree(P[edge][::2])
    d = np.zeros(mask.shape, np.float32)
    d[valid] = np.minimum(tree.query(P[valid], distance_upper_bound=limit)[0], limit)
    return np.where(m, d, -d)


def textures():
    with open(geom.work("skin.pkl"), "rb") as fh:
        p = pickle.load(fh)
    T, src_face = geom.triangles(p.faces)
    TP = p.P
    N = geom.vertex_normals(TP, p.faces, p.weld)
    px = p.uv * [W, H]
    reg = p.extra["region"].astype(float)
    valid, (A,) = geom.raster(T, px, (W, H), np.column_stack([p.extra["src"], TP, N, reg]))
    xy, P, NN, R = A[..., :2], A[..., 2:5], A[..., 5:8], np.round(A[..., 8])
    print("atlas filled", round(valid.mean(), 3))
    light, dark = _sample(_source("young_lightskinned_male_diffuse2"), xy), _sample(_source("young_darkskinned_male_diffuse"), xy)
    light[~valid], dark[~valid] = 0, 0
    x0, y0, hw, hh = (int(v) for v in p.extra["head_box"])
    box = np.zeros((H, W), bool)
    box[y0 - 5:y0 + hh + 5, x0 - 5:x0 + hw + 5] = True
    head = valid & box & (R == HEAD)
    # ---- hair of the photo -> hairline
    lum = dark @ np.array([.3, .59, .11], np.float32)
    soft = gaussian_filter(np.where(head, lum, 0), 7) / np.maximum(gaussian_filter(head.astype(np.float32), 7), .02)
    ax, y, z = np.abs(P[..., 0]), P[..., 1], P[..., 2]
    face = (z > .075) & (y < 1.838) | (y < 1.70) | ((ax > .0745) & (np.abs(z - .052) < .022) & (np.abs(y - 1.762) < .032))
    hair = head & (soft < .165) & ~face
    # both halves of the face get the same line
    c = x0 + hw / 2
    mirror = lambda a: a[:, np.clip((2 * c - np.arange(W) - 1).round().astype(int), 0, W - 1)]
    vote = gaussian_filter((hair.astype(np.float32) + mirror(hair)) / 2, 5)
    hair = head & (vote > .5)
    line = _signed(hair, P, head)
    line = gaussian_filter(np.where(head, line, 0), 2.5) / np.maximum(gaussian_filter(head.astype(np.float32), 2.5), .02)
    # ---- bald scalp
    hole = head & (line > -.019) & ~((z > .10) & (y < 1.845))
    hole_wide = binary_dilation(hole, iterations=3) & head
    fore = head & (y > 1.835) & (y < 1.866) & (ax < .05) & (z > .10)
    fy, fx = np.nonzero(fore)
    by0, by1, bx0, bx1 = fy.min() + 4, fy.max() - 4, fx.min() + 10, fx.max() - 10
    rng = np.random.default_rng(7)
    white = rng.standard_normal((H, W)).astype(np.float32)
    blend = gaussian_filter(binary_dilation(hole, iterations=9).astype(np.float32), 6)[..., None] * head[..., None]
    out = []
    for img in (light, dark):
        smooth = _membrane(img, hole_wide, head)
        # fine structure of the forehead without its pattern: white noise convolved with a windowed sample of it
        hp = img - np.stack([gaussian_filter(img[..., k], 6) for k in range(3)], -1)
        patch = hp[by0:by1, bx0:bx1]
        win = np.outer(np.hanning(patch.shape[0]), np.hanning(patch.shape[1]))
        fine = np.stack([fftconvolve(white, (patch[..., k] - patch[..., k].mean()) * win, mode="same") for k in range(3)], -1)
        fine *= patch.std((0, 1)) / np.maximum(fine[hole_wide].std(0), 1e-9)
        out.append(img * (1 - blend) + (smooth + fine) * blend)
    light, dark = out
    # ---- brows: footprint of real brow cards on the skin
    # (the blond brows of the light photo and the dark ones are flattened first)
    brow_zone = head & (np.abs(y - 1.817) < .0125) & (ax > .008) & (ax < .062) & (z > .10)
    zone = gaussian_filter(brow_zone.astype(np.float32), 6)[..., None]
    for k, img in enumerate((light, dark)):
        base = np.stack([gaussian_filter(img[..., c2], 11) for c2 in range(3)], -1)
        img[:] = np.where(head[..., None], img * (1 - zone * .75) + (base + (img - base) * .25) * zone * .75, img)
    # ---- beard: signed distance to the border of a full beard, drawn on the face
    beard = beard_mask(P, head)
    beard_line = _signed(beard, P, head, .05)
    beard_line = gaussian_filter(np.where(head, beard_line, 0), 3) / np.maximum(gaussian_filter(head.astype(np.float32), 3), .02)
    # moustache and chin grow thicker than the cheeks
    # ---- flush: blood close to the skin after an effort
    g = lambda cx, cy, cz, r: np.exp(-(((ax - cx) ** 2 + (y - cy) ** 2 + (z - cz) ** 2) / r ** 2))
    flush = np.clip(1.0 * g(.045, 1.752, .135, .030) + .85 * g(0, 1.742, .178, .020) + .8 * g(.080, 1.765, .055, .030) + .55 * g(0, 1.85, .15, .055) + .45 * g(.05, 1.70, .10, .05)
                    + .4 * g(0, 1.675, .15, .02), 0, 1) * head
    flush = np.where(R == NECK, .62, flush)
    flush = np.where(R == ARM, .30, flush)
    flush = np.where(R == HAND, .35, flush)
    flush = np.where(R == LEG, .32, flush)
    lips = lip_mask(light, P, head)
    # ---- relief: pores and wrinkles of the photos (dark = deep), without the large shading
    hl = light @ np.array([.25, .6, .15], np.float32)
    hd = dark @ np.array([.25, .6, .15], np.float32)
    v = valid.astype(np.float32)
    bp = lambda a, s0, s1: gaussian_filter(np.where(valid, a, 0), s0) / np.maximum(gaussian_filter(v, s0), .05) - gaussian_filter(np.where(valid, a, 0), s1) / np.maximum(gaussian_filter(v, s1), .05)
    rel = bp(hl, .7, 5) / .055 + .55 * bp(hd, .7, 5) / .040
    rel = np.tanh(rel * .8)
    rel[~valid] = 0
    inside = gaussian_filter(v, 3) > .97
    rel *= inside
    print("relief", rel[valid].std())
    maps = dict(light=light, dark=dark, scalp=line, beard=beard_line, flush=flush, lips=lips, relief=rel)
    for k, a in maps.items():
        maps[k] = geom.dilate(valid, a, 10).astype(np.float32)
    np.savez(geom.work("skin_maps.npz"), valid=valid, P=P.astype(np.float32), N=NN.astype(np.float32), region=np.where(valid, R, -1), **maps)


def beard_mask(P, head):
    """area of a full beard on the typical face (landmarks measured on the mesh)"""
    ax, y, z = np.abs(P[..., 0]), P[..., 1], P[..., 2]
    # upper border on the cheek: from the side burn (in front of the ear) to the corner of the moustache
    zc = np.array([.055, .066, .080, .100, .122, .140, .150, .158])
    yc = np.array([1.800, 1.785, 1.7475, 1.7265, 1.7195, 1.7195, 1.7225, 1.7275])
    upper = np.interp(z, zc, yc)
    back = np.interp(y, [1.66, 1.70, 1.72, 1.74, 1.77, 1.80], [.045, .048, .054, .0615, .0625, .0625])      # behind this line: neck and ear
    low = np.interp(z, [.04, .07, .09, .12, .15], [1.695, 1.683, 1.672, 1.655, 1.648])
    m = head & (y < upper) & (z > back) & (y > low)
    # moustache: under the nose, not in the nostrils
    m |= head & (ax < .030) & (y < 1.7255) & (y > 1.70) & (z > .13)
    # lips and the small bare area on both sides under the lower lip
    lip = ((ax / .0275) ** 2 + ((y - 1.7050) / np.where(y > 1.705, .0108, .0128)) ** 2 < 1) & (z > .13)
    m &= ~lip
    m &= ~((np.hypot((ax - .0135) / .0085, (y - 1.6885) / .0048) < 1) & (z > .13))
    return m


def lip_mask(light, P, head):
    ax, y, z = np.abs(P[..., 0]), P[..., 1], P[..., 2]
    red = (light[..., 0] - light[..., 1]) / np.maximum(light[..., 0], .05)
    m = smoothstep(.30, .42, gaussian_filter(red, 1.5)) * head * (ax < .034) * (np.abs(y - 1.705) < .017) * (z > .12)
    return gaussian_filter(m.astype(np.float32), 1.2)


if __name__ == "__main__":
    for step in (sys.argv[1:] or ["mesh", "textures"]):
        {"mesh": mesh, "textures": textures}[step]()
