// SPDX-FileCopyrightText: 2026 Md Ismay Azam Badhon
// SPDX-License-Identifier: GPL-3.0-or-later
package app.kothalipi.mic;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.drawable.Icon;
import android.media.AudioFormat;
import android.media.AudioRecord;
import android.media.MediaRecorder;
import android.net.Uri;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.Environment;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.ParcelFileDescriptor;
import android.os.PowerManager;
import android.os.SystemClock;
import android.provider.MediaStore;
import android.provider.Settings;

import java.io.File;
import java.io.FileOutputStream;
import java.io.RandomAccessFile;
import java.security.SecureRandom;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;

/** Keeps the microphone open (also with the screen off), feeds the audio ring and runs the
 *  small network server the laptop connects to. Runs as a foreground service with a notification. */
public class MicService extends Service implements MicServer.Host {
    static final String ACTION_STOP = "app.kothalipi.mic.STOP";
    static final String CHANNEL = "mic";
    static final int NOTE_ID = 7;

    static volatile MicService instance;

    // state shown by the screen
    static volatile String lastError = "";
    volatile int rate;
    volatile long startedAt;
    volatile String backupName = "";
    volatile long backupBytes;
    volatile boolean backupFailed;

    final Agc agc = new Agc();
    Ring ring, raw;   // with automatic volume (older laptop versions), and as the microphone gives it
    MicServer server;

    private SharedPreferences prefs;
    private Handler main;
    private volatile boolean capturing;
    private Thread capThread;
    private volatile int wantSource = -1;
    private AudioRecord ar;
    private PowerManager.WakeLock wake;
    private WifiManager.WifiLock wifiLock;
    private WifiManager.MulticastLock mcast;
    private WavWriter backup;
    private Decimator dec;
    private Uri backupUri;
    private ParcelFileDescriptor backupPfd;
    private String lastNote = "";
    private long lastNoteAt;

    static SharedPreferences prefs(android.content.Context c) {
        SharedPreferences p = c.getSharedPreferences("kothalipi_mic", MODE_PRIVATE);
        if (!p.contains("id")) {
            SecureRandom r = new SecureRandom();
            p.edit().putString("id", String.format(Locale.US, "%08x", r.nextInt()))
                    .putString("code", String.format(Locale.US, "%04d", r.nextInt(10000))).apply();
        }
        return p;
    }

    static String newCode(android.content.Context c) {
        String code = String.format(Locale.US, "%04d", new SecureRandom().nextInt(10000));
        prefs(c).edit().putString("code", code).apply();
        return code;
    }

    static String deviceName(android.content.Context c) {
        String n = null;
        try { if (Build.VERSION.SDK_INT >= 25) n = Settings.Global.getString(c.getContentResolver(), "device_name"); } catch (Exception ignore) { /* not allowed */ }
        if (n == null || n.trim().isEmpty()) {
            String m = Build.MODEL == null ? "" : Build.MODEL, b = Build.MANUFACTURER == null ? "" : Build.MANUFACTURER;
            n = m.toLowerCase(Locale.US).startsWith(b.toLowerCase(Locale.US)) ? m : b + " " + m;
            if (!n.isEmpty()) n = n.substring(0, 1).toUpperCase(Locale.US) + n.substring(1);
        }
        return n.trim().isEmpty() ? "Android" : n.trim();
    }

    static int sourceOf(int choice) {
        switch (choice) {
            case 1: return MediaRecorder.AudioSource.MIC;
            case 2: return MediaRecorder.AudioSource.CAMCORDER;
            default: return MediaRecorder.AudioSource.VOICE_RECOGNITION;
        }
    }

    // ---------------------------------------------------------------- Host (for MicServer)

    @Override public String code() { return prefs.getString("code", "0000"); }
    @Override public String name() { return deviceName(this); }
    @Override public String id() { return prefs.getString("id", "00000000"); }
    @Override public void onStatus() { main.post(new Runnable() { public void run() { updateNote(false); } }); }

    // ---------------------------------------------------------------- lifecycle

