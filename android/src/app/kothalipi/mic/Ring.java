// SPDX-FileCopyrightText: 2026 Md Ismay Azam Badhon
// SPDX-License-Identifier: GPL-3.0-or-later
package app.kothalipi.mic;

/** The last couple of minutes of microphone audio, addressed by absolute sample number,
 *  so a laptop that lost Wi-Fi for a moment can ask again from where it stopped. */
final class Ring {
    private final short[] buf;
    private long written;

    Ring(int capacity) { buf = new short[capacity]; }

    synchronized long written() { return written; }

    synchronized long oldest() { return Math.max(0, written - buf.length); }

    synchronized void write(short[] src, int n) {
        int cap = buf.length;
        int off = 0;
        while (n > 0) {
            int pos = (int) (written % cap);
            int k = Math.min(n, cap - pos);
            System.arraycopy(src, off, buf, pos, k);
            written += k; off += k; n -= k;
        }
        notifyAll();
    }

    /** Copies audio starting at sample {@code from}. Waits up to {@code timeoutMs} for new audio.
     *  Returns the number of samples copied, 0 on timeout, or -1 when {@code from} is no longer kept. */
    synchronized int read(long from, short[] dst, long timeoutMs) throws InterruptedException {
        long end = System.currentTimeMillis() + timeoutMs;
        while (from >= written) {
            long left = end - System.currentTimeMillis();
            if (left <= 0) return 0;
            wait(left);
        }
        if (from < written - buf.length) return -1;
        int n = (int) Math.min(dst.length, written - from);
        int cap = buf.length;
        int pos = (int) (from % cap);
        int first = Math.min(n, cap - pos);
        System.arraycopy(buf, pos, dst, 0, first);
        if (n > first) System.arraycopy(buf, 0, dst, first, n - first);
        return n;
    }
}
