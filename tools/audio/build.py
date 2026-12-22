"""Renders every sound of the game and packs them into public/assets/audio (MP3 + manifest.json).

    python build.py render [name ...]   synthesis, result kept in the cache (about ten minutes for everything)
    python build.py pack                MP3 files and manifest from the cache
    python build.py check               decodes the MP3 files like a browser and measures them

The cache lives outside of the project: AUDIO_CACHE, by default the folder `sept-metres-audio` of the system's temporary folder.

Two kinds of files:
- loops: the periodic sound is written with a margin on both sides. A decoder may add or remove a few milliseconds at the start of
  an MP3; any window of exactly one period inside a periodic sound is a perfect loop, whatever the shift.
- sprites: many sounds in one file, after a synchronisation pulse that tells the engine where the decoder has put the start."""
from __future__ import annotations

import inspect
import json
import os
import sys
import tempfile
import time
from pathlib import Path

import numpy as np

import court
import crowd
import hall
import music
from dsp import FS, decode, encode_mp3, fade, limit, loudest, lufs, samples, true_peak, undb

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / 'public' / 'assets' / 'audio'
CACHE = Path(os.environ.get('AUDIO_CACHE', Path(tempfile.gettempdir()) / 'sept-metres-audio'))

MARGIN = 0.12
SYNC = 0.05
"""silence between two sounds of a sprite: longer than the blocks of the MP3 codec, so that a sound never leaks into the next one"""
GAP = 0.06
PRE = 0.004

"""name -> (module, function, number of variants)"""
LOOPS = {'murmur': (crowd, 'murmur'), 'buzz': (crowd, 'buzz'), 'cheer': (crowd, 'cheer'), 'claps': (crowd, 'clapping'), 'protest': (crowd, 'protest'), 'theme': (music, 'theme'), 'hall': (music, 'hallLoop')}
LOOP_FILES = {'murmur': (96, 14500, 2), 'buzz': (96, 14500, 2), 'cheer': (96, 14500, 2), 'claps': (96, 15000, 2), 'protest': (80, 13500, 2), 'theme': (128, 16000, 2), 'hall': (64, 12000, 1)}

SPRITES = {
    'goals': (96, 14500, 2, [(crowd, 'roar', 3), (crowd, 'away', 2)]),
    'reactions': (96, 14500, 2, [(crowd, 'groan', 3), (crowd, 'gasp', 2), (crowd, 'hurrah', 2), (crowd, 'rise', 2)]),
    'chants': (96, 14000, 2, [(crowd, 'allez', 3), (crowd, 'hey', 2), (crowd, 'oh', 3), (crowd, 'beat', 3)]),
    'stingers': (112, 15500, 2, [(music, 'stingGoal', 1), (music, 'stingVictory', 1), (music, 'stingDefeat', 1), (music, 'wipe', 1), (music, 'jingle', 3)]),
    'court': (80, 15500, 1, [(court, 'dribble', 6), (court, 'bounce', 4), (court, 'catch', 6), (court, 'catchHard', 4), (court, 'throw', 4), (court, 'shot', 5), (court, 'post', 3), (court, 'bar', 3),
                             (court, 'net', 4), (court, 'saveArm', 3), (court, 'saveLeg', 3), (court, 'saveBody', 3), (court, 'block', 3), (court, 'contact', 5), (court, 'fall', 4), (court, 'slide', 3),
                             (court, 'squeak', 12), (court, 'step', 5), (court, 'land', 4), (court, 'whistleShort', 4), (court, 'whistleLong', 3), (court, 'whistleDouble', 2), (court, 'buzzer', 1),
                             (court, 'horn', 2), (court, 'drum', 3), (court, 'tom', 3), (court, 'bench', 6)]),
    'ui': (96, 15500, 2, [(music, 'uiMove', 3), (music, 'uiOk', 1), (music, 'uiBack', 1), (music, 'uiError', 1), (music, 'uiWhoosh', 1), (music, 'uiReveal', 1)]),
}


def space(_=0):
    """Answer of the hall to a sound of the court, without the direct sound: the engine sends the ball and the whistles through it."""
    return hall.impulse((1.5, 1.2, 0.5), 2.6)


SPRITES['space'] = (128, 16000, 2, [(sys.modules[__name__], 'space', 1)])


def everything():
    for name, (module, function) in LOOPS.items():
        yield name, module, function, 0
    for _, (_, _, _, sounds) in SPRITES.items():
        for module, function, count in sounds:
            for v in range(count):
                yield f'{function}{v}', module, function, v


def render(names):
    CACHE.mkdir(parents=True, exist_ok=True)
    for name, module, function, v in everything():
        path = CACHE / f'{name}.npy'
        if names and name not in names and function not in names:
            continue
        if path.exists() and not names:
            continue
        t = time.time()
        f = getattr(module, function)
        x = np.atleast_2d(f(v) if inspect.signature(f).parameters else f())
        np.save(path, x.astype(np.float32))
        print(f'{name:14s} {x.shape[1] / FS:6.2f} s  {lufs(x):6.1f} LUFS  computed in {time.time() - t:.0f} s', flush=True)


