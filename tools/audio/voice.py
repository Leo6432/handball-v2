"""Crowds of synthetic voices.

Each voice is a train of glottal pulses (rhythm = pitch curve with jitter and shimmer) sent through the vocal tract of
its owner: every pulse triggers the impulse response of a vowel (formants, bandwidths and spectral tilt that depend on the
vocal effort). All the pulses of the people who share a size of vocal tract and a vowel go into the same track, so a few
hundred filters are enough for thousands of people. Consonants are bursts of filtered noise. Each person has a seat: the
near ones are heard directly, all of them through the reverberation of the hall."""
from __future__ import annotations

from functools import lru_cache

import numpy as np
from scipy import fft as sfft
from scipy.ndimage import uniform_filter1d

import hall
from dsp import FS, min_phase, rng, samples, undb

"""Formants of French vowels for a man of average size (Hz)."""
VOWELS = {
    'a': (760, 1330, 2500, 3500, 4400),
    'E': (570, 1750, 2500, 3550, 4400),
    'e': (390, 2050, 2650, 3550, 4400),
    'i': (300, 2250, 3000, 3650, 4500),
    'O': (550, 1080, 2450, 3400, 4300),
    'o': (410, 820, 2350, 3300, 4300),
    'u': (320, 780, 2250, 3250, 4200),
    'y': (290, 1800, 2150, 3300, 4300),
    '2': (390, 1430, 2300, 3300, 4300),
    '@': (500, 1420, 2350, 3350, 4300),
    'A~': (640, 980, 2500, 3400, 4300),
    'E~': (640, 1380, 2450, 3400, 4300),
}
"""Closed or half closed tracts of the consonants: the sound glides from them to the next vowel."""
VOWELS |= {
    'U': (460, 960, 2400, 3300, 4300), # "wooo" at full voice
    'B': (250, 850, 2300, 3300, 4300), # lips: p b f v
    'D': (260, 1750, 2700, 3500, 4400), # tip of the tongue: t d s z
    'G': (260, 2050, 2450, 3400, 4300), # back of the tongue: k g, ch j
    'N': (260, 1150, 2250, 3300, 4300), # nose: m n
    'L': (360, 1250, 2700, 3400, 4300), # l r
}
ORDER = list(VOWELS)
INDEX = {v: i for i, v in enumerate(ORDER)}
"""How often each vowel is heard in French."""
SPOKEN = ['a', 'E', 'e', 'i', 'O', 'o', 'u', 'y', '2', '@', 'A~', 'E~']
FREQUENT = np.array([0.17, 0.12, 0.13, 0.13, 0.05, 0.05, 0.06, 0.05, 0.04, 0.10, 0.07, 0.03])
"""Consonants: (tract, length in s, level of the voice in the closure, noise, share in French)."""
CONSONANTS = {
    'p': ('B', 0.085, 0.0, 'p', 0.07), 't': ('D', 0.080, 0.0, 't', 0.11), 'k': ('G', 0.085, 0.0, 'k', 0.07),
    'b': ('B', 0.065, 0.16, 'p', 0.03), 'd': ('D', 0.060, 0.16, 't', 0.08), 'g': ('G', 0.060, 0.16, 'k', 0.02),
    's': ('D', 0.105, 0.0, 's', 0.11), 'S': ('G', 0.105, 0.0, 'S', 0.03), 'f': ('B', 0.095, 0.0, 'f', 0.03),
    'z': ('D', 0.075, 0.22, 's', 0.04), 'Z': ('G', 0.075, 0.22, 'S', 0.04), 'v': ('B', 0.060, 0.28, 'f', 0.05),
    'm': ('N', 0.070, 0.40, None, 0.06), 'n': ('N', 0.060, 0.40, None, 0.06), 'l': ('L', 0.055, 0.55, None, 0.09), 'r': ('L', 0.060, 0.38, 'h', 0.11),
}
CONSONANT_ORDER = list(CONSONANTS)
CONSONANT_SHARE = np.array([CONSONANTS[c][4] for c in CONSONANT_ORDER])
CONSONANT_SHARE /= CONSONANT_SHARE.sum()
BANDWIDTH = np.array([85, 110, 150, 230, 320.0])

