// SPDX-FileCopyrightText: 2026 Md Ismay Azam Badhon
// SPDX-License-Identifier: GPL-3.0-or-later
/* =====================================================================
   The line. Bangla letters hang from a headline (মাত্রা). While someone talks, their voice
   runs along that line from the right, and the words that are ready hang from its left end.
   The first screen uses the same line under its headline.
   ===================================================================== */
// Headline position in Anek Bangla, in em, from the font file (2000 units per em).
const matraTop = (w) => (1252 + Math.max(0, w - 400) / 300 * 28) / 2000;
const matraThick = (w) => (128 + Math.max(0, w - 400) / 300 * 96) / 2000;
const FONT_ASC = 1.25;
const CALM = window.matchMedia ? matchMedia('(prefers-reduced-motion: reduce)') : { matches: false };

class VoiceLine {
  constructor(canvas, o) {
    Object.assign(this, { cv: canvas, color: '#2b3a9e', amp: 9, v: 210, l1: 47, l2: 27, fade: 70 }, o);
    this.hist = new Float32Array(600); this.hi = 0; this.last = 0; this.raf = 0; this.phase = 0; this.lv = 0;
  }
  // level 0…1 at 100 steps per second; the newest is at the right end of the line
  push(level, dt) {
    this.lv += (level - this.lv) * (level > this.lv ? 0.5 : 0.12);
    const n = Math.max(1, Math.round(dt * 100));
    for (let i = 0; i < n; i++) { this.hi = (this.hi + 1) % this.hist.length; this.hist[this.hi] = this.lv; }
    this.phase += dt;
  }
  at(sec) { const k = Math.round(sec * 100); return k >= this.hist.length ? 0 : this.hist[(this.hi - k + this.hist.length * 2) % this.hist.length]; }
  draw(g) { // g: { w, h, y, th, x0, xr } in CSS pixels; the line is still from 0 to x0
    const cv = this.cv, dpr = window.devicePixelRatio || 1;
    const W = Math.round(g.w * dpr), H = Math.round(g.h * dpr);
    if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; cv.style.width = g.w + 'px'; cv.style.height = g.h + 'px'; }
    const c = cv.getContext('2d');
    c.setTransform(dpr, 0, 0, dpr, 0, 0); c.clearRect(0, 0, g.w, g.h);
    const col = g.color || this.color;
    let st = col;
    if (this.fade) { st = c.createLinearGradient(g.w - this.fade, 0, g.w, 0); st.addColorStop(0, col); st.addColorStop(1, col + '00'); }
    c.strokeStyle = st; c.lineWidth = g.th; c.lineJoin = 'round'; c.lineCap = 'butt';
    c.beginPath(); c.moveTo(0, g.y); c.lineTo(g.x0, g.y);
    const k1 = 6.2832 / this.l1, k2 = 6.2832 / this.l2, s = this.phase * this.v;
    for (let x = g.x0; x <= g.w; x += 2) {
      const a = CALM.matches && !g.still ? 0 : this.at((g.w - x) / this.v) * this.amp * Math.min(1, (x - g.x0) / 60);
      c.lineTo(x, g.y + (a > 0.05 ? a * (0.66 * Math.sin((x + s) * k1) + 0.34 * Math.sin((x + s) * k2 + 1.1)) : 0));
    }
    c.stroke();
    if (CALM.matches && !g.still && this.lv > 0.02) { c.fillStyle = col; c.beginPath(); c.arc(Math.min(g.w - 20, g.x0 + 24), g.y, g.th + this.lv * 6, 0, 7); c.fill(); }
  }
  loop(frame) { // frame(dt) returns the geometry, or null to stop
    this.stop(); this.last = performance.now();
    const step = (now) => {
      const dt = Math.min(0.1, (now - this.last) / 1000); this.last = now;
      const g = frame(dt);
      if (!g) { this.raf = 0; return; }
      this.draw(g);
      this.raf = requestAnimationFrame(step);
    };
    this.raf = requestAnimationFrame(step);
  }
  stop() { if (this.raf) cancelAnimationFrame(this.raf); this.raf = 0; }
}
const level01 = (rms) => Math.max(0, Math.min(1, (20 * Math.log10(Math.max(rms, 1e-6)) + 52) / 40));

