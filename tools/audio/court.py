"""Sounds of the court, dry and mono: the hall is added live by the engine, according to the place of the sound.

Every impact is a force (its duration is the time of contact) that excites the vibration modes of what is hit: sprung floor under
the Taraflex, shell and air of the ball, posts and bar of the goal, bodies. Friction sounds are noise or stick-slip."""
from __future__ import annotations

import numpy as np
from scipy import signal

import voice
from dsp import FS, bandpass, envelope, fade, force, highpass, lowpass, modal, rng, saturate, samples, shape, times, undb, wander

"""Inner radius 9.3 cm: first acoustic modes of the air inside a sphere, k a = 2.08, 3.34 and 4.49."""
CAVITY = np.array([2.08, 3.34, 4.49]) * 343 / (2 * np.pi * 0.093)


def unit(x):
    return x / (np.abs(x).max() + 1e-12)


def pad(x, seconds):
    n = samples(seconds)
    return np.pad(x, (0, max(0, n - len(x))))[:n]


def balance(x, target, passes=3):
    """Gives a sound the spectrum of the real one: `target` = levels of the octaves 63 Hz to 8 kHz in dB (measures of the literature:
    impacts of a soft ball, steps, bodies). The modes and their decay stay, only their weights move."""
    centres = 63 * 2.0 ** np.arange(8)
    target = np.array(target, float)
    want = target - 10 * np.log10((10 ** (target / 10)).sum())
    n = len(x) + 4096
    f = np.fft.rfftfreq(n, 1 / FS)
    spec = np.fft.rfft(x, n)
    for _ in range(passes):
        p = np.abs(spec) ** 2
        have = np.array([p[(f >= c / 2 ** 0.5) & (f < c * 2 ** 0.5)].sum() for c in centres])
        have = 10 * np.log10(have / have.sum() + 1e-9)
        spec = spec * undb(np.interp(np.log(np.maximum(f, 1)), np.log(centres), np.clip(want - have, -24, 24)))
    return unit(np.fft.irfft(spec, n)[:len(x)])


def hit(seconds, contact, freqs, t60, amps, sharp=0.6, glide=0.0):
    """Modes excited by the variation of a force of duration `contact`."""
    f = np.diff(force(contact * 1.4, contact, sharp), prepend=0)
    body = modal(seconds, freqs, t60, amps, glide)
    return pad(np.convolve(body, f), seconds)


def slap(r, seconds, lo, hi, decay, attack=0.0004):
    """Skin, leather or sole that touches a surface: a few milliseconds of noise."""
    t = times(seconds)
    n = r.standard_normal(len(t)) * np.minimum(1, t / attack) * np.exp(-t / decay)
    return unit(bandpass(n, lo, hi, 1))


def cloth(r, seconds, lo, hi, points, grain=0.5):
    """Rustle: noise with irregular intensity."""
    t = times(seconds)
    e = envelope(t, points) * np.clip(1 + grain * wander(r, len(t), 60, 1 / FS, False), 0, None)
    return unit(bandpass(r.standard_normal(len(t)), lo, hi, 1) * e)


def late(x, seconds, total):
    return pad(np.concatenate([np.zeros(samples(seconds)), x]), total)


def ball_on_floor(r, seconds, hardness=1.0, contact=0.0095):
    """Ball on Taraflex: vinyl on foam over a wooden floor. Deep thud, short body of the ball, light slap, a hint of air ring."""
    k = 1 + 0.05 * r.standard_normal()
    contact *= r.uniform(0.92, 1.08) / hardness ** 0.25
    floor = hit(seconds, contact, np.array([62, 88, 127, 181]) * (1 + 0.04 * r.standard_normal(4)), [0.17, 0.14, 0.11, 0.08], [0.9, 1.0, 0.75, 0.45], 0.3, 0.12)
    shell = hit(seconds, contact * 0.55, np.array([205, 318, 486, 690]) * k, [0.075, 0.062, 0.05, 0.04], [1.0, 0.85, 0.55, 0.35], 0.8, 0.10)
    ring = hit(seconds, contact * 0.16, CAVITY * k, [0.055, 0.045, 0.035], [1.0, 0.6, 0.35], 1.2)
    skin = slap(r, seconds, 700, 3800, 0.0032)
    return unit(floor) * 0.85 + unit(shell) * 0.95 + unit(ring) * 0.10 * hardness + skin * 0.20 * hardness


