"""Blender side of the people of the hall: meshes, materials and lights for Cycles (used by render_crowd.py and build_staff.py)."""
import os

import bpy
import numpy as np

import mh
import people

CLOTH = os.path.join(mh.MH_DATA, "clothes")


def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    _materials.clear()
    _images.clear()


def to_blender(v):
    v = np.asarray(v, float)
    return np.stack([v[:, 0], -v[:, 2], v[:, 1]], 1)


def add_mesh(part, verts, material, offset=(0, 0, 0), turn=0.0):
    """turn: degrees about the vertical axis, before the offset (Blender axes)"""
    t = np.radians(turn)
    v = to_blender(verts)
    x, y = v[:, 0].copy(), v[:, 1].copy()
    v[:, 0], v[:, 1] = x * np.cos(t) - y * np.sin(t), x * np.sin(t) + y * np.cos(t)
    v += np.asarray(offset, float)
    me = bpy.data.meshes.new(part.name)
    sizes = np.array([len(f) for f in part.faces], dtype=np.int32)
    loops = np.concatenate([np.asarray(f, dtype=np.int32) for f in part.faces])
    me.vertices.add(len(v))
    me.vertices.foreach_set("co", v.astype(np.float32).ravel())
    me.loops.add(len(loops))
    me.loops.foreach_set("vertex_index", loops)
    me.polygons.add(len(sizes))
    me.polygons.foreach_set("loop_start", np.concatenate([[0], np.cumsum(sizes)[:-1]]).astype(np.int32))
    if part.fuvs and part.fuvs[0] is not None and len(part.uvs):
        layer = me.uv_layers.new(name="uv")
        uv = np.asarray(part.uvs, dtype=np.float32)[np.concatenate([np.asarray(f, dtype=np.int32) for f in part.fuvs])]
        layer.data.foreach_set("uv", uv.ravel())
    a = me.attributes.new("bind", "FLOAT_VECTOR", "POINT")
    a.data.foreach_set("vector", np.asarray(part.verts, dtype=np.float32).ravel())
    for k, x in part.attr.items():
        a = me.attributes.new(k, "FLOAT", "POINT")
        a.data.foreach_set("value", np.asarray(x, dtype=np.float32))
    me.update(calc_edges=True)
    me.polygons.foreach_set("use_smooth", np.ones(len(sizes), dtype=bool))
    ob = bpy.data.objects.new(part.name, me)
    bpy.context.collection.objects.link(ob)
    me.materials.append(material)
    return ob


# ------------------------------------------------------------------ materials

_materials, _images = {}, {}


def image(path, color=True):
    if path not in _images:
        im = bpy.data.images.load(path)
        if not color:
            im.colorspace_settings.name = "Non-Color"
        _images[path] = im
    return _images[path]


class Nodes:
    """few helpers to write node trees like formulas"""

    def __init__(self, material):
        material.use_nodes = True
        self.t = material.node_tree
        self.out = [n for n in self.t.nodes if n.type == "OUTPUT_MATERIAL"][0]
        self.bsdf = [n for n in self.t.nodes if n.type == "BSDF_PRINCIPLED"][0]

    def node(self, kind, **inputs):
        n = self.t.nodes.new(kind)
        for k, v in inputs.items():
            self.set(n, k, v)
        return n

    def set(self, n, k, v):
        s = n.inputs[int(k[1:])] if k[0] == "_" and k[1:].isdigit() else n.inputs[k.replace("_", " ")]
        if hasattr(v, "links"):
            self.t.links.new(v, s)
        else:
            s.default_value = v

    def tex(self, path, color=True, out="Color"):
        n = self.t.nodes.new("ShaderNodeTexImage")
        n.image = image(path, color)
        return n.outputs[out]

    def attr(self, name, out="Fac"):
        n = self.t.nodes.new("ShaderNodeAttribute")
        n.attribute_name = name
        return n.outputs[out]

    def math(self, op, a, b=0.0, clamp=False):
        n = self.t.nodes.new("ShaderNodeMath")
        n.operation, n.use_clamp = op, clamp
        self.set(n, "_0", a)
        self.set(n, "_1", b)
        return n.outputs[0]

    def mix(self, f, a, b, mode="MIX"):
        n = self.t.nodes.new("ShaderNodeMix")
        n.data_type, n.blend_type = "RGBA", mode
        self.set(n, "_0", f)
        self.set(n, "_6", a)
        self.set(n, "_7", b)
        return n.outputs[2]

    def split(self, v):
        n = self.t.nodes.new("ShaderNodeSeparateXYZ")
        self.set(n, "_0", v)
        return n.outputs

    def noise(self, v, scale, detail=2.0, rough=0.5):
        n = self.node("ShaderNodeTexNoise", Scale=scale, Detail=detail, Roughness=rough)
        self.set(n, "Vector", v)
        return n.outputs[0]


