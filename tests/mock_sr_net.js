// SPDX-FileCopyrightText: 2026 Md Ismay Azam Badhon
// SPDX-License-Identifier: GPL-3.0-or-later
// Chrome's speech service with a bad connection: fails with "network" until window.__netok is true; then "hears" nothing.
(() => {
  class SR { constructor() { this.t = 0; }
    start(track) { window.__srStarts = (window.__srStarts || 0) + 1; this.on = true; setTimeout(() => this.on && this.onstart && this.onstart({}), 30);
      this.t = setTimeout(() => { if (!this.on) return; if (window.__netok) { if (window.__say) { this.onresult && this.onresult({ resultIndex: 0, results: [Object.assign([{ transcript: window.__say }], { isFinal: true })] }); window.__say = ''; } return; } this.onerror && this.onerror({ error: 'network' }); this.on = false; this.onend && this.onend({}); }, window.__srFail || 1200); }
    stop() { if (!this.on) return; this.on = false; clearTimeout(this.t); setTimeout(() => this.onend && this.onend({}), 20); } abort() { this.stop(); } }
  window.SpeechRecognition = window.webkitSpeechRecognition = SR;
})();
