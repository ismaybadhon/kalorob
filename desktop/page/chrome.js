// SPDX-FileCopyrightText: 2026 Md Ismay Azam Badhon
// SPDX-License-Identifier: GPL-3.0-or-later
/* =====================================================================
   1) Chrome's built-in speech service (free, no key)
   One session with it understands about 33 seconds of sound (1 MB) and then goes quiet: no error, no end.
   So the sound is handed over in pieces. Every piece is a session of its own, at most 29 seconds long and cut in a
   pause; the next one starts exactly there, while the last words of the previous one are still on their way.
   Now and then Chrome also forgets a sentence: words that were already shown vanish, or nothing comes although
   somebody talks. Such a stretch is sent again on its own, next to what goes on ("mend"). Sound that had to wait
   (after a short loss of the internet, or to be mended) is sent faster than it was spoken.
   ===================================================================== */
const chromeMajor = () => { const m = navigator.userAgent.match(/Chrome\/(\d+)/); return m ? +m[1] : 0; };
const canFeedChrome = () => !!SR && !IS_EDGE && chromeMajor() >= 135 && typeof MediaStreamTrackGenerator === 'function' && typeof AudioData === 'function';
const FR20 = 320;   // 20 ms of 16 kHz sound

// How loud every 20 ms of a sound buffer is, to tell voices from pauses.
class Loudness {
  constructor(ring, from) {
    this.ring = ring; this.N = Math.floor(ring.N / FR20); this.e = new Float32Array(this.N); this.k0 = this.k = Math.ceil(from / FR20);
    this.M = Math.ceil(this.N / 25) + 2; this.thr = new Float32Array(this.M).fill(-50); this.low = new Float32Array(this.M).fill(-60); this.b = -1;   // every half second
  }
  update() {
    const r = this.ring, to = Math.floor(r.pos / FR20);
    if (to - this.k > this.N) this.k0 = this.k = to - this.N;
    for (; this.k < to; this.k++) {
      let s = 0, p = (this.k * FR20) % r.N;
      for (let i = 0; i < FR20; i++) { const v = r.buf[p]; s += v * v; if (++p === r.N) p = 0; }
      this.e[this.k % this.N] = 10 * Math.log10(s / FR20 + 1e-12);
      if (Math.floor(this.k / 25) !== this.b) this.learn(this.k);
    }
  }
  learn(k) { // the background and the voices of the last 8 seconds
    const n = Math.min(400, k - this.k0 + 1), i = Math.floor(k / 25) % this.M, was = (i + this.M - 1) % this.M; this.b = Math.floor(k / 25);
    if (n < 10) { this.low[i] = this.low[was]; this.thr[i] = this.thr[was]; return; }
    const a = new Float32Array(n); for (let j = 0; j < n; j++) a[j] = this.e[(k - j) % this.N];
    a.sort();
    const lo = a[Math.floor(n * 0.1)], hi = a[Math.floor(n * 0.9)];
    this.low[i] = lo; this.thr[i] = Math.max(-75, lo + Math.max(6, 0.35 * (hi - lo)));
  }
  at(k) { return k < this.k0 || k >= this.k || k < this.k - this.N ? -120 : this.e[k % this.N]; }
  voice(k) { return this.at(k) > this.thr[Math.floor(k / 25) % this.M]; }
  sound(a, b) { // the first place where there is more than the background, or -1
    for (let k = Math.ceil(a / FR20), e = Math.floor(b / FR20), q = 0; k < e; k++) { q = this.at(k) > Math.max(-66, this.low[Math.floor(k / 25) % this.M] + 5) ? q + 1 : Math.max(0, q - 1); if (q >= 3) return (k - 3) * FR20; }
    return -1;
  }
  voiced(a, b) { let n = 0; for (let k = Math.ceil(a / FR20), e = Math.floor(b / FR20); k < e; k++) if (this.voice(k)) n++; return n * 0.02; }   // seconds
  onset(a, b) { // where somebody starts to talk
    for (let k = Math.floor(a / FR20), e = Math.floor(b / FR20) - 4; k < e; k++) if (this.voice(k) && this.voice(k + 1) + this.voice(k + 2) + this.voice(k + 3) + this.voice(k + 4) >= 3) return Math.max(a, (k - 9) * FR20);
    return a;
  }
  pauses(a, b, min) { // [start, end] of every pause of at least min × 20 ms
    const out = []; let q = -1;
    for (let k = Math.ceil(a / FR20), e = Math.floor(b / FR20); k <= e; k++) {
      if (k < e && !this.voice(k)) { if (q < 0) q = k; } else { if (q >= 0 && k - q >= min) out.push([q * FR20, k * FR20]); q = -1; }
    }
    return out;
  }
  smooth(k0, n) { // over 180 ms, of what is there
    const m = new Float32Array(n);
    for (let i = 0; i < n; i++) { let t = 0, c = 0; for (let k = k0 + i - 4; k < k0 + i + 5; k++) if (k >= this.k0 && k < this.k) { t += Math.max(-75, this.at(k)); c++; } m[i] = c ? t / c : -75; }
    return m;
  }
  // The clearest gap in the talk near a place, also with music or a fan behind it: { a, b, deep (dB) }, or null.
  gap(a, b, near) {
    const k0 = Math.ceil(a / FR20), n = Math.min(Math.floor(b / FR20), this.k) - k0; if (n < 10) return null;
    const m = this.smooth(k0, n), hi = m.reduce((x, y) => Math.max(x, y), -75); let q = 0, best = 1e9;
    for (let i = 0; i < n; i++) { const c = m[i] + Math.abs((k0 + i) * FR20 - near) / 2000; if (c < best) { best = c; q = i; } }   // a second away counts like 8 dB
    const deep = hi - m[q], thr = m[q] + 0.4 * deep; if (deep < 6) return null;
    let i = q, j = q; while (i > 0 && m[i - 1] < thr) i--; while (j < n - 1 && m[j + 1] < thr) j++;
    return { a: (k0 + i) * FR20, b: (k0 + j + 1) * FR20, deep };
  }
  contrast(a, b) { const k0 = Math.ceil(a / FR20), m = this.smooth(k0, Math.max(1, Math.min(Math.floor(b / FR20), this.k) - k0)).sort(); return m[Math.floor(m.length * 0.85)] - m[Math.floor(m.length * 0.05)]; }   // voices against the background (dB)
}

