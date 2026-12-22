"""Original music of the game: menu theme (loop), stingers, jingles of the hall, and the sounds of the interface.

125 beats per minute: a sixteenth note lasts exactly 0.12 s = 5292 samples, so every loop falls on a whole number of samples.
Everything is written on circular tracks: the tail of the last bar rings over the first one, the loop has no seam."""
from __future__ import annotations

from functools import lru_cache

import numpy as np
from scipy import fft as sfft

import court
from dsp import FS, bandpass, envelope, fade, highpass, limit, lowpass, lufs, modal, rng, samples, saturate, shape, times, undb, wander

STEP = 5292
BAR = 16 * STEP
NAMES = {'C': 0, 'D': 2, 'E': 4, 'F': 5, 'G': 7, 'A': 9, 'B': 11}


def hz(note: str) -> float:
    """'D4', 'Bb3', 'C#5' to a frequency."""
    n = NAMES[note[0]] + note.count('#') - note[1:].count('b')
    return 440.0 * 2 ** ((n - 9) / 12 + int(note[-1]) - 4)


class Track:
    """Stereo buffer; when circular, what goes past the end comes back at the start."""

    def __init__(self, steps, circular=True, tail=0.0):
        self.n = int(steps * STEP) + (0 if circular else samples(tail))
        self.circular = circular
        self.x = np.zeros((2, self.n))

    def add(self, sound, step, gain=1.0, pan=0.0, shift=0.0):
        s = np.atleast_2d(sound)
        a = np.pi / 4 * (1 + np.clip(pan, -1, 1))
        s = np.vstack([s[0] * np.cos(a) * 1.414, s[-1] * np.sin(a) * 1.414]) * gain
        at = int(round(step * STEP + shift * FS))
        if self.circular:
            at %= self.n
            while s.shape[1]:
                m = min(s.shape[1], self.n - at)
                self.x[:, at:at + m] += s[:, :m]
                s, at = s[:, m:], 0
        else:
            at = max(0, at)
            m = max(0, min(s.shape[1], self.n - at))
            self.x[:, at:at + m] += s[:, :m]


# ---------------------------------------------------------------- instruments

def harmonics(phase, count):
    """cos(k phase), k = 1..count, by recurrence (much faster than calls to cos)."""
    c = np.cos(phase)
    a, b = np.ones_like(c), c
    for _ in range(count):
        yield b
        a, b = b, 2 * c * b - a


@lru_cache(maxsize=None)
def _brass(f, length, power, low, key):
    r = rng(f'brass{f:.2f}{length:.3f}{power}{low}{key}')
    release = 0.10
    t = times(length + release + 0.03)
    out = np.zeros((2, len(t)))
    players = 3 if low else 4
    formant, floor = (620.0, 0.30) if low else (1250.0, 0.22)
    for i in range(players):
        late = abs(r.normal(0, 0.007))
        u = np.maximum(0, t - late)
        attack = 0.030 if low else 0.022
        env = np.minimum(1, u / attack) ** 1.3 * (0.80 + 0.32 * np.exp(-u / 0.085)) * np.clip((length + release - u) / release, 0, 1) ** 1.6
        env = env * (1 + 0.035 * wander(r, len(t), 9, 1 / FS, False)) * power
        vibrato = 0.0045 * np.clip((u - 0.32) / 0.3, 0, 1) * np.sin(2 * np.pi * (5.1 + 0.4 * r.standard_normal()) * u + r.random() * 6)
        scoop = -0.028 * np.exp(-u / 0.022)
        ph = 2 * np.pi * np.cumsum(f * 2 ** (r.normal(0, 5) / 1200) * (1 + vibrato + scoop + 0.0012 * wander(r, len(t), 18, 1 / FS, False))) / FS + r.random() * 6.28
        count = int(min(26, 9500 / f))
        voice_ = np.zeros(len(t))
        logs = np.log(np.maximum(env, 1e-4))
        for k, h in enumerate(harmonics(ph, count), 1):
            fk = k * f
            weight = (floor + np.exp(-0.5 * (np.log2(fk / formant) / 0.95) ** 2)) / k ** 0.35
            # a brass gets brighter when it plays louder: the high harmonics grow faster than the low ones
            steep = 1 + 0.55 * np.sqrt(max(0.0, fk / formant - 0.6))
            voice_ += weight * h * np.exp(steep * logs)
        breath = bandpass(r.standard_normal(len(t)), 900, 5200, 1) * env * 0.05
        a = np.pi / 4 * (1 + (i - (players - 1) / 2) * 0.28)
        out += np.vstack([np.cos(a), np.sin(a)]) * (voice_ + breath)
    return out / players * 0.42


def brass(note, length, power=1.0, low=False, key=0):
    return _brass(hz(note), round(length, 3), round(power, 2), low, key)


