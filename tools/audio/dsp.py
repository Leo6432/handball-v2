"""Small signal toolbox shared by the sound generators (numpy + scipy only)."""
from __future__ import annotations

import subprocess
import zlib

import numpy as np
from scipy import fft as sfft
from scipy import signal

FS = 44100
"""Loops last a multiple of 1/300 s: a whole number of samples at 44.1 kHz (147) and at 48 kHz (160)."""
LOOP_UNIT = 1 / 300


def rng(name: str) -> np.random.Generator:
    """Generator with a stable seed: the same name always gives the same sound."""
    return np.random.default_rng(zlib.crc32(name.encode()))


def db(x):
    return 20 * np.log10(np.maximum(np.abs(x), 1e-12))


def undb(d):
    return 10 ** (np.asarray(d, float) / 20)


def samples(seconds: float) -> int:
    return int(round(seconds * FS))


def times(seconds: float) -> np.ndarray:
    return np.arange(samples(seconds)) / FS


# ---------------------------------------------------------------- filters

def lowpass(x, f, order=2):
    return signal.sosfilt(signal.butter(order, f, 'low', fs=FS, output='sos'), x, axis=-1)


def highpass(x, f, order=2):
    return signal.sosfilt(signal.butter(order, f, 'high', fs=FS, output='sos'), x, axis=-1)


def bandpass(x, lo, hi, order=2):
    return signal.sosfilt(signal.butter(order, [lo, hi], 'band', fs=FS, output='sos'), x, axis=-1)


def shape(x, points, circular=False):
    """Linear phase equaliser: `points` = [(Hz, dB), ...], interpolated on a logarithmic frequency axis."""
    n = x.shape[-1]
    size = n if circular else sfft.next_fast_len(n + 8192, real=True)
    f = sfft.rfftfreq(size, 1 / FS)
    p = np.array(points, float)
    g = undb(np.interp(np.log(np.maximum(f, 1)), np.log(p[:, 0]), p[:, 1]))
    return sfft.irfft(sfft.rfft(x, size, axis=-1) * g, size, axis=-1)[..., :n]


