"""Packs tools/anim/clips/*.npz and the finger poses into public/assets/anim/clips.json + clips.bin (format: docs/ANIM.md)."""
import glob
import json
import os

import numpy as np

import rig

OUT = os.path.join(rig.HERE, "../../public/assets/anim")


def main():
    os.makedirs(OUT, exist_ok=True)
    index = {"fps": rig.FPS, "bones": rig.BODY, "posScale": 8192,
             "grips": {k: [round(float(x), 4) for x in v.reshape(-1)] for k, v in rig.grips().items()}, "clips": {}}
    blob, off = [], 0
    for f in sorted(glob.glob(os.path.join(rig.CLIPS, "*.npz"))):
        c = rig.Clip.load(os.path.basename(f)[:-4])
        p = np.clip(np.round(c.pelvis * 8192), -32767, 32767).astype("<i2")
        q = np.round(rig.continuous(c.q) * 32767).astype("<i2")
        raw = np.concatenate([p, q.reshape(len(q), -1)], 1).tobytes()
        index["clips"][c.name] = {"offset": off, "frames": c.frames, "loop": c.loop, **c.meta}
        blob.append(raw)
        off += len(raw)
    with open(os.path.join(OUT, "clips.bin"), "wb") as fh:
        fh.write(b"".join(blob))
    with open(os.path.join(OUT, "clips.json"), "w", encoding="utf8") as fh:
        json.dump(index, fh, separators=(",", ":"), ensure_ascii=False)
    print(len(index["clips"]), "clips,", off, "bytes")


if __name__ == "__main__":
    main()
