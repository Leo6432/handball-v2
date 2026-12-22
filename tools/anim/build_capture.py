"""Rebuilds every clip that comes from motion capture, then the packed file of the game: python build_capture.py [locomotion falls ...]

The captures are fetched on demand from the partial clone of the CMU database (see retarget.py for its place)."""
import os
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
PARTS = ["locomotion", "stances", "transitions", "falls", "celebrations", "extras", "bench", "referees"]

if __name__ == "__main__":
    for part in sys.argv[1:] or PARTS:
        subprocess.run([sys.executable, os.path.join(HERE, part + ".py")], cwd=HERE, check=True)
    subprocess.run([sys.executable, os.path.join(HERE, "pack.py")], cwd=HERE, check=True)