// How long a pause must be (× 20 ms) to end a piece that is this many seconds long.
const cutPause = (s) => (s < 9 ? 1e9 : s < 14 ? 60 : s < 19 ? 25 : s < 23 ? 14 : s < 26 ? 8 : s < 28 ? 4 : 2);
const PIECE = 29 * 16000, FASTER = 4;
// Which words that were already shown are gone, and is it all of them? (Normally the text only grows, or words are corrected; a
// correction is about as long as what it replaces.)
function vanished(was, now) {
  const a = was.trim().split(/\s+/), b = now.trim().split(/\s+/), same = (x, y) => x === y || (Math.min(x.length, y.length) > 2 && (x.startsWith(y) || y.startsWith(x)));
  if (a.length < 2 || !now.trim()) return null;
  const i = a.findIndex((w) => same(w, b[0]));
  if (i >= 0) return i > 1 || (i === 1 && a[0].length > 4) ? { words: a.slice(0, i).join(' '), all: false } : null;   // the beginning
  return now.trim().length < was.trim().length * 0.6 && a.filter((w) => b.some((x) => same(w, x))).length < a.length * 0.34 ? { words: was.trim(), all: true } : null;
}
const letters = (lines) => lines.reduce((n, o) => n + o[0].length, 0);

class ChromeEngine {
  constructor(handlers, ring) { // ring: another buffer than the microphone's, for files
    this.h = handlers; this.own = ring || null; this.live = !ring; this.want = false; this.list = []; this.mends = []; this.loud = null; this.lang = 'bn-BD';
    this.next = 0; this.last = 0; this.extra = 0; this.idle = 0; this.hold = 0; this.fails = 0; this.mute = 0; this.bad = 0; this.stuckAt = []; this.timer = null;
    this.interim = ''; this.said = ''; this.cps = 14; this.lastEvent = 0; this.startedAt = 0; this.got = 0;
    // how much later (in seconds of sound) the first words and the finished sentence come, how much that varies, and how often it was seen: live, and when sound is sent faster
    this.lag = [{ a: 0.95, b: 0.95, dev: 0.35, n: 0 }, { a: 1.4, b: 1.35, dev: 0.35, n: 0 }];
  }
  get ring() { return this.own || RING; }
  get active() { return this.want; }
  get label() { return 'Chrome'; }
  get cur() { const s = this.list[this.list.length - 1]; return s && s.cut == null && !s.end ? s : null; }
  get at() { const s = this.cur; return s ? s.fed : this.next; }   // sound up to here has been handed over
  get sr() { return this.want && (this.idle || this.list.some((s) => s.on)) ? this : null; }
  start(lang, opts = {}) {
    this.lang = lang;
    if (this.want) { this.split(); return; }
    if (this.ring.pos - this.last > 1600 && !this.done()) this.drop(true);   // something else has listened in the meantime
    const behind = !this.done();   // the end of what was said before a pause is still being sent
    this.want = true; this.startedAt = this.lastEvent = this.got = Date.now(); this.first = this.at; this.fails = this.mute = this.bad = this.extra = this.hold = 0;
    if (!behind) {
      this.next = opts.from == null ? this.ring.pos : Math.max(0, Math.floor(opts.from));
      this.idle = opts.from == null ? this.startedAt : 0;   // the first session begins with the first sound
      this.loud = new Loudness(this.ring, this.next); this.first = null;
    }
    if (this.live) ANALYSIS.listen(this);
    if (!this.timer) this.timer = every(100, () => this.pump());
    this.pump();
  }
  stop() { // what was said until now is still written
    if (this.live) ANALYSIS.unlisten(this);
    if (!this.want) return;
    this.want = false; this.last = this.ring.pos; this.pump();
  }
  drop(keep) { // give up what is not written yet: something else writes it, or (keep) what is there has to do
    if (this.live) ANALYSIS.unlisten(this);
    this.want = false; for (const s of this.list) { if (keep && !s.end) { if (s.text.trim()) this.final(s, s.text); this.release(s); } this.kill(s); }
    if (keep) this.flush();
    this.list = []; this.last = this.next = this.ring.pos; this.idle = 0; this.settle(); this.interim = ''; this.pump();
  }
  settle() { for (const m of this.mends.splice(0)) { if (m.s) this.kill(m.s); this.write(m.had); } }   // no time to mend: what was there has to do
  more() { return this.want || this.last - this.next > 4800; }   // is there sound without a session?
  done() { return !this.want && !this.list.length && !this.mends.length && !this.more(); }
  async drained(ms) { // until nothing is on its way any more, but at most ms without any progress
    let t = Date.now(), ev = this.lastEvent, far = this.at;   // the same sound sent once more is no progress
    while (!this.want && !this.done() && Date.now() - t < ms) { await sleep(50); if (this.lastEvent !== ev || this.at > far) { ev = this.lastEvent; far = Math.max(far, this.at); t = Date.now(); } }
    if (!this.want && !this.done()) this.drop(true);
  }
  split() { const s = this.cur; if (s) this.cut(s, s.fed, s.fed); this.pump(); }   // go on with a new session (other language …)
  restart() { this.split(); }
  setLang(lang) { this.lang = lang; if (this.want) this.split(); }
  kick() {} spawnIfIdle() {}   // it looks after itself, see pump()
  onPCM() { this.got = Date.now(); this.pump(); }

