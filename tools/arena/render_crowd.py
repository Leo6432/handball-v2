"""Spectators of the hall: renders the people of PEOPLE in every pose and packs them in the atlas of src/render/arena/crowd.ts.

    render_crowd.py person <i>[:<view>] ...   renders the sprites of these people  -> $ARENA_WORK/crowd/<i>_<view>.npz
    render_crowd.py all                    the same for everybody, one short job per view, through tools/dev/slot
    render_crowd.py pack                   -> public/assets/arena/crowd.webp (colour + alpha), crowd_mask.webp, crowd.json
    render_crowd.py preview <i> <file>     one picture with every pose of a person

Colours of the clothes: the garments are rendered in light grey; at run time each spectator gets his own colours through the mask
(red = shirt, green = scarf or second colour, blue = hair), so few people give a big crowd without visible repetition, and supporters wear the
colours of their team. No brand and no logo: the printed shirts of MakeHuman are not used.
"""
import json
import os
import sys

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import people  # noqa: E402

WORK = os.path.join(os.environ.get("ARENA_WORK", "/tmp/claude-0/s/692326871268/scratchpad/arena"), "crowd")
OUT = os.environ.get("ARENA_OUT", os.path.join(people.HERE, "../../public/assets/arena"))
SCALE = 100  # pixels per metre in the atlas
OVER = 2  # supersampling
SAMPLES = int(os.environ.get("SAMPLES", "36"))
ELEVATION = 7.0  # the cameras look slightly down on the first rows
VIEWS = {"front": 0.0, "side": 48.0, "back": 180.0}
# name of the pose cell, function of people.POSES, arguments ('v' = variant chosen by the person), views
CELLS = [
    ("sit", ("sit", "sit"), "fsb"), ("sit2", ("sit", "sit2"), "fs"), ("clap0", ("sit_clap", False, "clap"), "fs"), ("clap1", ("sit_clap", True, "clap"), "fs"),
    ("sad", ("sit_sad", "sad"), "fs"), ("up", ("up_idle", "up"), "fs"), ("upclap0", ("up_clap", False, "upclap"), "fsb"), ("upclap1", ("up_clap", True, "upclap"), "fs"),
    ("cheer", ("cheer", "cheer"), "fsb"), ("cheer2", ("cheer", "cheer2"), "fs"),
]
AFR, ASI, CAU = (1, 0, 0), (0, 1, 0), (0, 0, 1)
MIX, LAT = (0.5, 0.0, 0.5), (0.1, 0.15, 0.75)
WHITE = (0.74, 0.74, 0.74)


def top(garment, **k):
    """upper garment that takes the first tint"""
    return (f"clothes/{garment}", [0], {"kind": "cloth", "mask": "R", "base": WHITE, **k}, k.pop("inflate", 0.0))


def jeans(tint=(1, 1, 1), grey=0.0, garment="male_casualsuit06", comp=1):
    return (f"clothes/{garment}", [comp], {"kind": "cloth", "texture": True, "tint": tint, "grey": grey, "wrinkle": 0.3}, 0.0)


def shoes(kind="shoes05", tint=(0.9, 0.9, 0.9)):
    return (f"clothes/{kind}", None, {"kind": "shoes", "tint": tint}, 0.0)


def jacket(base, shirt=WHITE):
    """open jacket: own dark colour, the shirt below takes the tint"""
    g = "clothes/male_casualsuit05"
    return [(g, [0], {"kind": "cloth", "base": base, "rough": 0.75}, 0.0), (g, [2, 3], {"kind": "cloth", "mask": "R", "base": shirt}, 0.0)]


BLACK, DENIM, SAND, GREYJ = (0.18, 0.18, 0.2), (1, 1, 1), (2.3, 1.75, 1.2), (0.75, 0.75, 0.75)


def man(age, race, skin, hair, color, height, clothes, weight=0.5, muscle=0.55, **k):
    return dict(gender="male", age=age, race=race, skin=skin, hair=hair, hair_color=color, height=height, clothes=clothes, weight=weight, muscle=muscle, **k)


def woman(age, race, skin, hair, color, height, clothes, weight=0.48, muscle=0.42, **k):
    return dict(gender="female", age=age, race=race, skin=skin, hair=hair, hair_color=color, height=height, clothes=clothes, weight=weight, muscle=muscle, **k)


