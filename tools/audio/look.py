"""Pictures and numbers for people who cannot listen: spectrogram, wave form, levels by octave, decay time.

    python tools/audio/look.py out.png file.mp3 [file2.mp3 ...]      one strip per file
"""
from __future__ import annotations

import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw
from scipy import signal

import dsp
from dsp import FS

OCTAVES = [31.5, 63, 125, 250, 500, 1000, 2000, 4000, 8000, 16000]


def octave_levels(x):
    """Level of each octave band in dB, relative to the total."""
    x = np.atleast_2d(x)
    if x.shape[-1] < 2 * FS: # a window would hide the attack of a short sound
        n = x.shape[-1] + 4096
        f, p = np.fft.rfftfreq(n, 1 / FS), np.abs(np.fft.rfft(x, n)) ** 2
    else:
        f, p = signal.welch(x, FS, nperseg=8192, axis=-1)
    p = p.mean(0)
    out = []
    for c in OCTAVES:
        m = (f >= c / 2 ** 0.5) & (f < c * 2 ** 0.5)
        out.append(p[m].sum())
    out = np.array(out)
    return 10 * np.log10(out / out.sum() + 1e-12)


def decay_time(x, lo=-5, hi=-25):
    """Reverberation time from the backward integration of the energy (Schroeder)."""
    e = np.cumsum((np.atleast_2d(x) ** 2).sum(0)[::-1])[::-1]
    d = 10 * np.log10(e / e[0] + 1e-15)
    a, b = np.argmax(d < lo), np.argmax(d < hi)
    if b <= a:
        return float('nan')
    return (b - a) / FS * 60 / (d[a] - d[b])


def modulation(x):
    """Share of the envelope modulation around 2-8 Hz (speech, claps) and 30-150 Hz (roughness), as a relative depth."""
    m = np.atleast_2d(x).mean(0)
    e = np.abs(signal.hilbert(m - m.mean()))
    e = signal.decimate(signal.decimate(e, 10), 10) if len(e) > 20000 else e
    rate = FS / 100 if len(m) > 20000 else FS
    f, p = signal.welch(e / (e.mean() + 1e-12) - 1, rate, nperseg=min(len(e), 1024))
    band = lambda a, b: float(np.sqrt(np.trapezoid(p[(f >= a) & (f < b)], f[(f >= a) & (f < b)]))) if ((f >= a) & (f < b)).sum() > 1 else 0.0
    return band(0.5, 2), band(2, 8), band(30, 150)


def _palette():
    stops = [(0, (6, 8, 20)), (0.25, (40, 20, 90)), (0.5, (150, 40, 110)), (0.72, (240, 110, 50)), (0.9, (252, 210, 90)), (1, (255, 255, 235))]
    t = np.linspace(0, 1, 256)
    return np.stack([np.interp(t, [s[0] for s in stops], [s[1][k] for s in stops]) for k in range(3)], 1).astype(np.uint8)


PALETTE = _palette()


def picture(x, title='', width=1100, height=300, floor=-75, seconds=None):
    """Spectrogram on a logarithmic frequency axis (40 Hz to 18 kHz) with the wave form below."""
    x = np.atleast_2d(x)
    m = x.mean(0)
    seconds = seconds or len(m) / FS
    n = 2048 if len(m) > 2 * FS else 1024
    hop = max(32, int(seconds * FS / (width - 60)))
    pad = np.pad(m, (n // 2, n))
    count = max(1, (len(m)) // hop)
    win = np.hanning(n)
    frames = np.stack([pad[i * hop:i * hop + n] * win for i in range(count)])
    spec = 20 * np.log10(np.abs(np.fft.rfft(frames, 4 * n if n < 2048 else 2 * n)) + 1e-9)
    f_axis = np.fft.rfftfreq(4 * n if n < 2048 else 2 * n, 1 / FS)
    ys = np.geomspace(18000, 40, height)
    idx = np.clip(np.searchsorted(f_axis, ys), 0, len(f_axis) - 1)
    im = spec[:, idx].T
    im = im - im.max()
    rgb = PALETTE[(np.clip(1 - im / floor, 0, 1) * 255).astype(int)]
    wave_h = 60
    canvas = Image.new('RGB', (width, height + wave_h + 22), (18, 20, 28))
    canvas.paste(Image.fromarray(rgb), (50, 20))
    d = ImageDraw.Draw(canvas)
    d.text((52, 4), title, fill=(235, 235, 240))
    for f in (50, 100, 200, 500, 1000, 2000, 5000, 10000):
        y = 20 + int(np.interp(-np.log(f), -np.log(ys), np.arange(height)))
        d.line((46, y, 50, y), fill=(200, 200, 210))
        d.text((4, y - 6), f'{f/1000:g}k' if f >= 1000 else str(f), fill=(200, 200, 210))
    peak = np.abs(x).max() + 1e-9
    for i in range(count):
        s = x[:, i * hop:(i + 1) * hop]
        a, b = s.min() / peak, s.max() / peak
        mid = 20 + height + wave_h // 2
        d.line((50 + i, mid - b * wave_h / 2, 50 + i, mid - a * wave_h / 2), fill=(120, 200, 255))
    step = next(s for s in (0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 20) if seconds / s <= 14)
    for k in range(int(seconds / step) + 1):
        px = 50 + int(k * step * FS / hop)
        d.line((px, 20 + height, px, 24 + height), fill=(255, 255, 255))
        d.text((px + 2, 20 + height), f'{k * step:g}', fill=(170, 170, 180))
    return canvas


def sheet(items, path, width=1100, height=220, columns=1):
    """items = [(title, samples), ...]"""
    pics = [picture(x, t, width, height) for t, x in items]
    rows = [pics[i:i + columns] for i in range(0, len(pics), columns)]
    w, h = width * columns, sum(max(p.height for p in r) + 6 for r in rows)
    out = Image.new('RGB', (w, h), (0, 0, 0))
    y = 0
    for r in rows:
        for c, p in enumerate(r):
            out.paste(p, (c * width, y))
        y += max(p.height for p in r) + 6
    out.save(path)


def describe(x, name=''):
    x = np.atleast_2d(x)
    lv = octave_levels(x)
    lo, sp, ro = modulation(x)
    f, p = signal.welch(x.mean(0), FS, nperseg=min(8192, x.shape[-1]))
    centroid = (f * p).sum() / p.sum()
    corr = np.corrcoef(x)[0, 1] if x.shape[0] == 2 else 1
    return (f'{name:22s} {x.shape[-1] / FS:6.2f}s  LUFS {dsp.lufs(x):6.1f} (max {dsp.loudest(x):6.1f}) peak {dsp.db(np.abs(x).max()):5.1f}  '
            f'centroid {centroid:5.0f}  L/R {corr:5.2f}  mod {lo:.2f}/{sp:.2f}/{ro:.2f}  oct ' + ' '.join(f'{v:4.0f}' for v in lv))


if __name__ == '__main__':
    out, files = sys.argv[1], sys.argv[2:]
    items = []
    for p in files:
        x = dsp.decode(p)
        print(describe(x, Path(p).stem))
        items.append((Path(p).name, x))
    sheet(items, out)