"""Consonant noises: (low, high) of the band in Hz, level in dB relative to a vowel, usual length in seconds."""
NOISES = {'s': (4500, 9500, -13, 0.10), 'S': (2100, 6000, -11, 0.10), 'f': (1500, 9000, -24, 0.08), 't': (2500, 7500, -15, 0.022), 'k': (1200, 3200, -14, 0.028), 'p': (400, 1600, -18, 0.018), 'h': (500, 2600, -20, 0.09)}
NOISE_ORDER = list(NOISES)


@lru_cache(maxsize=None)
def tract(vowel: str, size: float, effort: float, sex: float, length=1600) -> np.ndarray:
    """Pulse response of one vowel. `size`: scale of the formants (1 man, 1.17 woman, 1.32 child). `effort`: 0 soft, 0.33 normal,
    0.66 loud, 1 shout. `sex`: pitch register that sets the glottal formant."""
    n = 4096
    f = sfft.rfftfreq(n, 1 / FS)
    formants = np.array(VOWELS[vowel], float) * size
    formants[0] *= 1 + 0.32 * max(0.0, effort - 0.33) # the jaw opens when the voice rises
    widths = BANDWIDTH * size * (1 + 0.5 * max(0.0, effort - 0.33))
    # a tube of 17 cm has about one resonance per kilohertz, also above the five that make the vowels
    high = 5400 * size + 1050 * size * np.arange(9)
    mag = np.ones_like(f)
    for c, b in zip(np.concatenate([formants, high]), np.concatenate([widths, 420 * size + 60 * np.arange(9)])):
        mag *= c * c / np.sqrt((c * c - f * f) ** 2 + (b * f) ** 2)
    mag = np.where(f > high[-1], np.interp(high[-1], f, mag) * (high[-1] / np.maximum(f, 1)) ** 3, mag)
    glottal = (125 + 190 * effort) * (1 + 0.75 * sex)
    corner = 900 * 2 ** (2.6 * effort) # the vocal folds close faster: more high harmonics
    source = (f / glottal) / (1 + (f / glottal) ** 2) / np.sqrt(1 + (f / corner) ** 2)
    mag = mag * source
    # turbulence fills the treble: above 3 kHz a voice never falls faster than 14 dB per octave (normal) or 8 dB (shout, ANSI S3.5)
    level = np.sqrt((mag[(f > 2200) & (f < 3800)] ** 2).mean())
    slope = 2.3 - 0.9 * np.clip((effort - 0.33) / 0.6, 0, 1)
    mag = np.where(f > 2600, np.maximum(mag, 0.6 * level * (3000 / np.maximum(f, 1)) ** slope), mag)
    mag = mag / np.sqrt(1 + (f / 14500) ** 10)
    h = min_phase(np.maximum(mag, 1e-6), length)
    return h / np.sqrt((h ** 2).sum())


class Seats:
    """Places of the public around the court, seen from the seat of the commentators."""

    def __init__(self, r: np.random.Generator, count: int, areas=(0.34, 0.30, 0.18, 0.18), closest=4.0):
        """areas = share of the near stand, far stand, left end, right end"""
        a = r.choice(4, size=count, p=np.array(areas) / sum(areas))
        u, v, w = r.random((3, count))
        x = np.select([a == 0, a == 1, a == 2, a == 3], [-22 + 44 * u, -22 + 44 * u, -27 + 5 * v, 22 + 5 * v])
        z = np.select([a == 0, a == 1, a >= 2], [12.5 + 6 * v, -12.5 - 6 * v, -12 + 24 * u])
        y = 1.5 + 6 * v * (0.6 + 0.4 * w)
        dx, dy, dz = x - hall.LISTENER[0], y - hall.LISTENER[1], z - hall.LISTENER[2]
        d = np.maximum(np.sqrt(dx * dx + dy * dy + dz * dz), closest)
        self.distance = d
        left, right, dl, dr = hall.ears(dx, dz)
        self.count = count
        # channels: direct left, direct right, then one send per area of the hall
        self.gain = np.stack([left / d, right / d, (a == 1) * 1.0 + (a == 0) * 0.25, (a == 2) * 1.0 + (a == 0) * (x < 0) * 0.94, (a == 3) * 1.0 + (a == 0) * (x >= 0) * 0.94], 1)
        # the nearest sounds arrive first, the far ones up to 0.1 s later: that alone widens a shout of the whole hall
        self.delay = np.stack([d / hall.SOUND + dl, d / hall.SOUND + dr, d / hall.SOUND, d / hall.SOUND, d / hall.SOUND], 1)