def rgba(c):
    return (*c, 1.0) if len(c) == 3 else tuple(c)


HAIR = {"black": (0.012, 0.010, 0.010), "darkbrown": (0.040, 0.022, 0.014), "brown": (0.095, 0.050, 0.026), "lightbrown": (0.20, 0.115, 0.058),
        "blond": (0.46, 0.31, 0.15), "red": (0.24, 0.075, 0.022), "grey": (0.30, 0.29, 0.28), "white": (0.62, 0.61, 0.59)}


def material(part):
    """realistic look of a part; part.look is described in render_crowd.py"""
    look = part.look
    key = repr((part.name if look["kind"] not in ("skin", "eyes", "eyebrows", "teeth") else "", sorted((k, repr(v)) for k, v in look.items() if k not in ("clothes",))))
    if key in _materials:
        return _materials[key]
    m = bpy.data.materials.new(part.name)
    n = Nodes(m)
    b, kind = n.bsdf, look["kind"]
    if kind == "skin":
        path = os.path.join(mh.MH_DATA, "skins/textures", people.SKINS[look["skin"]] + ".png")
        c = n.mix(1.0, n.tex(path), rgba(look.get("skin_tint", (1, 1, 1))), "MULTIPLY")
        hair = rgba([x * 0.55 for x in HAIR[look.get("hair_color", "brown")]])
        if look.get("beard"):
            grain = n.math("ADD", n.math("MULTIPLY", n.noise(n.attr("bind", "Vector"), 900.0), 0.7), 0.55)
            c = n.mix(n.math("MULTIPLY", n.math("MULTIPLY", n.attr("beard"), look["beard"]), grain, True), c, hair)
        n.set(b, "Base_Color", c)
        n.set(b, "Roughness", 0.5)
        n.set(b, "Subsurface_Weight", 0.12)
        b.inputs["Subsurface Radius"].default_value = (0.012, 0.004, 0.002)
        b.inputs["Subsurface Scale"].default_value = 1.0
    elif kind == "eyes":
        # the texture of the cornea is transparent: without its alpha the eyes look black
        f = os.path.join(mh.MH_DATA, "eyes/materials", look.get("eye", "brown") + "_eye.png")
        n.set(b, "Base_Color", n.tex(f))
        n.set(b, "Alpha", n.tex(f, out="Alpha"))
        n.set(b, "Roughness", 0.15)
    elif kind == "teeth":
        n.set(b, "Base_Color", (0.62, 0.58, 0.52, 1))
        n.set(b, "Roughness", 0.3)
    elif kind == "eyebrows":
        f = look.get("brow", "eyebrow001")
        n.set(b, "Base_Color", rgba([x * 0.7 for x in HAIR[look.get("hair_color", "brown")]]))
        n.set(b, "Alpha", n.tex(os.path.join(mh.MH_DATA, "eyebrows", f, f + ".png"), out="Alpha"))
        n.set(b, "Roughness", 0.8)
    elif kind == "hair":
        folder = os.path.join(mh.MH_DATA, "hair", look["folder"])
        path = os.path.join(folder, [f for f in os.listdir(folder) if f.endswith("diffuse.png")][0])
        lum = n.t.nodes.new("ShaderNodeRGBToBW")
        n.set(lum, "_0", n.tex(path))
        g = n.math("MULTIPLY", lum.outputs[0], 0.5 / HAIR_LUMINANCE.get(look["folder"], 0.1))
        g = n.math("ADD", n.math("MULTIPLY", n.math("MINIMUM", g, 1.6), 0.8), 0.35)
        v = n.t.nodes.new("ShaderNodeVectorMath")
        v.operation = "SCALE"
        v.inputs[0].default_value = HAIR[look["color"]]
        n.t.links.new(g, v.inputs["Scale"])
        n.set(b, "Base_Color", v.outputs[0])
        n.set(b, "Alpha", n.tex(path, out="Alpha"))
        n.set(b, "Roughness", 0.55)
    elif kind == "cloth":
        folder = os.path.join(CLOTH, part.name)
        file = lambda s: os.path.join(folder, f"{part.name}_{s}.png")
        bind = n.attr("bind", "Vector")
        base = rgba(look.get("base", (0.72, 0.72, 0.72)))
        if look.get("texture"):  # real texture of the garment (jeans, suit), tinted
            c = n.mix(1.0, n.tex(file("diffuse")), rgba(look.get("tint", (1, 1, 1))), "MULTIPLY")
            if look.get("grey"):
                h = n.node("ShaderNodeHueSaturation", Saturation=1 - look["grey"])
                n.set(h, "Color", c)
                c = h.outputs[0]
        else:
            c = base
            pat = pattern(n, look, bind)
            if pat is not None:
                c = n.mix(pat, base, rgba(look.get("base2", (0.82, 0.82, 0.82))))
        if os.path.exists(file("ao")) and not look.get("no_ao"):
            c = n.mix(0.75, c, n.tex(file("ao"), False), "MULTIPLY")
        n.set(b, "Base_Color", c)
        n.set(b, "Roughness", look.get("rough", 0.88))
        wr = n.node("ShaderNodeMapping")
        wr.inputs["Scale"].default_value = (1.0, 0.55, 1.0)
        n.set(wr, "Vector", bind)
        bump = n.node("ShaderNodeBump", Strength=min(1.0, look.get("wrinkle", 0.5) * 1.3), Distance=0.045)
        n.set(bump, "Height", n.noise(wr.outputs[0], 9.0, 3.0, 0.45))
        if os.path.exists(file("normal")):
            nm = n.node("ShaderNodeNormalMap", Strength=1.2)
            n.set(nm, "Color", n.tex(file("normal"), False))
            n.set(bump, "Normal", nm.outputs[0])
        n.set(b, "Normal", bump.outputs[0])
    elif kind == "scarf":
        uv = n.t.nodes.new("ShaderNodeUVMap")
        x = n.split(uv.outputs[0])
        stripe = n.math("GREATER_THAN", n.math("FRACT", x[0]), 0.5)
        n.set(b, "Base_Color", n.mix(stripe, (0.74, 0.74, 0.74, 1), (0.84, 0.84, 0.82, 1)))
        n.set(b, "Roughness", 0.95)
    elif kind == "shoes":
        n.set(b, "Base_Color", n.mix(1.0, n.tex(os.path.join(CLOTH, part.name, part.name + "_diffuse.png")), rgba(look.get("tint", (1, 1, 1))), "MULTIPLY"))
        n.set(b, "Roughness", 0.6)
    elif kind == "phone":
        # the screen looks at its owner: the public sees a dark back with a small light
        n.set(b, "Base_Color", (0.02, 0.02, 0.024, 1))
        n.set(b, "Roughness", 0.25)
    else:  # plain objects: cap, cup, clapper, equipment of the photographers
        n.set(b, "Base_Color", rgba(look.get("base", (0.74, 0.74, 0.74))))
        n.set(b, "Roughness", look.get("rough", 0.7))
        n.set(b, "Metallic", look.get("metal", 0.0))
    _materials[key] = m
    return m


