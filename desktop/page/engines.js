// SPDX-FileCopyrightText: 2026 Md Ismay Azam Badhon
// SPDX-License-Identifier: GPL-3.0-or-later
/* =====================================================================
   Two more ways to get text (the first two, Chrome and Gemini, are in app2.js)
   ===================================================================== */
let OFFLINE_OK = false;   // the small Bangla model is inside the engine folder

// Special words from the settings and the names typed for the speakers. The offline engine listens for these.
function myWords() {
  const out = new Set(wordLines().flat().filter(Boolean));
  for (const p of S.speakers) if (!p.auto) { const n = bnForm(p.name).trim(); out.add(n); for (const w of n.split(/\s+/)) if (w.length > 3) out.add(w); }
  return [...out].slice(0, 300);
}
const asrStart = () => api('/api/asr/start', { method: 'POST', json: { words: myWords() }, timeout: 90000 });

// 3) Offline Bangla: a small model that runs in Kalorob.exe (asr.go). Nothing leaves the computer.
class LocalEngine {
  constructor(handlers) { this.h = handlers; this.want = false; this.cur = null; this.open = new Set(); this.interim = ''; this.lastEvent = 0; this.startedAt = 0; this.lang = 'bn-BD'; }
  get active() { return this.want; }
  get sr() { return this.cur && this.cur.sid; }
  get label() { return 'অফলাইন'; }
  // opts.from: also write down what was said since this position of the 16 kHz buffer
  start(lang, opts = {}) {
    this.lang = lang;
    if (!isBnLang(lang)) { this.want = false; this.h.onError('offline-lang'); return; }
    if (this.cur) return;
    this.want = true; this.startedAt = this.lastEvent = Date.now(); this.interim = '';
    const from = opts.from == null ? RING.pos : Math.max(0, Math.floor(opts.from), RING.pos - RING.N + 32000);
    const c = { sid: null, base: from, q: [], qn: 0, closing: false, busy: false, fails: 0 };
    if (from < RING.pos) { const f = RING.floats(from, RING.pos); c.q.push(f); c.qn += f.length; }
    this.cur = c; this.open.add(c);
    ANALYSIS.listen(this);
    this.pump(c);
  }
  stop() {
    this.want = false; ANALYSIS.unlisten(this);
    const c = this.cur; if (!c) return;
    this.cur = null; c.closing = true; this.pump(c);
  }
  restart() { if (!this.want) return; const l = this.lang; this.stop(); this.start(l); }
  newWords() { const c = this.cur; if (c && c.sid) api('/api/asr/words?sid=' + c.sid, { method: 'POST', json: { words: myWords() } }).catch(() => { /* used from the next recording */ }); }
  kick() { /* it answers every request; nothing can hang */ }
  spawnIfIdle() {}
  setLang(lang) { this.stop(); this.start(lang); }
  async drained(ms = 4000) { const t0 = Date.now(); while (this.open.size && Date.now() - t0 < ms) await sleep(40); }
  onPCM(f32) { const c = this.cur; if (!c) return; c.q.push(f32); c.qn += f32.length; if (c.qn > 16000 * 110) c.qn -= this.skip(c); this.pump(c); }
  skip(c) { const f = c.q.shift(); c.base += f.length; return f.length; }
  take(c) {
    const n = Math.min(c.qn, 16000 * 10), out = new Int16Array(n); let k = 0;
    while (k < n) {
      const f = c.q[0], m = Math.min(f.length, n - k);
      for (let i = 0; i < m; i++) { const s = Math.max(-1, Math.min(1, f[i])); out[k + i] = s < 0 ? s * 0x8000 : s * 0x7fff; }
      k += m; if (m === f.length) c.q.shift(); else c.q[0] = f.subarray(m);
    }
    c.qn -= n;
    return out;
  }
  async pump(c) {
    if (c.busy) return;
    c.busy = true;
    try {
      while (c.qn || !c.sid || c.closing) {
        if (!c.sid) {
          if (c.closing && !c.qn) break;
          c.sid = (await asrStart()).sid; c.fed = 0; c.fails = 0;
          if (c === this.cur) this.h.onState('listening');
        }
        if (c.qn) {
          const pcm = this.take(c);
          let r;
          try { r = await api('/api/asr/feed?sid=' + c.sid, { method: 'POST', body: pcm.buffer, timeout: 90000 }); }
          catch (e) {
            const f = new Float32Array(pcm.length); for (let i = 0; i < f.length; i++) f[i] = pcm[i] / 32768;
            c.q.unshift(f); c.qn += f.length;
            if (e.status === 404) { c.sid = null; c.base += c.fed; }
            throw e;
          }
          c.fed += pcm.length; c.fails = 0;
          this.take1(c, r);
        } else if (c.closing) {
          const r = await api('/api/asr/stop?sid=' + c.sid, { method: 'POST', timeout: 90000 });
          this.take1(c, r); this.open.delete(c);
          if (!this.cur) { this.interim = ''; this.h.onInterim(''); this.h.onState('stopped'); }
          return;
        }
      }
    } catch (e) {
      c.fails++;
      if (e.status === 503) { this.want = false; ANALYSIS.unlisten(this); this.open.delete(c); if (this.cur === c) this.cur = null; this.h.onError('offline-failed', e.message); return; }
      if (c.closing && c.fails > 3) { this.open.delete(c); return; }
      setTimeout(() => this.pump(c), Math.min(500 * c.fails, 4000));
    } finally { c.busy = false; }
    if (c.closing && !c.sid && !c.qn) this.open.delete(c);
    else if (c.closing || (c.qn && !c.fails)) this.pump(c);
  }
  take1(c, r) {
    if (!r) return;
    for (const f of r.finals || []) { this.lastEvent = Date.now(); this.h.onFinal(f.text, { p0: c.base + f.s, p1: c.base + f.e }); }
    if (c === this.cur) { if (r.text !== this.interim) this.lastEvent = Date.now(); this.interim = r.text || ''; this.h.onInterim(this.interim); }
  }
}

