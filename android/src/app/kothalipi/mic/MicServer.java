// SPDX-FileCopyrightText: 2026 Md Ismay Azam Badhon
// SPDX-License-Identifier: GPL-3.0-or-later
package app.kothalipi.mic;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.SocketException;
import java.net.URLDecoder;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;

/** Network side of the phone mic.
 *  - UDP 47151: answers "KLMIC?" so that Kalorob on the laptop can find this phone.
 *  - HTTP 47150: GET /info (who am I), GET /audio?code=1234&from=N (live 16-bit mono audio).
 *    With raw=1 (since version 2) the audio comes without the automatic volume: the laptop then
 *    compares several phones fairly and sets the volume itself.
 *  Only one laptop receives audio at a time; a new connection replaces the old one. */
class MicServer {
    static final int HTTP_PORT = 47150, UDP_PORT = 47151;
    static final int VERSION = 2;

    interface Host {
        String code();
        String name();
        String id();
        void onStatus();
    }

    final Ring ring, raw;
    final int rate;
    final String session;
    final Host host;
    volatile boolean running;
    volatile int port;
    volatile boolean discoveryOk;
    volatile String peerName = "", peerAddr = "";
    volatile long peerSince, bytesSent;
    volatile int badCodes;

    private ServerSocket ss;
    private DatagramSocket ds;
    private volatile Stream current;
    private int fails;
    private long lockedUntil;

    MicServer(Ring ring, Ring raw, int rate, Host host) {
        this.ring = ring;
        this.raw = raw;
        this.rate = rate;
        this.host = host;
        byte[] r = new byte[6];
        new SecureRandom().nextBytes(r);
        StringBuilder sb = new StringBuilder();
        for (byte b : r) sb.append(String.format(Locale.US, "%02x", b & 0xff));
        session = sb.toString();
    }

    void start() throws IOException {
        running = true;
        IOException last = null;
        for (int p = HTTP_PORT; p < HTTP_PORT + 10 && ss == null; p++) {
            if (p == UDP_PORT) continue;
            try {
                ServerSocket s = new ServerSocket();
                s.setReuseAddress(true);
                s.bind(new InetSocketAddress(p), 8);
                ss = s;
                port = p;
            } catch (IOException e) { last = e; }
        }
        if (ss == null) throw last != null ? last : new IOException("no free port");
        thread("kl-http", new Runnable() { public void run() { acceptLoop(); } });
        try {
            DatagramSocket d = new DatagramSocket(null);
            d.setReuseAddress(true);
            d.setBroadcast(true);
            d.bind(new InetSocketAddress(UDP_PORT));
            ds = d;
            discoveryOk = true;
            thread("kl-find", new Runnable() { public void run() { udpLoop(); } });
        } catch (IOException e) {
            discoveryOk = false;   // the laptop can still connect by typing the address
        }
        thread("kl-watch", new Runnable() { public void run() { watchLoop(); } });
    }

    void stop() {
        running = false;
        closeQuietly(ss);
        ss = null;
        if (ds != null) ds.close();
        ds = null;
        Stream s = current;
        if (s != null) s.close();
        current = null;
    }

    boolean streaming() {
        Stream s = current;
        return s != null && !s.closed && System.currentTimeMillis() - s.lastWrite < 5000;
    }

    /** Drops the laptop connection (it will reconnect and continue where it stopped). */
    void dropCurrent() { Stream s = current; if (s != null) s.close(); }

    String infoJson() {
        return "{\"app\":\"KothaLipiMic\",\"ver\":" + VERSION + ",\"id\":" + q(host.id()) + ",\"name\":" + q(host.name())
            + ",\"port\":" + port + ",\"rate\":" + rate + ",\"busy\":" + streaming() + "}";
    }

    /** Extra routes for the desktop test harness. */
    protected boolean handleExtra(String path, Map<String, String> query, OutputStream out) throws IOException { return false; }

    // ---------------------------------------------------------------- discovery

    private void udpLoop() {
        byte[] buf = new byte[512];
        while (running) {
            try {
                DatagramPacket p = new DatagramPacket(buf, buf.length);
                ds.receive(p);
                String s = new String(p.getData(), 0, p.getLength(), StandardCharsets.UTF_8);
                if (!s.startsWith("KLMIC?")) continue;
                byte[] reply = ("KLMIC!" + infoJson()).getBytes(StandardCharsets.UTF_8);
                ds.send(new DatagramPacket(reply, reply.length, p.getAddress(), p.getPort()));
            } catch (IOException e) {
                if (!running) return;
                sleep(200);
            }
        }
    }