  open(a, more = {}) {
    const now = Date.now(), s = { a, fed: a, cut: null, mark: a, evFed: a, text: '', last: '', first: null, gone: [], held: [], out: [], on: false, end: false, dead: false, lang: this.lang, mend: null, tEvent: now, tFeed: now - 100, t0: now, tail: 0, stopped: 0, ts: 0, run: 0, err: null, ...more };
    try {
      s.gen = new MediaStreamTrackGenerator({ kind: 'audio' }); s.w = s.gen.writable.getWriter();
      const sr = s.sr = new SR(); sr.lang = s.lang; sr.continuous = true; sr.interimResults = true; sr.maxAlternatives = 1;
      const on = () => { if (s.on || s.dead) return; s.on = true; this.h.onState('listening'); };
      sr.onstart = on; sr.onaudiostart = on;
      sr.onresult = (e) => this.result(s, e);
      sr.onerror = (e) => {
        if (s.dead) return; s.err = e.error;
        const fatal = ['service-not-allowed', 'language-not-supported', 'bad-grammar'].includes(e.error) || (e.error === 'not-allowed' && s.on);
        if (fatal) this.drop();
        if (fatal || !['no-speech', 'aborted', 'not-allowed', 'audio-capture'].includes(e.error)) this.h.onError(e.error, e.message || '');
      };
      sr.onend = () => this.ended(s);
      sr.start(s.gen); this.send(s, new Float32Array(1600));   // it begins when the first sound arrives
    } catch (e) {
      console.warn('recognition start failed', e); this.kill(s); this.drop(); this.h.onError('feed-failed', String(e));
      return null;
    }
    return s;
  }
  kill(s) { s.dead = s.end = true; s.text = ''; try { s.sr.abort(); } catch { /* ignore */ } this.shut(s); }
  shut(s) { try { s.w.close().catch(() => {}); s.gen.stop(); } catch { /* ignore */ } }
  cut(s, at, next) { s.cut = at; this.next = next; }

