// SPDX-FileCopyrightText: 2026 Md Ismay Azam Badhon
// SPDX-License-Identifier: GPL-3.0-or-later
// Simulated Chrome SpeechRecognition for automated tests (the real one needs Google's servers).
(() => {
  const PH = {
    bn: ['আমাদের গ্রামে নারীদের নেতৃত্ব আগের চেয়ে বেড়েছে',
      'ইউনিয়ন পরিষদের মিটিংয়ে এখন নারীরা কথা বলেন',
      'তবে পরিবারের ভেতরে সিদ্ধান্ত নিতে এখনো বাধা আছে',
      'আমি মনে করি প্রশিক্ষণ আরও দরকার কমা বিশেষ করে তরুণীদের জন্য দাঁড়ি'],
    en: ['we started the meeting at ten', 'the women group discussed savings', 'i think the project helped a lot'],
  };
  let counter = 0;
  window.__mockLog = [];
  class MockSR {
    constructor() { this.lang = 'en-US'; this.continuous = false; this.interimResults = false; this.maxAlternatives = 1; this._on = false; this._timers = []; window.__mockSR = this; }
    start(track) {
      if (this._on) throw new DOMException('already started', 'InvalidStateError');
      if (window.__noFeed && track) throw new DOMException('this Chrome only listens to microphones', 'InvalidStateError');
      if (track !== undefined && track !== null && (!(track instanceof MediaStreamTrack) || track.readyState !== 'live')) throw new DOMException('bad track', 'InvalidStateError');
      this._on = true; this._track = track || null;
      window.__mockLog.push(['start', this.lang, !!track, track ? track.readyState : null]);
      this._t(() => { this.onstart && this.onstart(); this.onaudiostart && this.onaudiostart(); }, 30);
      this._next(300);
    }
    _t(fn, ms) { this._timers.push(setTimeout(fn, ms)); }
    _next(ms) {
      this._t(() => {
        if (!this._on || window.__mockSilent) { if (this._on) this._next(500); return; }
        const list = PH[this.lang.startsWith('bn') ? 'bn' : 'en'];
        const phrase = list[counter++ % list.length];
        const words = phrase.split(' ');
        this._pending = phrase;
        this._emit(words.slice(0, Math.ceil(words.length / 2)).join(' '), false);
        this._t(() => { if (this._on && this._pending) this._emit(phrase, false); }, 250);
        this._t(() => { if (!this._on || !this._pending) return; this._pending = null; this._emit(phrase, true); this._next(window.__mockGap || 700); }, window.__mockHold || 550);
      }, ms);
    }
    _emit(text, isFinal) {
      const alt = { transcript: text, confidence: 0.9 };
      const res = { isFinal, length: 1, 0: alt, item: () => alt };
      this.onresult && this.onresult({ resultIndex: 0, results: { length: 1, 0: res, item: () => res } });
    }
    stop() {
      if (!this._on) return;
      window.__mockLog.push(['stop']);
      const p = this._pending; this._pending = null; this._timers.forEach(clearTimeout); this._timers = [];
      setTimeout(() => { if (p) this._emit(p, true); this._on = false; this.onend && this.onend(); }, 60);
    }
    abort() { this._timers.forEach(clearTimeout); this._on = false; setTimeout(() => this.onend && this.onend(), 10); }
  }
  window.SpeechRecognition = MockSR; window.webkitSpeechRecognition = MockSR;
  window.__forceEnd = () => { const s = window.__mockSR; if (s && s._on) { s._timers.forEach(clearTimeout); s._on = false; s._pending = null; s.onend && s.onend(); } };
  window.__forceNetErr = () => { const s = window.__mockSR; if (s && s._on) { s._timers.forEach(clearTimeout); s._on = false; s._pending = null; s.onerror && s.onerror({ error: 'network' }); s.onend && s.onend(); } };
})();
