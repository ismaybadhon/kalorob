// SPDX-FileCopyrightText: 2026 Md Ismay Azam Badhon
// SPDX-License-Identifier: GPL-3.0-or-later
// Simulated Chrome speech engine that "hears" a known script: it reports each line at the
// moment that line ends in the test audio (played as the fake microphone). A line belongs to the
// session that was listening when it began, also if another session has started since.
(() => {
  window.__mockLog = [];
  const sched = (window.__SCRIPT__ || []).map((l, i) => ({ i, s: l.s, e: l.e, text: 'লাইন ' + (i + 1) + ' — পরীক্ষামূলক বাক্য', done: false, interim: false }));
  let t0 = 0, active = null;
  setInterval(() => {
    if (!t0 || !active) return;
    const now = (performance.now() - t0) / 1000;
    for (const l of sched) {
      if (l.done) continue;
      if (!l.interim && now >= l.s + 0.45 && now < l.e + 0.3) { l.interim = true; l.by = active; active._line = l; active._emit(l.text.slice(0, 8), false); }
      if (now >= l.e + 0.35) { l.done = true; const by = l.by && l.by._on ? l.by : active; by._line = null; by._emit(l.text, true); }
    }
  }, 50);
  class MockSR {
    constructor() { this.lang = 'bn-BD'; this._on = false; }
    start(track) {
      if (this._on) throw new DOMException('already started', 'InvalidStateError');
      if (!t0) { t0 = performance.now() - (window.__SCRIPT_OFFSET__ || 0) * 1000; if (window.__ON_SR_START__) window.__ON_SR_START__(); }
      this._on = true; active = this;
      window.__mockLog.push(['start', this.lang, !!track]);
      setTimeout(() => { this.onstart && this.onstart(); this.onaudiostart && this.onaudiostart(); }, 20);
    }
    _emit(text, isFinal) {
      const alt = { transcript: text, confidence: 0.9 };
      const res = { isFinal, length: 1, 0: alt };
      this.onresult && this.onresult({ resultIndex: 0, results: { length: 1, 0: res } });
    }
    stop() {
      if (!this._on) return; this._on = false; if (active === this) active = null; const l = this._line; this._line = null;
      setTimeout(() => { if (l && !l.done) { l.done = true; this._emit(l.text, true); } if (this.onend) this.onend(); }, 30);
    }
    abort() { this.stop(); }
  }
  window.SpeechRecognition = MockSR; window.webkitSpeechRecognition = MockSR;
})();
