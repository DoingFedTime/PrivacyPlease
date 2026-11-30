"""Sound for the promo video: a licensed music track laid under a few synthesized interface sounds (numpy and scipy only), on one
clock with the picture. Usage: promo_audio.py EVENTS_JSON MUSIC_FILE OUT_WAV
EVENTS_JSON: {"duration": s, "segments": [[video s, track s, length s], ...], "music_fade_out": s, "events": [{"t": s, "kind": "...", ...}]}"""
import json
import subprocess
import sys
import wave

import numpy as np
from scipy import signal

SR = 48000
spec = json.load(open(sys.argv[1]))
DUR = spec["duration"]
N = int((DUR + 1.0) * SR)
rng = np.random.default_rng(7)
L = np.zeros(N)
R = np.zeros(N)


def t_(d):
    return np.arange(int(d * SR)) / SR


def noise(d):
    return rng.standard_normal(int(d * SR))


def add(t0, x, g=1.0, pan=0.0):
    i = int(t0 * SR)
    n = min(len(x), N - i)
    if n <= 0 or i < 0:
        return
    L[i:i + n] += x[:n] * g * (1 - max(pan, 0) * 0.6)
    R[i:i + n] += x[:n] * g * (1 + min(pan, 0) * 0.6)


def bp(x, lo, hi):
    return signal.sosfilt(signal.butter(3, [lo, hi], "band", fs=SR, output="sos"), x)


def lp(x, f):
    return signal.sosfilt(signal.butter(3, f, "low", fs=SR, output="sos"), x)


def hp(x, f):
    return signal.sosfilt(signal.butter(3, f, "high", fs=SR, output="sos"), x)


def env(n, a, d):
    t = np.arange(n) / SR
    return np.minimum(t / max(a, 1e-4), 1) * np.exp(-t / d)


def sweep(d, f0, f1):
    t = t_(d)
    f = f0 * (f1 / f0) ** (t / d)
    return np.sin(2 * np.pi * np.cumsum(f) / SR)


def tick(t0, g=1.0):         # a small click
    d = 0.05
    x = hp(noise(d), 3000) * env(int(d * SR), 0.0005, 0.008) + 0.5 * np.sin(2 * np.pi * 2400 * t_(d)) * env(int(d * SR), 0.0005, 0.012)
    add(t0, x, 0.35 * g)


def tone(t0, f0, g=1.0, d=0.5):   # a soft bell
    n = int(d * SR)
    x = (np.sin(2 * np.pi * f0 * t_(d)) + 0.3 * np.sin(2 * np.pi * f0 * 2.01 * t_(d))) * env(n, 0.004, d / 4)
    add(t0, x, 0.3 * g)


def ok(t0, g=1.0):
    tone(t0, 660, g)
    tone(t0 + 0.11, 990, g, 0.7)


def whoosh(t0, d, g=1.0):
    n = int(d * SR)
    y = np.zeros(n)
    x = noise(d)
    seg = 1024
    for i in range(0, n - seg, seg):
        c = 250 * (5000 / 250) ** ((i / n) ** 1.3)
        y[i:i + seg] = bp(x[i:i + seg], c * 0.7, min(c * 1.4, 20000))
    add(t0, y * np.sin(np.pi * np.linspace(0, 1, n)) ** 1.6 * 3.0, 0.3 * g)


def rise(t0, d, g=1.0):
    n = int(d * SR)
    u = np.linspace(0, 1, n)
    x = np.sin(2 * np.pi * np.cumsum(120 * (1400 / 120) ** u) / SR) * u ** 2 * 0.35
    y = np.zeros(n)
    seg = 2048
    for i in range(0, n - seg, seg):
        c = 400 * (9000 / 400) ** (i / n)
        y[i:i + seg] = bp(noise(seg / SR)[:seg], c * 0.6, c * 1.5)
    add(t0, x + y * u ** 2 * 1.2, 0.5 * g)


def boom(t0, g=1.0):         # the end card
    d = 3.2
    n = int(d * SR)
    x = sweep(d, 62, 24) * env(n, 0.005, 1.0) * 1.1 + lp(noise(d), 220) * env(n, 0.003, 0.4)
    add(t0, x, 1.0 * g)


for e in spec["events"]:
    k, tt = e["kind"], e["t"]
    g = e.get("gain", 1.0)
    if k == "tick":
        tick(tt, g)
    elif k == "ok":
        ok(tt, g)
    elif k == "whoosh":
        whoosh(tt, e.get("dur", 0.5), g)
    elif k == "rise":
        rise(tt, e["dur"], g)
    elif k == "boom":
        boom(tt, g)

# the music: pieces cut from the track and laid on the picture's clock (a short equal-power crossfade at every join, so a splice on a bar line has no click),
# a fade at the start and a fade at the end
tmp = sys.argv[3] + ".music.wav"
subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", sys.argv[2], "-ar", str(SR), "-ac", "2", tmp], check=True)
with wave.open(tmp) as w:
    m = np.frombuffer(w.readframes(w.getnframes()), dtype="<i2").astype(float).reshape(-1, 2) / 32768
X = int(0.03 * SR)
segs = spec["segments"]        # [[video time s, track time s, length s], ...]
mus = np.zeros((N, 2))
for i, (vt, tt, d) in enumerate(segs):
    a_ = int(tt * SR) - (X if i > 0 else 0)
    b_ = int((tt + d) * SR) + (X if i < len(segs) - 1 else 0)
    piece = m[a_:b_].copy()
    if i > 0:
        piece[:X] *= np.sin(np.linspace(0, np.pi / 2, X))[:, None]
    if i < len(segs) - 1:
        piece[-X:] *= np.cos(np.linspace(0, np.pi / 2, X))[:, None]
    start = int(vt * SR) - (X if i > 0 else 0)
    n_ = min(len(piece), N - start)
    mus[start:start + n_] += piece[:n_]
mg = np.ones(N) * spec.get("music_gain", 1.0)
fi_n = int(spec.get("music_fade_in", 0.0) * SR)
if fi_n:
    mg[:fi_n] *= np.linspace(0, 1, fi_n)
fo = spec["music_fade_out"]
fi = int((DUR - fo) * SR)
mg[fi:] *= np.linspace(1, 0, N - fi) ** 1.5
L += mus[:, 0] * mg
R += mus[:, 1] * mg

out = np.stack([L, R], 1)[: int(DUR * SR)]
out = np.tanh(out / np.abs(out).max() * 1.25) * 0.92
with wave.open(sys.argv[3], "wb") as w:
    w.setnchannels(2)
    w.setsampwidth(2)
    w.setframerate(SR)
    w.writeframes((out * 32767).astype("<i2").tobytes())
print("wrote", sys.argv[3], round(len(out) / SR, 2), "s")
