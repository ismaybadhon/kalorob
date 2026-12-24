# SPDX-FileCopyrightText: 2026 Md Ismay Azam Badhon
# SPDX-License-Identifier: GPL-3.0-or-later
# A Bangla conversation (synthetic voices) as a fake microphone for Chrome: bnconv.wav (48 kHz) + bnconv.json (who said what, when)
import numpy as np, json, wave
from scipy.signal import resample_poly
d = np.load('voices_bn.npz'); text = [str(t) for t in d['text']]; spk = d['spk'].tolist()
rng = np.random.default_rng(7); by = {}
for i, s in enumerate(spk): by.setdefault(s, []).append(i)
people = [100, 0, 3, 5, 8, 10]; use = {p: list(rng.permutation(by[p])) for p in people}
order = []; last = None
for k in range(30):
    c = [p for p in people if p != last and use[p]]; p = 100 if (k % 4 == 0 and last != 100 and use[100]) else c[rng.integers(len(c))]
    order.append((p, use[p].pop())); last = p
x = [np.zeros(int(16000 * 2.5), np.float32)]; pos = len(x[0]); truth = []
for p, i in order:
    c = d[f'arr_{i}'].astype(np.float32); c = c / (np.sqrt(np.mean(c ** 2)) + 1e-9) * 0.06; gap = int(16000 * rng.uniform(0.9, 1.5))
    truth.append({'spk': int(p), 'text': text[i], 's': pos / 16000, 'e': (pos + len(c)) / 16000}); x += [c, np.zeros(gap, np.float32)]; pos += len(c) + gap
x.append(np.zeros(16000 * 30, np.float32)); x = np.concatenate(x); x += rng.normal(0, 0.0008, len(x)).astype(np.float32)
y = np.clip(resample_poly(x, 3, 1), -1, 1)
def save(n, a, r): w = wave.open(n, 'wb'); w.setnchannels(1); w.setsampwidth(2); w.setframerate(r); w.writeframes((a * 32767).astype('<i2').tobytes()); w.close()
save('bnconv.wav', y, 48000); save('bnconv16.wav', x, 16000); json.dump(truth, open('bnconv.json', 'w'), ensure_ascii=False)
print(len(order), 'sentences', '%.1f s speech part, last ends %.1f' % (len(x) / 16000, truth[-1]['e']), {p: sum(1 for q, _ in order if q == p) for p in people})