def dribble(v):
    r = rng(f'dribble{v}')
    return fade(balance(ball_on_floor(r, 0.24, 1.0), (-7, -3, -4, -8, -13, -19, -28, -38)), 0.0005, 0.06)


def bounce(v):
    r = rng(f'bounce{v}')
    return fade(balance(ball_on_floor(r, 0.32, 1.7, 0.0085), (-6, -3, -5, -8, -12, -17, -25, -35)), 0.0005, 0.08)


def palms(r, seconds, brightness=1.0, contacts=3, gap=0.004):
    """Leather in two hands: palm, then fingers, never at the same instant."""
    out = np.zeros(samples(seconds))
    at = 0.0
    for i in range(contacts):
        f = r.uniform(420, 760) * (1 + 0.25 * i)
        x = slap(r, seconds, f * 0.55, f * 2.6 * brightness, r.uniform(0.0035, 0.0065), 0.0007) * (1.0 if i == 0 else r.uniform(0.35, 0.75))
        out += late(x, at, seconds)
        at += r.uniform(0.5, 1.6) * gap
    return unit(out)


def catch(v):
    """Clean catch: the hands go back with the ball, soft and dull."""
    r = rng(f'catch{v}')
    s = 0.17
    body = unit(hit(s, 0.0085, np.array([172, 268, 402]) * (1 + 0.05 * r.standard_normal(3)), [0.07, 0.06, 0.05], [1, 0.8, 0.5], 0.5))
    resin = cloth(r, s, 2200, 7000, [(0, 0), (0.004, 1), (0.03, 0.25), (0.09, 0)], 0.9) # the glue of the hands
    return fade(balance(body * 0.85 + palms(r, s, 0.9) * 0.55 + resin * 0.05, (-20, -9, -3, -3, -8, -14, -22, -31)), 0.0005, 0.04)


def catchHard(v):
    """Strong pass: louder slap, the air of the ball rings."""
    r = rng(f'catchHard{v}')
    s = 0.21
    k = 1 + 0.04 * r.standard_normal()
    body = unit(hit(s, 0.006, np.array([188, 296, 455, 640]) * k, [0.08, 0.07, 0.055, 0.045], [1, 0.9, 0.65, 0.4], 0.8))
    ring = unit(hit(s, 0.0014, CAVITY * k, [0.07, 0.05, 0.04], [1, 0.5, 0.3], 1.2))
    return fade(balance(body * 0.8 + palms(r, s, 1.35, 4, 0.0028) * 0.8 + ring * 0.09, (-22, -11, -4, -3, -5, -9, -16, -26)), 0.0004, 0.05)


def rush(r, seconds, low, high, peak, sigma):
    """Air displaced by an arm: noise whose centre rises then falls with the speed of the hand."""
    t = times(seconds)
    n = r.standard_normal(len(t))
    out = np.zeros(len(t))
    u = np.exp(-0.5 * ((t - peak) / sigma) ** 2)
    centres = low * (high / low) ** u
    for c in np.geomspace(low * 0.6, high * 1.6, 14):
        out += bandpass(n, c / 1.25, c * 1.25, 1) * np.exp(-0.5 * (np.log2(centres / c) / 0.5) ** 2)
    return unit(out * u)


