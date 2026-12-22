"""Reference athlete and morph targets of the characters, computed on the full MakeHuman base mesh (19158 vertices).

reference()  -> vertices in metres, feet on y = 0 (same body as src/shared/skeleton.json, 1.90 m)
deltas()     -> {name: (19158, 3) array in metres}; a body of the game is reference + sum(weight * delta), then a uniform scale
joints(V)    -> (52, 3) heads and (52, 3) tails of the skeleton bones for any set of base vertices (linear in V)

Names of the morphs are used by src/render/characters/body.ts: "x+" and "x-" are the two directions of the slider x.
"""
import json
import os

import numpy as np

import geom
import mh
import weights

HERE = os.path.dirname(os.path.abspath(__file__))
SKELETON = json.load(open(os.path.join(HERE, "../../src/shared/skeleton.json"), encoding="utf8"))
REF = dict(SKELETON["macro"])
HEIGHT = SKELETON["height"]

_body = None


def body_faces():
    b = mh.base()
    return [b.faces[i] for i in b.groups["body"]]


def body_ids():
    global _body
    if _body is None:
        _body = np.unique([i for f in body_faces() for i in f])
    return _body


def _grounded(v):
    v = v * mh.DM
    v[:, 1] -= v[body_ids(), 1].min()
    return v


def shape(extra=(), normalise=False, **macro):
    """vertices in metres of the reference athlete with other macro sliders and extra [(target, weight)]"""
    q = dict(REF)
    q.update(macro)
    v = _grounded(mh.shape(mh.macro(**q) + list(extra)))
    if normalise:
        v *= HEIGHT / v[body_ids(), 1].max()
    return v


_ref = None


def reference():
    global _ref
    if _ref is None:
        _ref = shape()
    return _ref


def _lr(name):
    return [(name.replace("?", s), 1.0) for s in "lr"]


def _t(*names):
    return [(n, 1.0) for n in names]


def _bodies():
    """macro morphs: whole body, several centimetres"""
    r = reference()
    d = {}
    strong = shape(muscle=1.0)
    d["strong"] = strong - r
    d["mass"] = shape(muscle=1.0, weight=1.0) - strong          # muscle mass, heavy build
    d["fat"] = shape(muscle=.45, weight=1.0) - shape(muscle=.45)
    d["lean"] = shape(weight=0.0) - r
    d["slim"] = shape(muscle=.35) - r
    d["tall"] = shape(height=.75) - r                           # + 19 cm, natural change of the proportions
    d["short"] = shape(height=.5) - r                           # - 17 cm
    d["vshape"] = shape(proportions=1.0) - r
    d["shoulders+"] = shape(_t("measure/measure-shoulder-dist-incr")) - r
    d["shoulders-"] = shape(_t("measure/measure-shoulder-dist-decr")) - r
    d["neck+"] = shape(_t("measure/measure-neck-circ-incr")) - r
    d["neck-"] = shape(_t("measure/measure-neck-circ-decr")) - r
    d["arms+"] = shape(_t("measure/measure-upperarm-length-incr", "measure/measure-lowerarm-length-incr")) - r
    d["arms-"] = shape(_t("measure/measure-upperarm-length-decr", "measure/measure-lowerarm-length-decr")) - r
    d["legs+"] = shape(_t("measure/measure-upperleg-height-incr", "measure/measure-lowerleg-height-incr"), normalise=True) - r
    d["legs-"] = shape(_t("measure/measure-upperleg-height-decr", "measure/measure-lowerleg-height-decr"), normalise=True) - r
    d["armMuscle"] = shape(_lr("armslegs/?-upperarm-muscle-incr") + _lr("armslegs/?-lowerarm-muscle-incr")
                           + _lr("armslegs/?-upperarm-shoulder-muscle-incr")) - r
    d["legMuscle"] = shape(_lr("armslegs/?-upperleg-muscle-incr") + _lr("armslegs/?-lowerleg-muscle-incr")) - r
    d["hands+"] = shape(_lr("armslegs/?-hand-scale-incr")) - r
    d["belly"] = shape([("stomach/stomach-tone-decr", 1.0), ("stomach/stomach-pregnant-incr", .35)]) - r
    d["chest+"] = shape(_t("torso/torso-scale-depth-incr", "torso/torso-muscle-pectoral-incr")) - r
    for k, n in enumerate(("structA", "structB", "structC")):
        d[n] = shape(normalise=True, race=tuple(1.0 if i == k else 0.0 for i in range(3))) - r
    d["old"] = shape(_t("head/head-age-incr"), normalise=True, age="old") * .5 + r * .5 - r
    return d