@lru_cache(maxsize=None)
def _bass(f, length, bright):
    r = rng(f'bass{f:.2f}')
    t = times(length + 0.05)
    env = np.minimum(1, t / 0.004) * (0.72 + 0.28 * np.exp(-t / 0.09)) * np.clip((length + 0.04 - t) / 0.04, 0, 1)
    cut = 190 + bright * (1500 * np.exp(-t / 0.075) + 260)
    x = np.zeros(len(t))
    for detune in (-0.0032, 0.0032):
        ph = 2 * np.pi * f * 2 * (1 + detune) * t + r.random()
        for k, h in enumerate(harmonics(ph, int(3000 / (2 * f))), 1):
            x += h / k / np.sqrt(1 + (2 * f * k / cut) ** 4) * 0.30
    sub = np.sin(2 * np.pi * f * t + 0.3) + 0.22 * np.sin(4 * np.pi * f * t)
    return saturate((sub * 0.85 + x) * env, 1.25) * 0.7


def bass(note, length, bright=1.0):
    return _bass(hz(note), round(length, 3), round(bright, 2))


@lru_cache(maxsize=None)
def _pluck(f, bright):
    r = rng(f'pluck{f:.2f}')
    t = times(0.55)
    out = np.zeros((2, len(t)))
    for side in (0, 1):
        ph = 2 * np.pi * f * (1 + (side - 0.5) * 0.005) * t + r.random() * 6
        for k, h in enumerate(harmonics(ph, int(min(14, 9000 / f))), 1):
            out[side] += h / k ** 1.25 * np.exp(-t / (0.16 / (1 + 0.45 * (k - 1) / bright))) * (0.35 if k % 2 == 0 else 1)
    return fade(out * np.minimum(1, t / 0.002), 0, 0.1) * 0.4


def pluck(note, bright=1.0):
    return _pluck(hz(note), round(bright, 2))


@lru_cache(maxsize=None)
def _pad(f, length, cut):
    r = rng(f'pad{f:.2f}')
    t = times(length + 0.35)
    env = np.minimum(1, t / 0.12) * np.clip((length + 0.35 - t) / 0.35, 0, 1)
    out = np.zeros((2, len(t)))
    for i in range(6):
        ph = 2 * np.pi * f * 2 ** (r.normal(0, 7) / 1200) * t + r.random() * 6.28
        for k, h in enumerate(harmonics(ph, int(cut * 1.8 / f)), 1):
            out[i % 2] += h / k / np.sqrt(1 + (f * k / cut) ** 4)
    return out * env * 0.12


def pad(note, length, cut=1500):
    return _pad(hz(note), round(length, 3), cut)


@lru_cache(maxsize=None)
def organ(note, length):
    """Electronic organ of a hall: drawbars and rotating speaker."""
    f, t = hz(note), times(length + 0.06)
    turn = 2 * np.pi * 6.4 * t
    out = np.zeros((2, len(t)))
    for side, phase in ((0, 0.0), (1, 1.9)):
        wow = t + 0.00022 * np.sin(turn + phase)
        for ratio, a in ((0.5, 0.5), (1, 1), (1.5, 0.45), (2, 0.75), (3, 0.42), (4, 0.36), (5, 0.12), (6, 0.16), (8, 0.14)):
            out[side] += a * np.sin(2 * np.pi * f * ratio * wow + ratio)
        out[side] *= 1 + 0.16 * np.sin(turn + phase + 0.8)
    click = highpass(rng('click' + note).standard_normal(len(t)), 1500) * np.exp(-t / 0.004) * 0.25
    return saturate((out + click) * 0.28, 1.4) * np.minimum(1, t / 0.003) * np.clip((length + 0.04 - t) / 0.04, 0, 1) * 0.5


# ---------------------------------------------------------------- drums

@lru_cache(maxsize=None)
def kick():
    t = times(0.42)
    f = 47 + 120 * np.exp(-t / 0.018) + 30 * np.exp(-t / 0.07)
    body = np.sin(2 * np.pi * np.cumsum(f) / FS) * np.exp(-t / 0.13) * np.minimum(1, t / 0.0008)
    click = bandpass(rng('kick').standard_normal(len(t)), 1500, 6000, 1) * np.exp(-t / 0.0035)
    return fade(saturate(body * 1.6, 1.3) + click * 0.35, 0, 0.08)


@lru_cache(maxsize=None)
def snare(v=0):
    r = rng(f'snare{v}')
    t = times(0.40)
    head = modal(0.40, [182, 331, 412, 530], [0.17, 0.12, 0.1, 0.08], [1, 0.55, 0.4, 0.25], 0.12)
    wires = bandpass(r.standard_normal(len(t)), 1300, 9500, 1) * (np.exp(-t / 0.055) + 0.25 * np.exp(-t / 0.14))
    return fade(saturate(head * 0.85 + wires * 1.1, 1.2), 0.0004, 0.08) * 0.8