def breath(r, seconds, vowel='a', size=1.02, points=((0, 0), (0.02, 1), (0.09, 0.6), (0.17, 0))):
    """Air expelled through the open mouth."""
    t = times(seconds)
    x = np.convolve(r.standard_normal(len(t)) * envelope(t, points), voice.tract(vowel, size, 0.6, 0.0))[:len(t)]
    return unit(highpass(x, 350))


def grunt(r, seconds, start, length, pitch, vowel='@', effort=0.75):
    """Short voice of an effort, mouth half closed."""
    c = voice.Crowd(max(seconds, 0.5), f'grunt{r.integers(1 << 30)}')
    c.voice((1.03, pitch, 0.0), np.array([1, 0, 0, 0, 0.0]), np.zeros(5), start, [(0, vowel), (length, 'u')], [(0, pitch * 1.05), (length * 0.3, pitch * 1.18), (length, pitch * 0.72)],
            [(0, 0), (0.018, 1), (length * 0.45, 0.7), (length, 0)], effort, 1.0, jitter=0.035, shimmer=0.2, double=0.3, breath=0.45)
    return unit(c.render(1.0, 0.0)[0][:samples(seconds)])


def throw(v):
    """Pass: sleeve and arm, light."""
    r = rng(f'throw{v}')
    return fade(rush(r, 0.24, 330, 1700, 0.09, 0.040) + 0.35 * cloth(r, 0.24, 1500, 6000, [(0, 0), (0.05, 0.6), (0.09, 1), (0.16, 0.2), (0.24, 0)]), 0.004, 0.05)


def shot(v):
    """Throw at full power: shirt that snaps, arm in the air, breath, sometimes a grunt."""
    r = rng(f'shot{v}')
    s = 0.42
    x = rush(r, s, 400, 2600, 0.15, 0.062) + 0.45 * cloth(r, s, 1200, 6500, [(0, 0), (0.08, 0.5), (0.14, 1), (0.18, 0.4), (0.3, 0.1), (0.42, 0)])
    x = x + 0.38 * late(breath(r, 0.24, 'a' if v % 2 else '@'), 0.13, s)
    if v in (1, 3, 4):
        x = x + 0.33 * grunt(r, s, 0.11, 0.15 + 0.03 * v / 4, 128 + 9 * v, '@' if v == 1 else 'E')
    return fade(x, 0.004, 0.08)


# ---------------------------------------------------------------- goal

def beam(length, count, stiffness=160.2):
    """Bending modes of a hollow metal section 80 x 80 mm, both ends held."""
    beta = np.array([4.730, 7.853, 10.996, 14.137, 17.279, 20.420, 23.562, 26.704, 29.845][:count])
    return beta ** 2 / (2 * np.pi * length ** 2) * stiffness


def frame(r, seconds, length, decay, wall, seed_gain):
    """Ball (100 km/h) on the frame: the beam rings, its thin walls answer around `wall` Hz, hooks of the net rattle."""
    f = beam(length, 9) * (1 + 0.012 * r.standard_normal(9))
    f = f[f > 90]
    where = r.uniform(0.12, 0.45) # place of the impact: every mode is not excited in the same way
    shape_ = np.abs(np.sin(np.pi * (np.arange(len(f)) + 2) * where)) + 0.15
    radiation = np.minimum(1, (f / 520) ** 1.1) / (1 + (f / 1700) ** 2)
    t60 = decay * (300 / np.maximum(f, 300)) ** 0.55
    ring = unit(hit(seconds, 0.0032, f, t60, shape_ * radiation, 1.4))
    m = 9
    walls = wall * (1 + np.sort(r.random(m)) * 0.85)
    skin = unit(hit(seconds, 0.0016, walls, r.uniform(0.06, 0.15, m), r.uniform(0.3, 1, m), 1.6))
    knock = unit(hit(seconds, 0.007, [118, 176, 262], [0.12, 0.1, 0.08], [1, 0.9, 0.7], 0.8))
    leather = slap(r, seconds, 600, 4200, 0.0035)
    rattle = np.zeros(samples(seconds))
    for _ in range(9):
        rattle += late(slap(r, 0.03, 2400, 8000, 0.003) * r.uniform(0.2, 1), 0.02 + r.exponential(0.07), seconds)
    return ring * 0.9 * seed_gain + skin * 0.5 + knock * 0.5 + leather * 0.42 + unit(rattle) * 0.06