    // ---------------------------------------------------------------- HTTP

    private void acceptLoop() {
        while (running) {
            try {
                final Socket s = ss.accept();
                thread("kl-conn", new Runnable() { public void run() { handle(s); } });
            } catch (IOException e) {
                if (!running) return;
                sleep(200);
            }
        }
    }

    private void watchLoop() {
        while (running) {
            sleep(2000);
            Stream s = current;
            if (s != null && !s.closed && System.currentTimeMillis() - s.lastWrite > 12000) s.close();   // laptop stopped reading
        }
    }

    private void handle(Socket s) {
        try {
            s.setSoTimeout(10000);
            s.setTcpNoDelay(true);
            InputStream in = s.getInputStream();
            String head = readHead(in);
            if (head == null) { s.close(); return; }
            String[] lines = head.split("\r\n");
            String[] rl = lines[0].split(" ");
            if (rl.length < 2 || !"GET".equals(rl[0])) { respond(s, 405, "{\"error\":\"method\"}"); return; }
            Map<String, String> headers = new HashMap<String, String>();
            for (int i = 1; i < lines.length; i++) {
                int c = lines[i].indexOf(':');
                if (c > 0) headers.put(lines[i].substring(0, c).trim().toLowerCase(Locale.US), lines[i].substring(c + 1).trim());
            }
            String target = rl[1], path = target;
            Map<String, String> query = new HashMap<String, String>();
            int qi = target.indexOf('?');
            if (qi >= 0) { path = target.substring(0, qi); parseQuery(target.substring(qi + 1), query); }
            if ("/audio".equals(path)) { serveAudio(s, query, headers); return; }
            if ("/info".equals(path) || "/".equals(path)) { respond(s, 200, infoJson()); return; }
            OutputStream out = s.getOutputStream();
            if (handleExtra(path, query, out)) { s.close(); return; }
            respond(s, 404, "{\"error\":\"not found\"}");
        } catch (IOException e) {
            closeQuietly(s);
        }
    }

    private static final int OK = 0, BAD = 1, LOCKED = 2;

    private synchronized int checkCode(String c) {
        long now = System.currentTimeMillis();
        if (now < lockedUntil) return LOCKED;
        String want = host.code();
        if (c != null && want != null && constantTimeEquals(c.trim(), want)) { fails = 0; return OK; }
        fails++;
        badCodes++;
        if (fails >= 5) lockedUntil = now + 30000L * (1L << Math.min(fails - 5, 5));
        host.onStatus();
        return BAD;
    }

    private void serveAudio(Socket s, Map<String, String> query, Map<String, String> headers) throws IOException {
        int v = checkCode(query.get("code"));
        if (v == LOCKED) { respond(s, 429, "{\"error\":\"locked\"}"); return; }
        if (v == BAD) { respond(s, 403, "{\"error\":\"code\"}"); return; }
        long from = -1;
        try { from = Long.parseLong(query.get("from")); } catch (Exception e) { /* live */ }
        if (!session.equals(query.get("session"))) from = -1;   // the phone app restarted: start fresh
        Ring src = raw != null && "1".equals(query.get("raw")) ? raw : ring;
        long w = src.written(), start = from < 0 || from > w ? w : Math.max(from, src.oldest());
        String who = headers.get("x-kl-host");
        if (who == null || who.isEmpty()) who = s.getInetAddress().getHostAddress();
        if (who.length() > 60) who = who.substring(0, 60);
        Stream st = new Stream(s, src, start);
        Stream old = current;
        current = st;
        if (old != null) old.close();
        String hdr = "HTTP/1.1 200 OK\r\nContent-Type: application/octet-stream\r\nCache-Control: no-store\r\n"
            + "X-KL-Raw: " + (src == raw ? 1 : 0) + "\r\nX-KL-Rate: " + rate + "\r\nX-KL-From: " + start + "\r\nX-KL-Session: " + session + "\r\n"
            + "X-KL-Name: " + URLEncoder.encode(host.name(), "UTF-8") + "\r\nConnection: close\r\n\r\n";
        OutputStream out = s.getOutputStream();
        out.write(hdr.getBytes(StandardCharsets.US_ASCII));
        out.flush();
        peerName = who;
        peerAddr = s.getInetAddress().getHostAddress();
        peerSince = System.currentTimeMillis();
        host.onStatus();
        try {
            st.pump(out);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        } catch (IOException e) {
            // laptop went away
        } finally {
            st.close();
            if (current == st) { current = null; host.onStatus(); }
        }
    }

