"""Hand claps (applause, rhythmic claps of the stands) and finger whistles of the public.

A clap is a very short burst: the air pocket between the palms resonates between 500 Hz (hollow hands) and 2500 Hz (fingers on
the palm), with a low quality factor, plus a broad click of the skin (Repp 1987, Peltola 2007). Everybody keeps the same hands,
but no two claps are identical."""
from __future__ import annotations

import numpy as np
from scipy import fft as sfft
from scipy import signal

import hall
from dsp import FS, rng, samples, undb
from voice import SENDS, Seats

CLAP = 0.05


def clap(r: np.random.Generator, centre=None) -> np.ndarray:
    n = samples(CLAP)
    t = np.arange(n) / FS
    f = centre or float(np.clip(r.lognormal(np.log(1250), 0.42), 480, 2900))
    width = f * r.uniform(0.30, 0.62)
    noise = r.standard_normal(n)
    # excitation: contact of the hands (under 2 ms) then the air that escapes
    burst = noise * (np.exp(-t / r.uniform(0.0011, 0.0022)) + 0.10 * np.exp(-t / r.uniform(0.006, 0.013)))
    burst[: samples(0.0004)] *= np.linspace(0, 1, samples(0.0004))
    rad = np.exp(-np.pi * width / FS)
    body = signal.lfilter([1 - rad], [1, -2 * rad * np.cos(2 * np.pi * f / FS), rad * rad], burst)
    second = f * r.uniform(1.9, 2.7)
    rad2 = np.exp(-np.pi * second * 0.45 / FS)
    upper = signal.lfilter([1 - rad2], [1, -2 * rad2 * np.cos(2 * np.pi * min(second, 9000) / FS), rad2 * rad2], burst)
    click = signal.sosfilt(signal.butter(2, [2600, 10500], 'band', fs=FS, output='sos'), noise * np.exp(-t / 0.0013))
    x = body / np.abs(body).max() + upper / np.abs(upper).max() * r.uniform(0.18, 0.5) + click / np.abs(click).max() * r.uniform(0.12, 0.45)
    x *= np.minimum(1, (n - np.arange(n)) / (0.012 * FS))
    return x / np.sqrt((x ** 2).sum())


