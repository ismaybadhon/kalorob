// SPDX-FileCopyrightText: 2026 Md Ismay Azam Badhon
// SPDX-License-Identifier: GPL-3.0-or-later
package app.kothalipi.mic;

/** Low-pass filter + keep every n-th sample (48 kHz -> 16 kHz) for the small backup file on the phone. */
final class Decimator {
    private final int factor;
    private final float[] taps;
    private final float[] hist;
    private int head, phase;

    Decimator(int factor) {
        this.factor = Math.max(1, factor);
        int len = this.factor == 1 ? 1 : 8 * this.factor + 1;
        taps = new float[len];
        hist = new float[len];
        if (len == 1) { taps[0] = 1f; return; }
        double fc = 0.45 / this.factor, sum = 0;   // cut-off as a fraction of the input rate
        int m = len / 2;
        for (int k = 0; k < len; k++) {
            int x = k - m;
            double sinc = x == 0 ? 2 * fc : Math.sin(2 * Math.PI * fc * x) / (Math.PI * x);
            double win = 0.54 - 0.46 * Math.cos(2 * Math.PI * k / (len - 1));
            taps[k] = (float) (sinc * win);
            sum += taps[k];
        }
        for (int k = 0; k < len; k++) taps[k] /= sum;
    }

    int factor() { return factor; }

    /** Returns how many output samples were written to {@code out}. */
    int process(short[] in, int n, short[] out) {
        if (factor == 1) { System.arraycopy(in, 0, out, 0, n); return n; }
        int len = taps.length, o = 0;
        for (int i = 0; i < n; i++) {
            hist[head] = in[i];
            head = (head + 1) % len;
            if (++phase == factor) {
                phase = 0;
                float acc = 0;
                int p = head;
                for (int k = 0; k < len; k++) { acc += hist[p] * taps[k]; p++; if (p == len) p = 0; }
                if (acc > 32767f) acc = 32767f; else if (acc < -32768f) acc = -32768f;
                out[o++] = (short) acc;
            }
        }
        return o;
    }
}