# slider -> (targets of the + direction, targets of the - direction); "?" = both sides of the face
FACE = {
    "headWidth": ("head/head-scale-horiz-incr", "head/head-scale-horiz-decr"),
    "headDepth": ("head/head-scale-depth-incr", "head/head-scale-depth-decr"),
    "headHeight": ("head/head-scale-vert-incr", "head/head-scale-vert-decr"),
    "headFat": ("head/head-fat-incr", "head/head-fat-decr"),
    "headAngle": ("head/head-angle-out", "head/head-angle-in"),
    "headBack": ("head/head-back-scale-depth-incr", "head/head-back-scale-depth-decr"),
    "oval": ("head/head-oval", None), "round": ("head/head-round", None), "rect": ("head/head-rectangular", None),
    "square": ("head/head-square", None), "triangle": ("head/head-triangular", None),
    "invTriangle": ("head/head-invertedtriangular", None), "diamond": ("head/head-diamond", None),
    "foreheadHeight": ("forehead/forehead-scale-vert-incr", "forehead/forehead-scale-vert-decr"),
    "foreheadSlope": ("forehead/forehead-trans-forward", "forehead/forehead-trans-backward"),
    "foreheadBump": ("forehead/forehead-nubian-incr", "forehead/forehead-nubian-decr"),
    "temple": ("forehead/forehead-temple-incr", "forehead/forehead-temple-decr"),
    "browHeight": ("eyebrows/eyebrows-trans-up", "eyebrows/eyebrows-trans-down"),
    "browDepth": ("eyebrows/eyebrows-trans-forward", "eyebrows/eyebrows-trans-backward"),
    "browAngle": ("eyebrows/eyebrows-angle-up", "eyebrows/eyebrows-angle-down"),
    "eyeSize": ("eyes/?-eye-scale-incr", "eyes/?-eye-scale-decr"),
    "eyeSpace": ("eyes/?-eye-trans-out", "eyes/?-eye-trans-in"),
    "eyeHeight": ("eyes/?-eye-trans-up", "eyes/?-eye-trans-down"),
    "eyeOpen": ("eyes/?-eye-height2-incr", "eyes/?-eye-height2-decr"),
    "eyeInner": ("eyes/?-eye-corner1-up", "eyes/?-eye-corner1-down"),
    "eyeOuter": ("eyes/?-eye-corner2-up", "eyes/?-eye-corner2-down"),
    "eyeFold": ("eyes/?-eye-eyefold-down", "eyes/?-eye-eyefold-up"),
    "eyeDepth": ("eyes/?-eye-push1-out", "eyes/?-eye-push1-in"),
    "eyeBag": ("eyes/?-eye-bag-incr", "eyes/?-eye-bag-decr"),
    "noseLength": ("nose/nose-scale-vert-incr", "nose/nose-scale-vert-decr"),
    "noseWidth": ("nose/nose-scale-horiz-incr", "nose/nose-scale-horiz-decr"),
    "noseDepth": ("nose/nose-scale-depth-incr", "nose/nose-scale-depth-decr"),
    "noseBridge": ("nose/nose-width1-incr", "nose/nose-width1-decr"),
    "noseMiddle": ("nose/nose-width2-incr", "nose/nose-width2-decr"),
    "noseHump": ("nose/nose-hump-incr", "nose/nose-hump-decr"),
    "noseCurve": ("nose/nose-curve-convex", "nose/nose-curve-concave"),
    "noseGreek": ("nose/nose-greek-incr", "nose/nose-greek-decr"),
    "noseTip": ("nose/nose-point-up", "nose/nose-point-down"),
    "noseTipWidth": ("nose/nose-point-width-incr", "nose/nose-point-width-decr"),
    "nostrils": ("nose/nose-nostrils-width-incr", "nose/nose-nostrils-width-decr"),
    "noseVolume": ("nose/nose-volume-incr", "nose/nose-volume-decr"),
    "noseBase": ("nose/nose-base-up", "nose/nose-base-down"),
    "mouthWidth": ("mouth/mouth-scale-horiz-incr", "mouth/mouth-scale-horiz-decr"),
    "mouthHeight": ("mouth/mouth-trans-up", "mouth/mouth-trans-down"),
    "mouthDepth": ("mouth/mouth-trans-forward", "mouth/mouth-trans-backward"),
    "lipUpper": ("mouth/mouth-upperlip-height-incr", "mouth/mouth-upperlip-height-decr"),
    "lipLower": ("mouth/mouth-lowerlip-height-incr", "mouth/mouth-lowerlip-height-decr"),
    "lipUpperVolume": ("mouth/mouth-upperlip-volume-incr", "mouth/mouth-upperlip-volume-decr"),
    "lipLowerVolume": ("mouth/mouth-lowerlip-volume-incr", "mouth/mouth-lowerlip-volume-decr"),
    "mouthCorners": ("mouth/mouth-angles-up", "mouth/mouth-angles-down"),
    "cupid": ("mouth/mouth-cupidsbow-incr", "mouth/mouth-cupidsbow-decr"),
    "laughLines": ("mouth/mouth-laugh-lines-in", "mouth/mouth-laugh-lines-out"),
    "chinWidth": ("chin/chin-width-incr", "chin/chin-width-decr"),
    "chinHeight": ("chin/chin-height-incr", "chin/chin-height-decr"),
    "chinForward": ("chin/chin-prominent-incr", "chin/chin-prominent-decr"),
    "chinJaw": ("chin/chin-bones-incr", "chin/chin-bones-decr"),
    "chinDrop": ("chin/chin-jaw-drop-incr", "chin/chin-jaw-drop-decr"),
    "chinCleft": ("chin/chin-cleft-incr", None),
    "prognathism": ("chin/chin-prognathism-incr", "chin/chin-prognathism-decr"),
    "cheekBones": ("cheek/?-cheek-bones-incr", "cheek/?-cheek-bones-decr"),
    "cheekVolume": ("cheek/?-cheek-volume-incr", "cheek/?-cheek-volume-decr"),
    "cheekInner": ("cheek/?-cheek-inner-incr", "cheek/?-cheek-inner-decr"),
    "earSize": ("ears/?-ear-scale-incr", "ears/?-ear-scale-decr"),
    "earWing": ("ears/?-ear-wing-incr", "ears/?-ear-wing-decr"),
    "earLobe": ("ears/?-ear-lobe-incr", "ears/?-ear-lobe-decr"),
    "neckFat": ("neck/neck-double-incr", "neck/neck-double-decr"),
}