def post(v):
    r = rng(f'post{v}')
    return fade(balance(frame(r, 0.75, 2.02, 0.42, 1080, 1.0), (-30, -16, -9, -4, -3, -6, -14, -24)), 0.0004, 0.25)


def bar(v):
    r = rng(f'bar{v}')
    return fade(balance(frame(r, 0.95, 3.08, 0.70, 930, 1.15), (-30, -14, -5, -3, -5, -8, -16, -26)), 0.0004, 0.3)


def net(v):
    """Ball stopped by the net: hundreds of cords and knots that slide, the tension of the mesh, the net that comes back."""
    r = rng(f'net{v}')
    s = 0.62
    t = times(s)
    grains = np.zeros(len(t))
    rate = 1500 * envelope(t, [(0, 0.2), (0.02, 1), (0.10, 0.75), (0.2, 0.22), (0.27, 0.10), (0.36, 0.26), (0.5, 0.05), (s, 0)])
    on = r.random(len(t)) < rate / FS
    grains[on] = r.standard_normal(on.sum())
    grains = np.convolve(grains, np.exp(-times(0.006) / 0.0011))[:len(t)]
    cords = unit(bandpass(grains, 900, 6800, 1))
    hiss = cloth(r, s, 1500, 9000, [(0, 0), (0.018, 1), (0.08, 0.55), (0.2, 0.12), (0.34, 0.18), (s, 0)], 0.4)
    tension = unit(hit(s, 0.03, np.array([96, 148, 233]) * (1 + 0.05 * r.standard_normal(3)), [0.2, 0.16, 0.12], [1, 0.8, 0.5], 0.2))
    return fade(balance(cords * 0.55 + hiss * 0.7 + tension * 0.42, (-26, -16, -10, -7, -5, -6, -9, -16)), 0.002, 0.15)


# ---------------------------------------------------------------- bodies

def flesh(r, seconds, contact, freqs, tone=1.0):
    f = np.array(freqs) * tone * (1 + 0.05 * r.standard_normal(len(freqs)))
    return unit(hit(seconds, contact, f, np.linspace(0.13, 0.05, len(f)), np.linspace(1, 0.45, len(f)), 0.4, 0.08))


def saveArm(v):
    r = rng(f'saveArm{v}')
    s = 0.24
    return fade(balance(flesh(r, s, 0.0065, [150, 236, 372, 560], 1.1) * 0.85 + palms(r, s, 1.5, 3, 0.002) * 0.85 + unit(hit(s, 0.0015, CAVITY, [0.05, 0.04, 0.03], [1, 0.5, 0.3], 1.2)) * 0.08, (-16, -7, -3, -4, -7, -11, -18, -28)), 0.0004, 0.06)


def saveLeg(v):
    r = rng(f'saveLeg{v}')
    s = 0.28
    cloth_ = cloth(r, s, 700, 4500, [(0, 0.2), (0.004, 1), (0.03, 0.35), (0.12, 0.08), (s, 0)], 0.6)
    return fade(balance(flesh(r, s, 0.009, [98, 152, 238, 361]) + slap(r, s, 350, 2300, 0.006) * 0.5 + cloth_ * 0.22, (-10, -4, -3, -6, -10, -15, -22, -30)), 0.0004, 0.07)