    private final class Stream {
        final Socket sock;
        final Ring src;
        final long start;
        volatile boolean closed;
        volatile long lastWrite = System.currentTimeMillis();

        Stream(Socket sock, Ring src, long start) { this.sock = sock; this.src = src; this.start = start; }

        void pump(OutputStream out) throws IOException, InterruptedException {
            short[] tmp = new short[Math.max(160, rate / 25)];     // 40 ms per write
            byte[] bytes = new byte[tmp.length * 2];
            long pos = start;
            while (running && !closed) {
                int n = src.read(pos, tmp, 1000);
                if (n < 0) { pos = src.oldest(); continue; }
                if (n == 0) continue;
                for (int i = 0; i < n; i++) { short v = tmp[i]; bytes[2 * i] = (byte) v; bytes[2 * i + 1] = (byte) (v >> 8); }
                out.write(bytes, 0, n * 2);
                pos += n;
                lastWrite = System.currentTimeMillis();
                bytesSent += 2L * n;
            }
        }

        void close() { closed = true; closeQuietly(sock); }
    }

    // ---------------------------------------------------------------- helpers

    private static String readHead(InputStream in) throws IOException {
        ByteArrayOutputStream b = new ByteArrayOutputStream();
        int state = 0;
        while (b.size() < 8192) {
            int c = in.read();
            if (c < 0) return null;
            b.write(c);
            if ((state == 0 || state == 2) && c == '\r') state++;
            else if ((state == 1 || state == 3) && c == '\n') state++;
            else state = c == '\r' ? 1 : 0;
            if (state == 4) return new String(b.toByteArray(), 0, b.size() - 4, StandardCharsets.ISO_8859_1);
        }
        return null;
    }

    private static void parseQuery(String qs, Map<String, String> out) {
        for (String part : qs.split("&")) {
            if (part.isEmpty()) continue;
            int e = part.indexOf('=');
            try {
                String k = URLDecoder.decode(e < 0 ? part : part.substring(0, e), "UTF-8");
                String v = e < 0 ? "" : URLDecoder.decode(part.substring(e + 1), "UTF-8");
                out.put(k, v);
            } catch (Exception ignore) { /* skip malformed */ }
        }
    }

    private static void respond(Socket s, int code, String json) throws IOException {
        String reason = code == 200 ? "OK" : code == 403 ? "Forbidden" : code == 404 ? "Not Found" : code == 429 ? "Too Many Requests" : "Error";
        byte[] body = json.getBytes(StandardCharsets.UTF_8);
        String h = "HTTP/1.1 " + code + " " + reason + "\r\nContent-Type: application/json; charset=utf-8\r\nContent-Length: " + body.length
            + "\r\nCache-Control: no-store\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n";
        OutputStream out = s.getOutputStream();
        out.write(h.getBytes(StandardCharsets.US_ASCII));
        out.write(body);
        out.flush();
        s.close();
    }

    static String q(String s) {
        if (s == null) return "null";
        StringBuilder b = new StringBuilder("\"");
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if (c == '"' || c == '\\') b.append('\\').append(c);
            else if (c < 0x20) b.append(String.format(Locale.US, "\\u%04x", (int) c));
            else b.append(c);
        }
        return b.append('"').toString();
    }

    private static boolean constantTimeEquals(String a, String b) {
        if (a.length() != b.length()) return false;
        int r = 0;
        for (int i = 0; i < a.length(); i++) r |= a.charAt(i) ^ b.charAt(i);
        return r == 0;
    }

    static void closeQuietly(java.io.Closeable c) { try { if (c != null) c.close(); } catch (IOException ignore) { /* already closed */ } }

    static void closeQuietly(Socket s) { try { if (s != null) s.close(); } catch (IOException ignore) { /* already closed */ } }

    private static void sleep(long ms) { try { Thread.sleep(ms); } catch (InterruptedException e) { Thread.currentThread().interrupt(); } }

    private static void thread(String name, Runnable r) {
        Thread t = new Thread(r, name);
        t.setDaemon(true);
        t.start();
    }
}