def load(name, channels):
    x = np.load(CACHE / f'{name}.npy').astype(float)
    if channels == 1 and x.shape[0] == 2:
        return x.mean(0, keepdims=True)
    if channels == 2 and x.shape[0] == 1:
        return np.vstack([x, x])
    return x


def pack():
    OUT.mkdir(parents=True, exist_ok=True)
    manifest = {'version': 1, 'loops': {}, 'sprites': {}}
    for name, (kbps, cutoff, channels) in LOOP_FILES.items():
        x = load(name, channels)
        n, m = x.shape[1], samples(MARGIN)
        x = np.concatenate([x[:, -m:], x, x[:, :m]], axis=1)
        x = x * min(undb(-16 - lufs(x)), 0.89 / np.abs(x).max() * 1.4)
        x = limit(x, 0.84)
        file = f'{name}.mp3'
        encode_mp3(OUT / file, x, kbps, cutoff)
        manifest['loops'][name] = {'file': file, 'start': MARGIN, 'end': round(MARGIN + n / FS, 6), 'loud': round(lufs(x), 1)}
    for name, (kbps, cutoff, channels, sounds) in SPRITES.items():
        parts, table = [np.zeros((channels, samples(SYNC)))], {}
        pulse = np.hanning(samples(0.0016))
        parts += [np.vstack([pulse] * channels) * 0.8, np.zeros((channels, samples(0.09)))]
        at = sum(p.shape[1] for p in parts)
        for module, function, count in sounds:
            table[function] = []
            for v in range(count):
                x = load(f'{function}{v}', channels)
                x = fade(x, 0.0003, 0.004)
                if module is not court:
                    x = limit(x * min(1.6, 1.12 * 0.84 / np.abs(x).max()), 0.84) # the last peaks are not worth 1 dB of level
                x = x * (0.84 / np.abs(x).max())
                table[function].append([round(at / FS, 5), round(x.shape[1] / FS, 4), round(loudest(x), 1)])
                parts += [x, np.zeros((channels, samples(GAP)))]
                at += x.shape[1] + samples(GAP)
        file = f'{name}.mp3'
        encode_mp3(OUT / file, np.concatenate(parts, axis=1), kbps, cutoff)
        manifest['sprites'][name] = {'file': file, 'sync': round(SYNC + 0.0008, 5), 'sounds': table}
    (OUT / 'manifest.json').write_text(json.dumps(manifest, separators=(',', ':')) + '\n')
    total = sum(p.stat().st_size for p in OUT.iterdir())
    for p in sorted(OUT.iterdir()):
        print(f'{p.name:16s} {p.stat().st_size / 1000:7.0f} kB')
    print(f'total {total / 1e6:.2f} MB')


def find_sync(x):
    """Same search as the engine: strongest sample of the first 0.13 s."""
    return int(np.abs(x[0, :samples(0.13)]).argmax())


def check():
    m = json.loads((OUT / 'manifest.json').read_text())
    for name, d in m['loops'].items():
        x = decode(OUT / d['file'], channels=1 if LOOP_FILES[name][2] == 1 else 2)
        a, b = samples(d['start']), samples(d['end'])
        w = samples(0.05)
        p, q = x[:, a - w:a + w], x[:, b - w:b + w]
        same = 10 * np.log10((p ** 2).sum() / ((p - q) ** 2).sum())
        # step at the seam compared with the usual difference between two neighbours
        step = np.abs(x[:, a] - x[:, b - 1]).max() / (np.abs(np.diff(x[:, a:b])).mean() * 4)
        print(f'loop {name:9s} {(b - a) / FS:6.2f} s  {lufs(x):6.1f} LUFS  true peak {20 * np.log10(true_peak(x)):5.1f} dB  both sides of the seam equal to {same:4.1f} dB, step {step:.2f}')
    for name, d in m['sprites'].items():
        x = decode(OUT / d['file'], channels=SPRITES[name][2])
        shift = find_sync(x) - samples(d['sync'])
        print(f'sprite {name:10s} {x.shape[1] / FS:6.1f} s  sync shift {shift:+d} samples  true peak {20 * np.log10(true_peak(x)):5.1f} dB')
        for sound, variants in d['sounds'].items():
            line = []
            for start, length, loud in variants:
                a = samples(start) + shift
                y = x[:, a:a + samples(length)]
                before = x[:, a - samples(0.03):a - samples(0.006)]
                line.append(f'{loudest(y):6.1f} ({loudest(y) - loud:+.1f})')
                if np.abs(before).max() > 0.02:
                    line.append('LEAK')
            print(f'    {sound:14s}', ' '.join(line))


if __name__ == '__main__':
    command, *rest = sys.argv[1:] or ['help']
    {'render': lambda: render(rest), 'pack': pack, 'check': check}.get(command, lambda: print(__doc__))()