JERSEY = dict(pattern="second", second=True)
PEOPLE = [
    # men
    man(1.05, CAU, "mL1", "short02", "brown", 1.80, [top("male_casualsuit06", **JERSEY), jeans(), shoes()], poses=dict(sit=0, sit2=1, clap=0, sad=0, up=0, upclap=0, cheer=0, cheer2=4), beard=0.35),
    man(1.10, CAU, "mL2", "short04", "darkbrown", 1.84, [top("male_casualsuit02"), jeans(BLACK, 0.8), shoes("shoes06")], scarf=True, poses=dict(sit=2, sit2=4, clap=1, sad=1, up=1, upclap=2, cheer=3, cheer2=1)),
    man(1.00, LAT, "mL3", "short03", "lightbrown", 1.76, [top("male_casualsuit02", inflate=0.012, wrinkle=0.9), jeans(GREYJ, 0.3), shoes()], poses=dict(sit=4, sit2=0, clap=2, sad=3, up=3, upclap=1, cheer=5, cheer2=2), muscle=0.45),
    man(1.45, CAU, "mM1", "short02", "darkbrown", 1.79, [top("male_casualsuit03", pattern="check"), jeans(), shoes("shoes01")], weight=0.72, beard=0.75, poses=dict(sit=1, sit2=5, clap=0, sad=2, up=2, upclap=0, cheer=4, cheer2=0)),
    man(1.50, CAU, "mM2", None, "darkbrown", 1.83, [top("male_casualsuit06", **JERSEY), jeans(BLACK, 0.9), shoes()], weight=0.66, muscle=0.7, scarf=True, beard=0.95, poses=dict(sit=0, sit2=3, clap=1, sad=0, up=0, upclap=1, cheer=1, cheer2=3)),
    man(1.85, CAU, "mO1", "short04", "grey", 1.74, [*jacket((0.055, 0.062, 0.08)), jeans(SAND, 0.75), shoes("shoes04")], weight=0.6, poses=dict(sit=3, sit2=0, clap=0, sad=3, up=1, upclap=0, cheer=5, cheer2=4)),
    man(2.00, CAU, "mO2", None, "white", 1.72, [top("male_casualsuit03", pattern="stripes"), jeans(GREYJ, 0.9), shoes("shoes01")], weight=0.68, cap=True, poses=dict(sit=1, sit2=2, clap=2, sad=1, up=2, upclap=0, cheer=4, cheer2=0)),
    man(1.05, AFR, "mD1", "short01", "black", 1.83, [top("male_casualsuit06", **JERSEY), jeans(), shoes()], muscle=0.7, poses=dict(sit=5, sit2=0, clap=0, sad=2, up=0, upclap=1, cheer=1, cheer2=0)),
    man(1.40, AFR, "mD2", None, "black", 1.78, [top("male_casualsuit02"), jeans(BLACK, 0.9), shoes()], weight=0.58, beard=0.7, poses=dict(sit=2, sit2=6, clap=1, sad=0, up=1, upclap=2, cheer=4, cheer2=5)),
    man(1.05, ASI, "mL3", "short01", "black", 1.74, [top("male_casualsuit02", inflate=0.014, wrinkle=1.0), jeans((0.6, 0.6, 0.65), 0.3), shoes("shoes06")], skin_tint=(0.95, 0.88, 0.76), muscle=0.4, poses=dict(sit=4, sit2=1, clap=2, sad=3, up=3, upclap=0, cheer=0, cheer2=2)),
    man(1.15, MIX, "mL1", "short01", "black", 1.81, [top("male_casualsuit06"), jeans(), shoes()], skin_tint=(0.60, 0.46, 0.36), beard=0.6, scarf=True, poses=dict(sit=0, sit2=2, clap=0, sad=1, up=0, upclap=2, cheer=3, cheer2=1)),
    man(1.40, ASI, "mM1", "short02", "black", 1.73, [top("male_casualsuit03", pattern="stripes"), jeans(BLACK, 0.8), shoes("shoes03")], skin_tint=(0.93, 0.86, 0.74), poses=dict(sit=6, sit2=1, clap=1, sad=0, up=2, upclap=0, cheer=5, cheer2=4)),
    man(0.42, CAU, "mL2", "short03", "blond", 1.42, [top("male_casualsuit06", **JERSEY), jeans(), shoes()], muscle=0.4, scarf=True, poses=dict(sit=0, sit2=2, clap=1, sad=1, up=0, upclap=1, cheer=0, cheer2=1)),
    man(1.00, CAU, "mL1", None, "brown", 1.86, [top("male_casualsuit02"), jeans(DENIM), shoes()], cap=True, muscle=0.65, beard=0.5, poses=dict(sit=6, sit2=4, clap=0, sad=0, up=1, upclap=1, cheer=2, cheer2=1)),
    man(1.80, AFR, "mD3", None, "grey", 1.76, [*jacket((0.10, 0.085, 0.065)), jeans(BLACK, 0.8), shoes("shoes04")], weight=0.56, beard=0.4, poses=dict(sit=1, sit2=3, clap=0, sad=2, up=2, upclap=0, cheer=4, cheer2=5)),
    man(1.30, LAT, "mM2", "short04", "black", 1.77, [*jacket((0.035, 0.035, 0.04)), jeans(), shoes("shoes03")], skin_tint=(0.86, 0.74, 0.62), beard=0.95, poses=dict(sit=2, sit2=5, clap=1, sad=1, up=0, upclap=2, cheer=1, cheer2=4)),
    # women
    woman(1.05, CAU, "fL1", "long01", "brown", 1.68, [top("female_casualsuit01"), jeans(garment="female_casualsuit01"), shoes()], poses=dict(sit=0, sit2=5, clap=0, sad=0, up=0, upclap=0, cheer=1, cheer2=5)),
    woman(1.00, CAU, "fL2", "ponytail01", "blond", 1.72, [top("female_casualsuit01", **JERSEY), jeans(BLACK, 0.9, "female_casualsuit01"), shoes()], scarf=True, poses=dict(sit=2, sit2=4, clap=1, sad=1, up=3, upclap=2, cheer=3, cheer2=0)),
    woman(1.45, CAU, "fM1", "bob02", "blond", 1.66, [top("female_elegantsuit01"), jeans(BLACK, 0.9), shoes("shoes03")], weight=0.56, poses=dict(sit=1, sit2=0, clap=2, sad=3, up=2, upclap=0, cheer=5, cheer2=4)),
    woman(1.40, CAU, "fM2", "bob01", "darkbrown", 1.70, [*jacket((0.20, 0.022, 0.03)), jeans(), shoes("shoes04")], poses=dict(sit=5, sit2=2, clap=0, sad=0, up=1, upclap=1, cheer=4, cheer2=1)),
    woman(1.90, CAU, "fO1", "bob02", "white", 1.61, [top("male_casualsuit02", inflate=0.008, wrinkle=0.8), jeans(GREYJ, 0.9), shoes("shoes04")], weight=0.6, scarf=True, poses=dict(sit=2, sit2=1, clap=1, sad=1, up=2, upclap=0, cheer=5, cheer2=3)),
    woman(1.05, AFR, "fD1", "braid01", "black", 1.70, [top("female_casualsuit01", **JERSEY), jeans(garment="female_casualsuit01"), shoes()], poses=dict(sit=0, sit2=4, clap=0, sad=2, up=3, upclap=1, cheer=0, cheer2=1)),
    woman(1.15, AFR, "fD1", "afro01", "black", 1.66, [top("male_casualsuit02"), jeans(BLACK, 0.8), shoes()], skin_tint=(1.5, 1.4, 1.3), weight=0.55, poses=dict(sit=1, sit2=5, clap=2, sad=0, up=0, upclap=2, cheer=1, cheer2=2)),
    woman(1.00, ASI, "fL3", "long01", "black", 1.63, [top("male_casualsuit02", inflate=0.013, wrinkle=1.0), jeans((0.7, 0.7, 0.75), 0.3), shoes()], skin_tint=(0.97, 0.91, 0.81), poses=dict(sit=4, sit2=2, clap=1, sad=1, up=3, upclap=0, cheer=5, cheer2=0)),
    woman(0.45, CAU, "fL2", "ponytail01", "lightbrown", 1.38, [top("female_casualsuit01", **JERSEY), jeans(garment="female_casualsuit01"), shoes()], poses=dict(sit=0, sit2=2, clap=0, sad=1, up=0, upclap=1, cheer=1, cheer2=0)),
    woman(2.00, CAU, "fO2", "short03", "grey", 1.62, [top("female_elegantsuit01", pattern="stripes"), jeans(BLACK, 0.9), shoes("shoes03")], weight=0.66, poses=dict(sit=1, sit2=3, clap=2, sad=3, up=2, upclap=0, cheer=4, cheer2=5)),
    woman(1.35, MIX, "fM1", "ponytail01", "black", 1.69, [*jacket((0.03, 0.045, 0.09)), jeans(), shoes()], skin_tint=(0.62, 0.48, 0.38), scarf=True, bulk=0.035, poses=dict(sit=5, sit2=0, clap=0, sad=0, up=1, upclap=1, cheer=3, cheer2=4)),
    woman(1.10, CAU, "fL3", "braid01", "red", 1.74, [top("male_casualsuit02", pattern="stripes"), jeans(DENIM), shoes("shoes06")], poses=dict(sit=6, sit2=1, clap=1, sad=2, up=0, upclap=2, cheer=0, cheer2=2)),
]


