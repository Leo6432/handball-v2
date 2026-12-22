"""Contact sheets of the clips, to judge them: python looks.py out.png name [name...]   (environment: VIEWS=90,0 N=12 CELL=130x200)"""
import os
import sys

import numpy as np

import rig

OUT = os.environ.get("ANIM_SHEETS", "/tmp/claude-0/s/692326871268/scratchpad/anim-mocap/sheets")


def sheet(clip, views=(90, 0), n=12, cell=(130, 195), times=None):
    os.makedirs(OUT, exist_ok=True)
    return rig.sheet(clip, os.path.join(OUT, clip.name + ".png"), views=views, n=n, cell=cell, times=times)


def join(files, out):
    from PIL import Image
    ims = [Image.open(f) for f in files]
    o = Image.new("RGB", (max(i.width for i in ims), sum(i.height for i in ims)), (255, 255, 255))
    y = 0
    for i in ims:
        o.paste(i, (0, y))
        y += i.height
    o.save(out)
    return out


if __name__ == "__main__":
    views = [float(v) for v in os.environ.get("VIEWS", "90,0").split(",")]
    n = int(os.environ.get("N", "12"))
    cell = tuple(int(v) for v in os.environ.get("CELL", "130x195").split("x"))
    rng = os.environ.get("RANGE")
    fs = []
    for name in sys.argv[2:]:
        c = rig.Clip.load(name)
        t = np.linspace(*[float(x) for x in rng.split(",")], n) if rng else None
        fs.append(sheet(c, views, n, cell, t))
    print(join(fs, sys.argv[1]))