@lru_cache(maxsize=None)
def handclap(v=0):
    """A few people who clap together, close."""
    r = rng(f'clap{v}')
    t = times(0.30)
    x = np.zeros((2, len(t)))
    for _ in range(9):
        at = abs(r.normal(0, 0.009))
        u = t - at
        f = r.uniform(900, 1900)
        n = bandpass(r.standard_normal(len(t)), f * 0.6, f * 1.8, 1) * np.where(u > 0, np.exp(-np.maximum(u, 0) / r.uniform(0.007, 0.016)), 0)
        g = r.random()
        x += np.vstack([n * np.sqrt(g), n * np.sqrt(1 - g)])
    tail = bandpass(r.standard_normal((2, len(t))), 800, 4500, 1) * np.exp(-t / 0.06) * 0.22
    return fade(x + tail, 0.0004, 0.08) * 0.5


@lru_cache(maxsize=None)
def hat(open_=False, v=0):
    r = rng(f'hat{v}{open_}')
    t = times(0.34 if open_ else 0.075)
    x = np.zeros(len(t))
    for f in (3170, 4283, 5411, 6307, 7717, 8923):
        x += np.sign(np.sin(2 * np.pi * f * (1 + 0.004 * v) * t + r.random() * 6))
    x = highpass(x * 0.2 + r.standard_normal(len(t)) * 0.6, 7200, 3)
    return fade(x * np.exp(-t / (0.10 if open_ else 0.018)), 0.0003, 0.02) * 0.5


@lru_cache(maxsize=None)
def crash(v=0):
    r = rng(f'crash{v}')
    s = 2.6
    t = times(s)
    f = np.sort(r.uniform(420, 12500, 150))
    ring = modal(s, f, r.uniform(0.5, 2.3, 150) * (2500 / np.maximum(f, 2500)) ** 0.4, r.standard_normal(150) / 12)
    n = highpass(r.standard_normal((2, len(t))), 3200) * (np.exp(-t / 0.09) * 0.7 + np.exp(-t / 0.55) * 0.35)
    return fade(np.vstack([ring, np.roll(ring, 37)]) + n, 0.0008, 0.5) * 0.35


@lru_cache(maxsize=None)
def big(v=0):
    """Large ensemble drum: four players, never exactly together."""
    r = rng(f'big{v}')
    s = 1.1
    out = np.zeros((2, samples(s)))
    for i in range(4):
        x = court.pad(court.drum(i % 3), s)
        x = shape(x, [(30, 0), (120, 0), (600, 6), (3000, 9), (9000, 0)])
        d = samples(abs(r.normal(0, 0.006)))
        a = np.pi / 4 * (1 + (i - 1.5) * 0.5)
        out += np.vstack([np.cos(a), np.sin(a)]) * np.pad(x, (d, 0))[:len(x)]
    return fade(out, 0, 0.2) * 0.34


@lru_cache(maxsize=None)
def tom(v=0):
    s = 0.6
    f = (92, 118, 151)[v]
    r = rng(f'mtom{v}')
    x = modal(s, f * court.SKIN, np.linspace(0.5, 0.1, 10), np.linspace(1, 0.15, 10), 0.18) + 0.25 * bandpass(r.standard_normal(samples(s)), 500, 5000, 1) * np.exp(-times(s) / 0.008)
    return fade(court.unit(x), 0.0005, 0.15) * 0.8


def sweep(seconds, low, high, curve=2.2, name='sweep'):
    """Noise that rises before a new section."""
    r = rng(name)
    t = times(seconds)
    u = (t / seconds) ** curve
    n = r.standard_normal((2, len(t)))
    out = np.zeros((2, len(t)))
    centres = low * (high / low) ** (t / seconds)
    for c in np.geomspace(low, high, 14):
        out += bandpass(n, c / 1.3, c * 1.3, 1) * np.exp(-0.5 * (np.log2(centres / c) / 0.45) ** 2)
    return fade(out / np.abs(out).max() * u, 0.01, 0.02)


# ---------------------------------------------------------------- space and mastering

@lru_cache(maxsize=None)
def room(seconds, name='room', bright=1.0):
    """Diffuse stereo reverberation, shorter at high frequencies."""
    r = rng(name)
    n = samples(seconds * 1.1)
    t = np.arange(n) / FS
    out = np.zeros((2, n))
    for lo, hi, k in ((120, 400, 1.05), (400, 1500, 1.0), (1500, 4500, 0.72 * bright), (4500, 11000, 0.42 * bright)):
        out += bandpass(r.standard_normal((2, n)), lo, hi, 1) * np.exp(-6.91 * t / (seconds * k)) * (1 / np.sqrt((hi - lo) / 400))
    out *= np.minimum(1, t / 0.018)
    out = np.pad(out, ((0, 0), (samples(0.016), 0)))[:, :n]
    return out / np.sqrt((out ** 2).sum() / 2)


def wet(x, ir, circular):
    n = x.shape[1]
    if circular:
        h = np.zeros((2, n))
        m = min(n, ir.shape[1])
        h[:, :m] = ir[:, :m]
        return sfft.irfft(sfft.rfft(x, axis=-1) * sfft.rfft(h, axis=-1), n, axis=-1)
    size = sfft.next_fast_len(n + ir.shape[1], real=True)
    return sfft.irfft(sfft.rfft(x, size, axis=-1) * sfft.rfft(ir, size, axis=-1), size, axis=-1)[:, :n]


