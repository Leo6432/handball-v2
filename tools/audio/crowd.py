"""The public: textures that loop (murmur, buzz, cheers, applause, protest) and reactions (roars, sighs, chants).

A crowd is recorded like on television: three planes. Hundreds of people heard through the reverberation of the hall (`far`),
a few dozens in front of the microphones of the stand (`mid`), a handful of neighbours (`near`). The ear needs the three:
the mass alone sounds like a waterfall or a train, the neighbours alone like a small room."""
from __future__ import annotations

import numpy as np

from dsp import FS, lufs, samples, shape, undb
from hands import Hands, applause, together, whistles
from voice import Crowd, Seats, shout, sing, talk

"""Joy: many voices leave their usual register (whoops, screams), that is what makes a crowd sound happy."""
CHEERS = {'scream': 0.36, 'woo': 0.27, 'ouais': 0.24, 'aah': 0.06, 'he': 0.07}
"""share of the near stand, far stand, left end, right end"""
AROUND, NEAR = (0.34, 0.30, 0.18, 0.18), (1, 0, 0.1, 0.1)
"""(people in the plane relative to the size asked, closest seat, seats, direct sound, reverberation, level in dB)"""
PLANES = {'far': (1.0, 7.0, AROUND, 1.6, 1.0, -11.0), 'mid': (0.10, 4.5, (0.8, 0, 0.15, 0.15), 1.0, 0.12, 0.0), 'near': (0.03, 3.0, NEAR, 1.0, 0.16, -1.0)}


"""Reverberation gathers around 200 Hz when hundreds of people talk: a sound engineer takes a little of it away."""
LIGHTER = [(20, -6), (160, -5.5), (270, -3.5), (450, 0), (20000, 0)]


def level(x, target):
    """Same loudness for every ingredient before the mix."""
    return x * undb(target - lufs(x))


def tidy(x, circular):
    """Removes the rumble that no microphone of a broadcast keeps and tames the low mids of the reverberation."""
    return shape(x, [(20, -60), (60, -24), (110, -8), (190, -3), (320, 0), (20000, 0)], circular)


def _choose(r, table):
    return str(r.choice(list(table), p=np.array(list(table.values())) / sum(table.values())))


def _length(r, kind):
    return float(r.uniform(0.28, 0.45)) if kind == 'he' else float(np.clip(r.lognormal(np.log(0.9), 0.4), 0.35, 2.3))


def planes(name, seconds, size, fill, tilt=(0.0, 0.0, 0.0)):
    """Mix of the three planes; `fill(crowd, seats)` makes the people of one plane speak."""
    out = 0
    for (plane, (share, closest, areas, direct, reverb, gain)), more in zip(PLANES.items(), tilt):
        c = Crowd(seconds, f'{name}-{plane}')
        fill(c, Seats(c.r, max(8, int(size * share)), areas, closest), plane)
        out = out + level(c.render(direct, reverb), -20 + gain + more)
    return out


# ---------------------------------------------------------------- loops

def talkers(name, seconds, size, efforts, activity=0.42):
    def fill(c, seats, plane):
        for i in range(seats.count):
            talk(c, c.person(0.45, 0.12), seats.gain[i], seats.delay[i], float(c.r.choice(efforts)), undb(c.r.normal(0, 3)), activity * (0.7 if plane == 'near' else 1), c.r.uniform(1.0, 1.35))
    return planes(name, seconds, size, fill)


def cries(c, seats, table, start=0.0, end=None, rest=0.4, sigma=5.0, first=0.8, effort=0.95, women=0.6, children=0.18, amount=None, react=None, lift=1.0):
    """People who shout again and again between `start` and `end`; `amount(t)` = loudness of the moment, `react` = delay of the first cry."""
    r = c.r
    end = end if end is not None else c.n / FS
    for i in range(seats.count):
        who = c.person(women, children)
        a = undb(r.normal(0, sigma))
        t = start + (react(r) if react else r.random() * first)
        while t < end:
            kind = _choose(r, table)
            length = _length(r, kind)
            shout(c, who, seats.gain[i], seats.delay[i], t, kind, length, a * (amount(t) if amount else 1), effort, lift)
            t += length + r.exponential(rest) + 0.05


def shouts(name, seconds, size, table, tilt=(0.0, 0.0, 0.0), **options):
    return planes(name, seconds, size, lambda c, seats, plane: cries(c, seats, table, **options), tilt)


def some(name, seconds, count, table, direct=1.0, reverb=0.6, closest=6.0, areas=AROUND, **options):
    """A few isolated people."""
    c = Crowd(seconds, name)
    cries(c, Seats(c.r, count, areas, closest), table, **options)
    return c.render(direct, reverb)


def claps(name, seconds, count, start=0.0, end=None, **options):
    h = Hands(seconds, name)
    applause(h, count, start, end, **options)
    return h.render(2.5, 0.8)


def murmur():
    s = 22.0
    few = some('murmur-cries', s, 9, {'he': 0.5, 'ouais': 0.3, 'woo': 0.2}, rest=9, first=9, sigma=3)
    x = level(shape(talkers('murmur', s, 330, [0.36, 0.45, 0.55]), LIGHTER, True), -22) + level(few, -34) + level(claps('murmur-claps', s, 5, 6.0, 9.5, closest=9), -39)
    return tidy(x, True)