  // Called whenever sound arrives and ten times a second.
  pump() {
    const r = this.ring, now = Date.now();
    if (!this.loud) return;
    this.loud.update();
    if (this.live && this.want && now - this.got > 5000 && now - this.startedAt > 5000 && this.got <= this.startedAt) { this.drop(); this.h.onError('feed-failed', 'no sound'); return; }
    if (this.more() && !this.cur && now >= this.hold && this.ready(now)) {
      const s = this.open(Math.max(this.next, r.pos - r.N + 32000, 0), { lap: this.lap }); this.lap = false;
      if (!s) return;
      if (this.first == null) this.first = s.a; this.list.push(s);
    }
    for (const s of [...this.list]) if (!s.end) this.step(s, now);
    for (const m of this.mends.slice(0, 2)) { // two at a time
      if (!m.s) { if (now < this.hold) break; m.s = this.open(m.a, { cut: m.b, lang: m.lang, mend: m }); if (!m.s) return; }
      if (!m.s.end) this.step(m.s, now);
    }
    this.flush();
    if (this.timer && this.done()) { this.timer(); this.timer = null; this.h.onInterim(''); this.h.onState('stopped'); }
  }
  ready(now) { // after silence the next session waits for sound and begins just before it
    if (!this.idle) return true;
    const end = this.want ? this.ring.pos : this.last, p = this.loud.sound(this.next, end);
    if (p >= 0) this.next = Math.max(this.next, p - 12800);
    else { this.next = Math.max(this.next, end - (this.want ? 12800 : 0)); if (!this.live || !this.want || now - this.idle < 15000) return false; }   // 15 s: to be on the safe side
    this.idle = 0; return true;
  }
  step(s, now) {
    const r = this.ring, L = this.loud;
    let n = Math.min((s.cut != null ? s.cut : this.want ? r.pos : this.last) - s.fed, Math.max(1600, (now - s.tFeed) * 16 * FASTER));
    s.tFeed = now;
    if (s.cut == null && n > 0) { // is there a pause in which this piece can end?
      const k0 = Math.floor(s.fed / FR20), k1 = Math.floor((s.fed + n) / FR20);
      for (let k = k0; k < k1; k++) {
        const len = (k + 1) * FR20 - s.a;
        s.run = L.voice(k) ? 0 : s.run + 1;
        if (len >= PIECE) { // no pause at all: at the quietest moment of the last second
          let q = k, best = 1e9; for (let j = k - 55; j < k - 1; j++) { const x = L.at(j) + L.at(j + 1) + L.at(j + 2); if (x < best) { best = x; q = j + 1; } }
          this.cut(s, (k + 1) * FR20, q * FR20); this.lap = true;
        } else if (s.run >= cutPause(len / 16000)) this.cut(s, (k + 1) * FR20, (k + 1 - Math.min(s.run - 1, 12)) * FR20);
        if (s.cut != null) { n = s.cut - s.fed; break; }
      }
    }
    if (s.cut == null && !this.want && s.fed + n >= this.last) this.cut(s, this.last, this.last);
    if (n > 0) { this.send(s, r.floats(s.fed, s.fed + n)); s.fed += n; }
    if (s.cut == null) { // nobody answers although somebody talks?
      if (now - s.tEvent > 4000 && now - s.t0 > 4000 && L.voiced(s.evFed, s.fed) > this.patience(now)) this.stuck(s, now);
      return;
    }
    if (s.fed < s.cut) return;
    if (!s.tail) { s.tail = now; this.send(s, new Float32Array(8000)); }
    const calm = now - Math.max(s.tail, s.tEvent), open = s.text || L.voiced(s.evFed, s.cut) > 0.3;
    if (!s.stopped && (calm > (open ? 900 : 300) || now - s.tail > 3000)) { s.stopped = now; try { s.sr.stop(); } catch { this.ended(s); } }
    if (s.stopped && now - s.stopped > 5000) this.ended(s, true);
  }
  send(s, f) { // with a trace of noise (-70 dB): after perfect silence, which computers can do, Chrome misses the first words
    for (let i = 0; i < f.length; i += 160) {
      const d = f.slice(i, i + 160); for (let k = 0; k < d.length; k++) d[k] += (Math.random() - 0.5) * 0.0011;
      try { s.w.write(new AudioData({ format: 'f32', sampleRate: 16000, numberOfFrames: d.length, numberOfChannels: 1, timestamp: s.ts, data: d })).catch(() => {}); } catch { return; }
      s.ts += d.length * 62.5;
    }
  }
  patience(now) { this.stuckAt = this.stuckAt.filter((t) => now - t < 180000); return Math.min(12, 5 + 2 * this.stuckAt.length); }
  stuck(s, now) { // a new session takes over, if possible from the last pause on
    this.stuckAt.push(now); const L = this.loud, p = L.pauses(Math.max(s.mark, s.fed - 80000), s.fed, 15).pop();
    let q = Math.floor(s.fed / FR20), best = 1e9; for (let j = q - 30, k = q; j < k; j++) { const x = L.at(j) + L.at(j + 1); if (x < best) { best = x; q = j; } }
    this.next = Math.max(s.mark, p ? Math.max(p[0], p[1] - 3200) : q * FR20); this.mend(s, L.onset(s.mark, this.next), this.next); this.kill(s);
  }
  // Send the stretch from a to b again; line: the words that were understood at its end. What was there is used if the new words are not more.
  mend(s, a, b, line) {
    const had = this.lost(s, a, b, line), len = b - a; s.gone = [];
    if (len < 8000 || a < this.ring.pos - this.ring.N + 32000 || this.extra + len > (this.at - this.first) / 2 + 640000) { this.write(had, s); return; }
    this.extra += len; this.mends.push({ a, b, had, lang: s.lang, tries: 0, s: null });
  }
  lost(s, a, b, line) { // the words that vanished, each with its place
    const out = []; let p = a;
    for (const [t, end] of s.text.trim() && !line ? [...s.gone, [s.text.trim(), b]] : s.gone) { const p1 = Math.min(b, Math.max(p + 4800, end - 4800)); out.push([t, { p0: p, p1, lang: s.lang }]); p = p1; }
    if (line) out.push([line[0], { ...line[1], p0: out.length ? Math.min(line[1].p1, Math.max(line[1].p0, this.loud.onset(p, line[1].p1))) : line[1].p0 }]);
    return out;
  }
  mended(m) {
    const now = m.s.out, L = this.loud, talk = L.voiced(m.a, m.b);
    const n0 = letters(m.had), n1 = letters(now), agreed = n1 > 0 && Math.abs(n1 - n0) < n0 * 0.1;   // twice the same: so be it
    if (n1 >= n0 * 0.9) m.had = now;
    if (!letters(m.had)) { this.mute++; if (this.mute >= 2 && SERVER) api('/api/net', { timeout: 8000 }).then((r) => { if (!r.ok && this.want && this.mute >= 2) this.h.onError('network'); }).catch(() => { /* asked again later */ }); }
    if (!agreed && this.hole(talk, letters(m.had)) && ++m.tries < 2) { m.s = null; return; }
    this.mends.splice(this.mends.indexOf(m), 1); this.write(m.had);
  }
  // Far too few letters for so much talk? If words vanished, less is enough to look again.
  hole(talk, n, gone) { return talk - n / this.cps > (gone ? 1 : 2) && n < (gone ? 0.8 : 0.6) * talk * this.cps; }
  write(lines, s) { for (const [t, at] of lines) if (s && !s.mend) s.out.push([t, at]); else this.h.onFinal(t, { ...at, late: true }); }