def duck(track, steps, depth=0.45, seconds=0.16):
    """The kick makes room for itself in the bass and the chords."""
    t = times(seconds * 2.2)
    dip = 1 - depth * np.exp(-t / (seconds * 0.55)) * np.minimum(1, t / 0.003)
    g = np.ones(track.n)
    for s in steps:
        at = int(s * STEP) % track.n
        m = min(len(dip), track.n - at)
        g[at:at + m] = np.minimum(g[at:at + m], dip[:m])
    track.x *= g


def master(x, target, circular, ceiling=0.80):
    """Tone, glue and loudness. A loop is processed between two copies of its own ends."""
    margin = samples(0.6)
    if circular:
        x = np.concatenate([x[:, -margin:], x, x[:, :margin]], axis=1)
    # small loudspeakers (phones) only play what is above 300 Hz: the energy must not stay in the bass
    x = shape(x, [(20, -40), (34, -8), (52, -2), (90, -1.5), (240, 0), (330, -1), (600, 0), (2000, 2), (4500, 3), (9000, 3.5), (15000, 1)])
    x = x * undb(target - lufs(x))
    x = saturate(x, 0.9) * np.tanh(0.9) / 0.9
    x = x * undb(target - lufs(x))
    x = limit(x, ceiling, 0.004, 0.09)
    return x[:, margin:-margin] if circular else x


# ---------------------------------------------------------------- the theme

CHORDS = {
    'Dm': ('D', ['D4', 'F4', 'A4']), 'Bb': ('Bb', ['D4', 'F4', 'Bb4']), 'F': ('F', ['C4', 'F4', 'A4']), 'C': ('C', ['C4', 'E4', 'G4']),
    'Gm': ('G', ['D4', 'G4', 'Bb4']), 'A': ('A', ['C#4', 'E4', 'A4']), 'D': ('D', ['D4', 'F#4', 'A4']), 'G': ('G', ['D4', 'G4', 'B4']),
}
BASS = {'D': 'D2', 'Bb': 'Bb1', 'F': 'F2', 'C': 'C2', 'G': 'G1', 'A': 'A1'}

"""Melody of the trumpets: (step in the bar, note, length in steps)."""
THEME = [
    [(0, 'D4', 3), (3, 'A4', 3), (6, 'D5', 4), (10, 'C5', 2), (12, 'D5', 4)],
    [(0, 'F5', 6), (6, 'E5', 2), (8, 'D5', 4), (12, 'C5', 4)],
    [(0, 'A4', 3), (3, 'C5', 3), (6, 'F5', 4), (10, 'E5', 2), (12, 'C5', 4)],
    [(0, 'D5', 6), (6, 'C5', 2), (8, 'G4', 7)],
    [(0, 'D4', 3), (3, 'A4', 3), (6, 'D5', 4), (10, 'E5', 2), (12, 'F5', 4)],
    [(0, 'G5', 6), (6, 'F5', 2), (8, 'D5', 7)],
    [(0, 'Bb4', 3), (3, 'D5', 3), (6, 'G5', 4), (10, 'F5', 2), (12, 'E5', 4)],
    [(0, 'E5', 4), (4, 'C#5', 4), (8, 'E5', 4), (12, 'A4', 3)],
]
"""Second voice, a third or a sixth under the first one."""
UNDER = [
    [(0, 'D4', 3), (3, 'F4', 3), (6, 'A4', 4), (10, 'A4', 2), (12, 'A4', 4)],
    [(0, 'D5', 6), (6, 'C5', 2), (8, 'Bb4', 4), (12, 'F4', 4)],
    [(0, 'F4', 3), (3, 'A4', 3), (6, 'C5', 4), (10, 'C5', 2), (12, 'A4', 4)],
    [(0, 'G4', 6), (6, 'G4', 2), (8, 'E4', 7)],
    [(0, 'D4', 3), (3, 'F4', 3), (6, 'A4', 4), (10, 'A4', 2), (12, 'D5', 4)],
    [(0, 'D5', 6), (6, 'D5', 2), (8, 'Bb4', 7)],
    [(0, 'G4', 3), (3, 'Bb4', 3), (6, 'D5', 4), (10, 'D5', 2), (12, 'Bb4', 4)],
    [(0, 'C#5', 4), (4, 'A4', 4), (8, 'C#5', 4), (12, 'E4', 3)],
]
VERSE = ['Dm', 'Dm', 'Bb', 'C', 'Dm', 'Dm', 'Gm', 'A']
CHORUS = ['Dm', 'Bb', 'F', 'C', 'Dm', 'Bb', 'Gm', 'A']
BRIDGE = ['Bb', 'C', 'Dm', 'F', 'Bb', 'C', 'A', 'A']


