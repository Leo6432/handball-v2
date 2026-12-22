"""Exports the low-poly body of tools/anim/preview_body.npz for the dev page of the animator: python dev/animator.body.py"""
import base64
import json
import os

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
z = np.load(os.path.join(HERE, "../tools/anim/preview_body.npz"), allow_pickle=False)
v, faces, w, colors = z["verts"], z["faces"], z["weights"], z["colors"]
order = np.argsort(-w, axis=1)[:, :4]
k = np.take_along_axis(w, order, 1)
k = np.round(k / k.sum(1, keepdims=True) * 255).astype(np.uint8)
palette, index = np.unique(colors, axis=0, return_inverse=True)
b64 = lambda a: base64.b64encode(a.tobytes()).decode()
out = {
    "vertices": len(v), "faces": len(faces), "unit": 1e-4,
    "position": b64(np.round(v * 1e4).astype("<i2")), "bone": b64(order.astype(np.uint8)), "weight": b64(k),
    "quad": b64(faces.astype("<u2")), "color": b64(index.reshape(-1).astype(np.uint8)), "palette": palette.astype(int).tolist(),
}
json.dump(out, open(os.path.join(HERE, "animator.body.json"), "w"), separators=(",", ":"))
print(len(v), "vertices", len(faces), "faces")