def buzz():
    s = 17.0
    x = level(shape(talkers('buzz', s, 330, [0.55, 0.68, 0.8], activity=0.5), LIGHTER, True), -22)
    x = x + level(shouts('buzz-cries', s, 130, {'he': 0.35, 'ouais': 0.3, 'aah': 0.05, 'woo': 0.2, 'scream': 0.1}, rest=3.2, first=4), -25)
    return tidy(x + level(claps('buzz-claps', s, 60, sigma=5, closest=6), -33), True)


def cheer():
    s = 13.0
    x = level(shouts('cheer', s, 420, CHEERS, rest=0.45), -20) + level(claps('cheer-claps', s, 420), -26.5)
    return tidy(x + level(whistles(s, 'cheer-whistles', 9, density=0.18), -34), True)


def clapping():
    s = 13.0
    h = Hands(s, 'applause-near')
    applause(h, 110, sigma=6, closest=3)
    x = level(claps('applause', s, 700, sigma=5, closest=5), -26) + level(h.render(2.5, 0.3), -20)
    x = shape(x, [(20, 0), (1800, 0), (3500, -2.4), (7000, -4), (14000, -5.6)], True) # the hands of the other stand are far
    return tidy(x + level(some('applause-cries', s, 45, CHEERS, reverb=0.3, rest=2.4, first=2), -27), True)


def protest():
    s = 11.0
    x = level(whistles(s, 'protest', 46, density=0.42, sigma=5, closest=5, direct=1.5), -22) + level(whistles(s, 'protest-near', 6, density=0.3, sigma=3, closest=4, direct=5, reverb=0.4), -27)
    x = x + level(shouts('boo', s, 220, {'hou': 1.0}, rest=0.5, women=0.25, children=0.05, first=1.5), -23)
    return tidy(x + level(some('protest-voices', s, 50, {'he': 0.4, 'non': 0.35, 'aah': 0.25}, rest=1.6), -27), True)


# ---------------------------------------------------------------- reactions

def finish(x, seconds, fade_out=0.6):
    """Cuts a reaction at `seconds` with a natural end."""
    x = tidy(x, False)[:, :samples(seconds)]
    t = np.arange(x.shape[1]) / FS
    x = x * np.minimum(1, (seconds - t) / fade_out) ** 1.5
    x[:, :samples(0.004)] *= np.linspace(0, 1, samples(0.004))
    return x


def roar(v):
    """Goal of the home team: the hall explodes within a quarter of a second, then the voices tire and the hands take over."""
    n = f'roar{v}'
    amount = lambda t: float(np.interp(t, [0, 0.5, 1.6, 3.2, 5], [0.8, 1.1, 1.0, 0.6, 0.3]))
    react = lambda r: float(np.clip(r.lognormal(np.log(0.20), 0.65), 0.02, 1.6))
    x = level(shouts(n, 9.5, 460, CHEERS, end=3.9, rest=0.3, amount=amount, react=react), -20)
    x = x + level(claps(n + '-claps', 9.5, 620, 0.5, 8.2, arrive=lambda r: r.exponential(0.9), leave=lambda r: r.exponential(1.0)), -27)
    return finish(x + level(whistles(9.5, n + '-w', 8, density=0.2, start=0.8, end=4.5), -35), 7.2, 2.4)


def away(v):
    """Goal of the visitors: their small group in one corner, the rest of the hall keeps quiet."""
    n = f'away{v}'
    corner = (0, 0.15, 0, 0.85) if v % 2 else (0, 0.15, 0.85, 0)
    react = lambda r: float(np.clip(r.lognormal(np.log(0.26), 0.5), 0.05, 1.3))
    group = some(n, 7.0, 34, CHEERS, 3.0, 0.2, 7, corner, end=2.6, rest=0.35, sigma=4, women=0.4, children=0.1, react=react)
    h = Hands(7.0, n + '-claps')
    r = h.r
    seats = Seats(r, 60, corner, 14)
    for i in range(60):
        t = np.cumsum(r.normal(0.23, 0.02, 14)) + 0.6 + r.random() * 0.5
        h.add(t, undb(r.normal(0, 2, len(t))), seats.gain[i], seats.delay[i])
    return finish(level(group, -20) + level(h.render(3, 0.8), -28), 4.6, 1.6)


def groan(v):
    """Disappointment: 'oooh' that falls, slightly late, then silence."""
    table = [{'ooh': 0.72, 'aah': 0.16, 'non': 0.12}, {'ooh': 0.55, 'aah': 0.35, 'non': 0.10}, {'ooh': 0.8, 'non': 0.2}][v]

    def fill(c, seats, plane):
        r = c.r
        for i in range(seats.count):
            t = float(np.clip(r.lognormal(np.log(0.24), 0.45), 0.05, 1.0))
            shout(c, c.person(0.38, 0.1), seats.gain[i], seats.delay[i], t, _choose(r, table), float(np.clip(r.normal(1.25, 0.3), 0.6, 2.1)), undb(r.normal(0, 4.5)), 0.72, lift=0.66)
    return finish(planes(f'groan{v}', 6.5, 460, fill), 3.4, 1.3)