def saveBody(v):
    r = rng(f'saveBody{v}')
    s = 0.36
    x = flesh(r, s, 0.014, [68, 104, 163, 247]) * 1.0 + slap(r, s, 250, 1500, 0.008) * 0.42 + cloth(r, s, 600, 3500, [(0, 0.2), (0.006, 1), (0.05, 0.3), (0.2, 0.05), (s, 0)]) * 0.18
    return fade(balance(x, (-6, -2, -4, -9, -14, -19, -26, -34)) + grunt(r, s, 0.03, 0.14, 118 + 8 * v, '@', 0.6) * 0.16, 0.0004, 0.08)


def block(v):
    r = rng(f'block{v}')
    s = 0.27
    second = late(palms(r, s, 1.3, 2, 0.002) * 0.75, r.uniform(0.006, 0.014), s)
    return fade(balance(flesh(r, s, 0.007, [138, 214, 335, 510]) * 0.9 + palms(r, s, 1.4, 3, 0.002) * 0.8 + second * 0.6, (-12, -5, -3, -5, -7, -11, -18, -27)), 0.0004, 0.06)


def contact(v):
    """Two athletes who meet: slow and deep, shirts that rub, breath."""
    r = rng(f'contact{v}')
    s = 0.42
    x = flesh(r, s, 0.024, [52, 81, 123, 187]) + 0.5 * late(flesh(r, s, 0.018, [66, 102, 160]), r.uniform(0.02, 0.06), s)
    x = balance(unit(x) + slap(r, s, 200, 1400, 0.012, 0.002) * 0.3 + cloth(r, s, 450, 3800, [(0, 0.1), (0.02, 1), (0.1, 0.55), (0.25, 0.2), (s, 0)], 0.5) * 0.25, (-6, -2, -4, -9, -14, -19, -26, -34))
    if v % 2:
        x = x + breath(r, s, '@', 1.03, ((0, 0), (0.05, 1), (0.16, 0.5), (0.3, 0))) * 0.13
    return fade(x, 0.002, 0.12)


def fall(v):
    """Hip, then hand and shoulder on the floor, then a short slide."""
    r = rng(f'fall{v}')
    s = 0.85
    x = np.zeros(samples(s))
    at = 0.0
    for i in range(r.integers(2, 4)):
        g = (1.0, 0.65, 0.45)[i] * r.uniform(0.8, 1.1)
        thud = unit(hit(0.4, 0.020 - 0.004 * i, np.array([49, 71, 104, 158, 240]) * (1 + 0.05 * r.standard_normal(5)), [0.24, 0.2, 0.15, 0.1, 0.07], [0.9, 1, 0.8, 0.5, 0.3], 0.3, 0.1))
        x += late((thud + slap(r, 0.4, 300, 2000, 0.006) * 0.22) * g, at, s)
        at += r.uniform(0.06, 0.15)
    x += cloth(r, s, 700, 5200, [(0, 0), (0.05, 0.2), (0.16, 1), (0.34, 0.5), (0.62, 0.1), (s, 0)], 0.4) * 0.20
    return fade(balance(x, (-5, -2, -4, -9, -13, -17, -23, -31)), 0.002, 0.15)


def slide(v):
    """Skin and shirt on the vinyl after a dive, with a short moan of the floor."""
    r = rng(f'slide{v}')
    s = 0.75
    x = cloth(r, s, 500, 5200, [(0, 0), (0.08, 1), (0.25, 0.7), (0.55, 0.2), (s, 0)], 0.3)
    return fade(x + late(stick_slip(r, 0.32, r.uniform(420, 640), 0.05, 0.6), 0.07, s) * 0.22, 0.004, 0.2)


