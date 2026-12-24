// SPDX-FileCopyrightText: 2026 Md Ismay Azam Badhon
// SPDX-License-Identifier: GPL-3.0-or-later
package app.kothalipi.mic;

/** Gentle automatic volume: lifts quiet, far-away voices toward a steady level,
 *  without blowing up the silence between sentences. */
final class Agc {
    volatile boolean enabled = true;
    private float gain = 2f;
    private float noise = 0.004f;   // background level estimate (RMS, full scale = 1)
    volatile float level;           // RMS after the gain, for the level meter
    volatile float gainNow = 1f;

    void process(short[] b, int n) {
        if (n <= 0) return;
        double s = 0;
        for (int i = 0; i < n; i++) { double v = b[i] / 32768.0; s += v * v; }
        float rms = (float) Math.sqrt(s / n);
        // background follows quiet parts quickly and rises slowly (about 1% per second)
        if (rms < noise) noise += (rms - noise) * 0.15f; else noise += (rms - noise) * 0.0002f;
        if (noise < 0.0002f) noise = 0.0002f;
        if (!enabled) { gainNow = 1f; level = rms; return; }
        boolean speech = rms > Math.max(noise * 2.5f, 0.0015f);
        if (speech) {
            float want = Math.max(1f, Math.min(12f, 0.08f / rms));   // aim for about -22 dBFS speech
            if (want < gain) gain += (want - gain) * 0.5f;            // come down fast (no shouting)
            else gain += (want - gain) * 0.03f;                       // go up slowly
        }
        float noiseCap = Math.max(1f, 0.016f / noise);                // keep the room hiss below about -36 dBFS
        float g = Math.min(gain, noiseCap);
        gainNow = g;
        for (int i = 0; i < n; i++) {
            float v = b[i] * g;
            float a = Math.abs(v);
            if (a > 24000f) { a = 24000f + (a - 24000f) * 0.25f; if (a > 32767f) a = 32767f; v = v < 0 ? -a : a; }
            b[i] = (short) v;
        }
        level = rms * g;
    }
}
