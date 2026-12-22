"""Writes src/shared/skeleton.json: the reference skeleton shared by the characters and by the animation clips.

Reference athlete: 1.90 m, muscular. Bind pose of MakeHuman (arms about 45 degrees down), feet on y = 0,
facing +Z, Y up, left side of the body on +X. Every bone has an IDENTITY world rotation in the bind pose.
"""
import json
import os
import sys

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import mh  # noqa: E402

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "../../src/shared/skeleton.json")

# parameters of the reference body (height is solved below)
REF = dict(muscle=0.82, weight=0.5, proportions=0.75, race=(0.34, 0.33, 0.33))
TARGET_HEIGHT = 1.90
BODY_BONES = ["pelvis", "spine_01", "spine_02", "spine_03", "neck_01", "head"]
for s in "lr":
    BODY_BONES += [f"clavicle_{s}", f"upperarm_{s}", f"lowerarm_{s}", f"hand_{s}"]
for s in "lr":
    BODY_BONES += [f"thigh_{s}", f"calf_{s}", f"foot_{s}", f"ball_{s}"]
FINGERS = [f"{f}_0{k}_{s}" for s in "lr" for f in ("thumb", "index", "middle", "ring", "pinky") for k in (1, 2, 3)]


def body_ids():
    b = mh.base()
    return np.array(sorted({i for f in b.groups["body"] for i in b.faces[f]}))


def reference_height():
    ids, lo, hi = body_ids(), 0.3, 0.9
    for _ in range(30):
        m = (lo + hi) / 2
        v = mh.shape(mh.macro(height=m, **REF))[ids]
        if (v[:, 1].max() - v[:, 1].min()) * mh.DM > TARGET_HEIGHT:
            hi = m
        else:
            lo = m
    return (lo + hi) / 2


def joint(rig, v, name):
    return v[rig["joints"][name]].mean(0)


if __name__ == "__main__":
    h = reference_height()
    v = mh.shape(mh.macro(height=h, **REF))
    floor = v[body_ids(), 1].min()
    rig = mh.rig("game_engine")
    bones = []
    names = BODY_BONES + FINGERS
    for n in names:
        d = rig["bones"][n]
        parent = d["parent"] if d["parent"] in names else None
        head = (joint(rig, v, d["head"]) - [0, floor, 0]) * mh.DM
        tail = (joint(rig, v, d["tail"]) - [0, floor, 0]) * mh.DM
        bones.append({"name": n, "parent": names.index(parent) if parent else -1,
                      "pos": [round(float(x), 5) for x in head], "end": [round(float(x), 5) for x in tail]})
    out = {"height": TARGET_HEIGHT, "macro": {"height": round(h, 5), **REF}, "bodyBones": len(BODY_BONES), "bones": bones}
    with open(OUT, "w") as fh:
        fh.write("{\n" + ",\n".join(f' "{k}": {json.dumps(x)}' for k, x in out.items() if k != "bones"))
        fh.write(',\n "bones": [\n' + ",\n".join("  " + json.dumps(b) for b in bones) + "\n ]\n}\n")
    print("height slider", h)
    for b in bones[:22]:
        print(b["name"], b["parent"], b["pos"], b["end"])