/* ---------- the line in the transcript ---------- */
const LIVELINE = {
  vl: null, on: false,
  geom() {
    const body = $('#liveBody'), txt = $('#liveText'), paper = $('#transcript');
    if (!body.offsetParent) return null;
    const br = body.getBoundingClientRect(), pr = paper.getBoundingClientRect();
    const rg = document.createRange(); rg.selectNodeContents(txt);
    const rects = rg.getClientRects(), r = rects.length ? rects[rects.length - 1] : br;
    const fs = parseFloat(getComputedStyle(body).fontSize) || 19;
    const pad = 16, bn = isBnLang(S.lang);
    // Latin letters have no headline: there the line runs just under the words
    const yText = bn ? (FONT_ASC - matraTop(400) + matraThick(400) / 2) * fs : (FONT_ASC + 0.16) * fs;
    const w = Math.max(120, paper.clientWidth - (br.left - pr.left));
    const x0 = LIVE ? Math.min(w - 90, r.right - br.left) : 0;
    return { w, h: Math.max(br.height, fs * 1.7) + pad * 2, y: r.top - br.top + yText + pad, th: Math.max(1.25, matraThick(400) * fs), x0, pad };
  },
  start() {
    if (!this.vl) this.vl = new VoiceLine($('#liveLine'), { amp: 11 });
    if (this.on) return;
    this.on = true;
    this.vl.loop((dt) => {
      if (!this.on) return null;
      const live = REC.state === 'recording' || FILE.playing;
      this.vl.push(live ? level01(ANALYSIS.level) : 0, dt);
      const g = this.geom();
      if (!g) return { w: 10, h: 10, y: 5, th: 1, x0: 0 };
      this.vl.cv.style.top = -g.pad + 'px';
      if (!live) g.color = '#a9b1d6';
      return g;
    });
  },
  stop() { this.on = false; if (this.vl) this.vl.stop(); },
};

/* ---------- the headline of the first screen ---------- */
const HOMELINE = {
  vl: null, on: false, t: 0,
  geom() {
    const h1 = $('#hlText'), box = $('#hl'), stage = $('#transcript');
    const br = box.getBoundingClientRect(), sr = stage.getBoundingClientRect();
    const rg = document.createRange(); rg.selectNodeContents(h1);
    const r = rg.getBoundingClientRect(), cs = getComputedStyle(h1), fs = parseFloat(cs.fontSize), wt = +cs.fontWeight || 600;
    const left = br.left - sr.left, w = stage.clientWidth, pad = 26;
    return { w, h: br.height + pad * 2, y: r.top - br.top + (FONT_ASC - matraTop(wt) + matraThick(wt) / 2) * fs + pad, th: matraThick(wt) * fs, x0: left + (r.right - br.left), left, pad, fs };
  },
  // a voice enters from the right once, then the line rests with its print in it
  start() {
    if (!this.vl) {
      this.vl = new VoiceLine($('#hlLine'), { color: '#1c2340', amp: 17, v: 260, l1: 74, l2: 43, fade: 0 });
      $('#hlLine').addEventListener('pointerdown', () => this.sing());
      new ResizeObserver(() => { if (this.on && !this.vl.raf) this.rest(); }).observe($('#transcript'));
      if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { if (this.on && !this.vl.raf) this.rest(); });
    }
    if (this.on) return;
    this.on = true; this.sing();
  },
  shape(sec) { // loudness of a short spoken phrase
    const syl = [[0.05, 0.5], [0.24, 0.95], [0.45, 0.62], [0.72, 1], [0.92, 0.55], [1.12, 0.8], [1.34, 0.3]];
    let v = 0; for (const [c, a] of syl) v = Math.max(v, a * Math.exp(-(((sec - c) / 0.085) ** 2)));
    return v;
  },
  place(g) { const cv = this.vl.cv; cv.style.left = -g.left + 'px'; cv.style.top = -g.pad + 'px'; this.vl.amp = g.fs * 0.23; this.vl.l1 = g.fs; this.vl.l2 = g.fs * 0.58; },
  sing() {
    if (CALM.matches || document.hidden) { this.rest(); return; }
    this.t = 0;
    this.vl.loop((dt) => {
      if (!this.on || !$('#hl').offsetParent) return null;
      this.t += dt;
      const g = this.geom(); this.place(g);
      const span = (g.w - g.x0) / this.vl.v;
      if (this.t > 1.5 + Math.max(0, span - 1.5) * 0.5) return null;   // stop with the phrase resting in the free part of the line
      this.vl.push(this.shape(this.t), dt);
      return g;
    });
  },
  rest() { // the same picture without movement
    if (!$('#hl').offsetParent) return;
    const g = this.geom(); this.place(g);
    const vl = this.vl, span = (g.w - g.x0) / vl.v, end = 1.5 + Math.max(0, span - 1.5) * 0.5;
    vl.hist.fill(0); vl.lv = 0; vl.phase = 0;
    for (let t = 0; t < end; t += 0.01) vl.push(this.shape(t), 0.01);
    g.still = true;
    vl.draw(g);
  },
  stop() { this.on = false; if (this.vl) this.vl.stop(); },
};
