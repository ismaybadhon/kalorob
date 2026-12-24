// SPDX-FileCopyrightText: 2026 Md Ismay Azam Badhon
// SPDX-License-Identifier: GPL-3.0-or-later
package app.kothalipi.mic;

import java.io.DataInputStream;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import java.util.Map;
import java.util.Random;

/** Desktop stand-in for the phone app, for tests: same Ring + MicServer + Agc as the APK,
 *  but the "microphone" is a WAV file played in real time. Test routes: /test/start, /test/drop, /test/state. */
public final class FakePhone {
    static final class State { boolean playing; int pos; long startIndex = -1; long startAt; }

    public static void main(String[] a) throws Exception {
        String wav = a[0];
        final String code = a.length > 1 ? a[1] : "1234";
        final String name = a.length > 2 ? a[2] : "Test Phone";
        final String id = a.length > 3 ? a[3] : "fake0001";
        final long lagMs = a.length > 4 ? Long.parseLong(a[4]) : 0;
        final int[] rateBox = new int[1];
        final short[] audio = readWav(wav, rateBox);
        final int rate = rateBox[0];
        final Ring ring = new Ring(rate * 30), raw = new Ring(rate * 120);
        final State st = new State();
        final Agc agc = new Agc();
        MicServer.Host host = new MicServer.Host() {
            public String code() { return code; }
            public String name() { return name; }
            public String id() { return id; }
            public void onStatus() { }
        };
        final MicServer[] box = new MicServer[1];
        MicServer srv = new MicServer(ring, raw, rate, host) {
            @Override protected boolean handleExtra(String path, Map<String, String> q, OutputStream out) throws IOException {
                String body;
                if ("/test/start".equals(path)) {
                    synchronized (st) { st.pos = 0; st.playing = true; st.startAt = System.currentTimeMillis() + lagMs; st.startIndex = ring.written() + lagMs * rate / 1000; }
                    body = "{\"ok\":true}";
                } else if ("/test/offline".equals(path)) {   // phone unreachable for a while (Wi-Fi gone)
                    final long ms = Long.parseLong(q.containsKey("ms") ? q.get("ms") : "15000");
                    new Thread(new Runnable() { public void run() {
                        try { Thread.sleep(150); box[0].stop(); Thread.sleep(ms); box[0].start(); } catch (Exception e) { e.printStackTrace(); }
                    } }).start();
                    body = "{\"ok\":true}";
                } else if ("/test/drop".equals(path)) {
                    box[0].dropCurrent();
                    body = "{\"ok\":true}";
                } else if ("/test/state".equals(path)) {
                    synchronized (st) {
                        body = "{\"written\":" + ring.written() + ",\"playing\":" + st.playing + ",\"pos\":" + st.pos + ",\"len\":" + audio.length
                            + ",\"startIndex\":" + st.startIndex + ",\"sent\":" + box[0].bytesSent + ",\"peer\":" + MicServer.q(box[0].peerName)
                            + ",\"bad\":" + box[0].badCodes + ",\"gain\":" + agc.gainNow + "}";
                    }
                } else return false;
                byte[] b = body.getBytes(StandardCharsets.UTF_8);
                out.write(("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: " + b.length + "\r\nConnection: close\r\n\r\n").getBytes(StandardCharsets.US_ASCII));
                out.write(b);
                out.flush();
                return true;
            }
        };
        box[0] = srv;
        srv.start();
        System.out.println("FAKEPHONE port=" + srv.port + " discovery=" + srv.discoveryOk + " rate=" + rate + " samples=" + audio.length);
        System.out.flush();
        final int block = rate / 50;
        short[] buf = new short[block];
        Random rnd = new Random(1);
        long next = System.nanoTime();
        while (true) {
            synchronized (st) {
                for (int i = 0; i < block; i++) {
                    if (st.playing && st.pos < audio.length && System.currentTimeMillis() >= st.startAt) buf[i] = audio[st.pos++];
                    else buf[i] = (short) (rnd.nextGaussian() * 12);
                }
                if (st.pos >= audio.length) st.playing = false;
            }
            raw.write(buf, block);
            agc.process(buf, block);
            ring.write(buf, block);
            next += 20_000_000L;
            long sl = next - System.nanoTime();
            if (sl > 0) Thread.sleep(sl / 1_000_000, (int) (sl % 1_000_000));
        }
    }

    static short[] readWav(String path, int[] rateOut) throws IOException {
        try (DataInputStream in = new DataInputStream(new FileInputStream(path))) {
            byte[] all = in.readAllBytes();
            ByteBuffer b = ByteBuffer.wrap(all).order(ByteOrder.LITTLE_ENDIAN);
            int pos = 12, dataOff = -1, dataLen = 0;
            rateOut[0] = 48000;
            while (pos + 8 <= all.length) {
                String id = new String(all, pos, 4, StandardCharsets.US_ASCII);
                int len = b.getInt(pos + 4);
                if ("fmt ".equals(id)) rateOut[0] = b.getInt(pos + 12);
                if ("data".equals(id)) { dataOff = pos + 8; dataLen = Math.min(len, all.length - dataOff); break; }
                pos += 8 + len + (len & 1);
            }
            if (dataOff < 0) throw new IOException("no data chunk");
            short[] s = new short[dataLen / 2];
            for (int i = 0; i < s.length; i++) s[i] = b.getShort(dataOff + 2 * i);
            return s;
        }
    }
}
