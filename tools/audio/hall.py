"""Acoustics of the hall: shoebox of 56 x 38 x 15 m with full stands, image sources for the first reflections and a
diffuse tail whose energy follows the statistical theory of rooms. Levels are physical: 1 = direct sound at 1 metre."""
from __future__ import annotations

from functools import lru_cache

import numpy as np
from scipy import fft as sfft

from dsp import FS, rng, samples

SIZE = (56.0, 15.0, 38.0)
"""Seat of the commentators, in the stand on the +Z side, looking at the court (-Z)."""
LISTENER = (0.0, 7.0, 15.0)
SOUND = 343.0
BANDS = np.array([63, 125, 250, 500, 1000, 2000, 4000, 8000, 16000], float)
"""Reverberation time of each octave band: sports hall with a full audience and acoustic panels on the ceiling."""
T60 = np.array([3.3, 3.3, 3.2, 3.0, 2.8, 2.35, 1.6, 0.95, 0.5])
"""Part of the amplitude kept by one reflection on: stands (walls), floor, ceiling."""
KEEP_WALL = np.array([0.80, 0.76, 0.70, 0.62, 0.55, 0.50, 0.46, 0.42, 0.36])
KEEP_FLOOR = np.array([0.98, 0.97, 0.96, 0.95, 0.94, 0.92, 0.90, 0.85, 0.80])
KEEP_CEILING = np.array([0.92, 0.90, 0.86, 0.80, 0.74, 0.70, 0.66, 0.60, 0.50])


def _band_windows(freqs):
    """Raised cosines on the octave axis; their sum is 1 everywhere."""
    o = np.log2(np.maximum(freqs, 1) / BANDS[0])
    w = []
    for i in range(len(BANDS)):
        d = np.abs(o - i)
        v = np.where(d < 1, np.cos(d * np.pi / 2) ** 2, 0)
        if i == 0:
            v = np.where(o < 0, 1, v)
        if i == len(BANDS) - 1:
            v = np.where(o > i, 1, v)
        w.append(v)
    return np.array(w)


def ears(dx, dz):
    """Gains and delays (seconds) of the two microphones for a source at (dx, dz) from the listener, who looks at -Z."""
    s = dx / (np.hypot(dx, dz) + 1e-6)
    left, right = np.sqrt(0.5 * (1 - 0.8 * s)), np.sqrt(0.5 * (1 + 0.8 * s))
    return left, right, np.maximum(0, s) * 3.5e-4, np.maximum(0, -s) * 3.5e-4


@lru_cache(maxsize=None)
def impulse(source: tuple[float, float, float], seconds=3.0, seed='hall', listener=LISTENER, early=0.11) -> np.ndarray:
    """Stereo impulse response WITHOUT the direct sound, from `source` to the listener."""
    n = samples(seconds)
    size = sfft.next_fast_len(n + 4096, real=True)
    r = rng(f'ir-{seed}-{source}')
    win = _band_windows(sfft.rfftfreq(size, 1 / FS))
    trains = np.zeros((2, len(BANDS), size))
    lx, ly, lz = listener
    direct = np.linalg.norm(np.subtract(source, listener))
    # positions relative to one corner of the box, floor at y = 0
    sx, sy, sz = source[0] + SIZE[0] / 2, source[1], source[2] + SIZE[2] / 2
    for i in range(-3, 4):
        for j in range(-3, 4):
            for k in range(-3, 4):
                if i == j == k == 0:
                    continue
                x = i * SIZE[0] + (sx if i % 2 == 0 else SIZE[0] - sx) - SIZE[0] / 2
                y = j * SIZE[1] + (sy if j % 2 == 0 else SIZE[1] - sy)
                z = k * SIZE[2] + (sz if k % 2 == 0 else SIZE[2] - sz) - SIZE[2] / 2
                d = np.sqrt((x - lx) ** 2 + (y - ly) ** 2 + (z - lz) ** 2)
                t = (d - direct) / SOUND
                if t > early * 1.3:
                    continue
                floors, ceilings = (abs(j) // 2 + (1 if j < 0 and j % 2 else 0)), (abs(j) // 2 + (1 if j > 0 and j % 2 else 0))
                keep = KEEP_WALL ** (abs(i) + abs(k)) * KEEP_FLOOR ** floors * KEEP_CEILING ** ceilings
                gl, gr, dl, dr = ears(x - lx, z - lz)
                # seats and steps scatter the sound: each reflection becomes a small cloud of echoes
                for _ in range(6):
                    late = abs(r.normal(0, 0.0016 * (abs(i) + abs(j) + abs(k))))
                    a = keep / d * r.normal(0, 1) / np.sqrt(6) * 1.0
                    for c, (g, e) in enumerate(((gl, dl), (gr, dr))):
                        p = (t + late + e) * FS
                        q = int(p)
                        if q + 1 < n:
                            trains[c, :, q] += a * g * (1 - p + q)
                            trains[c, :, q + 1] += a * g * (p - q)
    spec = sfft.rfft(trains, axis=-1)
    out = sfft.irfft((spec * win).sum(1), size)[:, :n]
    # diffuse tail: energy density 4 pi c / V, decay by band; the two microphones hear nearly the same low frequencies
    t = np.arange(size) / FS
    f = sfft.rfftfreq(size, 1 / FS)
    common = np.sqrt(0.5 * (1 + np.sinc(2 * f * 0.22 / SOUND)))
    differ = np.sqrt(np.maximum(0, 1 - common ** 2))
    a, b = sfft.rfft(r.standard_normal((2, size)), axis=-1)
    volume = SIZE[0] * SIZE[1] * SIZE[2]
    density = np.sqrt(4 * np.pi * SOUND / volume / FS)
    start = np.clip((t - early * 0.25) / (early * 0.9), 0, 1) ** 1.0
    for c, sign in enumerate((1, -1)):
        noise = sfft.irfft((a * common + sign * b * differ) * win, size)
        out[c] += (noise * np.exp(-6.91 * t / T60[:, None])).sum(0)[:n] * density * start[:n] * np.sqrt(0.5)
    tail = samples(0.25)
    out[:, -tail:] *= np.cos(np.linspace(0, np.pi / 2, tail)) ** 2
    return out


def wet(x, source, amount=1.0, dry=True, distance=None, seconds=3.0, seed='hall'):
    """Mono sound placed in the hall: direct sound (1 / distance) and reverberation, stereo result with its tail."""
    h = impulse(tuple(source), seconds, seed)
    size = sfft.next_fast_len(len(x) + h.shape[1], real=True)
    y = sfft.irfft(sfft.rfft(x, size) * sfft.rfft(h, size, axis=-1), size)[:, :len(x) + h.shape[1]] * amount
    if dry:
        d = np.subtract(source, LISTENER)
        r = distance or np.linalg.norm(d)
        gl, gr, dl, dr = ears(d[0], d[2])
        for c, (g, e) in enumerate(((gl, dl), (gr, dr))):
            k = samples(e)
            y[c, k:k + len(x)] += x * g / r
    return y


if __name__ == '__main__':
    import look
    h = impulse((0.0, 1.5, -5.0))
    print(look.describe(h, 'hall'), 'T60', round(look.decay_time(h), 2), 'energy dB', round(10 * np.log10((h ** 2).sum()), 1))
    import dsp
    for lo, hi in ((100, 200), (400, 800), (1500, 3000), (5000, 8000)):
        print(lo, hi, round(look.decay_time(dsp.bandpass(h, lo, hi, 4)), 2))