class Hands:
    """Many claps placed in time and in the hall; circular like Crowd."""

    def __init__(self, seconds: float, name: str, kinds=180):
        self.n = samples(seconds)
        self.r = rng(name)
        self.kinds = [clap(self.r) for _ in range(kinds)]
        self.events: list[list] = [[] for _ in range(kinds)]

    def add(self, times_, amps, gain, delay, kind=None):
        k = self.r.integers(len(self.kinds)) if kind is None else kind
        self.events[k].append((np.asarray(times_, float), np.asarray(amps, float), gain, delay))

    def render(self, direct=1.0, reverb=1.0) -> np.ndarray:
        n = self.n
        spec = np.zeros((5, n // 2 + 1), np.complex64)
        for kind, events in zip(self.kinds, self.events):
            if not events:
                continue
            hs = sfft.rfft(kind.astype(np.float32), n)
            for c in range(5):
                pos, amp = [], []
                for t, a, gain, delay in events:
                    if gain[c]:
                        pos.append((t + delay[c]) * FS)
                        amp.append(a * gain[c])
                if not pos:
                    continue
                p, a = np.concatenate(pos), np.concatenate(amp)
                q = np.floor(p).astype(np.int64)
                f = p - q
                spec[c] += sfft.rfft(np.bincount(np.concatenate([q % n, (q + 1) % n]), np.concatenate([a * (1 - f), a * f]), n).astype(np.float32)) * hs
        out = np.stack([spec[0], spec[1]]) * direct
        for s, place in enumerate(SENDS):
            out = out + spec[2 + s] * sfft.rfft(hall.impulse(place), n, axis=-1) * reverb
        return sfft.irfft(out, n, axis=-1)


def applause(h: Hands, count: int, start=0.0, end=None, sigma=4.0, closest=3.0, arrive=None, leave=None):
    """Everybody claps at his own rhythm: 3 to 5 claps per second, slightly irregular, with changes of energy."""
    r = h.r
    end = end or h.n / FS
    seats = Seats(r, count, closest=closest)
    for i in range(count):
        a = start + (0 if arrive is None else arrive(r))
        z = end - (0 if leave is None else leave(r))
        period = float(np.clip(r.normal(0.245, 0.045), 0.15, 0.42))
        m = int((z - a) / period) + 2
        if z <= a or m < 1:
            continue
        gaps = period * (1 + 0.045 * r.standard_normal(m)) * (1 + 0.08 * np.sin(np.arange(m) * r.uniform(0.05, 0.2) + 6 * r.random()))
        t = a + r.random() * period + np.cumsum(gaps)
        t = t[t < z]
        loud = undb(r.normal(0, sigma) + r.normal(0, 1.8, len(t)))
        h.add(t, loud, seats.gain[i], seats.delay[i])


def together(h: Hands, count: int, at: float, spread=0.026, sigma=4.0, closest=4.0):
    """One beat of a crowd that claps in rhythm."""
    seats = Seats(h.r, count, closest=closest)
    for i in range(count):
        h.add([at + h.r.normal(0, spread) - 0.03], [undb(h.r.normal(0, sigma))], seats.gain[i], seats.delay[i] * 0.5)


def whistles(seconds: float, name: str, count: int, density=0.35, sigma=5.0, start=0.0, end=None, reverb=1.0, direct=1.0, closest=6.0) -> np.ndarray:
    """People who whistle with their fingers against the referee: strong pure tones between 1.6 and 3.8 kHz that slide, with breath."""
    r = rng(name)
    n = samples(seconds)
    seats = Seats(r, count, closest=closest)
    ch = np.zeros((5, n))
    end = end or seconds
    for i in range(count):
        base = float(np.clip(r.lognormal(np.log(2350), 0.22), 1500, 3900))
        t0 = start + r.random() * 1.2 - 0.4
        while t0 < end:
            length = float(np.clip(r.lognormal(np.log(0.55), 0.45), 0.18, 1.6))
            m = samples(length)
            t = np.arange(m) / FS
            u = t / length
            style = r.random()
            bend = -0.16 * np.exp(-t / 0.05) + (0.10 * u if style < 0.4 else -0.14 * u ** 2 if style < 0.75 else 0.22 * np.sin(np.pi * u) - 0.05)
            f = base * (1 + bend + 0.006 * np.sin(2 * np.pi * r.uniform(4, 8) * t))
            jitter = np.cumsum(r.standard_normal(m)) * 0.012 / np.sqrt(FS / 200)
            ph = 2 * np.pi * np.cumsum(f) / FS + jitter
            env = np.minimum(1, t / 0.022) * np.minimum(1, (length - t) / 0.05) * (0.75 + 0.25 * np.sin(np.pi * u))
            air = signal.lfilter([1], [1, -0.55], r.standard_normal(m)) * 0.05
            x = env * (np.sin(ph) + 0.05 * np.sin(2 * ph) + 0.02 * np.sin(3 * ph) + air * (0.6 + 0.4 * np.sin(ph)))
            a = undb(r.normal(0, sigma))
            for c in range(5):
                g = seats.gain[i, c]
                if g:
                    k = int((t0 + seats.delay[i, c]) * FS)
                    idx = np.arange(k, k + m) % n
                    ch[c, idx] += x * g * a
            t0 += length + r.exponential(length * (1 - density) / density + 0.1)
    s = sfft.rfft(ch, axis=-1)
    out = s[:2] * direct
    for j, place in enumerate(SENDS):
        out = out + s[2 + j] * sfft.rfft(hall.impulse(place), n, axis=-1) * reverb
    return sfft.irfft(out, n, axis=-1)
