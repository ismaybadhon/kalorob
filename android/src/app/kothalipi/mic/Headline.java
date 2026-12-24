// SPDX-FileCopyrightText: 2026 Md Ismay Azam Badhon
// SPDX-License-Identifier: GPL-3.0-or-later
package app.kothalipi.mic;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.Typeface;
import android.os.SystemClock;
import android.view.View;

/** The state of the phone in one or two big words, hanging from a line, as Bangla letters do.
 *  While the microphone is on, the voice runs along the line from the right. */
final class Headline extends View {
    /** Place and thickness of the headline (matra) in Anek Bangla SemiBold, in em. */
    private static final float TOP = 1271 / 2000f, THICK = 193 / 2000f;

    private final Paint tx = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.SUBPIXEL_TEXT_FLAG), ln = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Path path = new Path();
    private final float size, left, density;
    private final float[] hist = new float[800];   // loudness, 100 steps per second
    private int at;
    private float target, level, phase;
    private long last;
    private String text = "";
    private boolean moving;

    Headline(Context c, Typeface tf, float sizePx, float leftPx, float density, int color) {
        super(c);
        size = sizePx;
        left = leftPx;
        this.density = density;
        tx.setTypeface(tf);
        tx.setColor(color);
        ln.setColor(color);
        ln.setStyle(Paint.Style.STROKE);
        ln.setStrokeJoin(Paint.Join.ROUND);
    }

    void setText(String s) {
        if (s.equals(text)) return;
        text = s;
        setContentDescription(s);
        invalidate();
    }

    /** loudness 0…1; smooth = redraw with every screen refresh (only while someone is looking). */
    void setLevel(float v, boolean smooth) {
        target = v;
        moving = smooth;
        invalidate();
    }

    @Override protected void onMeasure(int w, int h) { setMeasuredDimension(MeasureSpec.getSize(w), Math.round(size * 1.72f)); }

    @Override protected void onDraw(Canvas c) {
        long now = SystemClock.elapsedRealtime();
        float dt = last == 0 ? 0 : Math.min(0.3f, (now - last) / 1000f);
        last = now;
        int steps = Math.round(dt * 100);
        for (int i = 0; i < steps; i++) {
            level += (target - level) * (target > level ? 0.4f : 0.1f);
            at = (at + 1) % hist.length;
            hist[at] = level;
        }
        phase += steps / 100f;

        float w = getWidth(), s = size;
        tx.setTextSize(s);
        float tw = tx.measureText(text), room = w - left - 24 * density;
        if (tw > room && tw > 0) { s = size * room / tw; tx.setTextSize(s); tw = tx.measureText(text); }
        float base = size * 1.1f, y = base - s * (TOP - THICK / 2), x0 = left + tw;
        c.drawText(text, left, base, tx);

        ln.setStrokeWidth(s * THICK);
        path.reset();
        path.moveTo(0, y);
        path.lineTo(x0, y);
        float speed = 120 * density, k1 = 6.2832f / (s * 1.0f), k2 = 6.2832f / (s * 0.58f), amp = s * 0.24f, step = Math.max(2f, density);
        for (float x = x0; x <= w + step; x += step) {
            int back = Math.round(Math.max(0, w - x) / speed * 100);
            float a = back >= hist.length ? 0 : hist[(at - back + hist.length) % hist.length] * amp * Math.min(1f, (x - x0) / (s * 0.8f));
            double p = x + phase * speed;
            path.lineTo(x, y + (float) (a * (0.66 * Math.sin(p * k1) + 0.34 * Math.sin(p * k2 + 1.1))));
        }
        c.drawPath(path, ln);
        if (moving) postInvalidateOnAnimation();
    }
}