def second_zone(person):
    """sleeves and flanks of a jersey take the second colour of the team"""
    for p in person.static:
        if p.look.get("second"):
            w = p.w[:, [people.B[n] for n in ("upperarm_l", "upperarm_r", "upperarm_twist_l", "upperarm_twist_r")]].sum(1)
            x = np.abs(p.verts[:, 0]) / np.abs(p.verts[:, 0][w < 0.3]).max()
            flank = np.clip((x - 0.80) / 0.03, 0, 1)
            p.attr["second"] = np.clip(np.maximum((w - 0.55) / 0.12, flank), 0, 1)


def pose_args(spec, cell):
    f = cell[1]
    return (f[0], *[spec["poses"][a] if isinstance(a, str) else a for a in f[1:]])


def grid(n, columns, cell):
    """centres of the cells of a sheet, metres from the centre of the picture"""
    rows = -(-n // columns)
    return [((i % columns - (columns - 1) / 2) * cell[0], ((rows - 1) / 2 - i // columns) * cell[1]) for i in range(n)], rows


def render_sheet(person, cells, view, path, over=OVER, samples=SAMPLES, columns=5):
    """renders the cells side by side; returns the two linear pictures and the pixel of the origin of each cell"""
    import bpy
    import blend
    from mathutils import Vector

    blend.reset()
    cell = (1.55, 2.75)
    centres, rows = grid(len(cells), columns, cell)
    e, turn = np.radians(ELEVATION), VIEWS[view]
    right, up = np.array([1.0, 0, 0]), np.array([0, np.sin(e), np.cos(e)])
    objects = []
    for (x, y), c in zip(centres, cells):
        off = right * x + up * (y - 1.15)
        for part, verts in person.meshes(pose_args(person.spec, c)):
            objects.append((blend.add_mesh(part, verts, blend.material(part), off, turn), part))
    blend.court_world(turn)
    sc = blend.cycles(samples)
    cam = bpy.data.cameras.new("c")
    cam.type = "ORTHO"
    w, h = columns * cell[0], rows * cell[1]
    sc.render.resolution_x, sc.render.resolution_y = round(w * SCALE * over), round(h * SCALE * over)
    cam.ortho_scale = max(w, h)
    ob = bpy.data.objects.new("c", cam)
    ob.location = Vector((0, -np.cos(e), np.sin(e))) * 30
    ob.rotation_euler = (Vector((0, 0, 0)) - ob.location).to_track_quat("-Z", "Y").to_euler()
    bpy.context.collection.objects.link(ob)
    sc.camera = ob
    out = []
    for k in ("beauty", "mask"):
        if k == "mask":
            for o, part in objects:
                o.data.materials[0] = blend.mask_material(part)
            sc.cycles.samples = 12
        f = f"{path}_{k}.exr"
        sc.render.filepath = f
        bpy.ops.render.render(write_still=True)
        out.append(blend.read_exr(f))
        os.remove(f)
    k = SCALE * over
    origins = [((x + w / 2) * k, (h / 2 - (y - 1.15)) * k) for x, y in centres]
    return out[0], out[1], origins, (cell[0] * k, cell[1] * k), centres


def half(a):
    """box filter by OVER, on premultiplied colours"""
    h, w = a.shape[0] // OVER * OVER, a.shape[1] // OVER * OVER
    return a[:h, :w].reshape(h // OVER, OVER, w // OVER, OVER, -1).mean((1, 3))


def render_person(i, views=tuple(VIEWS)):
    os.makedirs(WORK, exist_ok=True)
    person = people.Person(PEOPLE[i])
    second_zone(person)
    for view in views:
        cells = [c for c in CELLS if view[0] in c[2]]
        beauty, mask, origins, cell, _ = render_sheet(person, cells, view, os.path.join(WORK, f"tmp{i}{view}"))
        beauty, mask = half(beauty), half(mask)
        out = {}
        for c, (ox, oy) in zip(cells, origins):
            ox, oy = ox / OVER, oy / OVER
            x0, x1 = round(ox - cell[0] / OVER / 2), round(ox + cell[0] / OVER / 2)
            y1 = min(beauty.shape[0], round(oy + 0.22 * SCALE))
            y0 = max(0, y1 - round(cell[1] / OVER))
            a = beauty[y0:y1, x0:x1]
            ys, xs = np.nonzero(a[:, :, 3] > 0.04)
            t, b, l, r = ys.min(), ys.max() + 1, xs.min(), xs.max() + 1
            out[c[0]] = np.concatenate([a[t:b, l:r], mask[y0:y1, x0:x1][t:b, l:r, :3]], 2).astype(np.float16)
            out[c[0] + "_o"] = np.array([ox - x0 - l, oy - y0 - t])  # origin of the person inside the picture, pixels
        np.savez_compressed(os.path.join(WORK, f"{i}_{view}.npz"), **out)
        print(i, view, {k: v.shape for k, v in out.items() if not k.endswith("_o")}, flush=True)


# ------------------------------------------------------------------ atlas

def srgb(x):
    x = np.clip(x, 0, 1)
    return np.where(x <= 0.0031308, x * 12.92, 1.055 * x ** (1 / 2.4) - 0.055)


def bleed(rgb, a, steps=10):
    """spreads the colour of the edges in the transparent zone: no dark halo with the mipmaps. rgb is premultiplied"""
    from scipy.ndimage import uniform_filter
    known = np.clip(a, 0, 1)[..., None]
    out = np.where(known > 0.02, rgb / np.maximum(known, 0.02), 0)
    acc, w = rgb.copy(), known.copy()
    filled = known[..., 0] > 0.35
    for k in range(steps):
        size = 3 if k < 4 else 7
        acc = uniform_filter(acc, (size, size, 1))
        w = uniform_filter(w, (size, size, 1))
        new = (w[..., 0] > 1e-4) & ~filled
        out[new] = (acc / np.maximum(w, 1e-4))[new]
        filled |= new
    out[~filled] = rgb[a > 0.5].reshape(-1, rgb.shape[2]).mean(0) if (a > 0.5).any() else 0
    return out


def pack(width=4096, height=2048, pad=3, exposure=1.0, back_scale=0.62):
    from PIL import Image
    items = []
    for i in range(len(PEOPLE)):
        for view in VIEWS:
            f = os.path.join(WORK, f"{i}_{view}.npz")
            if not os.path.exists(f):
                continue
            z = np.load(f)
            for c in CELLS:
                if view[0] in c[2]:
                    items.append((i, c[0], view, z[c[0]].astype(np.float32), z[c[0] + "_o"]))
    # shelves, tallest first
    k = float(os.environ.get("SHRINK", "1"))
    while True:
        rects, x, y, shelf = [], pad, pad, 0
        sized = []
        for it in items:
            s = k * (back_scale if it[2] == "back" else 1.0)
            h, w = it[3].shape[:2]
            sized.append((max(4, round(w * s)), max(4, round(h * s)), s))
        order = sorted(range(len(items)), key=lambda q: -sized[q][1])
        place = {}
        for q in order:
            w, h, _ = sized[q]
            if x + w + pad > width:
                x, y, shelf = pad, y + shelf + pad, 0
            place[q] = (x, y)
            x += w + pad
            shelf = max(shelf, h)
        used = y + shelf + pad
        if used <= height:
            break
        k *= 0.985
    print("sprites", len(items), "scale", round(k, 3), "used height", used)
    color, mask = np.zeros((height, width, 4), np.float32), np.zeros((height, width, 3), np.float32)
    meta = {"size": [width, height], "poses": [c[0] for c in CELLS], "views": list(VIEWS), "people": [], "sprites": []}
    for p in PEOPLE:
        meta["people"].append({"sex": p["gender"][0], "age": p["age"], "height": p["height"], "scarf": int(bool(p.get("scarf"))), "cap": int(bool(p.get("cap"))),
                               "jersey": int(any(c[2].get("second") for c in p["clothes"]))})
    for q, (i, cell, view, im, o) in enumerate(items):
        w, h, s = sized[q]
        x, y = place[q]
        im = np.stack([np.asarray(Image.fromarray(im[:, :, c]).resize((w, h), Image.LANCZOS if s < 0.9 else Image.BICUBIC) if (w, h) != (im.shape[1], im.shape[0]) else Image.fromarray(im[:, :, c]))
                       for c in range(7)], 2)
        a = np.clip(im[:, :, 3], 0, 1)
        grow = pad - 1
        big = np.pad(im, ((grow, grow), (grow, grow), (0, 0)))
        ab = np.pad(a, grow)
        rgb = bleed(np.concatenate([big[:, :, :3], big[:, :, 4:7]], 2), ab)
        ys, xs = slice(y - grow, y + h + grow), slice(x - grow, x + w + grow)
        color[ys, xs, :3] = srgb(rgb[:, :, :3] * exposure)
        color[ys, xs, 3] = ab
        mask[ys, xs] = np.clip(rgb[:, :, 3:6], 0, 1)
        sc = SCALE * s
        meta["sprites"].append([i, [c[0] for c in CELLS].index(cell), list(VIEWS).index(view), x, y, w, h, round(float(o[0] * s - 0), 1), round(float(o[1] * s), 1), round(sc, 2)])
    os.makedirs(OUT, exist_ok=True)
    im = Image.fromarray((np.clip(color, 0, 1) * 255 + 0.5).astype(np.uint8), "RGBA")
    im.save(os.path.join(OUT, "crowd.webp"), quality=80, method=6, exact=True, alpha_quality=80)
    im.resize((width // 2, height // 2), Image.BOX).save(os.path.join(OUT, "crowd_small.webp"), quality=80, method=6, exact=True, alpha_quality=80)
    m = Image.fromarray((np.clip(mask, 0, 1) * 255 + 0.5).astype(np.uint8), "RGB").resize((width // 2, height // 2), Image.BOX)
    m.save(os.path.join(OUT, "crowd_mask.webp"), quality=72, method=6)
    json.dump(meta, open(os.path.join(OUT, "crowd.json"), "w"), separators=(",", ":"))
    for f in ("crowd.webp", "crowd_small.webp", "crowd_mask.webp", "crowd.json"):
        print(f, os.path.getsize(os.path.join(OUT, f)) // 1024, "KB")


def preview(i, path, samples=10, over=1):
    from PIL import Image
    person = people.Person(PEOPLE[i])
    second_zone(person)
    rows = []
    for view in ("front", "side"):
        b, m, *_ = render_sheet(person, CELLS, view, path, over=over, samples=samples, columns=10)
        bg = np.array([0.05, 0.055, 0.07])
        tint = np.array([[0.05, 0.12, 0.6]]) if i % 2 else np.array([[0.7, 0.05, 0.05]])
        r, g = m[:, :, :1], m[:, :, 1:2]
        c = b[:, :, :3] * (1 - r + r * tint * 1.4) * (1 - g + g * np.array([[0.9, 0.7, 0.05]]) * 1.4)
        rows.append(c + bg * (1 - b[:, :, 3:4]))
    Image.fromarray((srgb(np.concatenate(rows)) * 255).astype(np.uint8)).save(path)


if __name__ == "__main__":
    cmd = sys.argv[1]
    if cmd == "person":
        for a in sys.argv[2:]:
            i, _, view = a.partition(":")
            render_person(int(i), (view,) if view else tuple(VIEWS))
    elif cmd == "all":
        import subprocess
        slot = os.path.join(people.HERE, "../dev/slot")
        for i in range(len(PEOPLE)):
            for view in VIEWS:
                if not os.path.exists(os.path.join(WORK, f"{i}_{view}.npz")):
                    subprocess.run([slot, sys.executable, os.path.abspath(__file__), "person", f"{i}:{view}"], check=True, stdout=subprocess.DEVNULL)
                    print(i, view, flush=True)
    elif cmd == "pack":
        pack()
    elif cmd == "preview":
        preview(int(sys.argv[2]), sys.argv[3], *(int(x) for x in sys.argv[4:]))