def stick_slip(r, seconds, pitch, wobble=0.04, rough=0.35):
    """Rubber that sticks and slips hundreds of times per second: a saw tooth whose pitch follows the pressure of the foot."""
    t = times(seconds)
    u = t / seconds
    style = r.integers(3)
    bend = (0.10 * (1 - u) ** 2, 0.09 * u ** 2, 0.08 * np.sin(np.pi * u))[style] * r.uniform(0.4, 1.6) * r.choice([-1, 1], p=[0.25, 0.75])
    f = pitch * (1 + bend + wobble * 0.35 * wander(r, len(t), 25, 1 / FS, False))
    ph = np.cumsum(f) / FS + 0.006 * wander(r, len(t), 300, 1 / FS, False)
    x = np.zeros(len(t))
    for k in range(1, 12):
        if pitch * k * 1.2 > 15000:
            break
        x += np.sin(2 * np.pi * k * ph + r.random() * 0.8) / k ** 1.15
    # resonance of the sole
    x = x + 0.7 * bandpass(x, 2100, 4300, 1)
    e = np.clip(1 + rough * wander(r, len(t), 90, 1 / FS, False), 0.1, None) * np.minimum(1, t / 0.004) * np.minimum(1, (seconds - t) / (0.25 * seconds)) ** 0.7
    return unit((x + 0.10 * r.standard_normal(len(t))) * e)


def squeak(v):
    """Shoe on the vinyl: stops and changes of direction. The pitch belongs to the shoe, so every variant is another player."""
    r = rng(f'squeak{v}')
    pitch = float(np.geomspace(920, 2450, 12)[(v * 5) % 12]) * r.uniform(0.95, 1.05)
    length = r.uniform(0.045, 0.15)
    s = 0.30
    x = pad(stick_slip(r, length, pitch), s)
    if v % 4 == 3: # the foot slips twice
        x = x + late(stick_slip(r, length * 0.7, pitch * r.uniform(0.9, 1.12)) * 0.7, length + r.uniform(0.015, 0.05), s)
    scuff = cloth(r, s, 500, 4000, [(0, 0.3), (0.01, 1), (length, 0.5), (length + 0.05, 0), (s, 0)], 0.7)
    return fade(x + scuff * 0.16, 0.001, 0.03)


def step(v):
    """Foot plant: sole and floor."""
    r = rng(f'step{v}')
    s = 0.16
    x = unit(hit(s, 0.011, np.array([74, 112, 168, 255]) * (1 + 0.06 * r.standard_normal(4)), [0.11, 0.09, 0.07, 0.05], [1, 0.9, 0.6, 0.35], 0.4)) + slap(r, s, 300, 2600, 0.006) * 0.35
    return fade(balance(x, (-6, -3, -4, -8, -13, -18, -25, -34)), 0.0006, 0.04)


def land(v):
    """Landing after a jump: both feet, 80 to 110 kg."""
    r = rng(f'land{v}')
    s = 0.38
    one = unit(hit(s, 0.017, np.array([53, 78, 116, 175]) * (1 + 0.05 * r.standard_normal(4)), [0.2, 0.16, 0.12, 0.08], [1, 1, 0.7, 0.4], 0.3, 0.12)) + slap(r, s, 250, 2200, 0.007) * 0.32
    return fade(balance(one + late(one, r.uniform(0.02, 0.07), s) * 0.6, (-4, -2, -4, -9, -14, -19, -26, -35)), 0.0008, 0.12)


# ---------------------------------------------------------------- whistles, buzzer, horns