# mean luminance of the hair textures (linear), so that every hair style reaches the wanted colour
HAIR_LUMINANCE = {"short01": 0.012, "short02": 0.065, "short03": 0.055, "short04": 0.012, "afro01": 0.010, "bob01": 0.012, "bob02": 0.30, "braid01": 0.010,
                  "long01": 0.045, "ponytail01": 0.045}


def pattern(n, look, bind):
    """0..1 factor of the second colour of the garment: stripes, checks or the second zone of a jersey"""
    p = look.get("pattern")
    if not p:
        return None
    x = n.split(bind)
    band = lambda v, freq, duty: n.math("LESS_THAN", n.math("FRACT", n.math("ADD", n.math("MULTIPLY", v, freq), 10.0)), duty)
    if p == "stripes":
        return band(x[1], 17.0, 0.42)
    if p == "check":
        a, b = band(x[0], 14.0, 0.45), band(x[1], 14.0, 0.45)
        return n.math("MULTIPLY", n.math("ADD", a, b), 0.5)
    if p == "chest":
        return n.math("MULTIPLY", n.math("LESS_THAN", n.math("ABSOLUTE", n.math("SUBTRACT", x[1], look["chest"])), 0.055), 1.0)
    return n.attr("second")


def mask_material(part):
    """flat colours: red = garment that takes the first tint, green = second tint, blue = hair"""
    look = part.look
    channel = look.get("mask")
    key = "mask" + repr((channel, look.get("pattern"), look.get("chest"), look.get("second"), look["kind"] == "scarf", look["kind"] in ("hair", "eyebrows") and (part.name, look.get("folder"))))
    if key in _materials:
        return _materials[key]
    m = bpy.data.materials.new("mask")
    n = Nodes(m)
    e = n.node("ShaderNodeEmission", Strength=1.0)
    col = {None: (0, 0, 0, 1), "R": (1, 0, 0, 1), "G": (0, 1, 0, 1), "B": (0, 0, 1, 1)}[channel]
    c = col
    if look["kind"] == "cloth" and channel == "R" and look.get("pattern"):
        pat = pattern(n, look, n.attr("bind", "Vector"))
        c = n.mix(pat, col, (0, 1, 0, 1) if look.get("second") else (0.25, 0, 0, 1))
    if look["kind"] == "scarf":
        uv = n.t.nodes.new("ShaderNodeUVMap")
        c = n.mix(n.math("GREATER_THAN", n.math("FRACT", n.split(uv.outputs[0])[0]), 0.5), col, (0, 0.04, 0, 1))
    n.set(e, "Color", c)
    surface = e.outputs[0]
    if look["kind"] in ("hair", "eyebrows"):
        if look["kind"] == "hair":
            folder = os.path.join(mh.MH_DATA, "hair", look["folder"])
            path = os.path.join(folder, [f for f in os.listdir(folder) if f.endswith("diffuse.png")][0])
        else:
            f = look.get("brow", "eyebrow001")
            path = os.path.join(mh.MH_DATA, "eyebrows", f, f + ".png")
        tr = n.node("ShaderNodeBsdfTransparent")
        mx = n.node("ShaderNodeMixShader")
        n.set(mx, "_0", n.tex(path, out="Alpha"))
        n.t.links.new(tr.outputs[0], mx.inputs[1])
        n.t.links.new(surface, mx.inputs[2])
        surface = mx.outputs[0]
    n.t.links.new(surface, n.out.inputs["Surface"])
    _materials[key] = m
    return m