def gasp(v):
    """Ball on the post, near miss: a short 'ouh!' of the whole hall, almost at the same time."""
    def fill(c, seats, plane):
        r = c.r
        for i in range(seats.count):
            t = float(np.clip(r.lognormal(np.log(0.17), 0.35), 0.05, 0.6))
            shout(c, c.person(0.4, 0.14), seats.gain[i], seats.delay[i], t, 'ooh' if r.random() < 0.7 else 'aah', float(np.clip(r.normal(0.62, 0.14), 0.35, 1.0)), undb(r.normal(0, 4.5)), 0.82, lift=0.95)
    return finish(planes(f'gasp{v}', 5.5, 420, fill), 2.5, 1.1)


def hurrah(v):
    """Save, steal or block of the home team: a burst of joy, shorter than a goal, with applause."""
    n = f'hurrah{v}'
    react = lambda r: float(np.clip(r.lognormal(np.log(0.17), 0.5), 0.02, 1.0))
    amount = lambda t: float(np.interp(t, [0, 0.4, 1.4, 2.4], [0.9, 1.1, 0.7, 0.35]))
    table = {'ouais': 0.45, 'scream': 0.20, 'woo': 0.17, 'he': 0.12, 'aah': 0.06}
    x = level(shouts(n, 7.5, 420, table, end=1.5, rest=0.5, amount=amount, react=react), -20)
    x = x + level(claps(n + '-claps', 7.5, 560, 0.35, 4.9, arrive=lambda r: r.exponential(0.5), leave=lambda r: r.exponential(1.1)), -24.5)
    return finish(x, 4.6, 1.8)


def rise(v):
    """Fast break or last seconds: the noise swells while the player runs towards the goal."""
    def fill(c, seats, plane):
        r = c.r
        for i in range(seats.count):
            size, base, register = c.person(0.42, 0.14)
            f = base * 2 ** (r.normal(10, 3) / 12)
            t = 0.1 + r.random() * 1.1
            z = float(np.clip(r.normal(2.1, 0.35), 1.0, 2.7)) - t * 0.5
            vowel = str(r.choice(['O', 'o', 'a', 'E'], p=[0.35, 0.25, 0.3, 0.1]))
            c.voice((size, base, register), seats.gain[i], seats.delay[i], t, [(0, vowel), (z, 'a' if vowel == 'O' else vowel)], [(0, f), (z * 0.9, f * 2 ** (r.normal(7, 1.5) / 12)), (z, f * 2 ** (6 / 12))],
                    [(0, 0), (z * 0.25, 0.25), (z * 0.9, 1.0), (z, 0)], 0.86, undb(r.normal(0, 4.5)), jitter=0.02, shimmer=0.12, breath=0.16, tremor=0.006)
    return finish(planes(f'rise{v}', 6.5, 380, fill), 3.6, 1.0)


# ---------------------------------------------------------------- chants

"""Notes of the chants (Hz): D minor pentatonic, comfortable for a crowd (men D3-A3, women one octave above)."""
D, F, G, A, C = 146.83, 174.61, 196.0, 220.0, 261.63


def choir(name, size, notes, seconds, seconds_out, women=0.30, children=0.06, loose=0.032, spread=0.4, hands_at=()):
    def fill(c, seats, plane):
        for i in range(seats.count):
            sing(c, c.person(women, children), seats.gain[i], seats.delay[i] * 0.6, 0.06, notes, undb(c.r.normal(0, 4.5)), 0.88, spread, loose)
    x = planes(name, seconds, size, fill)
    if hands_at:
        h = Hands(seconds, name + '-claps')
        for t in hands_at:
            together(h, 160, 0.06 + t)
        x = x + level(h.render(2.5, 0.8), lufs(x) - 7)
    return finish(x, seconds_out, 1.1)


def allez(v):
    """'A-llez !' in two syllables, three different melodies."""
    low, high = ((G, D), (A, A), (F, G))[v]
    return choir(f'allez{v}', 230, [(0.0, 0.26, low, ['a'], None), (0.29, 0.42, high, ['L', 'e', 'e'], None)], 5.0, 2.5)


def hey(v):
    """One shout on the beat, with a clap."""
    return choir(f'hey{v}', 260, [(0.0, 0.30, (A, C)[v], ['e', 'E'], 'h')], 4.6, 2.0, loose=0.028, spread=0.9, hands_at=(0.02,))


def oh(v):
    """Long note of a chant; the engine builds the melody from the three pitches."""
    return choir(f'oh{v}', 210, [(0.0, 0.62, (D, F, A)[v], ['o', 'o', 'O'], None)], 5.0, 2.6, loose=0.035)


def beat(v):
    """One beat of a crowd that claps in rhythm."""
    h = Hands(4.0, f'beat{v}')
    together(h, 520, 0.09, spread=0.021 + 0.004 * v, sigma=4, closest=4)
    return finish(h.render(2.5, 0.8), 1.7, 0.9)