def pea(r, length, pitch, trill=34.0, blow=1.0):
    """Pea whistle: air jet on an edge (tone, harmonics, breath) and a ball that turns in the chamber: each passage near the window
    lowers the tone and its strength, 25 to 40 times per second."""
    tail = 0.05
    t = times(length + tail)
    pressure = np.minimum(1, t / 0.014) ** 0.8 * np.clip((length + 0.02 - t) / 0.03, 0, 1)
    pressure *= 1 + 0.03 * wander(r, len(t), 6, 1 / FS, False)
    rate = trill * (0.55 + 0.45 * np.minimum(1, t / 0.09)) * (1 + 0.07 * wander(r, len(t), 9, 1 / FS, False)) * np.clip(pressure, 0.2, 1)
    angle = 2 * np.pi * np.cumsum(rate) / FS
    window = np.exp(-1.6 * (1 - np.cos(angle + 0.25 * np.sin(angle)))) # 1 when the pea is in front of the window
    f = pitch * (0.90 + 0.10 * np.clip(pressure, 0, 1) ** 0.5) * (1 - 0.12 * window) * (1 + 0.004 * wander(r, len(t), 60, 1 / FS, False))
    ph = 2 * np.pi * np.cumsum(f) / FS
    tone = np.sin(ph) + 0.13 * np.sin(2 * ph + 0.4) + 0.055 * np.sin(3 * ph + 1.1) + 0.02 * np.sin(4 * ph)
    noise = r.standard_normal(len(t))
    air = bandpass(noise, pitch * 0.8, pitch * 1.3, 1) * 0.5 + bandpass(noise, 1500, 9000, 1) * 0.10
    amp = pressure * (1 - 0.85 * window)
    return (tone * amp + air * (0.4 + 0.9 * window) * pressure * 0.55) * blow


def _blows(name, pitch, lengths, trill):
    r = rng(name)
    out, gap = [], 0.075
    for i, n in enumerate(lengths):
        out.append(pea(r, n, pitch * (1 + 0.006 * r.standard_normal()), trill * r.uniform(0.94, 1.06)))
        if i < len(lengths) - 1:
            out.append(np.zeros(samples(gap * r.uniform(0.8, 1.2))))
    return fade(np.concatenate([np.zeros(samples(0.002)), *out]), 0.001, 0.01)


"""The two referees do not have the same whistle."""
WHISTLES = ((2870.0, 33.0), (3120.0, 38.0))