  result(s, e) {
    if (s.dead || s.end) return;
    let live = '';
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const r = e.results[i], alt = r && r[0]; if (!alt) continue;
      if (r.isFinal) this.final(s, alt.transcript); else live += alt.transcript;
    }
    if (live.trim() && live !== s.text) { // s.first: where the sound was when the first words of this sentence came; -1: not known any more
      const w = vanished(s.text, live); if (w) { s.gone.push([w.words, s.evFed, s.first]); s.first = w.all ? null : -1; }
      this.heard(s);
    }
    if (s.first == null && live.replace(/[।\s]/g, '').length > 2) s.first = this.heardTo(s);
    s.text = s.last = live; this.flush();
  }
  heard(s) { s.tEvent = this.lastEvent = Date.now(); s.evFed = s.fed; this.fails = this.mute = this.bad = 0; }
  paced(s) { return (s.cut == null ? this.ring.pos : s.cut) - s.fed < 16000 && (Date.now() - s.t0) * 16 > (s.fed - s.a) * 0.8; }   // is it sent as fast as it is spoken?
  heardTo(s) { return s.fed + (s.tail ? (Date.now() - s.tail) * 16 * (this.paced(s) ? 1 : FASTER) : 0); }   // where the sound would be now
  // Which stretch of the sound are these n letters? There are three clues, none of them exact: when the finished sentence came (to),
  // when its first words came (first), and how long it takes to say it. The rest is told by the pauses, or by the clearest gap
  // if there is music or noise. last: no more words come before the end of this stretch (till); more: there are other lines before
  // this one. a0 is the first sound after the last line.
  place(s, { text, till, to, first }, last, more) {
    const L = this.loud, sec = 16000, paced = this.paced(s), lag = this.lag[paced ? 0 : 1], len = text.length / this.cps, dL = 0.5 + 0.2 * len, a0 = L.onset(s.mark, till);
    const cold = s.a === this.first && s.mark === s.a, flow = first != null && to - first > 0.3 * len * sec && (paced || !cold);   // the very first answer takes longer, and answers that come all at once tell nothing
    const est = flow && !cold ? first - lag.a * sec : null, clean = L.contrast(Math.max(s.a, a0 - 8000), till) > 22, P = clean ? L.pauses(a0 + 1600, till, 6) : [];
    let end = last ? till : Math.min(till, to - lag.b * sec), p0 = a0, p1, mark;
    if (last && P.length && P[P.length - 1][1] >= till - 640) end = P[P.length - 1][0];   // these should be the last words of the piece
    if (clean) {
      const dE = !flow && !last ? 3 : Math.max(0.5, lag.dev), sq = (x) => x * x, all = []; let best = 1e9;
      const ends = P.map(([x, y]) => [x, y, 2 * Math.max(0, 1 - (y - x) / 9600)]); if (!P.length || P[P.length - 1][1] < till - 640) ends.push([till, till, last ? 0 : 2.5]);
      for (const x of [a0, ...P.filter((q) => q[1] - q[0] > 3200 && q[1] < till - 4800).map((q) => q[1] - 640)]) for (const [y, z, short] of ends) {
        if (y - x < 3200 || (first != null && x > a0 && x > first - 3200)) continue;   // no words before they were said
        // answers may be late, both by the same time d, but not early
        const u = (end - y) / sec, v = est == null ? (last ? 0 : u) : (est - x) / sec, d = Math.max(0, last ? v : (u + v) / 2);
        let c = Math.min(9, sq((last ? u : u - d) / dE)) + (est == null ? 0 : Math.min(9, sq((v - d) / 0.6))) + (paced ? 1 : 0.3) * d + sq(((y - x) / sec - len) / dL) + short;
        if (!s.gone.length && !more) c += 1.5 * L.voiced(a0, x);
        for (const q of P) if (q[0] > x && q[1] < y && q[1] - q[0] > 8000) c += 3 * Math.min(1, (q[1] - q[0] - 8000) / 8000);   // a long pause would have ended the sentence
        all.push([c, x, y]); if (c < best) { best = c; p0 = x; p1 = Math.min(till, y + 640); mark = z; }
      }
      if (p1 == null) p1 = mark = till;
      if (flow && !last && mark - p1 > 4000 && !all.some((q) => q[0] < best + 2 && Math.abs(q[2] - p1) > 4000)) { // a clear case: learn how late the answers are
        const w = Math.max(0.1, 1 / (++lag.n + 2)), x = Math.max(0.6, Math.min(8, (to - p1 + 640) / sec)); lag.dev += (Math.max(0.3, Math.min(1.5, Math.abs(x - lag.b) * 1.5)) - lag.dev) * Math.min(0.3, w); lag.b += (x - lag.b) * w;
        lag.a += (Math.max(0.3, Math.min(6, (first - p0) / sec)) - lag.a) * w;
      }
    } else {
      const dE = !flow && !last ? 3 : last ? 0.4 : lag.dev, x = est == null ? a0 : Math.max(a0, est), at = more ? end : (end / dE ** 2 + Math.min(till, x + len * sec) / dL ** 2) / (1 / dE ** 2 + 1 / dL ** 2);
      const g = L.gap(Math.max(a0 + 4800, at - 3 * sec), Math.min(till, at + 3 * sec), at); p1 = Math.min(till, g ? g.a + 640 : Math.max(a0 + 4800, at)); mark = g ? Math.max(p1, g.b) : p1;
      const y = est != null ? est : more ? p1 - (1.1 * len + 0.2) * sec : a0;
      if (y - a0 > 8000 && p1 - a0 > (1.1 * len + 0.3) * sec) { const h = L.gap(Math.max(a0, y - 12800), Math.min(p1, y + 9600), y); p0 = Math.max(a0, Math.min(h && h.deep > 10 ? h.b - 960 : y, p1 - 0.7 * len * sec)); }
    }
    return { a0, p0, p1, clean, mark: last && s.fed - mark < 8000 ? s.fed : mark };
  }
  final(s, raw) {
    const text = String(raw || '').replace(/\s+/g, ' ').trim(), had = s.text.trim(), first = s.first === -1 ? null : s.first; s.text = ''; s.first = null;
    if (!text) { if (had) s.gone.push([had, s.evFed, first]); return; }   // words that were already there, and then nothing: they are forgotten
    // when a session is closed, the words known already come once more: that is no answer to the sound after them
    const L = this.loud, same = s.stopped && text.length <= s.last.trim().length + 3 && L.voiced(s.evFed, s.fed) > 0.4, till = same ? s.evFed : s.fed, to = same ? till : this.heardTo(s);
    if (same) this.lastEvent = s.tEvent = Date.now(); else this.heard(s);
    s.last = '';
    const x = { text, first, to, till, same };
    if (s.tail) s.held.push(x); else this.put(s, x, this.place(s, x));
  }
  release(s) { // Answers that came after the end of a piece: the last one belongs to its last words, the others are before it. Known when the session is over.
    const h = s.held.splice(0), at = []; let to = 0;
    for (let i = h.length - 1; i >= 0; i--) { if (to) h[i].till = Math.min(h[i].till, to); at[i] = this.place(s, h[i], !!to || !h[i].same, i > 0); to = at[i].p0; }
    h.forEach((x, i) => { if (i) at[i].a0 = Math.min(at[i].p0, Math.max(at[i].a0, this.loud.onset(at[i - 1].mark, at[i].p0 + 4800))); this.put(s, x, at[i]); });
  }
  put(s, { text }, { a0, p0, p1, clean, mark }) { // write a line that has its place, unless something seems to be missing
    const L = this.loud; s.mark = mark;
    const talk = L.voiced(p0, p1), line = [text, { p0, p1, lang: s.lang }], gone = s.gone;
    if (s.mend) { // forgotten once more: the words that were shown have to do
      if (gone.length) { const n = gone.reduce((k, g) => k + g[0].length, 0), b = p0 > a0 + 4800 ? p0 : a0 + (p1 - a0) * n / (n + text.length); s.out.push(...this.lost(s, a0, b)); line[1].p0 = Math.max(p0, b); }
    } else if (p0 > a0 && (gone.length || (clean && L.voiced(a0, p0) > 1.5))) this.mend(s, gone.length && gone[0][2] > 0 && !clean ? Math.max(a0, Math.min(p0, gone[0][2] - 28000)) : a0, p0);   // somebody talked before, but there are no words for it
    else if (this.hole(L.voiced(clean || gone.length ? a0 : p0, p1), text.length, gone.length)) { this.mend(s, a0, p1, line); return; }
    s.gone = []; if (talk > 2 && text.length > 15) this.cps += (Math.max(10, Math.min(20, text.length / talk)) - this.cps) * 0.1;
    s.out.push(line);
  }
  ended(s, late) {
    if (s.dead || s.end) return;
    const again = s.err === 'network' && s.text.trim();   // the whole sentence is sent again
    if (again) s.text = ''; else if (s.text.trim()) this.final(s, s.text);
    this.release(s);
    s.end = true; if (late) { s.dead = true; try { s.sr.abort(); } catch { /* ignore */ } } this.shut(s);
    const left = this.loud ? this.loud.voiced(s.evFed, s.cut == null ? s.fed : s.cut) : 0, now = Date.now();
    if (s.mend) {
      if (s.err === 'network') { s.mend.s = null; this.fails++; this.hold = now + 2000; return; }   // all of it again, later
      s.out.push(...this.lost(s, this.loud.onset(s.mark, s.cut), s.cut)); this.mended(s.mend); return;
    }
    if (s.cut != null) { // no answer to the last words of this piece
      const i = this.list.indexOf(s), rest = this.list.slice(i + 1);
      if (s.err === 'network' && (again || left > 0.6) && !rest.some((z) => z.out.length || z.held.length || z.text)) { rest.forEach((z) => this.kill(z)); this.next = s.mark; this.fails++; this.hold = now + 2000; }   // later, together with what follows
      else if (left > (s.err === 'network' ? 0.6 : 1.5) || again || s.gone.length) this.mend(s, this.loud.onset(s.mark, s.cut), s.cut);
    } else { // Chrome ended it by itself
      this.next = again || left > (s.err === 'no-speech' ? 1 : 0.6) ? s.mark : s.fed;
      if (this.next === s.fed && s.gone.length) this.mend(s, this.loud.onset(s.mark, s.fed), s.fed);
      if (s.err === 'no-speech') this.idle = now;
      else if (s.err) {
        this.fails++; if (!s.on && s.err !== 'network' && s.err !== 'aborted') this.bad++;
        this.hold = now + (s.err === 'network' ? Math.min(1000 * 2 ** Math.min(this.fails, 4), 15000) : s.err === 'audio-capture' ? 3000 : Math.min(600 * this.fails, 6000));
        this.h.onState('restarting', s.err);
        if (this.bad >= 3) { this.drop(); this.h.onError('feed-failed', s.err); return; }
      }
    }
    this.flush();
  }
  flush() { // lines come in the order in which they were spoken, also when a later piece is ready first
    while (this.list.length) {
      const s = this.list[0];
      while (s.out.length) { const [t, at] = s.out.shift(), text = s.lap ? unlap(this.said, t) : t; s.lap = false; this.said = t; if (text) this.h.onFinal(text, at); }
      if (!s.end) break;
      this.list.shift();
    }
    const t = this.list.map((s) => [...s.out.map((o) => o[0]), ...s.held.map((x) => x.text), s.text].join(' ')).join(' ').replace(/\s+/g, ' ').trim();
    if (t !== this.interim) { this.interim = t; this.h.onInterim(t); }
  }
}
// Two pieces that had to be cut in the middle of talk share about a second of sound: the words in both are kept once.
function unlap(before, text) {
  const norm = (w) => w.replace(/[।,.?!;:]/g, '').toLowerCase(), a = before.split(' '), b = text.split(' ');
  for (let n = Math.min(5, a.length, b.length); n > 0; n--) if (a.slice(-n).map(norm).join(' ') === b.slice(0, n).map(norm).join(' ')) return b.slice(n).join(' ');
  if (b.length > 1 && norm(b[0]).length > 1 && norm(a[a.length - 1]).endsWith(norm(b[0]))) return b.slice(1).join(' ');   // the second half of a word
  return text;
}

