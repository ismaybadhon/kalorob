# SPDX-FileCopyrightText: 2026 Md Ismay Azam Badhon
# SPDX-License-Identifier: GPL-3.0-or-later
# Bangla test speech: FGD-style sentences spoken by several synthetic Bangla voices.
# Output: voices_bn.npz (16 kHz clips + text + voice id)
import sherpa_onnx, numpy as np, time, json
from scipy.signal import resample_poly
S = [l.strip() for l in '''
আজকের আলোচনায় আমরা ইউনিয়ন পরিষদের সভায় নারীদের অংশগ্রহণ নিয়ে কথা বলব
আগে আমরা সভায় যেতাম না এখন প্রতি মাসে যাই
প্রশিক্ষণের পর থেকে আমি নিজের কথা গুছিয়ে বলতে পারি
আমাদের গ্রামের রাস্তাটা বর্ষায় একেবারে ডুবে যায়
মেয়েদের স্কুলে পাঠানো নিয়ে এখন পরিবারগুলোর ভাবনা অনেক বদলেছে
সমিতিতে আমরা প্রতি সপ্তাহে পঞ্চাশ টাকা করে জমাই
আমি একটু দ্বিমত করি সব পরিবারে এখনো এই পরিবর্তন আসেনি
স্বাস্থ্যকেন্দ্রে নারী ডাক্তার থাকলে আমরা আরও সহজে যেতে পারতাম
প্রথমে স্বামী রাজি ছিলেন না এখন তিনিই বলেন সভায় যাও
ওয়ার্ড সভায় আমি পানির কল নিয়ে প্রস্তাব দিয়েছিলাম
বাল্যবিবাহ ঠেকাতে আমরা কয়েকজন মিলে দুটো বিয়ে বন্ধ করেছি
হাটে এখন মেয়েরাও দোকান দিচ্ছে আগে এটা ভাবাই যেত না
আমার মেয়ে এবার পরীক্ষা দেবে ওকে আমি পড়াশোনা চালিয়ে যেতে বলব
আমাদের দাবি ইউনিয়ন বাজেটে নারীদের জন্য আলাদা বরাদ্দ থাকুক
সালিশে এখন নারী সদস্যরাও বসেন এটা বড় পরিবর্তন
আমি সামনের নির্বাচনে দাঁড়াতে চাই
কাজের চাপে সব সভায় যেতে পারি না এটা একটা সমস্যা
ছেলেদের সাথে মেয়েদেরও সমান সুযোগ দিতে হবে
সবাইকে অনেক ধন্যবাদ সময় দেওয়ার জন্য
আগামী মাসে আমরা আবার এখানে বসব
'''.strip().splitlines()]
# য়, ড় and ঢ় as one character each: with the two-character form these voices say জ instead of য়
S = [t.replace('\u09af\u09bc', '\u09df').replace('\u09a1\u09bc', '\u09dc').replace('\u09a2\u09bc', '\u09dd') for t in S]
D = 'models/'
mimic = sherpa_onnx.OfflineTts(sherpa_onnx.OfflineTtsConfig(model=sherpa_onnx.OfflineTtsModelConfig(
    vits=sherpa_onnx.OfflineTtsVitsModelConfig(model=D + 'tts-mimic/bn-multi_low.onnx', tokens=D + 'tts-mimic/tokens.txt', data_dir=D + 'tts-mimic/espeak-ng-data'), num_threads=2)))
coqui = sherpa_onnx.OfflineTts(sherpa_onnx.OfflineTtsConfig(model=sherpa_onnx.OfflineTtsModelConfig(
    vits=sherpa_onnx.OfflineTtsVitsModelConfig(model=D + 'tts-coqui/model.onnx', tokens=D + 'tts-coqui/tokens.txt'), num_threads=2)))
print('mimic voices', mimic.num_speakers, 'rate', mimic.sample_rate, '| coqui voices', coqui.num_speakers, 'rate', coqui.sample_rate)
clips, texts, spk = [], [], []
t0 = time.time()
def add(tts, sid, text, vid, speed=1.0):
    a = tts.generate(text, sid=sid, speed=speed)
    x = np.array(a.samples, np.float32); sr = a.sample_rate
    if len(x) < sr * 0.5: return
    from math import gcd
    g = gcd(16000, sr); x = resample_poly(x, 16000 // g, sr // g).astype(np.float32)
    x = x / (np.abs(x).max() + 1e-6) * 0.6
    clips.append(x); texts.append(text); spk.append(vid)
nv = min(mimic.num_speakers, 12)
for v in range(nv):
    for k in range(6): add(mimic, v, S[(v * 3 + k * 5) % len(S)], v, 0.95)
for k in range(20): add(coqui, 0, S[k], 100)
np.savez('voices_bn.npz', *clips, text=np.array(texts), spk=np.array(spk))
print(len(clips), 'clips', '%.0f s of speech' % (sum(map(len, clips)) / 16000), 'made in %.0f s' % (time.time() - t0))