# ------------------------------------------------------------------ render

def cycles(samples, transparent=True, denoise=False):
    sc = bpy.context.scene
    sc.render.engine = "CYCLES"
    sc.cycles.device = "CPU"
    sc.cycles.samples = samples
    sc.cycles.use_denoising = denoise
    sc.cycles.max_bounces = 4
    sc.cycles.transparent_max_bounces = 12
    sc.cycles.use_adaptive_sampling = False
    sc.cycles.pixel_filter_type = "BLACKMAN_HARRIS"
    sc.cycles.filter_width = 1.2
    sc.render.film_transparent = transparent
    sc.render.threads_mode = "FIXED"
    sc.render.threads = int(os.environ.get("THREADS", "3"))
    sc.view_settings.view_transform = "Raw"
    sc.render.image_settings.file_format = "OPEN_EXR"
    sc.render.image_settings.color_mode = "RGBA"
    sc.render.image_settings.color_depth = "16"
    return sc


def read_exr(path):
    """linear RGBA, top row first"""
    im = bpy.data.images.load(path)
    im.colorspace_settings.name = "Non-Color"
    w, h = im.size
    a = np.empty(w * h * 4, dtype=np.float32)
    im.pixels.foreach_get(a)
    bpy.data.images.remove(im)
    return a.reshape(h, w, 4)[::-1]


def court_world(turn=0.0, front=1.15, back=0.03, top=0.55):
    """light of the stands: a large soft glow that comes from the court (in front of the person, slightly above) and dark behind"""
    w = bpy.data.worlds.new("w")
    bpy.context.scene.world = w
    w.use_nodes = True
    t = w.node_tree
    bg = t.nodes["Background"]
    co = t.nodes.new("ShaderNodeTexCoord")
    dot = t.nodes.new("ShaderNodeVectorMath")
    dot.operation = "DOT_PRODUCT"
    a = np.radians(turn)
    d = people.norm([np.sin(a) + 0.25 * np.cos(a), -np.cos(a) + 0.25 * np.sin(a), 0.95])
    dot.inputs[1].default_value = tuple(d)
    t.links.new(co.outputs["Generated"], dot.inputs[0])
    r = t.nodes.new("ShaderNodeMapRange")
    r.interpolation_type = "SMOOTHSTEP"
    r.inputs["From Min"].default_value, r.inputs["From Max"].default_value = -0.05, 0.95
    r.inputs["To Min"].default_value, r.inputs["To Max"].default_value = back, front
    t.links.new(dot.outputs["Value"], r.inputs["Value"])
    t.links.new(r.outputs[0], bg.inputs["Strength"])
    bg.inputs["Color"].default_value = (1.0, 0.985, 0.96, 1)
    if top:
        l = bpy.data.lights.new("top", "SUN")
        l.energy, l.angle, l.color = top, np.radians(50), (0.85, 0.92, 1.0)
        o = bpy.data.objects.new("top", l)
        from mathutils import Vector
        o.rotation_euler = Vector((-np.sin(a) * 0.35, np.cos(a) * 0.35, 1.0)).to_track_quat("Z", "Y").to_euler()
        bpy.context.collection.objects.link(o)
    return w
