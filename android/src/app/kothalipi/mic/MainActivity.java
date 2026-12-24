// SPDX-FileCopyrightText: 2026 Md Ismay Azam Badhon
// SPDX-License-Identifier: GPL-3.0-or-later
package app.kothalipi.mic;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.DialogInterface;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.os.SystemClock;
import android.provider.Settings;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.CompoundButton;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.RadioButton;
import android.widget.RadioGroup;
import android.widget.ScrollView;
import android.widget.Switch;
import android.widget.TextView;

import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.NetworkInterface;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Locale;

/** The one screen of "Kalorob Mic": what the phone is doing, the connection code and one big button.
 *  Everything else is folded away. Made by Md Ismay Azam Badhon with Claude. */
public class MainActivity extends Activity {
    private static final int REQ_MIC = 1;
    private static final int INK = 0xFF1C2340, SLATE = 0xFF646B88, HAIR = 0xFFE1E5F1, NEEL = 0xFF2B3A9E, WASH = 0xFFEAEDFA,
            ALTA = 0xFFD81E3F, ALTA_DARK = 0xFFB01431;

    private SharedPreferences prefs;
    private final Handler ui = new Handler(Looper.getMainLooper());
    private Typeface regular = Typeface.DEFAULT, bold = Typeface.DEFAULT_BOLD;
    private Headline headline;
    private TextView statusSmall, timeText, codeText, addrText, backupText, badText;
    private LinearLayout codeBox;
    private Button mainBtn, batteryBtn;
    private long lastTouch = SystemClock.elapsedRealtime(), lastAddr;
    private boolean dimmed, screenFlag;

    private final Runnable tick = new Runnable() {
        public void run() { refresh(); ui.postDelayed(this, 150); }
    };