def whistleShort(v):
    return _blows(f'ws{v}', WHISTLES[v % 2][0], [0.17 + 0.05 * (v // 2)], WHISTLES[v % 2][1])


def whistleLong(v):
    return _blows(f'wl{v}', WHISTLES[v % 2][0], [0.74 + 0.1 * (v // 2)], WHISTLES[v % 2][1])


def whistleDouble(v):
    return _blows(f'wd{v}', WHISTLES[v % 2][0], [0.13, 0.30 + 0.05 * v], WHISTLES[v % 2][1])


def reed(t, pitch, bright, r, glide=0.02):
    """Vibrating plate or reed: narrow pulses, a little unstable, with the start of the compressor."""
    f = pitch * (1 - glide * np.exp(-t / 0.03)) * (1 + 0.0016 * wander(r, len(t), 11, 1 / FS, False))
    ph = np.cumsum(f) / FS
    x = np.zeros(len(t))
    for k in range(1, int(9000 / pitch)):
        x += np.cos(2 * np.pi * k * ph + 0.35 * k) * np.exp(-k * pitch / bright) * np.sin(np.pi * k * 0.27)
    return x


def buzzer(v):
    """Hall buzzer at the end of a period: two reeds a little out of tune in a metal horn, saturated amplifier."""
    r = rng(f'buzzer{v}')
    s = 1.75
    t = times(s)
    x = unit(reed(t, 311.0, 2600, r, 0.03)) + 0.8 * unit(reed(t, 392.5, 2600, r, 0.03)) + 0.35 * unit(reed(t, 155.6, 1500, r))
    x = shape(saturate(unit(x), 2.2), [(60, -30), (200, -8), (380, 0), (900, 3), (2400, 1), (4500, -9), (9000, -30)])
    return fade(unit(x) * np.minimum(1, t / 0.012) * np.minimum(1, (s - t) / 0.05), 0.002, 0.03)


def horn(v):
    """Compressed air horn of a supporter: one bright trumpet, the pressure falls at the end."""
    r = rng(f'horn{v}')
    s = (0.95, 0.55)[v % 2]
    t = times(s)
    p = (438.0, 392.0)[v % 2]
    x = reed(t, p, 3800, r, 0.07) * np.minimum(1, t / 0.02) * np.minimum(1, (s - t) / 0.07)
    x = shape(saturate(unit(x), 1.6), [(100, -30), (380, -3), (800, 2), (2200, 3), (5000, -6), (10000, -24)])
    return fade(unit(x) + 0.05 * bandpass(r.standard_normal(len(t)), 1500, 8000) * np.minimum(1, t / 0.02), 0.002, 0.06)


# ---------------------------------------------------------------- drums of the supporters

"""Ratios of the modes of a circular skin."""
SKIN = np.array([1, 1.594, 2.136, 2.296, 2.653, 2.918, 3.156, 3.501, 3.600, 4.060])


def drum(v):
    """Big bass drum carried by a supporter, 60 cm, struck with a felt mallet."""
    r = rng(f'drum{v}')
    s = 0.95
    f = (57 + 2 * v) * SKIN * (1 + 0.01 * r.standard_normal(10))
    x = hit(s, 0.0055, f, np.array([0.85, 0.5, 0.42, 0.36, 0.3, 0.26, 0.22, 0.2, 0.18, 0.15]), np.array([1, 0.62, 0.42, 0.40, 0.3, 0.26, 0.22, 0.18, 0.16, 0.12]), 0.4, 0.20)
    return fade(balance(unit(x) + slap(r, s, 200, 2600, 0.005) * 0.3, (-2, -4, -9, -14, -20, -26, -34, -44)), 0.0005, 0.3)


def tom(v):
    """Snare drum without wires, stick: the answer to the bass drum."""
    r = rng(f'tom{v}')
    s = 0.45
    f = (168 + 9 * v) * SKIN * (1 + 0.012 * r.standard_normal(10))
    x = hit(s, 0.0022, f, np.linspace(0.34, 0.07, 10), np.linspace(1, 0.25, 10), 0.9, 0.12)
    return fade(balance(unit(x) + slap(r, s, 900, 6500, 0.007) * 0.45, (-16, -5, -2, -6, -10, -13, -17, -24)), 0.0004, 0.12)


# ---------------------------------------------------------------- benches

def bench(v):
    """Team mates and coach at the side line: a few men, close together. 0-1 joy, 2 protest, 3-4 encouragement, 5 warning."""
    s = 1.35
    c = voice.Crowd(s + 0.4, f'bench{v}')
    r = c.r
    here = lambda: (np.array([r.uniform(0.4, 1.0), 0, 0, 0, 0.0]), np.zeros(5))
    if v in (0, 1):
        for i in range(7):
            g, d = here()
            voice.shout(c, c.person(0, 0), g, d, 0.02 + abs(r.normal(0, 0.10)), ('ouais', 'aah', 'he')[r.choice(3, p=[0.6, 0.2, 0.2])], r.uniform(0.45, 0.9), 1, 0.92, 0.72)
    elif v == 2:
        for i in range(5):
            g, d = here()
            voice.shout(c, c.person(0, 0), g, d, 0.02 + abs(r.normal(0, 0.14)), ('he', 'non', 'aah')[r.choice(3, p=[0.45, 0.4, 0.15])], r.uniform(0.35, 0.7), 1, 0.9, 0.66)
    else:
        for i in range((2, 4, 1)[v - 3]):
            g, d = here()
            base = 112 * 2 ** r.normal(0.62, 0.12)
            start = 0.02 + abs(r.normal(0, 0.05))
            voice.sing(c, (1.0, base, 0.0), g, d, start, [(0.0, 0.13, base * 1.0, ['a'], None), (0.15, 0.32, base * 1.28, ['L', 'e', 'e'], None)] if v < 5 else [(0.0, 0.2, base * 1.2, ['a', 'E'], None), (0.33, 0.26, base * 1.1, ['L', 'a'], None)], 1, 0.88, 0.8, 0.02)
    return fade(unit(c.render(1.0, 0.0)[0][:samples(s)]), 0.003, 0.2)