    @Override public void onCreate() {
        super.onCreate();
        prefs = prefs(this);
        main = new Handler(Looper.getMainLooper());
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationChannel ch = new NotificationChannel(CHANNEL, "মাইক চালু আছে", NotificationManager.IMPORTANCE_LOW);
            ch.setShowBadge(false);
            ch.setDescription("কলরব মাইক চালু থাকলে এই নোটিফিকেশন দেখা যায়");
            ((NotificationManager) getSystemService(NOTIFICATION_SERVICE)).createNotificationChannel(ch);
        }
    }

    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && ACTION_STOP.equals(intent.getAction())) {
            stopSelf();
            return START_NOT_STICKY;
        }
        startForeground(NOTE_ID, buildNote("চালু হচ্ছে…"));
        if (instance != this || !capturing) {
            instance = this;
            begin();
        }
        return START_NOT_STICKY;
    }

    @Override public IBinder onBind(Intent intent) { return null; }

    private void begin() {
        lastError = "";
        if (!openRecorder(sourceOf(prefs.getInt("src", 0)), 0)) {
            lastError = "মাইক চালু করা যায়নি। অন্য কোনো অ্যাপ মাইক ব্যবহার করছে কি?";
            stopSelf();
            return;
        }
        ring = new Ring(rate * 30);
        raw = new Ring(rate * 120);
        server = new MicServer(ring, raw, rate, this);
        try {
            server.start();
        } catch (Exception e) {
            lastError = "নেটওয়ার্ক চালু করা যায়নি: " + e.getMessage();
            closeRecorder();
            stopSelf();
            return;
        }
        acquireLocks();
        if (prefs.getBoolean("backup", true)) openBackup();
        startedAt = SystemClock.elapsedRealtime();
        capturing = true;
        capThread = new Thread(new Runnable() { public void run() { captureLoop(); } }, "kl-mic");
        capThread.setPriority(Thread.MAX_PRIORITY);
        capThread.start();
        updateNote(true);
    }

    @Override public void onDestroy() {
        capturing = false;
        if (capThread != null) { try { capThread.join(1500); } catch (InterruptedException ignore) { /* closing */ } }
        closeRecorder();
        if (server != null) server.stop();
        closeBackup();
        releaseLocks();
        if (instance == this) instance = null;
        if (Build.VERSION.SDK_INT >= 24) stopForeground(STOP_FOREGROUND_REMOVE); else stopForeground(true);
        super.onDestroy();
    }

    /** Called by the screen when the microphone type changes. */
    void changeSource(int choice) { wantSource = sourceOf(choice); }

    boolean running() { return capturing; }

    // ---------------------------------------------------------------- microphone

    private boolean openRecorder(int source, int fixedRate) {
        int[] rates = fixedRate > 0 ? new int[] {fixedRate} : new int[] {48000, 44100, 16000};
        int[] sources = source == MediaRecorder.AudioSource.MIC ? new int[] {source} : new int[] {source, MediaRecorder.AudioSource.MIC};
        for (int src : sources) {
            for (int r : rates) {
                try {
                    int min = AudioRecord.getMinBufferSize(r, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT);
                    if (min <= 0) continue;
                    AudioRecord a = new AudioRecord(src, r, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, Math.max(min * 4, r));
                    if (a.getState() != AudioRecord.STATE_INITIALIZED) { a.release(); continue; }
                    a.startRecording();
                    if (a.getRecordingState() != AudioRecord.RECORDSTATE_RECORDING) { a.release(); continue; }
                    ar = a;
                    rate = r;
                    return true;
                } catch (Exception e) { /* try the next combination */ }
            }
        }
        return false;
    }

    private void closeRecorder() {
        AudioRecord a = ar;
        ar = null;
        if (a != null) { try { a.stop(); } catch (Exception ignore) { /* already stopped */ } a.release(); }
    }

    private void captureLoop() {
        short[] buf = new short[Math.max(320, rate / 50)];   // 20 ms
        short[] small = new short[buf.length];
        int errors = 0;
        while (capturing) {
            int ws = wantSource;
            if (ws >= 0) {
                wantSource = -1;
                closeRecorder();
                if (!openRecorder(ws, rate)) { lastError = "মাইক বদলানো গেল না"; openRecorder(MediaRecorder.AudioSource.MIC, rate); }
            }
            AudioRecord a = ar;
            if (a == null) { SystemClock.sleep(200); if (ar == null) openRecorder(MediaRecorder.AudioSource.MIC, rate); continue; }
            int n = a.read(buf, 0, buf.length);
            if (n <= 0) {
                if (++errors > 25) { errors = 0; closeRecorder(); openRecorder(sourceOf(prefs.getInt("src", 0)), rate); }
                SystemClock.sleep(20);
                continue;
            }
            errors = 0;
            raw.write(buf, n);
            agc.process(buf, n);
            ring.write(buf, n);
            WavWriter b = backup;
            if (b != null) {
                try {
                    int m = dec.process(buf, n, small);
                    b.write(small, m);
                    backupBytes = b.bytes();
                } catch (Exception e) {
                    backupFailed = true;
                    backup = null;
                }
            }
        }
    }

    // ---------------------------------------------------------------- backup copy on the phone

    private void openBackup() {
        try {
            int f = rate % 16000 == 0 ? rate / 16000 : rate % 14700 == 0 ? rate / 14700 : 1;
            dec = new Decimator(f);
            int outRate = rate / dec.factor();
            String name = "Kalorob " + new SimpleDateFormat("yyyy-MM-dd HH-mm", Locale.US).format(new Date()) + ".wav";
            if (Build.VERSION.SDK_INT >= 29) {
                String dir = Build.VERSION.SDK_INT >= 31 ? "Recordings/Kalorob" : "Music/Kalorob";
                ContentValues v = new ContentValues();
                v.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
                v.put(MediaStore.MediaColumns.MIME_TYPE, "audio/x-wav");
                v.put("relative_path", dir);
                v.put("is_pending", 1);
                ContentResolver cr = getContentResolver();
                backupUri = cr.insert(MediaStore.Audio.Media.EXTERNAL_CONTENT_URI, v);
                if (backupUri == null) throw new IllegalStateException("no uri");
                backupPfd = cr.openFileDescriptor(backupUri, "rw");
                backup = new WavWriter(new FileOutputStream(backupPfd.getFileDescriptor()).getChannel(), outRate);
                backupName = dir + "/" + name;
            } else {
                File dir = getExternalFilesDir(Environment.DIRECTORY_MUSIC);
                if (dir == null) dir = getFilesDir();
                if (!dir.exists()) dir.mkdirs();
                File file = new File(dir, name);
                backup = new WavWriter(new RandomAccessFile(file, "rw").getChannel(), outRate);
                backupName = file.getAbsolutePath();
            }
            backupFailed = false;
        } catch (Exception e) {
            backup = null;
            backupFailed = true;
        }
    }

    private void closeBackup() {
        WavWriter b = backup;
        backup = null;
        if (b != null) { try { b.close(); } catch (Exception ignore) { /* best effort */ } }
        if (backupPfd != null) { try { backupPfd.close(); } catch (Exception ignore) { /* best effort */ } backupPfd = null; }
        if (backupUri != null) {
            try {
                ContentValues v = new ContentValues();
                v.put("is_pending", 0);
                getContentResolver().update(backupUri, v, null, null);
            } catch (Exception ignore) { /* best effort */ }
            backupUri = null;
        }
    }

    // ---------------------------------------------------------------- keep Wi-Fi and CPU awake

    private void acquireLocks() {
        try {
            PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
            wake = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "kothalipi:mic");
            wake.setReferenceCounted(false);
            wake.acquire();
        } catch (Exception ignore) { /* optional */ }
        try {
            WifiManager wm = (WifiManager) getApplicationContext().getSystemService(WIFI_SERVICE);
            int mode = Build.VERSION.SDK_INT >= 29 ? 4 /* FULL_LOW_LATENCY */ : 3 /* FULL_HIGH_PERF */;
            wifiLock = wm.createWifiLock(mode, "kothalipi:wifi");
            wifiLock.setReferenceCounted(false);
            wifiLock.acquire();
            mcast = wm.createMulticastLock("kothalipi:find");
            mcast.setReferenceCounted(false);
            mcast.acquire();
        } catch (Exception ignore) { /* optional */ }
    }

    private void releaseLocks() {
        try { if (wake != null && wake.isHeld()) wake.release(); } catch (Exception ignore) { /* gone */ }
        try { if (wifiLock != null && wifiLock.isHeld()) wifiLock.release(); } catch (Exception ignore) { /* gone */ }
        try { if (mcast != null && mcast.isHeld()) mcast.release(); } catch (Exception ignore) { /* gone */ }
    }

    // ---------------------------------------------------------------- notification

    String statusLine() {
        MicServer s = server;
        if (s == null) return "চালু হচ্ছে…";
        if (s.streaming()) return s.peerName + "-এ অডিও যাচ্ছে";
        return "ল্যাপটপের অপেক্ষায়, কোড " + code();
    }

    private void updateNote(boolean force) {
        String text = statusLine();
        long now = SystemClock.elapsedRealtime();
        if (!force && text.equals(lastNote) && now - lastNoteAt < 60000) return;
        lastNote = text;
        lastNoteAt = now;
        try { ((NotificationManager) getSystemService(NOTIFICATION_SERVICE)).notify(NOTE_ID, buildNote(text)); } catch (Exception ignore) { /* not allowed */ }
    }

    @SuppressWarnings("deprecation")
    private Notification buildNote(String text) {
        Notification.Builder b = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(this, CHANNEL) : new Notification.Builder(this);
        Intent open = new Intent(this, MainActivity.class).setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent pi = PendingIntent.getActivity(this, 0, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        Intent stop = new Intent(this, MicService.class).setAction(ACTION_STOP);
        PendingIntent ps = PendingIntent.getService(this, 1, stop, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        b.setSmallIcon(R.drawable.ic_stat_mic)
         .setContentTitle("কলরব মাইক চালু")
         .setContentText(text)
         .setOngoing(true)
         .setShowWhen(false)
         .setContentIntent(pi)
         .addAction(new Notification.Action.Builder(Icon.createWithResource(this, R.drawable.ic_stat_mic), "বন্ধ করুন", ps).build());
        if (Build.VERSION.SDK_INT >= 31) b.setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE);
        if (Build.VERSION.SDK_INT < 26) b.setPriority(Notification.PRIORITY_LOW);
        return b.build();
    }
}