def min_phase(magnitude: np.ndarray, length: int) -> np.ndarray:
    """Causal impulse response with the given magnitude (rfft bins) and minimum phase (cepstral method)."""
    n = 2 * (len(magnitude) - 1)
    logm = np.log(np.maximum(magnitude, 1e-7))
    c = sfft.irfft(logm, n)
    w = np.zeros(n)
    w[0] = w[n // 2] = 1
    w[1:n // 2] = 2
    h = sfft.irfft(np.exp(sfft.rfft(c * w)), n)[:length]
    tail = length // 4
    h[-tail:] *= np.cos(np.linspace(0, np.pi / 2, tail)) ** 2
    return h


def convolve(x, h):
    """Full convolution along the last axis."""
    return signal.fftconvolve(x, h, axes=-1)


# ---------------------------------------------------------------- building blocks

def envelope(t, points, curve='lin'):
    """Breakpoint envelope [(seconds, level), ...]; 'exp' interpolates in decibels."""
    p = np.array(points, float)
    if curve == 'exp':
        return np.exp(np.interp(t, p[:, 0], np.log(np.maximum(p[:, 1], 1e-5))))
    return np.interp(t, p[:, 0], p[:, 1])


def modal(seconds, freqs, t60, amps, glide=0.0, glide_time=0.03, phases=None):
    """Sum of damped sinusoids: the free vibration of a struck body. `glide`: relative rise of pitch at the start."""
    t = times(seconds)
    freqs, t60, amps = np.broadcast_arrays(np.atleast_1d(freqs).astype(float), t60, amps)
    warp = t + glide * glide_time * (1 - np.exp(-t / glide_time))
    out = np.zeros_like(t)
    for i, (f, d, a) in enumerate(zip(freqs, t60, amps)):
        if f < FS / 2.2:
            out += a * np.exp(-6.91 * t / d) * np.sin(2 * np.pi * f * warp + (0 if phases is None else phases[i]))
    return out


def force(seconds, contact, sharp=0.0):
    """Force of a soft body that hits a surface: raised sine that lasts `contact` seconds, steeper at the start when sharp > 0."""
    t = times(seconds)
    x = np.clip(t / contact, 0, 1) ** (1 / (1 + sharp))
    return np.sin(np.pi * x) ** 2


def fade(x, a=0.002, b=0.01):
    """Short fades at both ends, in place safe."""
    x = np.array(x, float)
    n, m = samples(a), samples(b)
    if n:
        x[..., :n] *= np.sin(np.linspace(0, np.pi / 2, n)) ** 2
    if m:
        x[..., -m:] *= np.cos(np.linspace(0, np.pi / 2, m)) ** 2
    return x


def wander(r: np.random.Generator, n: int, rate: float, step: float, circular=True):
    """Smooth random curve with unit variance; `rate` = usual changes per second, `step` = seconds per point."""
    size = n if circular else sfft.next_fast_len(2 * n, real=True)
    f = sfft.rfftfreq(size, step)
    spec = (r.standard_normal(len(f)) + 1j * r.standard_normal(len(f))) * np.exp(-0.5 * (f / rate) ** 2)
    spec[0] = 0
    x = sfft.irfft(spec, size)[:n]
    return x / (x.std() + 1e-12)


def saturate(x, drive=1.0):
    return np.tanh(x * drive) / np.tanh(drive)


# ---------------------------------------------------------------- levels

def _k_weight(x):
    # ITU-R BS.1770: high shelf then high pass, coefficients recomputed for 44.1 kHz
    def shelf(f0, gain, q):
        k = np.tan(np.pi * f0 / FS)
        vh = 10 ** (gain / 20)
        vb = vh ** 0.4996667741545416
        a0 = 1 + k / q + k * k
        return [(vh + vb * k / q + k * k) / a0, 2 * (k * k - vh) / a0, (vh - vb * k / q + k * k) / a0, 1, 2 * (k * k - 1) / a0, (1 - k / q + k * k) / a0]

    def high(f0, q):
        k = np.tan(np.pi * f0 / FS)
        a0 = 1 + k / q + k * k
        return [1, -2, 1, 1, 2 * (k * k - 1) / a0, (1 - k / q + k * k) / a0]

    sos = np.array([shelf(1681.974450955533, 3.999843853973347, 0.7071752369554196), high(38.13547087602444, 0.5003270373238773)])
    return signal.sosfilt(sos, x, axis=-1)


def lufs(x, gated=True, block=0.4):
    """Integrated loudness of a mono (1D) or stereo (2, n) signal."""
    x = np.atleast_2d(x)
    if x.shape[-1] < samples(block):
        x = np.pad(x, ((0, 0), (0, samples(block) - x.shape[-1])))
    y = _k_weight(x) ** 2
    n, hop = samples(block), samples(block / 4)
    c = np.concatenate([np.zeros((y.shape[0], 1)), np.cumsum(y, axis=-1)], axis=-1)
    s = np.arange(0, y.shape[-1] - n + 1, hop)
    p = ((c[:, s + n] - c[:, s]) / n).sum(0)
    if not gated:
        return -0.691 + 10 * np.log10(p.mean() + 1e-15)
    p = p[p > 10 ** ((-70 + 0.691) / 10)]
    if not len(p):
        return -99.0
    p = p[p > p.mean() * 0.1]
    return -0.691 + 10 * np.log10(p.mean())


def loudest(x, block=0.4):
    """Loudness of the loudest block: the level at which a short sound is heard."""
    x = np.atleast_2d(x)
    pad = samples(block)
    x = np.pad(x, ((0, 0), (0, pad)))
    y = (_k_weight(x) ** 2).sum(0)
    c = np.concatenate([[0], np.cumsum(y)])
    n = samples(block)
    p = (c[n:] - c[:-n]) / n
    return -0.691 + 10 * np.log10(p.max() + 1e-15)


def true_peak(x):
    return float(np.abs(signal.resample_poly(x, 4, 1, axis=-1)).max())


def limit(x, ceiling=0.89, look=0.004, release=0.08):
    """Transparent look-ahead limiter for the final files."""
    x = np.atleast_2d(x)
    peak = np.abs(x).max(0)
    need = np.minimum(1, ceiling / np.maximum(peak, 1e-9))
    n = samples(look)
    from scipy.ndimage import minimum_filter1d, uniform_filter1d
    g = minimum_filter1d(need, 2 * n + 1, mode='nearest')
    # exponential release, computed on blocks of 32 samples to stay fast
    b = 32
    m = len(g) // b + 1
    gb = np.pad(g, (0, m * b - len(g)), mode='edge').reshape(m, b).min(1)
    k = np.exp(-b / FS / release)
    out = np.empty(m)
    s = 1.0
    for i, v in enumerate(gb):
        s = min(v, 1 - (1 - s) * k)
        out[i] = s
    g2 = np.minimum(np.interp(np.arange(len(g)), np.arange(m) * b + b / 2, out), g)
    g2 = uniform_filter1d(g2, n, mode='nearest')
    y = x * np.minimum(g2, 1)
    return np.clip(y, -ceiling, ceiling)


# ---------------------------------------------------------------- files

def decode(path, rate=FS, channels=2) -> np.ndarray:
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', str(path), '-ac', str(channels), '-ar', str(rate), '-f', 'f32le', '-'], capture_output=True, check=True).stdout
    return np.frombuffer(raw, np.float32).reshape(-1, channels).T.astype(float)


def encode_mp3(path, x, kbps=96, cutoff=None):
    """Writes a mono or stereo MP3. Joint stereo, best quality of LAME."""
    x = np.atleast_2d(x)
    cmd = ['ffmpeg', '-v', 'error', '-y', '-f', 'f32le', '-ar', str(FS), '-ac', str(x.shape[0]), '-i', '-', '-c:a', 'libmp3lame', '-b:a', f'{kbps}k',
           '-compression_level', '0', '-map_metadata', '-1', '-id3v2_version', '0', '-write_id3v1', '0']
    if cutoff:
        cmd += ['-cutoff', str(cutoff)]
    subprocess.run([*cmd, str(path)], input=x.T.astype(np.float32).tobytes(), check=True)


def write_wav(path, x):
    x = np.atleast_2d(x)
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'f32le', '-ar', str(FS), '-ac', str(x.shape[0]), '-i', '-', '-c:a', 'pcm_f32le', str(path)],
                   input=x.T.astype(np.float32).tobytes(), check=True)
