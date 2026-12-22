"""Low-poly body used by rig.draw / rig.sheet (tools/anim/preview_body.npz)."""
import os
import sys

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "../characters"))
import mh  # noqa: E402
import weights  # noqa: E402

ref = dict(weights.SKELETON["macro"])
v = mh.shape(mh.macro(**ref))
floor = v[:13380, 1].min()
p = mh.Proxy("proxymeshes/male1591", ext=".proxy")
V = (p.fit(v) - [0, floor, 0]) * mh.DM
w58 = weights.proxy_weights(p)
w = w58[:, :52].copy()
for k, t in enumerate(weights.TWIST):
    w[:, weights.NAMES.index(t.replace("_twist", ""))] += w58[:, 52 + k]
faces = np.array([f if len(f) == 4 else (*f, f[2]) for f in p.mesh.faces])
c = V[faces].mean(1)
main = w[faces].sum(1).argmax(1)
names = np.array(weights.NAMES)[main]
col = np.tile(np.array([226, 180, 150.0]), (len(faces), 1))
for i, n in enumerate(names):
    side = n[-2:]
    if n.startswith(("spine", "clavicle")) or (n.startswith("pelvis") and c[i, 1] > 1.02) or (n.startswith("upperarm") and np.linalg.norm(c[i] - weights.SKELETON["bones"][weights.NAMES.index(n)]["pos"]) < 0.17):
        col[i] = (70, 120, 210)
    elif n.startswith("pelvis") or (n.startswith("thigh") and c[i, 1] > 0.66):
        col[i] = (30, 40, 80)
    elif n.startswith(("foot", "ball")):
        col[i] = (240, 90, 60) if side == "_l" else (60, 170, 90)  # left foot red, right foot green
    elif n.startswith("calf") and c[i, 1] < 0.42:
        col[i] = (245, 245, 245)
    elif n.startswith("head") and c[i, 1] > 1.80:
        col[i] = (70, 50, 40)
np.savez_compressed(os.path.join(HERE, "preview_body.npz"), verts=V.astype(np.float32), faces=faces.astype(np.int32), weights=w.astype(np.float32), colors=col.astype(np.float32))
print(V.shape, faces.shape, V.min(0), V.max(0))