// The same service, listening to a microphone or a track by itself. Only for a Chrome that does not take sound from a page.
class ChromeTrackEngine {
  constructor(handlers) {
    this.h = handlers; this.want = false; this.sr = null; this.track = null; this.lang = 'bn-BD';
    this.timer = 0; this.lastEvent = 0; this.startedAt = 0; this.err = null; this.interim = ''; this.fails = 0; this.fileMode = false; this.loud = null;
  }
  get active() { return this.want; }
  get label() { return 'Chrome'; }
  start(lang, opts = {}) {
    this.lang = lang; this.track = opts.track || null; this.fileMode = !!opts.fileMode; this.strict = !!opts.strict; this.want = true; this.fails = 0;
    this.loud = new Loudness(RING, RING.pos); ANALYSIS.listen(this);
    if (this.sr) this.restart(); else this.spawn();
  }
  stop() {
    this.want = false; clearTimeout(this.timer); this.timer = 0; ANALYSIS.unlisten(this);
    if (this.sr) { try { this.sr.stop(); } catch { /* ignore */ } }
  }
  drop() { this.interim = ''; this.stop(); }
  onPCM() { // a new session in a pause, before this one goes quiet
    const L = this.loud; if (!L || !this.sr || this.stopping) return;
    L.update(); let q = 0; while (q < 40 && !L.voice(L.k - 1 - q)) q++;
    if (q >= cutPause((Date.now() - this.startedAt) / 1000) || Date.now() - this.startedAt > 28000) { this.stopping = true; this.restart(); }
  }
  restart() {
    if (!this.sr) { this.spawn(); return; }
    try { this.sr.stop(); } catch { this.sr = null; this.spawn(); }
  }
  kick() { this.restart(); }
  spawnIfIdle() { if (this.want && !this.sr && !this.timer) this.spawn(); }
  setLang(lang) { this.lang = lang; if (this.want) this.restart(); }
  spawn() {
    clearTimeout(this.timer); this.timer = 0; this.stopping = false;
    if (!this.want || !SR || this.sr) return;
    const sr = new SR();
    sr.lang = this.lang; sr.continuous = true; sr.interimResults = true; sr.maxAlternatives = 1;
    this.err = null; this.interim = ''; this.startedAt = Date.now(); this.lastEvent = Date.now();
    sr.onstart = () => this.h.onState('listening');
    sr.onaudiostart = () => { this.lastEvent = Date.now(); };
    sr.onspeechstart = () => { this.lastEvent = Date.now(); };
    sr.onresult = (e) => {
      this.lastEvent = Date.now(); this.fails = 0;
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i], alt = r && r[0];
        if (!alt) continue;
        if (r.isFinal) { this.interim = ''; this.h.onFinal(alt.transcript); }
        else interim += alt.transcript;
      }
      this.interim = interim;
      this.h.onInterim(interim);
    };
    sr.onerror = (e) => {
      this.err = e.error;
      if (['not-allowed', 'service-not-allowed', 'language-not-supported', 'bad-grammar'].includes(e.error)) this.want = false;
      this.h.onError(e.error, e.message || '');
    };
    sr.onend = () => {
      if (this.interim.trim()) { const t = this.interim; this.interim = ''; this.h.onFinal(t); }
      this.h.onInterim('');
      if (this.sr === sr) this.sr = null;
      if (!this.want) { this.h.onState('stopped'); return; }
      let delay = this.stopping ? 0 : 120;
      if (this.err === 'network') { this.fails++; delay = Math.min(1000 * 2 ** Math.min(this.fails, 4), 15000); }
      else if (this.err === 'audio-capture') { this.fails++; delay = 3000; }
      else if (this.err && this.err !== 'no-speech' && this.err !== 'aborted') { this.fails++; delay = Math.min(600 * this.fails, 6000); }
      if (this.err && this.err !== 'no-speech') this.h.onState('restarting', this.err);
      this.timer = setTimeout(() => { this.timer = 0; this.spawn(); }, delay);
    };
    this.sr = sr;
    try {
      const tr = typeof this.track === 'function' ? this.track() : this.track;
      if (tr) sr.start(tr); else sr.start();
    } catch (err) {
      console.warn('recognition start failed', err);
      this.sr = null;
      if (this.fileMode || this.strict) { this.want = false; this.h.onError('track-failed', String(err)); return; }
      if (this.track) this.track = null; // fall back to the default microphone
      this.timer = setTimeout(() => { this.timer = 0; this.spawn(); }, 800);
    }
  }
}
