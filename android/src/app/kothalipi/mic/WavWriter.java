// SPDX-FileCopyrightText: 2026 Md Ismay Azam Badhon
// SPDX-License-Identifier: GPL-3.0-or-later
package app.kothalipi.mic;

import java.io.Closeable;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.channels.FileChannel;

/** 16-bit mono WAV file. The header is refreshed every few seconds, so the file
 *  stays playable even if the phone switches off in the middle of a meeting. */
final class WavWriter implements Closeable {
    private final FileChannel ch;
    private final int rate;
    private final ByteBuffer bb = ByteBuffer.allocate(64 * 1024).order(ByteOrder.LITTLE_ENDIAN);
    private long dataBytes, lastPatch;

    WavWriter(FileChannel ch, int rate) throws IOException {
        this.ch = ch;
        this.rate = rate;
        ch.position(0);
        writeFully(header(0));
        lastPatch = System.currentTimeMillis();
    }

    long bytes() { return 44 + dataBytes; }

    void write(short[] b, int n) throws IOException {
        int i = 0;
        while (i < n) {
            bb.clear();
            int k = Math.min(n - i, bb.capacity() / 2);
            for (int j = 0; j < k; j++) bb.putShort(b[i + j]);
            bb.flip();
            writeFully(bb);
            i += k;
            dataBytes += 2L * k;
        }
        long now = System.currentTimeMillis();
        if (now - lastPatch > 10000) patch();
    }

    void patch() throws IOException {
        long p = ch.position();
        ch.position(0);
        writeFully(header(dataBytes));
        ch.position(p);
        lastPatch = System.currentTimeMillis();
    }

    @Override public void close() throws IOException {
        try { patch(); ch.force(false); } finally { ch.close(); }
    }

    private void writeFully(ByteBuffer b) throws IOException { while (b.hasRemaining()) ch.write(b); }

    private ByteBuffer header(long data) {
        ByteBuffer h = ByteBuffer.allocate(44).order(ByteOrder.LITTLE_ENDIAN);
        long riff = Math.min(0xFFFFFFFFL, 36 + data), d = Math.min(0xFFFFFFFFL - 36, data);
        h.put(new byte[] {'R', 'I', 'F', 'F'}).putInt((int) riff).put(new byte[] {'W', 'A', 'V', 'E'});
        h.put(new byte[] {'f', 'm', 't', ' '}).putInt(16).putShort((short) 1).putShort((short) 1)
         .putInt(rate).putInt(rate * 2).putShort((short) 2).putShort((short) 16);
        h.put(new byte[] {'d', 'a', 't', 'a'}).putInt((int) d);
        h.flip();
        return h;
    }
}
