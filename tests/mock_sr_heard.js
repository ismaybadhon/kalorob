// SPDX-FileCopyrightText: 2026 Md Ismay Azam Badhon
// SPDX-License-Identifier: GPL-3.0-or-later
// A stand-in for Chrome's speech service that really listens: the offline engine writes down what the track carries.
// It behaves like the real one did on 24 December 2026 (Chrome 159): several sessions at a time are fine, sound may
// arrive faster than it was spoken, 8 seconds of silence end a session, and after 1 MB of sound (33 s) it simply says
// nothing any more. Sometimes it forgets a sentence whose words it had already shown: the finished sentence is empty.
// window.__sr = { limit, deaf: { n, after }, forget: [{ n, from, to }], net, slow } says when (n: number of the session); slow: a
// line that carries only twice the speed of talking.
(() => {
  const W = window.__sr = { limit: 524288, deaf: null, forget: null, net: false, slow: false, log: [] }, wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const api = async (p, o = {}) => (await fetch(p, { method: 'POST', ...o, headers: { 'X-KL-Token': document.querySelector('meta[name=kl-token]').content, ...(o.headers || {}) } })).json();
  class SR {
    start(track) {
      if (!(track instanceof MediaStreamTrack) || track.readyState !== 'live') throw new DOMException('needs a live track', 'InvalidStateError');
      this.on = true; this.n = 0; this.buf = []; this.bn = 0; this.loud = 0; this.work = Promise.resolve();
      this.i = { no: W.log.length, t0: performance.now(), heard: 0, end: null, why: null, answers: 0, forgot: 0 }; W.log.push(this.i);
      if (W.net) { setTimeout(() => this.over('network'), 400); return; }
      this.read(track);
    }
    async read(track) {
      const rd = new MediaStreamTrackProcessor({ track, maxBufferSize: 4000 }).readable.getReader(); this.rd = rd;
      for (;;) {
        const { value: d, done } = await rd.read().catch(() => ({ done: true })); if (done) break;
        const f = new Float32Array(d.numberOfFrames); d.copyTo(f, { planeIndex: 0, format: 'f32-planar' }); const rate = d.sampleRate; d.close();
        if (!this.on) break;
        if (rate !== 16000) { W.log.push({ wrong: rate }); break; }
        if (!this.n && this.onstart) this.onstart({}); if (!this.n && this.onaudiostart) this.onaudiostart({});
        this.n += f.length; this.i.heard = this.n / 16000;
        if (W.net) { this.over('network'); break; }
        const deaf = W.deaf && W.deaf.n === this.i.no && this.n > W.deaf.after * 16000;
        if (this.n > W.limit || deaf) { this.gone = true; continue; }
        for (const v of f) if (Math.abs(v) > 0.02) this.loud++;
        if (this.n > 8 * 16000 && this.loud < 400) { this.over('no-speech'); break; }
        this.buf.push(f); this.bn += f.length; if (this.bn >= 3200) { this.bn = 0; this.hear(); }
      }
    }
    hear() { // everything that has arrived goes to the engine at once
      this.work = this.work.then(async () => {
        const part = this.buf.splice(0, W.slow ? 20 : 1e9); if (!part.length) return;
        const pcm = new Int16Array(part.reduce((n, f) => n + f.length, 0)); let k = 0; for (const f of part) for (const v of f) pcm[k++] = Math.max(-1, Math.min(1, v)) * 32767;
        if (!this.sid) this.sid = (await api('/api/asr/start', { body: '{}' })).sid; const r = await api('/api/asr/feed?sid=' + this.sid, { body: pcm.buffer });
        if (W.slow) await wait(60); setTimeout(() => { if (this.on || this.closing) this.say(r); }, 80);
      }).catch(() => {});
    }
    say(r) {
      const F = W.forget || [], no = this.i.no, out = (r.finals || []).map((f) => Object.assign([{ transcript: F.some((x) => x.n === no && f.e / 16000 > x.from && f.e / 16000 < x.to) && ++this.i.forgot ? '' : ' ' + f.text }], { isFinal: true })); if (r.text) out.push(Object.assign([{ transcript: ' ' + r.text }], { isFinal: false }));
      if (out.length && this.onresult) { this.i.answers++; this.onresult({ resultIndex: 0, results: out }); }
    }
    over(why) { if (!this.on) return; this.on = false; this.i.end = performance.now(); this.i.why = why; if (this.onerror) this.onerror({ error: why }); if (this.onend) this.onend({}); this.drop(); }
    drop() { this.work.then(() => this.sid && api('/api/asr/stop?sid=' + this.sid)).catch(() => {}); }
    stop() {
      if (!this.on) return; this.on = false; this.closing = true; if (!this.gone) this.hear();
      this.work.then(async () => { await wait(90); if (this.sid && !this.gone) { const r = await api('/api/asr/stop?sid=' + this.sid); this.say({ finals: r.finals.concat(r.text ? [{ text: r.text }] : []) }); } else if (this.sid) this.drop(); this.i.end = performance.now(); this.i.why = 'stop'; if (this.onend) this.onend({}); });
    }
    abort() { if (!this.on) return; this.on = false; this.i.end = performance.now(); this.i.why = 'abort'; this.drop(); setTimeout(() => this.onend && this.onend({}), 10); }
  }
  window.SpeechRecognition = window.webkitSpeechRecognition = SR;
})();
