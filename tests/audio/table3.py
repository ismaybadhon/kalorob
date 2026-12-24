# SPDX-FileCopyrightText: 2026 Md Ismay Azam Badhon
# SPDX-License-Identifier: GPL-3.0-or-later
# A 16-voice meeting around a long table, heard by 3 phones lying on the table (left, middle, right).
# Each phone gets: the direct sound (1/distance, travel delay) + its own room echo + its own background hiss.
# Writes tableA.wav, tableB.wav, tableC.wav (48 kHz) and table.json (line times, speaker, nearest phone).
import numpy as np, random, json, sys, soundfile as sf
from scipy.signal import fftconvolve, resample_poly
SEED = int(sys.argv[1]) if len(sys.argv) > 1 else 31
random.seed(SEED); rng = np.random.default_rng(SEED)
d = np.load('voices_en.npz', allow_pickle=True)
spk_all = d['spk']; clips_all = [d[f'arr_{i}'] for i in range(len(spk_all))]
voices = random.sample(sorted(set(spk_all.tolist())), 16)
pool = {v: [c for c, s in zip(clips_all, spk_all) if s == v] for v in voices}
for v in voices: random.shuffle(pool[v])
# seats: facilitator at the left head of the table, others along both long sides
pos = {voices[0]: (0.0, 0.0)}
xs = np.linspace(0.6, 5.4, 8)
for i, v in enumerate(voices[1:]):
    pos[v] = (float(xs[i % 8] + rng.uniform(-0.15, 0.15)), 1.0 if i < 8 else -1.0)
phones = {'A': (1.1, 0.0), 'B': (3.0, 0.0), 'C': (4.9, 0.0)}
take = {v: (9 if i == 0 else random.randint(3, 6)) for i, v in enumerate(voices)}
order, left = [], dict(take)
while any(left.values()):
    v = random.choice([x for x in voices if left[x]])
    if order and order[-1][0] != voices[0] and left[voices[0]] and random.random() < 0.3: v = voices[0]
    for _ in range(random.choice([1, 1, 2])):
        if left[v]: order.append((v, take[v] - left[v])); left[v] -= 1
SR = 48000
def dist(a, b): return float(np.sqrt((a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + 0.35 ** 2))
def tail(seed):
    r = np.random.default_rng(seed); n = int(SR * 0.6); t = np.arange(n) / SR
    x = r.normal(0, 1, n) * np.exp(-6.9 * t / 0.45); x[: int(SR * 0.004)] = 0
    return (x / np.sqrt((x ** 2).sum()) * np.sqrt(10 ** (-3 / 10))).astype(np.float32)   # echo energy: 3 dB below the direct sound at 1 m
lines, t = [], 2.0
segs = []
for li, (v, k) in enumerate(order):
    clip = resample_poly(pool[v][k], 3, 1).astype(np.float32)
    dur = len(clip) / SR
    near = min(phones, key=lambda p: dist(pos[v], phones[p]))
    lines.append({'s': round(t, 2), 'e': round(t + dur, 2), 'spk': int(v), 'near': near, 'pos': pos[v]})
    segs.append((t, clip, v, li))
    t += dur + random.uniform(0.7, 1.2)
total = int((t + 3) * SR)
out = {}
for p, pp in phones.items():
    y = np.zeros(total + SR, np.float32)
    for (t0, clip, v, li) in segs:
        dd = dist(pos[v], pp)
        delay = int(round(dd / 343 * SR))
        direct = clip / dd
        echo = fftconvolve(clip, tail(hash((p, int(v))) & 0xffffffff))[: len(clip) + int(SR * 0.6)]
        a = int(t0 * SR) + delay
        y[a: a + len(direct)] += direct
        y[a: a + len(echo)] += echo.astype(np.float32)
    w = np.fft.rfft(rng.normal(0, 1, len(y))); f = np.arange(len(w)); f[0] = 1
    hiss = np.fft.irfft(w / np.sqrt(f), len(y)).astype(np.float32)
    hiss *= 10 ** (-52 / 20) / np.sqrt(np.mean(hiss ** 2))
    out[p] = y[:total] + hiss[:total]
peak = max(np.abs(x).max() for x in out.values())
for p, x in out.items():
    sf.write(f'table{p}.wav', (x / peak * 0.8).astype(np.float32), SR, subtype='PCM_16')
near_counts = {p: sum(1 for l in lines if l['near'] == p) for p in phones}
json.dump({'speakers': [int(v) for v in voices], 'lines': lines, 'dur': total / SR, 'phones': phones}, open('table.json', 'w'))
print(f'{len(lines)} lines, {total / SR:.0f} s; nearest phone per line: {near_counts}')
for p in phones:
    x = out[p] / peak * 0.8
    print(p, 'rms dBFS %.1f' % (20 * np.log10(np.sqrt(np.mean(x ** 2)))))
