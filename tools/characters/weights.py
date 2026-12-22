"""Skin weights of the MakeHuman base mesh for our 58 skin bones (52 of skeleton.json + 6 twist bones).

skin_weights() -> array (19158 vertices, 58 bones), rows sum to 1. Column order = SKIN_BONES of src/shared/skeleton.ts.
"""
import json
import os

import numpy as np

import mh

HERE = os.path.dirname(os.path.abspath(__file__))
SKELETON = json.load(open(os.path.join(HERE, "../../src/shared/skeleton.json"), encoding="utf8"))
NAMES = [b["name"] for b in SKELETON["bones"]]
TWIST = ["upperarm_twist_l", "upperarm_twist_r", "lowerarm_twist_l", "lowerarm_twist_r", "thigh_twist_l", "thigh_twist_r"]
SKIN = NAMES + TWIST
# halves of the long bones of the default rig that follow the twist bones
HALVES = {"upperarm01": "upperarm_twist", "upperarm02": "upperarm", "lowerarm01": "lowerarm", "lowerarm02": "lowerarm_twist",
          "upperleg01": "thigh_twist", "upperleg02": "thigh"}


def bone_map():
    """default rig bone -> skin bone"""
    game, default = mh.rig("game_engine"), mh.rig("default")
    out = {}
    for name, d in game["bones"].items():
        if name not in NAMES:
            continue
        for ref in d.get("weights_reference") or d.get("reference") or []:
            out[ref] = name
    for ref, target in HALVES.items():
        for a, b in ((".L", "_l"), (".R", "_r")):
            out[ref + a] = target + b
    # bones that nobody references follow their first referenced ancestor (face bones -> head...)
    for name in default["bones"]:
        p, chain = name, []
        while p is not None and p not in out:
            chain.append(p)
            p = default["bones"][p]["parent"]
        for c in chain:
            out[c] = out.get(p, "pelvis")
    return out


_cache = None


def skin_weights():
    global _cache
    if _cache is None:
        w = np.zeros((len(mh.base().verts), len(SKIN)))
        m = bone_map()
        for bone, pairs in mh.default_weights().items():
            col = SKIN.index(m[bone])
            for v, x in pairs:
                w[int(v), col] += x
        s = w.sum(1, keepdims=True)
        w[s[:, 0] == 0, SKIN.index("pelvis")] = 1
        _cache = w / np.maximum(w.sum(1, keepdims=True), 1e-9)
    return _cache


def proxy_weights(proxy):
    """weights of a fitted garment / hair / proxy mesh (mh.Proxy)"""
    w = skin_weights()
    r = (w[proxy.ref] * np.clip(proxy.w, 0, None)[:, :, None]).sum(1)
    return r / np.maximum(r.sum(1, keepdims=True), 1e-9)