SENDS = ((0.0, 4.5, -15.0), (-23.0, 4.0, 2.0), (23.0, 4.0, 2.0))


class Crowd:
    """Collects the utterances of many people, then renders them in the hall. Circular in time: what goes over the end comes back
    at the start, so a texture is a perfect loop; a single shout only needs enough silence for its tail."""

    def __init__(self, seconds: float, name: str):
        self.n = samples(seconds)
        self.r = rng(name)
        self.pulses: dict[tuple, list] = {}
        self.noise = {k: [] for k in NOISE_ORDER}
        self.seats: list[tuple] = []

    # ------------------------------------------------------------ people

    def person(self, women=0.35, children=0.08):
        """(size of the vocal tract, usual pitch, register)"""
        u = self.r.random()
        if u < children:
            return 1.3, 265 * 2 ** (self.r.normal(0, 0.16)), 1.0
        if u < children + women:
            return float(self.r.choice([1.13, 1.2])), 200 * 2 ** (self.r.normal(0, 0.14)), 0.8
        return float(self.r.choice([0.95, 1.0, 1.06])), 112 * 2 ** (self.r.normal(0, 0.17)), 0.0

    def voice(self, who, seat_gain, seat_delay, start, vowels, pitch, level, effort, amp=1.0, jitter=0.012, shimmer=0.08, double=0.0, breath=0.06, tremor=0.012):
        """One utterance. `vowels` = [(seconds, vowel)], `pitch` = [(seconds, Hz)], `level` = [(seconds, 0..1)]."""
        size, _, register = who
        end = level[-1][0]
        if end <= 0.02:
            return
        t = np.arange(0, end, 0.001)
        pt = np.array(pitch, float)
        f0 = np.exp(np.interp(t, pt[:, 0], np.log(pt[:, 1])))
        # slow tremor of the muscles
        f0 = f0 * (1 + tremor * np.sin(2 * np.pi * (5.2 + self.r.random()) * t + 6 * self.r.random()))
        phase = np.cumsum(f0) * 0.001
        k = np.arange(1, int(phase[-1]))
        if len(k) < 2:
            return
        at = np.interp(k, phase, t)
        at = at + self.r.standard_normal(len(at)) * jitter / np.interp(at, t, f0)
        lv = np.array(level, float)
        lv[:, 0] = np.maximum.accumulate(lv[:, 0] + np.arange(len(lv)) * 1e-6)
        w = np.interp(at, lv[:, 0], lv[:, 1]) * (1 + shimmer * self.r.standard_normal(len(at)))
        if double: # hoarse voices: one pulse out of two is weaker
            w = w * np.where(k % 2, 1, 1 - double)
        w = w * amp * np.sqrt(200 / np.interp(at, t, f0))
        if breath:
            # turbulence: a few random grains between two pulses, through the same vowel
            grains = 8 if len(at) < 400 else 3
            gap = 1 / np.interp(at, t, f0)
            at = np.concatenate([at, (at[:, None] + self.r.random((len(at), grains)) * gap[:, None]).ravel()])
            w = np.concatenate([w, (w[:, None] * self.r.standard_normal((len(w), grains)) * breath / np.sqrt(grains) * 3).ravel()])
        times_v = np.array([v[0] for v in vowels], float)
        ids = np.array([INDEX[v[1]] for v in vowels])
        j = np.clip(np.searchsorted(times_v, at, side='right') - 1, 0, len(ids) - 1)
        nxt = np.minimum(j + 1, len(ids) - 1)
        gap = np.maximum(times_v[nxt] - times_v[j], 1e-3)
        # glide between two positions of the mouth during the last part of the first one, at most 90 ms
        x = np.clip(1 - (times_v[nxt] - at) / np.minimum(0.09, gap), 0, 1) * (nxt > j)
        x = x * x * (3 - 2 * x)
        store = self.pulses.setdefault((size, round(effort, 2), register), [])
        seat = len(self.seats)
        self.seats.append((seat_gain, seat_delay))
        store.append((ids[j], at + start, w * (1 - x), np.full(len(at), seat)))
        moving = x > 0
        if moving.any():
            store.append((ids[nxt][moving], at[moving] + start, (w * x)[moving], np.full(moving.sum(), seat)))

    def burst(self, kind, start, seat_gain, seat_delay, amp=1.0, length=None):
        self.noise[kind].append((start, length or NOISES[kind][3], amp, seat_gain, seat_delay))

    # ------------------------------------------------------------ sound

    def render(self, direct=1.0, reverb=1.0, seconds_ir=3.0) -> np.ndarray:
        n = self.n
        spec = np.zeros((5, n // 2 + 1), np.complex64)
        if self.seats:
            gain_of = np.array([s[0] for s in self.seats])
            delay_of = np.array([s[1] for s in self.seats])
        for (size, effort, register), parts in sorted(self.pulses.items()):
            ids, at, w, seat = (np.concatenate([p[i] for p in parts]) for i in range(4))
            for v in np.unique(ids):
                m = ids == v
                seats = seat[m]
                hs = sfft.rfft(tract(ORDER[v], size, effort, register).astype(np.float32), n)
                for c in range(5):
                    a = w[m] * gain_of[seats, c]
                    on = a != 0
                    if not on.any():
                        continue
                    p = (at[m][on] + delay_of[seats[on], c]) * FS
                    q = np.floor(p).astype(np.int64)
                    frac = p - q
                    a = a[on]
                    track = np.bincount(np.concatenate([q % n, (q + 1) % n]), np.concatenate([a * (1 - frac), a * frac]), n)
                    spec[c] += sfft.rfft(track.astype(np.float32)) * hs
        for kind, events in self.noise.items():
            if not events:
                continue
            lo, hi, level, _ = NOISES[kind]
            energy = np.zeros((5, n))
            for start, length, amp, gain, delay in events:
                m = samples(length)
                win = (amp * np.sin(np.linspace(0, np.pi, m)) ** (0.7 if length > 0.05 else 0.35)) ** 2
                for c in range(5):
                    if gain[c]:
                        i = int((start + delay[c]) * FS) % n
                        k = min(m, n - i)
                        energy[c, i:i + k] += win[:k] * gain[c] ** 2
                        if k < m:
                            energy[c, :m - k] += win[k:] * gain[c] ** 2
            f = sfft.rfftfreq(n, 1 / FS)
            band = 1 / np.sqrt((1 + (lo / np.maximum(f, 1)) ** 6) * (1 + (f / hi) ** 6))
            band *= undb(level) * 0.16 / np.sqrt((hi - lo) / 5000)
            for c in range(5):
                spec[c] += sfft.rfft(np.sqrt(energy[c]) * self.r.standard_normal(n)) * band
        out = np.stack([spec[0], spec[1]]) * direct
        for s, place in enumerate(SENDS):
            h = hall.impulse(place, seconds_ir)
            out = out + spec[2 + s] * sfft.rfft(h, n, axis=-1) * reverb
        return sfft.irfft(out, n, axis=-1)


# ---------------------------------------------------------------- ways of speaking

def talk(c: Crowd, who, gain, delay, effort=0.4, amp=1.0, activity=0.5, rate=1.0, offset=0.0, span=None):
    """A person who chats during the whole loop: phrases made of consonant + vowel syllables, pauses, French melody (the voice rises
    at the end of a group). `rate`: 1 = about five syllables per second."""
    r = c.r
    total = span or c.n / FS
    t = -r.random() * 3
    base = who[1] * (1 + 0.55 * max(0.0, effort - 0.2))
    while t < total - 0.4:
        phrase = min(float(np.clip(r.lognormal(0.45, 0.55), 0.35, 5)), total - t - 0.05)
        now, vowels, level, pitch = 0.0, [], [(0, 0)], []
        drift = r.normal(2.0, 1.2)
        if phrase > 0.3:
            # what the person says decides the loudness of the whole phrase
            loud_phrase = undb(r.normal(0, 1.5))
            while now < phrase - 0.12:
                tract_, length, closing, noise, _ = CONSONANTS[r.choice(CONSONANT_ORDER, p=CONSONANT_SHARE)]
                length *= r.uniform(0.75, 1.25) / rate
                last = phrase - now < 0.42
                d = float(np.clip(r.lognormal(np.log(0.105), 0.35), 0.05, 0.24)) * (1.9 if last else 1) / rate
                loud = loud_phrase * undb(r.normal(0, 2.0) + (1 if last else 0) - 3 * now / phrase)
                a, b = now + length, now + length + d
                vowels += [(now, tract_), (a - 0.004, tract_), (a + min(0.045, d * 0.45), SPOKEN[r.choice(12, p=FREQUENT)])]
                level += [(now + 0.018, loud * closing), (a - 0.006, loud * closing), (a + 0.014, loud * 0.9), (a + d * 0.45, loud), (b - 0.02, loud * 0.72)]
                tone = drift * (1 - 1.6 * now / phrase) + r.normal(0, 1.2) + (r.choice([5, 3.5, -4]) if last else 0)
                pitch += [(a, base * 2 ** ((tone - 0.4) / 12)), (a + d * 0.6, base * 2 ** (tone / 12))]
                if noise and t + now > 0:
                    if length > 0.07 and noise in 'sSf':
                        c.burst(noise, offset + t + now, gain, delay, amp * loud * undb(r.normal(0, 2)), length)
                    else:
                        c.burst(noise, offset + t + a - NOISES[noise][3] * 0.8, gain, delay, amp * loud * undb(r.normal(0, 2)))
                now = b
            level.append((now + 0.03, 0))
            c.voice(who, gain, delay, offset + t, vowels, pitch, level, effort, amp, jitter=0.015, shimmer=0.1, breath=0.55, tremor=0.004)
        pause = r.lognormal(0.0, 0.7) * (1 - activity) / activity
        t += max(now, 0.3) + 0.12 + pause * 1.35


def shout(c: Crowd, who, gain, delay, start, kind, length, amp=1.0, effort=0.95, lift=1.0):
    """One cry: 'ouais', 'aah', 'ooh' (disappointed), 'woo', 'he', 'non', 'hou' (booing)."""
    r = c.r
    size, base, register = who
    # a shout lies much higher than the speaking voice (a sigh does not), and nobody chooses the same note
    f = base * 2 ** (r.normal(15.5 if register < 0.5 else 13.5, 3.0) * lift / 12)
    a, z = 0.05 + r.random() * 0.06, length
    hoarse = float(np.clip(r.normal(0.12, 0.16), 0, 0.55)) if effort > 0.7 else 0.0
    jit = 0.012 + 0.022 * r.random() * (effort > 0.7)
    s = lambda semi: f * 2 ** (semi / 12)
    if kind == 'ouais':
        v = [(0, 'u'), (0.07, 'E'), (length * 0.5, r.choice(['E', 'a', 'E']))]
        p = [(0, s(-3)), (0.12, s(1.5)), (length * 0.4, s(1)), (z, s(-5 + r.normal(0, 1.5)))]
        l = [(0, 0), (a, 0.6), (0.16, 1), (length * 0.55, 0.85), (z - 0.12, 0.3), (z, 0)]
    elif kind == 'aah':
        v = [(0, 'a'), (length, 'a')]
        p = [(0, s(-4)), (0.18, s(0.5)), (length * 0.5, s(0)), (z, s(-4 + r.normal(0, 1.5)))]
        l = [(0, 0), (a + 0.05, 0.8), (0.25, 1), (length * 0.6, 0.8), (z - 0.15, 0.3), (z, 0)]
    elif kind == 'woo':
        f *= 2 ** ((9 if register < 0.5 else 6) / 12) # head voice
        v = [(0, 'U'), (length, 'U')]
        p = [(0, s(-6)), (0.22, s(3)), (length * 0.6, s(4)), (z, s(1 + r.normal(0, 2)))]
        l = [(0, 0), (0.12, 0.8), (0.25, 1), (length * 0.7, 0.9), (z - 0.1, 0.5), (z, 0)]
    elif kind == 'scream':
        f = (1050 if register > 0.5 else 560) * 2 ** (r.normal(0, 0.28)) # far above the usual register, F0 close to the first formant
        v = [(0, r.choice(['a', 'E'])), (length, 'a')]
        p = [(0, s(-5)), (0.10, s(0.5)), (length * 0.4, s(1.5)), (length * 0.7, s(0.5)), (z, s(-3 + r.normal(0, 1.5)))]
        l = [(0, 0), (0.05, 0.8), (0.12, 1), (length * 0.75, 0.85), (z - 0.08, 0.4), (z, 0)]
    elif kind == 'he':
        v = [(0, 'e'), (length * 0.4, 'E')]
        p = [(0, s(-1)), (0.07, s(2)), (z, s(-3))]
        l = [(0, 0), (0.035, 1), (length * 0.5, 0.8), (z, 0)]
        c.burst('h', start - 0.05, gain, delay, amp * 0.9)
    elif kind == 'ooh':
        v = [(0, 'O'), (0.12, 'o'), (length * 0.55, 'o'), (length, 'u')]
        p = [(0, s(-1)), (0.16, s(1.5)), (length * 0.35, s(0)), (z, s(-8 + r.normal(0, 1.5)))]
        l = [(0, 0), (0.09, 0.7), (0.2, 1), (length * 0.5, 0.75), (z - 0.12, 0.25), (z, 0)]
    elif kind == 'non':
        v = [(0, 'o'), (0.09, 'o'), (length, 'A~')]
        p = [(0, s(0)), (0.1, s(1.5)), (z, s(-6))]
        l = [(0, 0), (0.05, 0.4), (0.12, 1), (length * 0.6, 0.7), (z, 0)]
    else: # booing
        v = [(0, 'u'), (length, 'u')]
        p = [(0, s(-6)), (0.3, s(-4)), (z, s(-6.5))]
        l = [(0, 0), (0.15, 0.9), (length * 0.7, 0.9), (z, 0)]
    # the points must grow in time even for very short cries
    l = sorted((min(t, z), x) for t, x in l)
    c.voice(who, gain, delay, start, v, sorted((min(t, z), x) for t, x in p), l, effort, amp, jitter=jit, shimmer=0.12, double=hoarse, breath=0.16, tremor=0.006)


def sing(c: Crowd, who, gain, delay, start, notes, amp=1.0, effort=0.85, spread=0.35, loose=0.03):
    """People who chant together: notes = [(seconds, length, Hz, [vowels], consonant or None)]; each one is a little late, a little false,
    and sings in the octave that suits him."""
    r = c.r
    base = who[1] * 2 ** (6 / 12)
    late = r.normal(0, loose) + abs(r.normal(0, loose * 0.6))
    false = r.normal(0, spread)
    pitch, level, vowels = [], [(0, 0)], []
    t0 = notes[0][0]
    for t, length, hz, vs, cons in notes:
        octave = np.round(np.log2(base / hz))
        f = hz * 2 ** octave * 2 ** ((false + r.normal(0, 0.18)) / 12)
        a = t - t0 + r.normal(0, 0.008)
        a = max(a, level[-1][0] + 0.001)
        length = length * (1 + r.normal(0, 0.06))
        pitch += [(a, f * 2 ** (-0.9 / 12)), (a + min(0.09, length * 0.3), f), (a + length * 0.85, f * 2 ** (r.normal(-0.2, 0.2) / 12)), (a + length, f * 2 ** (-1.2 / 12))]
        level += [(a + 0.002, 0.12), (a + 0.055, 0.95), (a + length * 0.5, 1.0), (a + length * 0.86, 0.75), (a + length, 0.05)]
        for i, v in enumerate(vs):
            vowels.append((a + length * i / len(vs), v))
        if cons:
            c.burst(cons, start + late + a - 0.03, gain, delay, amp * 0.8)
    c.voice(who, gain, delay, start + late + t0, vowels, pitch, level, effort, amp, jitter=0.016, shimmer=0.1, double=float(np.clip(r.normal(0.05, 0.12), 0, 0.4)), breath=0.08)