def theme(_=0):
    """24 bars: groove with short calls of the brass, full theme, bridge that climbs back to the groove."""
    song = VERSE + CHORUS + BRIDGE
    steps = len(song) * 16
    drums, low, chords, lead = Track(steps), Track(steps), Track(steps), Track(steps)
    kicks = []
    r = rng('theme')
    for b, name in enumerate(song):
        part, i, s = b // 8, b % 8, b * 16
        root, notes = CHORDS[name]
        # rhythm
        pattern = {0: (0, 6, 10), 1: (0, 3, 6, 10), 2: (0,) if i < 4 else (0, 4, 8, 12)}[part]
        if part == 2 and i == 7:
            pattern = (0, 2, 4, 6, 8, 10)
        for k in pattern:
            drums.add(kick(), s + k, 0.95)
            kicks.append(s + k)
        if part < 2 or i >= 4:
            for k in (4, 12):
                drums.add(snare(k // 8), s + k, 0.62 if part else 0.5)
                drums.add(handclap(k // 8 + b % 2 * 2), s + k, 0.55)
        if part == 1 and i % 2:
            drums.add(snare(3), s + 15, 0.22)
        for k in range(16):
            if part == 2 and i < 4 and k % 4 != 2:
                continue
            accent = (0.30, 0.13, 0.22, 0.13)[k % 4]
            drums.add(hat(False, k % 3), s + k, accent * r.uniform(0.85, 1.15) * (1.15 if part == 1 else 0.9), 0.25, 0.004 * (k % 2))
        if part == 1:
            for k in (2, 6, 10, 14):
                drums.add(hat(True), s + k, 0.13, 0.25)
        # low drums answer the kick
        for k, g in {0: ((0, 1.0), (3, 0.55), (6, 0.8)), 1: ((0, 0.9), (6, 0.7), (11, 0.5)), 2: ((0, 1.0), (6, 0.7), (8, 0.8), (14, 0.6))}[part]:
            if part != 0 or i % 2 == 0:
                drums.add(big(k % 2), s + k, 0.62 * g)
        if i == 7 or (part == 0 and i == 3):
            for j, (k, v) in enumerate(((8, 2), (10, 2), (11, 1), (12, 1), (14, 0), (15, 0))):
                drums.add(tom(v), s + k, 0.42 + 0.05 * j, 0.5 - 0.2 * j)
        if b in (0, 8, 12, 20):
            drums.add(crash(b % 3), s, 0.42 if b != 0 else 0.34, -0.2)
        # bass
        note = BASS[root]
        up = note[:-1] + str(int(note[-1]) + 1)
        if part == 2 and i < 4:
            low.add(bass(note, 1.75, 0.35), s, 0.62)
        else:
            for k, n, d in ((0, note, 1.6), (2, note, 0.8), (3, up, 0.9), (6, note, 1.7), (8, note, 0.9), (10, note, 0.9), (11, up, 0.8), (13, note, 0.8), (14, up, 1.6)):
                low.add(bass(n, d * 0.12 - 0.012, 0.75 if part == 0 else 1.0), s + k, 0.66 if n == note else 0.5)
        # chords
        for n in notes:
            chords.add(pad(n, 1.92, 1100 if part == 0 else 1900), s, 0.20 if part == 0 else 0.30)
        arp = [notes[0], notes[1], notes[2], notes[1][:-1] + str(int(notes[1][-1]) + 1)]
        for k in range(0, 16, 1 if part == 2 else 2):
            n = arp[(k // (1 if part == 2 else 2) * 3) % 4]
            chords.add(pluck(n[:-1] + str(int(n[-1]) + (1 if part == 2 else 0)), 0.7 + 0.5 * (part == 1)), s + k, 0.20 if part == 2 else 0.24, 0.6 * np.sin(k * 1.3))
        # brass
        if part == 0:
            hits = {1: ((0, 1.6), (3, 1.4), (6, 3.5)), 3: ((0, 1.6), (3, 1.4), (6, 1.4), (10, 2.8)), 5: ((0, 1.6), (3, 1.4), (6, 3.5)), 6: ((8, 1.5), (11, 1.5), (14, 1.6)), 7: ((0, 1.5), (3, 1.5), (6, 5.5))}.get(i, ())
            for k, d in hits:
                for j, n in enumerate(notes):
                    lead.add(brass(n, d * 0.12 - 0.02, 0.95, False, j), s + k, 0.24, (j - 1) * 0.35)
                lead.add(brass(BASS[root][:-1] + str(int(BASS[root][-1]) + 1), d * 0.12 - 0.02, 0.95, True), s + k, 0.36)
        elif part == 1:
            for k, n, d in THEME[i]:
                lead.add(brass(n, d * 0.12 - 0.02, 1.0), s + k, 0.50, -0.12)
            for k, n, d in UNDER[i]:
                lead.add(brass(n, d * 0.12 - 0.02, 0.88, False, 1), s + k, 0.32, 0.35)
            for k, d in ((0, 2.6), (6, 3.6), (12, 2.6)):
                lead.add(brass(BASS[root][:-1] + str(int(BASS[root][-1]) + 1), d * 0.12, 0.95, True), s + k, 0.40, -0.3)
                lead.add(brass(notes[0][:-1] + '3', d * 0.12, 0.9, True, 1), s + k, 0.28, 0.3)
        else:
            for j, n in enumerate(notes):
                lead.add(brass(n, 1.75, 0.55 + 0.05 * i, j == 0), s, 0.20 + 0.012 * i, (j - 1) * 0.5)
            if i >= 4:
                for k in (0, 3, 6, 10, 12) if i < 7 else (0, 2, 4, 6, 8, 10):
                    lead.add(brass(notes[2][:-1] + str(int(notes[2][-1]) + (i >= 6)), 0.17, 0.9, False, 2), s + k, 0.30)
    chords.add(sweep(1.92 * 2, 300, 9000, 2.6, 'riser'), 22 * 16, 0.20)
    chords.add(sweep(1.92, 400, 9000, 2.2, 'riser2'), 7 * 16, 0.16)
    duck(low, kicks, 0.5)
    duck(chords, kicks, 0.42)
    hall_, short = room(2.1), room(0.7, 'short')
    x = (drums.x + wet(drums.x, short, True) * 0.16) * 0.62 + low.x * 0.52 + chords.x * 1.25 + wet(chords.x, hall_, True) * 0.40 + lead.x * 1.3 + wet(lead.x, hall_, True) * 0.46
    return master(x, -14.5, True)


def hallLoop(_=0):
    """Eight bars that the loudspeakers of the hall play during a time-out and at half-time: drums, claps, bass and organ."""
    song = ['Dm', 'F', 'Gm', 'Dm', 'Bb', 'F', 'C', 'A']
    steps = len(song) * 16
    drums, low, keys = Track(steps), Track(steps), Track(steps)
    kicks = []
    for i, name in enumerate(song):
        s = i * 16
        root, notes = CHORDS[name]
        for k in (0, 4, 8, 12):
            drums.add(kick(), s + k, 0.95)
            kicks.append(s + k)
        for k in (4, 12):
            drums.add(handclap(k // 8), s + k, 0.9)
            drums.add(snare(1), s + k, 0.3)
        for k in range(2, 16, 4):
            drums.add(hat(True), s + k, 0.24, 0.2)
        for k in range(16):
            drums.add(hat(False, k % 3), s + k, 0.12)
        note = BASS[root]
        for k in (2, 3, 6, 7, 10, 11, 14):
            low.add(bass(note, 0.105, 1.0), s + k, 0.7)
        for k, d in ((0, 1), (3, 1), (6, 2)) if i % 2 == 0 else ((0, 1), (3, 1), (6, 1), (8, 1), (10, 3)):
            for n in notes:
                keys.add(organ(n, d * 0.12), s + k, 0.42)
        tune = [[(8, 'A4', 2), (10, 'D5', 2), (12, 'F5', 4)], [], [(8, 'G4', 2), (10, 'Bb4', 2), (12, 'D5', 4)], [], [(8, 'F5', 2), (10, 'D5', 2), (12, 'Bb4', 4)], [], [(8, 'G4', 2), (10, 'C5', 2), (12, 'E5', 4)], []][i]
        for k, n, d in tune:
            keys.add(organ(n, d * 0.12 - 0.01), s + k, 0.62)
    duck(low, kicks, 0.6)
    duck(keys, kicks, 0.35)
    x = drums.x * 0.62 + low.x * 0.55 + keys.x * 1.2 + wet(keys.x + drums.x * 0.2, room(1.1, 'keys'), True) * 0.24
    return master(x, -14.5, True)


# ---------------------------------------------------------------- stingers and jingles

def _finish(x, seconds, target, tail):
    x = master(x, target, False)[:, :samples(seconds)]
    t = np.arange(x.shape[1]) / FS
    return x * np.clip((seconds - t) / tail, 0, 1) ** 1.4


def stingGoal(_=0):
    """Goal of the home team: three rising chords in D major and a cymbal, two seconds and a half."""
    tr = Track(26, False, 1.6)
    bed = Track(26, False, 1.6)
    for k, notes, d in ((0, ['A4', 'D5', 'F#5'], 1.6), (3, ['B4', 'D5', 'G5'], 1.6), (6, ['D5', 'F#5', 'A5'], 9)):
        for j, n in enumerate(notes):
            tr.add(brass(n, d * 0.12, 1.0, False, j), k, 0.36, (j - 1) * 0.4)
        for j, n in enumerate(('D3', 'A3') if k != 3 else ('G2', 'D3')):
            tr.add(brass(n, d * 0.12, 1.0, True, j), k, 0.42, (j - 0.5) * 0.6)
        bed.add(kick(), k, 0.9)
        bed.add(big(k % 2), k, 0.8)
    for k in (10, 12, 13, 14):
        bed.add(tom((k + 1) % 3), k, 0.42, 0.2 * (k - 12))
    bed.add(crash(1), 6, 0.6)
    bed.add(snare(0), 6, 0.55)
    x = bed.x + tr.x + wet(tr.x, room(2.1), False) * 0.38 + wet(bed.x, room(0.7, 'short'), False) * 0.15
    return _finish(x, 3.4, -14, 1.4)


def stingVictory(_=0):
    """End of a match that is won: fanfare in D major made from the first notes of the theme."""
    tr, bed = Track(64, False, 2.0), Track(64, False, 2.0)
    tune = [(0, 'D4', 3), (3, 'A4', 3), (6, 'D5', 4), (10, 'E5', 2), (12, 'F#5', 4), (16, 'G5', 6), (22, 'F#5', 2), (24, 'E5', 4), (28, 'F#5', 2), (30, 'G5', 2), (32, 'A5', 16)]
    under = [(0, 'D4', 3), (3, 'F#4', 3), (6, 'A4', 4), (10, 'C#5', 2), (12, 'D5', 4), (16, 'D5', 6), (22, 'D5', 2), (24, 'C#5', 4), (28, 'D5', 2), (30, 'E5', 2), (32, 'F#5', 16)]
    for k, n, d in tune:
        tr.add(brass(n, d * 0.12 - 0.02, 1.0), k, 0.52, -0.15)
    for k, n, d in under:
        tr.add(brass(n, d * 0.12 - 0.02, 0.92, False, 1), k, 0.36, 0.35)
    for k, notes, d in ((0, ('D2', 'A2', 'D3'), 11.5), (12, ('D2', 'F#3', 'A3'), 3.5), (16, ('G2', 'D3', 'B3'), 7.5), (24, ('A2', 'E3', 'C#4'), 7.5), (32, ('D2', 'A2', 'F#3'), 16)):
        for j, n in enumerate(notes):
            tr.add(brass(n, d * 0.12, 0.9, True, j), k, 0.34, (j - 1) * 0.5)
            bed.add(pad(n[:-1] + str(int(n[-1]) + 1), d * 0.12, 1700), k, 0.5)
    for k in (0, 6, 12, 16, 22, 24, 28, 30, 32):
        bed.add(kick(), k, 0.8)
        bed.add(big(k % 2), k, 0.7)
    for k in range(24, 32):
        bed.add(snare(k % 2), k, 0.10 + 0.05 * (k - 24))
    for k in (0, 16, 32):
        bed.add(crash(k // 16), k, 0.5)
    x = bed.x + tr.x + wet(tr.x + bed.x * 0.3, room(2.6, 'large'), False) * 0.42
    return _finish(x, 7.0, -14, 2.4)


def stingDefeat(_=0):
    """Defeat: low brass that goes down, no cymbal, a drum alone."""
    tr, bed = Track(56, False, 2.0), Track(56, False, 2.0)
    for k, notes, d, p in ((0, ('D3', 'A3', 'F4'), 7, 0.62), (8, ('C3', 'G3', 'E4'), 7, 0.58), (16, ('Bb2', 'F3', 'D4'), 11, 0.55), (28, ('A2', 'E3', 'C#4'), 3.5, 0.5), (32, ('D2', 'A2', 'F3', 'D4'), 18, 0.5)):
        for j, n in enumerate(notes):
            tr.add(brass(n, d * 0.12, p, True, j), k, 0.40, (j - 1) * 0.4)
            bed.add(pad(n, d * 0.12, 900), k, 0.9)
    for k, g in ((0, 0.6), (16, 0.5), (32, 0.7), (35, 0.35)):
        bed.add(big(k % 2), k, g)
    x = bed.x + tr.x + wet(tr.x + bed.x * 0.4, room(2.8, 'large', 0.8), False) * 0.5
    return _finish(x, 6.2, -17, 2.4)


def wipe(_=0):
    """Replay: air that passes in front of the camera from left to right, short low hit."""
    s = 1.0
    t = times(s)
    r = rng('wipe')
    x = court.rush(r, s, 260, 5200, 0.34, 0.13)
    glass = sum(np.sin(2 * np.pi * f * t + f) * np.exp(-np.maximum(t - 0.34, 0) / 0.16) * (t > 0.34) for f in (1174.7, 1760.0, 2349.3)) * 0.05
    p = np.clip((t - 0.1) / 0.5, 0, 1) * np.pi / 2
    y = np.vstack([x * np.cos(p) + glass, x * np.sin(p) + glass])
    thud = court.pad(kick(), s) * 0.55
    d = samples(0.33)
    y += np.pad(thud, (d, 0))[:len(t)]
    return _finish(y, 0.95, -18, 0.3)


def jingle(v):
    """Short calls of the hall loudspeakers between two actions: organ or brass, drums and claps. Three different ones."""
    tr, bed = Track(40, False, 0.8), Track(40, False, 0.8)
    if v == 0:
        for k, n in ((0, 'D4'), (2, 'F4'), (4, 'G4'), (6, 'A4'), (8, 'C5'), (10, 'A4'), (12, 'G4'), (14, 'A4'), (16, 'D5')):
            tr.add(organ(n, 0.20 if k < 16 else 0.9), k, 0.9)
            tr.add(organ(n[:-1] + str(int(n[-1]) - 1), 0.20 if k < 16 else 0.9), k, 0.6)
        beats = (0, 4, 8, 12, 16)
        claps_ = (19, 21, 22, 24)
    elif v == 1:
        for k, chord, d in ((0, 'Dm', 1.4), (3, 'Dm', 1.4), (6, 'F', 1.4), (8, 'Gm', 3), (16, 'Dm', 1.4), (19, 'F', 1.4), (22, 'C', 1.4), (24, 'Dm', 5)):
            for j, n in enumerate(CHORDS[chord][1]):
                tr.add(brass(n, d * 0.12, 0.95, False, j), k, 0.42, (j - 1) * 0.4)
        beats = (0, 3, 6, 8, 16, 19, 22, 24)
        claps_ = (12, 14)
    else:
        for i, root in enumerate(('D2', 'D2', 'F2', 'G2')):
            for k in (0, 2, 3, 6):
                bed.add(bass(root, 0.11, 1.0), i * 8 + k, 0.8)
        for k, n in ((0, 'A4'), (3, 'A4'), (6, 'C5'), (8, 'D5'), (16, 'A4'), (19, 'C5'), (22, 'D5'), (24, 'F5')):
            tr.add(organ(n, 0.28 if k not in (8, 24) else 0.55), k, 0.85)
        beats = (0, 4, 8, 12, 16, 20, 24, 28)
        claps_ = (4, 12, 20, 28)
    for k in beats:
        bed.add(kick(), k, 0.9)
    for k in claps_:
        bed.add(handclap(k % 4), k, 1.0)
        bed.add(snare(1), k, 0.35)
    x = bed.x * 0.62 + tr.x * 1.15 + wet(tr.x, room(1.1, 'keys'), False) * 0.21
    return _finish(x, (3.8, 4.2, 4.4)[v], -14.5, 0.8)


# ---------------------------------------------------------------- interface

def uiMove(v):
    """The ball falls softly into the hand: one short round touch, never tiring when a finger runs through a list."""
    r = rng(f'uiMove{v}')
    s = 0.11
    body = court.unit(court.hit(s, 0.0075, np.array([215, 338, 505]) * (1 + 0.04 * r.standard_normal(3)), [0.055, 0.045, 0.035], [1, 0.8, 0.5], 0.6))
    x = body * 0.8 + court.palms(r, s, 1.0, 2, 0.004) * 0.45
    return fade(court.balance(x, (-30, -14, -4, -3, -6, -11, -18, -28)), 0.001, 0.05)


def uiOk(_=0):
    """Firm catch, then two short notes of the theme."""
    s = 0.42
    t = times(s)
    x = court.pad(court.catchHard(1), s) * 0.75
    for at, f, g in ((0.0, hz('D5'), 0.20), (0.07, hz('A5'), 0.24)):
        u = np.maximum(0, t - at)
        x = x + g * (np.sin(2 * np.pi * f * u) + 0.35 * np.sin(4 * np.pi * f * u) * np.exp(-u / 0.03) + 0.12 * np.sin(6 * np.pi * f * u) * np.exp(-u / 0.015)) * np.exp(-u / 0.085) * (1 - np.exp(-u / 0.002))
    return fade(x, 0.001, 0.12)


def uiBack(_=0):
    """The ball leaves: a small breath of air that goes down, and a bounce."""
    s = 0.26
    r = rng('uiBack')
    x = court.pad(court.dribble(2), s) * 0.85
    air = court.rush(r, s, 1800, 420, 0.10, 0.05) * 0.16
    return fade(x + air, 0.001, 0.08)


def uiError(_=0):
    """Two dull knocks, no buzzer."""
    s = 0.34
    x = np.zeros(samples(s))
    for at, k in ((0.0, 1.0), (0.105, 0.86)):
        knock = court.hit(0.2, 0.004, np.array([164, 247, 392, 611]) * k, [0.09, 0.08, 0.06, 0.04], [1, 0.8, 0.5, 0.3], 0.8)
        x += court.late(court.unit(knock), at, s)
    return fade(x * 0.9, 0.0008, 0.1)


def uiWhoosh(_=0):
    s = 0.42
    r = rng('uiWhoosh')
    t = times(s)
    x = court.rush(r, s, 260, 2300, 0.17, 0.062)
    p = np.clip(t / 0.34, 0, 1) * np.pi / 2
    return fade(np.vstack([x * np.cos(p), x * np.sin(p)]), 0.005, 0.1)


def uiReveal(_=0):
    """A player card turns over: air that rises, hit, bright open chord."""
    tr = Track(16, False, 0.6)
    at = 3.6
    tr.add(sweep(at * 0.12, 500, 9000, 2.0, 'reveal'), 0, 0.5)
    tr.add(kick(), at, 0.8)
    tr.add(big(0), at, 0.6)
    for j, n in enumerate(('D4', 'A4', 'D5', 'E5', 'A5')):
        tr.add(pluck(n, 1.5), at + j * 0.35, 0.55, (j - 2) * 0.35)
        tr.add(pad(n, 0.7, 2600), at, 0.35)
    for j, n in enumerate(('A4', 'D5', 'F#5')):
        tr.add(brass(n, 0.42, 0.7, False, j), at, 0.18, (j - 1) * 0.4)
    x = tr.x + wet(tr.x, room(1.6, 'reveal'), False) * 0.35
    return _finish(x, 2.0, -16, 0.9)