def _side(name, up):
    if name is None:
        return None
    return _lr(name) if "?" in name else _t(name)


def _faces():
    """deltas of the fine targets are independent of the macro shape: read them directly (metres)"""
    n = len(mh.base().verts)
    out = {}
    for k, (plus, minus) in FACE.items():
        for sign, t in (("+", plus), ("-", minus)):
            s = _side(t, sign == "+")
            if not s:
                continue
            d = np.zeros((n, 3))
            for name, w in s:
                i, x = mh.target(name)
                d[i] += x * w * mh.DM
            out[k + sign] = d
    return out


# expressions as sums of the facial units of MakeHuman (average of its three variants)
def _both(name, w):
    return [(name.replace("?", "left"), w), (name.replace("?", "right"), w)]


EXPRESSIONS = {
    "effort": _both("eye-?-slit", .55) + _both("eyebrows-?-down", .75) + [("nose-compression", .45), ("mouth-retraction", .55), ("mouth-compression", .1),
              ("mouth-part-later", .45), ("neck-platysma", .7)] + _both("nose-?-elevation", .45) + _both("nose-?-dilatation", .5),
    "happy": _both("eye-?-slit", .38) + _both("eyebrows-?-up", .15) + [("mouth-corner-puller", .85), ("mouth-elevation", .3), ("mouth-part-later", .55),
             ("mouth-open", .18), ("mouth-parling", .15)] + _both("nose-?-dilatation", .25),
    "angry": _both("eyebrows-?-down", 1.0) + _both("eye-?-opened-up", .25) + [("nose-compression", .6), ("mouth-depression", .35), ("mouth-eversion", .25),
             ("mouth-retraction", .25), ("neck-platysma", .4)] + _both("nose-?-dilatation", .8) + _both("nose-?-elevation", .5),
    "sad": _both("eyebrows-?-inner-up", .9) + _both("eye-?-slit", .35) + [("mouth-depression", .75), ("mouth-compression", .25)],
    "shout": _both("eyebrows-?-down", .55) + _both("eye-?-slit", .35) + [("mouth-open", .9), ("mouth-elevation", .35), ("mouth-depression-retraction", .55),
             ("nose-compression", .35), ("neck-platysma", .8)] + _both("nose-?-dilatation", .7),
    "blink": _both("eye-?-closure", 1.0),
}


