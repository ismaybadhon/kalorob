# SPDX-FileCopyrightText: 2026 Md Ismay Azam Badhon
# SPDX-License-Identifier: GPL-3.0-or-later
# Generate a reusable bank of clean speech clips: N voices x K lines (saved once, reused by tests).
import numpy as np, sherpa_onnx, random, sys, time
random.seed(21); np.random.seed(21)
NSPK, K, OUT = 22, 9, 'voices_en.npz'
M = 'models/'
tts = sherpa_onnx.OfflineTts(sherpa_onnx.OfflineTtsConfig(model=sherpa_onnx.OfflineTtsModelConfig(
    vits=sherpa_onnx.OfflineTtsVitsModelConfig(model=M + 'vits-vctk/vits-vctk.int8.onnx', lexicon=M + 'vits-vctk/lexicon.txt', tokens=M + 'vits-vctk/tokens.txt'), num_threads=2)))
words = ('we went to the union office and talked about the road the women group saved money every month '
         'my daughter goes to school now the meeting was useful but some families did not agree '
         'training helped us speak in public next time we will invite the chairman water and health are problems '
         'yes we need more support from the local government').split()
speakers = random.sample(range(0, 109), NSPK)
clips, spk = [], []
t0 = time.time()
for s in speakers:
    for k in range(K):
        n = random.randint(3, 13)
        a = tts.generate(' '.join(random.choice(words) for _ in range(n)), sid=s, speed=random.uniform(0.9, 1.15))
        x = np.array(a.samples, dtype=np.float32)
        idx = np.arange(0, len(x), a.sample_rate / 16000); x = np.interp(idx, np.arange(len(x)), x).astype(np.float32)
        clips.append(x); spk.append(s)
    print(f'voice {s} done ({time.time()-t0:.0f}s)', flush=True)
np.savez(OUT, *clips, spk=np.array(spk))
print('saved', len(clips), 'clips')