// 4) Claude's own dictation. Claude Desktop has "Quick write": hold a key, talk, let go, and the words
// are typed wherever the cursor is. Here the cursor waits in a box on the page; this class notices the
// words arriving, and turns them into a line with the right time and speaker.
class ClaudeEngine {
  constructor(handlers) { this.h = handlers; this.want = false; this.box = null; this.interim = ''; this.lastEvent = 0; this.startedAt = 0; this.reset(); }
  get active() { return this.want; }
  get sr() { return this.want; }
  get label() { return 'Claude'; }
  reset() { this.k0 = null; this.k1 = null; this.v0 = null; this.v1 = null; this.burst = false; this.recent = []; clearTimeout(this.timer); }
  start(lang) {
    if (!lang) return;
    this.want = true; this.startedAt = this.lastEvent = Date.now(); this.reset();
    ANALYSIS.listen(this); this.h.onState('listening');
    renderLive(); this.focus();
  }
  stop() { if (!this.want) return; this.commit(); this.want = false; ANALYSIS.unlisten(this); this.reset(); this.h.onState('stopped'); renderLive(); }
  restart() { this.commit(); }
  kick() {} spawnIfIdle() {} setLang() {}
  focus() { if (this.box && this.want && !openModals.length && !openPop) this.box.focus({ preventScroll: true }); }
  onPCM(f32) { // remember where the voice was, in case the key cannot be seen from here
    let s = 0; for (let i = 0; i < f32.length; i++) s += f32[i] * f32[i];
    if (Math.sqrt(s / f32.length) > 0.012) { if (this.v0 == null || RING.pos - this.v1 > 16000 * 12) this.v0 = RING.pos - f32.length; this.v1 = RING.pos; }
  }
  onKey(e, down) {
    if (e.code !== 'ControlRight' || !this.want || e.repeat) return;
    if (down) { this.focus(); this.k0 = RING.pos; this.k1 = null; } else if (this.k0 != null) this.k1 = RING.pos;
    renderStatus();
  }
  onInput(e) {
    const now = performance.now(), n = (e.data || '').length || 1;
    this.lastEvent = Date.now();
    this.recent = this.recent.filter((r) => now - r.t < 160); this.recent.push({ t: now, n });
    // words that arrive faster than anyone types come from the dictation
    if (n >= 6 || this.recent.reduce((a, r) => a + r.n, 0) >= 9 || e.inputType === 'insertFromPaste') this.burst = true;
    clearTimeout(this.timer);
    if (this.burst) this.timer = setTimeout(() => this.commit(), 900);
  }
  commit() {
    const text = this.box ? this.box.value.replace(/\s+/g, ' ').trim() : '';
    if (this.box) this.box.value = '';
    const now = RING.pos;
    if (this.k1 != null && now - this.k1 > 16000 * 25) this.k0 = this.k1 = null;   // that key press was for something else
    const p1 = this.k1 != null ? this.k1 : this.v1 != null ? Math.min(now, this.v1 + 4000) : now;
    let p0 = this.k0 != null ? this.k0 : this.v0 != null ? this.v0 - 3200 : p1 - Math.max(1.5, text.length / 13) * 16000;
    p0 = Math.max(0, Math.min(p0, p1 - 8000), LAST_P1 > p1 - 16000 ? 0 : LAST_P1);
    this.reset();
    if (text) this.h.onFinal(text, { p0, p1 });
  }
}