    @Override protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        prefs = MicService.prefs(this);
        try {
            regular = Typeface.createFromAsset(getAssets(), "anek400.ttf");
            bold = Typeface.createFromAsset(getAssets(), "anek600.ttf");
        } catch (Exception e) { /* the phone's own Bangla font will do */ }
        getWindow().setStatusBarColor(Color.WHITE);
        getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR);
        setContentView(build());
    }

    @Override protected void onResume() { super.onResume(); lastAddr = 0; ui.post(tick); }

    @Override protected void onPause() { super.onPause(); ui.removeCallbacks(tick); headline.setLevel(0, false); }

    private boolean eatGesture;

    @Override public boolean dispatchTouchEvent(MotionEvent ev) {
        lastTouch = SystemClock.elapsedRealtime();
        int a = ev.getActionMasked();
        if (a == MotionEvent.ACTION_DOWN && dimmed) { setBright(false); eatGesture = true; }   // first touch only wakes the screen
        if (eatGesture) { if (a == MotionEvent.ACTION_UP || a == MotionEvent.ACTION_CANCEL) eatGesture = false; return true; }
        return super.dispatchTouchEvent(ev);
    }

    // ---------------------------------------------------------------- layout

    private View build() {
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(Color.WHITE);
        ScrollView sv = new ScrollView(this);
        sv.setFillViewport(true);
        root.addView(sv, new LinearLayout.LayoutParams(-1, 0, 1));
        LinearLayout col = new LinearLayout(this);
        col.setOrientation(LinearLayout.VERTICAL);
        col.setPadding(0, dp(18), 0, dp(20));
        sv.addView(col, new ScrollView.LayoutParams(-1, -2));

        LinearLayout head = new LinearLayout(this);
        head.setGravity(Gravity.CENTER_VERTICAL);
        ImageView logo = new ImageView(this);
        logo.setImageResource(R.mipmap.ic_launcher);
        head.addView(logo, new LinearLayout.LayoutParams(dp(34), dp(34)));
        TextView brand = text("কলরব মাইক", 20, INK, true);
        brand.setPadding(dp(11), 0, 0, 0);
        head.addView(brand);
        col.addView(head, side(0));

        headline = new Headline(this, bold, TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_SP, 46, getResources().getDisplayMetrics()),
                dp(24), getResources().getDisplayMetrics().density, INK);
        LinearLayout.LayoutParams hp = new LinearLayout.LayoutParams(-1, -2);
        hp.setMargins(0, dp(34), 0, 0);
        col.addView(headline, hp);
        statusSmall = text("", 17, SLATE, false);
        col.addView(statusSmall, side(dp(4)));
        timeText = text("", 15, SLATE, false);
        col.addView(timeText, side(dp(10)));

        codeBox = new LinearLayout(this);
        codeBox.setOrientation(LinearLayout.VERTICAL);
        codeBox.addView(text("ল্যাপটপে এই কোডটি লিখুন", 15, SLATE, false));
        codeText = text("", 46, NEEL, true);
        codeText.setLetterSpacing(0.16f);
        codeText.setIncludeFontPadding(false);
        codeBox.addView(codeText);
        col.addView(codeBox, side(dp(18)));
        badText = text("", 15, ALTA_DARK, false);
        badText.setVisibility(View.GONE);
        col.addView(badText, side(dp(6)));

        LinearLayout set = fold(col, "সেটিংস");
        set.addView(text("মাইকের ধরন", 16, INK, true));
        final RadioGroup rg = new RadioGroup(this);
        String[] names = {"পরিষ্কার কণ্ঠ (এটিই রাখুন)", "ফোনের সাধারণ মাইক", "ভিডিওর মাইক, কিছু ফোনে দূরের কথা ভালো ধরে"};
        for (int i = 0; i < names.length; i++) {
            RadioButton rb = new RadioButton(this);
            rb.setId(100 + i);
            rb.setText(names[i]);
            style(rb);
            rg.addView(rb);
        }
        rg.check(100 + prefs.getInt("src", 0));
        rg.setOnCheckedChangeListener(new RadioGroup.OnCheckedChangeListener() {
            public void onCheckedChanged(RadioGroup g, int id) {
                int i = id - 100;
                prefs.edit().putInt("src", i).apply();
                MicService s = MicService.instance;
                if (s != null) s.changeSource(i);
            }
        });
        set.addView(rg);
        set.addView(toggleRow("ফোনেও অডিওর কপি রাখো", "backup"));
        backupText = text("", 14, SLATE, false);
        set.addView(backupText);
        set.addView(toggleRow("চালু থাকলে স্ক্রিন অল্প আলোয় জ্বালিয়ে রাখো", "screen"));
        batteryBtn = smallButton("স্ক্রিন বন্ধ থাকলেও চলতে দিন");
        batteryBtn.setOnClickListener(new View.OnClickListener() { public void onClick(View v) { askBattery(); } });
        set.addView(batteryBtn, top(dp(8)));
        Button newCode = smallButton("নতুন কোড বানান");
        newCode.setOnClickListener(new View.OnClickListener() { public void onClick(View v) { askNewCode(); } });
        set.addView(newCode, top(dp(8)));
        addrText = text("", 14, SLATE, false);
        set.addView(addrText, top(dp(12)));

        LinearLayout tips = fold(col, "ভালো শোনার উপায়");
        for (String t : new String[] {
                "ফোনটি টেবিলের মাঝখানে শুইয়ে রাখুন, নিচের দিকের মাইক যেন বক্তাদের দিকে থাকে।",
                "ফোন চার্জারে লাগিয়ে রাখুন, আর “বিরক্ত করবেন না” (Do Not Disturb) চালু করুন, যেন কল না আসে।",
                "ফোন ও ল্যাপটপ একই Wi-Fi-তে রাখুন। Wi-Fi না থাকলে ফোনের হটস্পট চালু করে ল্যাপটপকে তাতে যুক্ত করুন।",
                "অডিও শুধু আপনার ল্যাপটপে যায়, একই নেটওয়ার্কের ভেতরে।"})
            tips.addView(text(t, 15.5f, INK, false), top(dp(6)));

        col.addView(text("Made by Md Ismay Azam Badhon with Claude", 14, SLATE, false), side(dp(22)));

        mainBtn = new Button(this);
        mainBtn.setAllCaps(false);
        mainBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 20);
        mainBtn.setTypeface(bold);
        mainBtn.setStateListAnimator(null);
        mainBtn.setOnClickListener(new View.OnClickListener() { public void onClick(View v) { toggle(); } });
        LinearLayout.LayoutParams bp = new LinearLayout.LayoutParams(-1, dp(64));
        bp.setMargins(dp(24), dp(10), dp(24), dp(20));
        root.addView(mainBtn, bp);
        return root;
    }

    /** A heading that opens and closes the lines under it. */
    private LinearLayout fold(LinearLayout parent, final String title) {
        View hair = new View(this);
        hair.setBackgroundColor(HAIR);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(-1, Math.max(1, dp(1)));
        lp.setMargins(dp(24), dp(parent.getChildCount() > 7 ? 6 : 26), dp(24), 0);
        parent.addView(hair, lp);
        final TextView h = text(title + "  +", 17, NEEL, true);
        h.setPadding(dp(24), dp(12), dp(24), dp(12));
        final LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setPadding(dp(24), 0, dp(24), dp(14));
        box.setVisibility(View.GONE);
        h.setOnClickListener(new View.OnClickListener() {
            public void onClick(View v) {
                boolean open = box.getVisibility() != View.VISIBLE;
                box.setVisibility(open ? View.VISIBLE : View.GONE);
                h.setText(title + (open ? "  −" : "  +"));
            }
        });
        parent.addView(h);
        parent.addView(box);
        return box;
    }

    private View toggleRow(String label, final String key) {
        Switch sw = new Switch(this);
        sw.setText(label);
        style(sw);
        sw.setChecked(prefs.getBoolean(key, true));
        sw.setOnCheckedChangeListener(new CompoundButton.OnCheckedChangeListener() {
            public void onCheckedChanged(CompoundButton b, boolean on) {
                prefs.edit().putBoolean(key, on).apply();
                if ("backup".equals(key) && MicService.instance != null) toastLine("পরের বার মাইক চালু করলে কাজ করবে");
            }
        });
        return sw;
    }

    private void style(TextView t) {
        t.setTypeface(regular);
        t.setTextSize(TypedValue.COMPLEX_UNIT_SP, 16);
        t.setTextColor(INK);
        t.setPadding(t.getPaddingLeft(), dp(7), 0, dp(7));
        t.setLineSpacing(0, 0.9f);
    }

    private TextView text(String s, float sp, int color, boolean strong) {
        TextView t = new TextView(this);
        t.setText(s);
        t.setTextSize(TypedValue.COMPLEX_UNIT_SP, sp);
        t.setTextColor(color);
        t.setTypeface(strong ? bold : regular);
        t.setLineSpacing(0, 0.9f);
        return t;
    }

    private Button smallButton(String s) {
        Button b = new Button(this);
        b.setAllCaps(false);
        b.setText(s);
        b.setTextSize(TypedValue.COMPLEX_UNIT_SP, 16);
        b.setTextColor(INK);
        b.setTypeface(regular);
        b.setStateListAnimator(null);
        b.setBackground(round(WASH, 12));
        b.setPadding(dp(16), dp(6), dp(16), dp(6));
        return b;
    }

    private GradientDrawable round(int color, float radius) {
        GradientDrawable g = new GradientDrawable();
        g.setColor(color);
        g.setCornerRadius(dp(radius));
        return g;
    }

    private LinearLayout.LayoutParams side(int t) {
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(-1, -2);
        lp.setMargins(dp(24), t, dp(24), 0);
        return lp;
    }

    private LinearLayout.LayoutParams top(int t) {
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(-1, -2);
        lp.setMargins(0, t, 0, 0);
        return lp;
    }

    private int dp(float v) { return Math.round(TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v, getResources().getDisplayMetrics())); }

    // ---------------------------------------------------------------- actions

    private boolean running() { MicService s = MicService.instance; return s != null && s.running(); }

    private void toggle() {
        if (running()) {
            stopService(new Intent(this, MicService.class));
            return;
        }
        List<String> need = new ArrayList<String>();
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) need.add(Manifest.permission.RECORD_AUDIO);
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission("android.permission.POST_NOTIFICATIONS") != PackageManager.PERMISSION_GRANTED) need.add("android.permission.POST_NOTIFICATIONS");
        if (!need.isEmpty()) requestPermissions(need.toArray(new String[0]), REQ_MIC);
        else startMic();
    }

    @Override public void onRequestPermissionsResult(int req, String[] perms, int[] res) {
        if (req != REQ_MIC) return;
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) { startMic(); return; }
        new AlertDialog.Builder(this)
            .setTitle("মাইকের অনুমতি লাগবে")
            .setMessage("অনুমতি ছাড়া ফোনটি শুনতে পারবে না। সেটিংসে গিয়ে “Microphone” অনুমতি চালু করুন।")
            .setPositiveButton("সেটিংস খুলুন", new DialogInterface.OnClickListener() {
                public void onClick(DialogInterface d, int w) {
                    startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + getPackageName())));
                }
            })
            .setNegativeButton("বাতিল", null)
            .show();
    }

    private void startMic() {
        MicService.lastError = "";
        Intent i = new Intent(this, MicService.class);
        try {
            if (Build.VERSION.SDK_INT >= 26) startForegroundService(i); else startService(i);
        } catch (Exception e) {
            MicService.lastError = "মাইক চালু করা যায়নি: " + e.getMessage();
        }
    }

    private void askNewCode() {
        new AlertDialog.Builder(this)
            .setTitle("নতুন কোড বানাবেন?")
            .setMessage("আগে যুক্ত হওয়া ল্যাপটপে নতুন কোডটি আবার লিখতে হবে। অচেনা কেউ কোড জেনে গেলে এটি করুন।")
            .setPositiveButton("নতুন কোড", new DialogInterface.OnClickListener() {
                public void onClick(DialogInterface d, int w) { MicService.newCode(MainActivity.this); refresh(); }
            })
            .setNegativeButton("বাতিল", null)
            .show();
    }

    private void askBattery() {
        try {
            startActivity(new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:" + getPackageName())));
        } catch (Exception e) {
            try { startActivity(new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)); } catch (Exception ignore) { /* not on this phone */ }
        }
    }

    private void toastLine(String s) { android.widget.Toast.makeText(this, s, android.widget.Toast.LENGTH_SHORT).show(); }

    // ---------------------------------------------------------------- screen refresh

    private void refresh() {
        MicService s = MicService.instance;
        boolean on = s != null && s.running();
        MicServer srv = on ? s.server : null;
        boolean live = srv != null && srv.streaming();
        codeText.setText(prefs.getString("code", "0000"));
        codeBox.setVisibility(on && !live ? View.VISIBLE : View.GONE);

        mainBtn.setBackground(round(on ? WASH : ALTA, 32));
        mainBtn.setTextColor(on ? INK : Color.WHITE);
        mainBtn.setText(on ? "মাইক বন্ধ করুন" : "মাইক চালু করুন");

        if (!on) {
            headline.setText("মাইক বন্ধ");
            headline.setLevel(0, false);
            String err = MicService.lastError;
            boolean bad = err != null && !err.isEmpty();
            statusSmall.setText(bad ? err : "চালু করলে ল্যাপটপের কলরব এই ফোনটি খুঁজে পাবে।");
            statusSmall.setTextColor(bad ? ALTA_DARK : SLATE);
            timeText.setText("");
        } else {
            headline.setText(live ? "শুনছে" : "অপেক্ষায় আছে");
            double db = 20 * Math.log10(Math.max(s.agc.level, 1e-6));
            headline.setLevel((float) Math.max(0, Math.min(1, (db + 52) / 40)), !dimmed);
            statusSmall.setTextColor(SLATE);
            statusSmall.setText(live ? srv.peerName + " ল্যাপটপে অডিও যাচ্ছে। ফোনটি রেখে দিন, স্ক্রিন বন্ধ হলেও চলবে।"
                : "ল্যাপটপে কলরব খুলে নিচের বাঁ দিকে মাইকের বোতাম চাপুন, “ফোনের মাইক” বেছে এই ফোনটি যুক্ত করুন।");
            timeText.setText(duration((SystemClock.elapsedRealtime() - s.startedAt) / 1000) + " ধরে চালু");
        }

        int bad = srv != null ? srv.badCodes : 0;
        badText.setVisibility(bad > 0 ? View.VISIBLE : View.GONE);
        if (bad > 0) badText.setText("কেউ ভুল কোড দিয়ে " + bn(bad) + " বার যুক্ত হতে চেয়েছে।");

        if (on && s.backupFailed) backupText.setText("ফোনে কপি রাখা যাচ্ছে না, জায়গা আছে কিনা দেখুন।");
        else if (on && !s.backupName.isEmpty()) backupText.setText(s.backupName + ", " + String.format(Locale.US, "%.1f MB", s.backupBytes / 1048576.0));
        else backupText.setText("ফোনের Recordings/Kalorob ফোল্ডারে থাকবে, Wi-Fi কেটে গেলেও।");

        long now = SystemClock.elapsedRealtime();
        if (now - lastAddr > 3000) {
            lastAddr = now;
            List<String> ips = addresses();
            String a = ips.isEmpty() ? "ফোন কোনো Wi-Fi বা হটস্পটে যুক্ত নেই।" : "এই ফোনের ঠিকানা: " + join(ips);
            if (on && srv != null && !srv.discoveryOk) a += "\nল্যাপটপ নিজে থেকে খুঁজে পাবে না, সেখানে এই ঠিকানাটি লিখুন।";
            addrText.setText(a);
            boolean ignoring = true;
            try { ignoring = ((PowerManager) getSystemService(POWER_SERVICE)).isIgnoringBatteryOptimizations(getPackageName()); } catch (Exception ignore) { /* unknown */ }
            batteryBtn.setVisibility(ignoring ? View.GONE : View.VISIBLE);
        }

        boolean keep = on && prefs.getBoolean("screen", true);
        if (keep != screenFlag) {
            screenFlag = keep;
            if (keep) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        }
        if (keep && !dimmed && now - lastTouch > 25000) setBright(true);
        if (!keep && dimmed) setBright(false);
    }

    private void setBright(boolean dim) {
        dimmed = dim;
        WindowManager.LayoutParams lp = getWindow().getAttributes();
        lp.screenBrightness = dim ? 0.03f : WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE;
        getWindow().setAttributes(lp);
    }

    static String bn(long n) {
        StringBuilder b = new StringBuilder();
        for (char c : Long.toString(n).toCharArray()) b.append(c >= '0' && c <= '9' ? (char) ('\u09E6' + (c - '0')) : c);
        return b.toString();
    }

    private static String duration(long sec) {
        long h = sec / 3600, m = sec / 60 % 60;
        if (h > 0) return bn(h) + " ঘণ্টা" + (m > 0 ? " " + bn(m) + " মিনিট" : "");
        return m > 0 ? bn(m) + " মিনিট" : bn(sec) + " সেকেন্ড";
    }

    private static String join(List<String> l) {
        StringBuilder b = new StringBuilder();
        for (String s : l) { if (b.length() > 0) b.append("\n"); b.append(s); }
        return l.size() > 1 ? "\n" + b : b.toString();
    }

    static List<String> addresses() {
        List<String> out = new ArrayList<String>();
        try {
            for (NetworkInterface ni : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                if (!ni.isUp() || ni.isLoopback()) continue;
                String n = ni.getName().toLowerCase(Locale.US);
                String label;
                if (n.startsWith("rmnet") || n.startsWith("ccmni") || n.startsWith("v4-") || n.startsWith("pdp") || n.startsWith("tun") || n.startsWith("ppp") || n.startsWith("dummy")) continue;
                else if (n.startsWith("ap") || n.startsWith("swlan") || n.startsWith("softap") || n.equals("wlan1") || n.equals("wlan2")) label = "হটস্পট";
                else if (n.startsWith("wlan")) label = "Wi-Fi";
                else if (n.startsWith("rndis") || n.startsWith("usb") || n.startsWith("ncm")) label = "USB";
                else if (n.startsWith("eth")) label = "LAN";
                else label = n;
                for (InetAddress a : Collections.list(ni.getInetAddresses())) {
                    if (a instanceof Inet4Address && !a.isLoopbackAddress()) out.add(a.getHostAddress() + "  (" + label + ")");
                }
            }
        } catch (Exception ignore) { /* no network */ }
        return out;
    }
}