def _expressions():
    n = len(mh.base().verts)
    out = {}
    for k, units in EXPRESSIONS.items():
        d = np.zeros((n, 3))
        for name, w in units:
            for r in ("african", "asian", "caucasian"):
                i, x = mh.target(f"expression/units/{r}/{name}")
                d[i] += x * w * mh.DM / 3
        out["x:" + k] = d
    return out


_deltas = None


def deltas():
    """{name: (19158, 3)}; cached on disk"""
    global _deltas
    if _deltas is None:
        path = geom.work("morphs.npz")
        if not os.path.exists(path) or os.path.getmtime(path) < os.path.getmtime(__file__):
            d = {}
            d.update(_bodies())
            d.update(_faces())
            d.update(_expressions())
            np.savez_compressed(path, **{k: v.astype(np.float32) for k, v in d.items()})
        z = np.load(path)
        _deltas = {k: z[k].astype(np.float64) for k in z.files}
    return _deltas


def groups():
    body = list(_bodies.__code__.co_consts and [k for k in deltas() if not k.startswith("x:") and k[:-1] not in FACE])
    face = [k for k in deltas() if k[:-1] in FACE and k[-1] in "+-"]
    return body, face, [k for k in deltas() if k.startswith("x:")]


# usual build of a professional player (1.90 m, 92 kg): the clothes are simulated and baked on this body, so that they fit
# best the athletes that are seen most often
TYPICAL = {"strong": .45, "mass": .34, "shoulders+": .3, "armMuscle": .15, "neck+": .25}


def typical():
    v = reference().copy()
    for k, w in TYPICAL.items():
        v += deltas()[k] * w
    return v


_rig = None


def joints(V):
    global _rig
    if _rig is None:
        _rig = mh.rig("game_engine")
    h = np.array([V[_rig["joints"][_rig["bones"][n]["head"]]].mean(0) for n in weights.NAMES])
    t = np.array([V[_rig["joints"][_rig["bones"][n]["tail"]]].mean(0) for n in weights.NAMES])
    return h, t


if __name__ == "__main__":
    r = reference()
    h, _ = joints(r)
    ref = np.array([b["pos"] for b in SKELETON["bones"]])
    print("skeleton error (mm)", np.abs(h - ref).max() * 1000)
    b, f, e = groups()
    print(len(b), "body", len(f), "face", len(e), "expressions")
    for k, d in deltas().items():
        n = np.linalg.norm(d[body_ids()], axis=1)
        print(f"{k:18s} max {n.max() * 1000:6.1f} mm  moved {int((n > 2e-4).sum())}")