/* ---------- internet gone → offline, internet back → Chrome ---------- */
const NETSW = { off: false, timer: 0, wait: 15000, since: 0, busy: false };
function canGoOffline() { return OFFLINE_OK && CFG.autoOffline !== false && isBnLang(S.lang); }
function goOffline(why = 'net') { // called when Chrome cannot reach its speech service, or cannot use the microphone
  if (!canGoOffline() || ENGINE !== ENG.chrome || FILE.active || REC.state !== 'recording' || !CFG.transcribe) return false;
  ENG.chrome.interim = '';          // the unfinished sentence is written again, offline, from the recording
  ENG.chrome.stop(); UTT = null; LIVE = '';
  if (NETSW.since && Date.now() - NETSW.since < 60000) NETSW.wait = Math.min(NETSW.wait * 2, 240000);
  ENGINE = ENG.local; NETSW.off = true;
  ENGINE.start(S.lang, { from: Math.max(LAST_P1, REC.p0 || 0, RING.pos - 60 * 16000) });
  note('engine', 'warn', why === 'net' ? 'ইন্টারনেট নেই, অফলাইনে লেখা চলছে' : 'Chrome শুনতে পাচ্ছে না, অফলাইনে লেখা চলছে');
  renderEngine(); if (why === 'net') watchNet();
  return true;
}
function watchNet() {
  clearTimeout(NETSW.timer);
  if (!NETSW.off) return;
  NETSW.timer = setTimeout(async () => {
    if (!NETSW.off) return;
    if (REC.state !== 'recording' || ENGINE !== ENG.local || CFG.engine !== 'chrome') { if (REC.state === 'idle') { NETSW.off = false; note('engine', null); } else watchNet(); return; }
    let ok = false;
    if (navigator.onLine) { try { ok = (await api('/api/net', { timeout: 8000 })).ok; } catch { /* no */ } }
    if (!ok || !NETSW.off || REC.state !== 'recording') { watchNet(); return; }
    for (let i = 0; i < 260 && LIVE && REC.state === 'recording'; i++) await sleep(100);   // wait for a gap between sentences
    if (REC.state !== 'recording' || ENGINE !== ENG.local || !NETSW.off) { watchNet(); return; }
    ENG.local.stop(); LAST_P1 = RING.pos;
    NETSW.off = false; NETSW.since = Date.now(); note('engine', null);
    ENGINE = ENG.chrome; ENGINE.start(S.lang, micEngineOpts());
    renderEngine(); toast('ইন্টারনেট ফিরেছে, আবার Chrome দিয়ে লেখা হচ্ছে');
  }, NETSW.wait);
}
