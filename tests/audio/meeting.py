# SPDX-FileCopyrightText: 2026 Md Ismay Azam Badhon
# SPDX-License-Identifier: GPL-3.0-or-later
# An online meeting for the tests: one voice sits at the laptop (microphone), the others come out of the computer.
# meet_sys.wav = what the computer plays, meet_mic.wav = microphone with a headset, meet_echo.wav = microphone next to loudspeakers.
import json, wave, numpy as np
from scipy.signal import fftconvolve
SR = 48000
w = wave.open('bnconv.wav'); assert w.getframerate() == SR; x = np.frombuffer(w.readframes(w.getnframes()), np.int16).astype(np.float32) / 32768
J = json.load(open('bnconv.json')); me = J[0]['spk']; G = 1.5
sysw, mic, truth, t = [], [], [], 1.0
total = 1.0 + sum(s['e'] - s['s'] + G for s in J) + 2
S = np.zeros(int(total * SR), np.float32); M = np.zeros_like(S)
for s in J:
    a = x[int((s['s'] - .05) * SR):int((s['e'] + .15) * SR)]; i = int(t * SR); n = len(a); f = np.minimum(1, np.minimum(np.arange(n), np.arange(n)[::-1]) / (0.02 * SR))
    (M if s['spk'] == me else S)[i:i + n] += a * f
    truth.append({'text': s['text'], 'spk': s['spk'], 's': round(t + .05, 2), 'e': round(t + .05 + s['e'] - s['s'], 2), 'me': s['spk'] == me}); t += s['e'] - s['s'] + G
rng = np.random.default_rng(3); noise = lambda n, a: (rng.standard_normal(n) * a).astype(np.float32)
ir = np.zeros(int(.25 * SR), np.float32); k = np.arange(len(ir)) / SR; ir[int(.045 * SR):] = (rng.standard_normal(len(ir)) * np.exp(-k * 28) * .035)[int(.045 * SR):]; ir[int(.04 * SR)] = .22   # loudspeaker → microphone
echo = fftconvolve(S, ir)[:len(S)].astype(np.float32)
def save(n, a): f = wave.open(n, 'wb'); f.setnchannels(1); f.setsampwidth(2); f.setframerate(SR); f.writeframes((np.clip(a, -1, 1) * 32767).astype(np.int16).tobytes()); f.close()
save('meet_sys.wav', S); save('meet_mic.wav', M * .35 + noise(len(M), .0007)); save('meet_echo.wav', M * .35 + echo + noise(len(M), .0007)); save('meet_ideal.wav', np.clip(M * .8 + S, -1, 1))
json.dump(truth, open('meeting.json', 'w'), ensure_ascii=False, indent=0); db = lambda a: 20 * np.log10(np.sqrt((a[np.abs(a) > .003] ** 2).mean()) + 1e-9)
print('%.0f s, %d sentences, %d mine; echo %.1f dB below the computer, my voice %.1f dB, echo %.1f dB' % (total, len(truth), sum(s['me'] for s in truth), db(S) - db(echo), db(M * .35), db(echo)))
