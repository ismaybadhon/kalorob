// SPDX-FileCopyrightText: 2026 Md Ismay Azam Badhon
// SPDX-License-Identifier: GPL-3.0-or-later
// A stand-in for Chrome's speech service that knows the script of the talk: window.__SCRIPT__ = [{ s, e }] (seconds). The words of a line
// are spread over its time. Every session hears the words in the stretch of sound that the program has given to it, and answers as late as
// the real service does: 0.95 s of sound, or 1.4 s when sound comes faster than it was spoken. Where in the sound the talk stands is
// found from its loudness. window.__ON_TALK__ (optional) starts the talk; the test calls __talk().
(() => {
  const WORDS = 'সবাই মিলে একটু একটু করে নিজের কথা বলছেন আর বাকিরা মন দিয়ে শুনছেন এরপর পরের জন বলবেন'.split(' '), RATE = 16000;
  const lines = (window.__SCRIPT__ || []).map((l, i) => { const w = ['লাইন', String(i + 1)]; while (w.join(' ').length < (l.e - l.s) * 13) w.push(WORDS[(i + w.length) % WORDS.length]); return { s: l.s, e: l.e, w }; });
  const words = lines.flatMap((l, i) => l.w.map((t, k) => ({ t, line: i, at: l.s + (l.e - l.s) * (k + 0.5) / l.w.length })));
  const eng = () => window.__KL && window.__KL.ENG.chrome;
  let from = null, zero = null, fitted = 0, rise = 0, first = 0;
  window.__talk = () => { from = Math.floor(eng().ring.pos / 320) * 320 - (window.__ON_TALK__ ? 0 : RATE); if (window.__ON_TALK__) window.__ON_TALK__(); };
  const level = (r, p) => { let s = 0; for (let i = 0; i < 320; i++) { const v = r.buf[(p + i) % r.N]; s += v * v; } return 10 * Math.log10(s / 320 + 1e-12); };
  function origin() { // the place in the sound where the talk is at 0 s
    const r = eng().ring; if (from == null) return null;
    if (zero == null) {
      if (window.__ON_TALK__) { // the room of the talk is louder than what was there before
        for (; from + 960 <= r.pos; from += 320) if ([0, 320, 640].every((k) => level(r, from + k) > -55)) { zero = from; fitted = r.pos; break; }
      } else { // the first line: quiet before it, loud from there on
        const L = lines[0].s * RATE, mean = (p, q) => { let x = 0, n = 0; for (; p < q; p += 320) if (p >= 0) { x += level(r, p); n++; } return n ? x / n : -60; };
        for (; from + L + 0.6 * RATE <= r.pos; from += 320) { const q = mean(from + L + 640, from + L + 0.6 * RATE) - mean(from + L - 0.8 * RATE, from + L - 640); if (q > rise) { rise = q; first = from; } if (rise > 10 && from > first + 0.2 * RATE) { zero = first; fitted = r.pos; break; } }
      }
      return zero;
    }
    if (r.pos - fitted > 15 * RATE) { // the best fit of loud and quiet to the script, over the last 25 seconds
      fitted = r.pos; const a = Math.max(zero, r.pos - 25 * RATE), n = Math.floor((r.pos - a) / 320), e = Array.from({ length: n }, (_, i) => level(r, a + i * 320)); let best = -1e9, by = 0;
      for (let d = -30; d <= 30; d++) { let x = 0, nx = 0, y = 0, ny = 0; for (let i = 0; i < n; i++) { const t = (a + (i + 0.5 - d) * 320 - zero) / RATE; if (lines.some((l) => t > l.s && t < l.e)) { x += e[i]; nx++; } else { y += e[i]; ny++; } } const q = x / Math.max(1, nx) - y / Math.max(1, ny); if (q > best) { best = q; by = d; } }
      zero += by * 320; (window.__mockFit = window.__mockFit || []).push([+(zero / RATE).toFixed(2), by * 20]);
    }
    return zero;
  }
  class SR {
    start(track) {
      if (!(track instanceof MediaStreamTrack) || track.readyState !== 'live') throw new DOMException('needs a live track', 'InvalidStateError');
      this.on = true; this.done = -1; this.timer = setInterval(() => this.hear(), 50); setTimeout(() => { if (this.onstart) this.onstart({}); if (this.onaudiostart) this.onaudiostart({}); }, 20);
    }
    hear(end) {
      const E = eng(), s = E && [...E.list, ...E.mends.map((m) => m.s)].find((x) => x && x.sr === this), z = s && origin(); if (!s || z == null) return;
      const a = (s.a - z) / RATE, fed = (s.fed - z) / RATE, h = end ? 1e9 : fed + (s.tail ? (Date.now() - s.tail) / 1000 : 0) - (s.mend ? 1.4 : 0.95), out = []; let now = null;
      for (let i = this.done + 1; i < words.length; i++) {
        const w = words[i]; if (w.at < a) continue; if (w.at > Math.min(h, fed)) break;
        if (!now || now.line !== w.line) { now = { line: w.line, w: [], i }; out.push(now); } now.w.push(w.t); now.i = i;
      }
      const res = out.map((o) => { const fin = end || h > lines[o.line].e + 0.1 || (words[o.i + 1] && words[o.i + 1].line !== o.line && h > lines[o.line].e); if (fin) this.done = o.i; return Object.assign([{ transcript: ' ' + o.w.join(' ') }], { isFinal: !!fin }); });
      const key = JSON.stringify(res.map((r) => [r[0].transcript, r.isFinal])); if (res.length && key !== this.key && this.onresult) { this.key = key; this.onresult({ resultIndex: 0, results: res }); }
    }
    stop() { if (!this.on) return; this.on = false; setTimeout(() => { this.hear(true); clearInterval(this.timer); if (this.onend) this.onend({}); }, 90); }
    abort() { if (!this.on) return; this.on = false; clearInterval(this.timer); setTimeout(() => this.onend && this.onend({}), 10); }
  }
  window.SpeechRecognition = window.webkitSpeechRecognition = SR;
})();
