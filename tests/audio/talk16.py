# SPDX-FileCopyrightText: 2026 Md Ismay Azam Badhon
# SPDX-License-Identifier: GPL-3.0-or-later
# Builds a test "meeting" from the voice-clip bank: N voices, one facilitator who talks most,
# normal room echo per person, background noise, short pauses between turns.
# Writes NAME.wav (16 kHz) + NAME.json (start, end, speaker of every line).
import numpy as np, random, json, sys, soundfile as sf
from scipy.signal import fftconvolve
NSPK, SEED, OUT = int(sys.argv[1]), int(sys.argv[2]), sys.argv[3]
random.seed(SEED); np.random.seed(SEED)
d = np.load('voices_en.npz', allow_pickle=True)
spk_all = d['spk']; clips_all = [d[f'arr_{i}'] for i in range(len(spk_all))]
voices = random.sample(sorted(set(spk_all.tolist())), NSPK)
pool = {v: [c for c, s in zip(clips_all, spk_all) if s == v] for v in voices}
for v in voices: random.shuffle(pool[v])
take = {v: (9 if i == 0 else random.randint(3, 6)) for i, v in enumerate(voices)}
order, left = [], {v: take[v] for v in voices}
while any(left.values()):
    v = random.choice([x for x in voices if left[x]])
    if order and order[-1] != voices[0] and left[voices[0]] and random.random() < 0.3: v = voices[0]  # facilitator steps in
    for _ in range(random.choice([1, 1, 2])):
        if left[v]: order.append((v, take[v] - left[v])); left[v] -= 1
room = {v: dict(rt=random.uniform(0.2, 0.5), drr=random.uniform(-4, 6), gain=random.uniform(0.4, 1.0)) for v in voices}
def pink(n):
    w = np.fft.rfft(np.random.normal(0, 1, n)); f = np.arange(len(w)); f[0] = 1
    return np.fft.irfft(w / np.sqrt(f), n).astype(np.float32)
def apply_room(x, r):
    n = int(16000 * r['rt']); t = np.arange(n) / 16000
    tail = np.random.normal(0, 1, n) * np.exp(-6.9 * t / r['rt']); tail[0] = 0
    tail *= np.sqrt(10 ** (-r['drr'] / 10) / (tail ** 2).sum())
    ir = tail; ir[0] = 1.0
    return (fftconvolve(x, ir)[:len(x)] * r['gain']).astype(np.float32)
parts, lines, t = [np.zeros(int(16000 * 2.0), np.float32)], [], 2.0
for v, k in order:
    y = apply_room(pool[v][k], room[v])
    lines.append({'s': round(t, 2), 'e': round(t + len(y) / 16000, 2), 'spk': int(v)})
    gap = random.uniform(0.7, 1.2)
    parts += [y, np.zeros(int(16000 * gap), np.float32)]
    t += len(y) / 16000 + gap
audio = np.concatenate(parts + [np.zeros(16000 * 3, np.float32)])
speech_p = np.mean(np.concatenate([p for p in parts if np.any(p)]) ** 2)
nz = pink(len(audio)); nz *= np.sqrt(speech_p / 10 ** (20 / 10) / np.mean(nz ** 2))  # ~20 dB SNR room noise
audio = audio + nz
audio = (audio / np.abs(audio).max() * 0.7).astype(np.float32)
sf.write(OUT + '.wav', audio, 16000, subtype='PCM_16')
json.dump({'speakers': [int(v) for v in voices], 'lines': lines, 'dur': len(audio) / 16000}, open(OUT + '.json', 'w'))
print(f'{NSPK} voices, {len(lines)} lines, {len(audio)/16000:.0f} s; lines per voice:', sorted(take.values(), reverse=True))
