// SPDX-FileCopyrightText: 2026 Md Ismay Azam Badhon
// SPDX-License-Identifier: GPL-3.0-or-later
/* =====================================================================
   Where the sound comes from, besides the laptop's own microphone:
   1. Phones as microphones: the "কলরব মাইক" Android app (Kalorob-Mic.apk).
   2. Online meetings: what the computer plays (Zoom, Meet, Teams), see SystemLink below.
   Several phones can be connected at once (plus, optionally, the laptop mic).
   Each phone streams 16-bit mono audio; Kalorob.exe relays it (/api/phone/stream).
   A mixer (AudioWorklet) lines the streams up in time and, moment by moment, plays the
   source that hears the current speaker best — with a short crossfade. The result is one
   ordinary audio track that the recorder, speech engine and voice fingerprints use.
   ===================================================================== */
const MIX_WORKLET = `
const FR = Math.round(sampleRate / 100);           // 10 ms frames
const SYS = 'system';                              // the computer's own sound: always added, never chosen
class Mix extends AudioWorkletProcessor {
  constructor() {
    super();
    this.ch = new Map(); this.act = null; this.prev = null; this.fx = 1;
    this.FADE = Math.round(sampleRate * 0.03);
    this.pre = Math.round(sampleRate * 0.5); this.max = Math.round(sampleRate * 1.5);
    this.win = 0; this.cand = null; this.frameN = 0; this.fi = 0; this.sw = 0; this.solo = 0;
    this.gate = 1; this.hold = 0; this.echo = -20; this.sh = new Float32Array(20).fill(-120); this.si = 0; this.talk = false;
    this.port.onmessage = (e) => this.msg(e.data);
  }
  mk(id) { return { id, q: [], qi: 0, buf: 0, run: false, skip: 0, hold: 0, under: 0, drop: 0, avail: false, ok: false,
    x: new Float32Array(128), k: new Float32Array(128), es: 0, env: new Float32Array(10), noise: -60, score: -99, cur: -120, quiet: 0 }; }
  msg(d) {
    const c = this.ch.get(d.id);
    if (d.cmd === 'b') { if (c) { c.q.push(d); c.buf += d.p.length; c.noise = d.n; } }
    else if (d.cmd === 'add') { if (!c) this.ch.set(d.id, this.mk(d.id)); }
    else if (d.cmd === 'del') { this.ch.delete(d.id); if (this.act === d.id) this.act = null; if (this.prev === d.id) { this.prev = null; this.fx = 1; } }
    else if (d.cmd === 'reset') { if (c) { c.q = []; c.qi = 0; c.buf = 0; c.run = false; c.ok = false; } }
    else if (d.cmd === 'shift') { if (c) { if (d.n > 0) c.skip += d.n; else c.hold -= d.n; } }
    else if (d.cmd === 'ok') { if (c) c.ok = true; }
  }
  ahead(c, k0, n) { // loudness a little ahead of the play position (the queues hold the near future)
    const a = Math.min(k0, c.q.length - 1); if (a < 0) return -120;
    let s = 0, m = 0;
    for (let k = a; k < Math.min(c.q.length, a + n); k++) { s += c.q[k].e; m++; }
    return m ? s / m : -120;
  }
  onset(c, n) { for (let k = 0; k < Math.min(n, c.q.length); k++) if (c.q[k].e > c.q[k].n + 12) return k; return -1; }
  pull(c, n) {
    const out = c.x; let k = 0;
    const shiftOk = (c.id !== this.act && c.id !== this.prev) || c.score < 6;
    if (shiftOk) while (c.hold > 0 && k < n) { out[k++] = 0; c.hold--; }
    if (!c.run) {
      if (c.buf >= this.pre) c.run = true;
      else { out.fill(0, k); c.avail = false; return; }
    }
    if (shiftOk && c.skip > 0) {
      let s = Math.min(c.skip, Math.max(0, c.buf - Math.round(sampleRate * 0.1)));
      while (s > 0 && c.q.length) {
        const b = c.q[0], m = Math.min(s, b.p.length - c.qi);
        c.qi += m; c.buf -= m; c.skip -= m; s -= m;
        if (c.qi >= b.p.length) { c.q.shift(); c.qi = 0; }
      }
    }
    while (k < n) {
      if (!c.q.length) { out.fill(0, k); c.run = false; c.ok = false; c.under++; c.avail = false; return; }
      const b = c.q[0];
      if (c.qi === 0 && c.buf > this.max && b.q) { c.q.shift(); c.buf -= b.p.length; c.drop += b.p.length; continue; }
      const m = Math.min(n - k, b.p.length - c.qi);
      out.set(b.p.subarray(c.qi, c.qi + m), k); c.k.fill(1 / (b.g || 1), k, k + m); k += m; c.qi += m; c.buf -= m;
      if (c.qi >= b.p.length) { c.q.shift(); c.qi = 0; }
    }
    c.avail = true;
  }
  // Pick the source to play. Main rule: in the pause before someone speaks, look ahead to the first
  // 80 ms of the coming sentence in every source and take the one that hears it most clearly
  // (the direct sound of the nearest phone arrives before the room echo evens things out).
  choose() {
    let okAvail = 0;
    for (const c of this.ch.values()) { c.score = c.avail && c.q.length ? this.ahead(c, 12, 5) - c.q[0].n : -99; if (c.id !== SYS && c.avail && c.ok) okAvail++; }
    const elig = [];
    for (const c of this.ch.values()) if (c.id !== SYS && c.avail && (!okAvail || c.ok)) elig.push(c);
    const A = this.act ? this.ch.get(this.act) : null;
    if (!elig.length) { if (A && !A.avail) this.to(null); return; }
    if (!A || !A.avail) { let b = elig[0]; for (const c of elig) if (c.score > b.score) b = c; this.to(b.id); return; }
    const an = A.q.length ? A.q[0].n : A.noise;
    if (A.cur > an + 12) { A.quiet = 0; this.decided = false; } else if (A.cur < an + 6) A.quiet = (A.quiet || 0) + 1;
    if (A.quiet >= 8) {
      if (this.decided || elig.length < 2) return;
      let K = 99;
      for (const c of elig) { const k = this.onset(c, 40); if (k >= 0 && k < K) K = k; }
      const W = 8;
      if (K === 99 || !elig.every((c) => c.q.length >= K + W)) return;
      let best = null, bs = -999, as = -999;
      for (const c of elig) {
        let s = 0; for (let k = K; k < K + W; k++) s += c.q[k].e;
        s = s / W - c.q[Math.max(0, K - 3)].n;   // background measured just before the sentence starts
        if (c === A) as = s;
        if (s > bs) { bs = s; best = c; }
      }
      this.decided = true;
      if (best !== A && bs >= as + 0.5) this.to(best.id);
      return;
    }
    // in the middle of a sentence only a much clearer source takes over (overlapping talk)
    let best = null;
    for (const c of elig) if (!best || c.score > best.score) best = c;
    if (best !== A && best.score > 6 && best.score > A.score + 8) {
      if (this.cand !== best.id) { this.cand = best.id; this.win = 0; }
      this.win += 10;
      if (this.win >= 200) this.to(best.id);
    } else { this.cand = null; this.win = 0; }
  }
  // The computer's sound (the others in an online meeting) is added to the room's sound. If it also comes out of
  // loudspeakers, the microphone hears it a second time; so while the others talk, the microphone is only let
  // through when it is clearly louder than that echo. How loud the echo is, is learned all the time (with a headset: nothing).
  echoGate() {
    const s = this.ch.get(SYS), a = this.act ? this.ch.get(this.act) : null;
    this.talk = false;
    if (!s || !s.avail || !s.q.length) { this.hold = 1; return; }
    this.sh[this.si] = s.cur; this.si = (this.si + 1) % this.sh.length;
    let l = -120; for (const v of this.sh) if (v > l) l = v;
    for (let k = 0; k < Math.min(12, s.q.length); k++) if (s.q[k].e > l) l = s.q[k].e;
    this.talk = l > -58 && l > s.q[0].n + 10;
    if (!a || !a.avail || !a.q.length || !this.talk) { this.hold = 1; return; }
    const m = Math.max(a.cur, this.ahead(a, 0, 4)), d = m - l;
    this.echo = Math.max(-60, Math.min(6, this.echo + (d > this.echo ? 0.15 : -0.15)));   // follows the middle of what it sees
    if (d > this.echo + 10 && m > a.q[0].n + 8) this.hold = 30; else if (this.hold > 0) this.hold--;
  }
  to(id) {
    if (id === this.act) return;
    this.prev = this.act; this.act = id; this.fx = this.prev ? 0 : 1; this.cand = null; this.win = 0; this.sw++;
  }
  process(inputs, outputs) {
    const out = outputs[0][0], n = out.length;
    for (const c of this.ch.values()) this.pull(c, n);
    const A = this.act ? this.ch.get(this.act) : null, P = this.prev ? this.ch.get(this.prev) : null, S = this.ch.get(SYS);
    for (let i = 0; i < n; i++) {
      let v = 0;
      if (this.fx < 1 && P) {
        const t = this.fx * 1.5707963;
        v = (A ? A.x[i] * Math.sin(t) : 0) + P.x[i] * Math.cos(t);
        this.fx = Math.min(1, this.fx + 1 / this.FADE);
        if (this.fx >= 1) this.prev = null;
      } else if (A) v = A.x[i];
      if (S) {
        this.gate = this.hold > 0 ? Math.min(1, this.gate + 1 / (sampleRate * 0.01)) : Math.max(0, this.gate - 1 / (sampleRate * 0.06));
        v = Math.max(-1, Math.min(1, v * this.gate + S.x[i]));
      }
      out[i] = v;
      for (const c of this.ch.values()) { const u = c.x[i] * c.k[i]; c.es += u * u; }   // loudness as the microphone heard it
      if (++this.frameN === FR) {
        this.frameN = 0;
        for (const c of this.ch.values()) { const v = 10 * Math.log10(c.es / FR + 1e-12); c.cur = c.avail ? v : -120; c.env[this.fi] = c.avail ? v : NaN; c.es = 0; }
        this.choose(); this.echoGate();
        if (++this.fi === 10) { this.fi = 0; this.report(); }
      }
    }
    return true;
  }
  report() {
    const ch = [];
    for (const c of this.ch.values()) ch.push({ id: c.id, buf: c.buf, under: c.under, drop: c.drop, avail: c.avail, ok: c.ok, score: c.score, env: c.env.slice(0), pend: c.skip - c.hold });
    this.port.postMessage({ act: this.act, sw: this.sw, talk: this.talk && this.hold <= 0, room: this.gate > 0.5 && !!this.act && this.ch.has(this.act) && this.ch.get(this.act).score > 9, echo: this.echo, ch });
  }
}
class Cap extends AudioWorkletProcessor {
  constructor() { super(); this.b = new Float32Array(FR); this.n = 0; }
  process(i) { const c = i[0] && i[0][0]; if (c) { for (let k = 0; k < c.length; k++) { this.b[this.n++] = c[k]; if (this.n === FR) { this.port.postMessage(this.b.slice(0)); this.n = 0; } } } return true; }
}
registerProcessor('kl-mix', Mix); registerProcessor('kl-cap', Cap);`;
let _mixURL = null;
const mixWorkletURL = () => _mixURL || (_mixURL = moduleURL(MIX_WORKLET));
const toAsciiDigits = (s) => String(s || '').replace(/[০-৯]/g, (d) => String(BN_DIGITS.indexOf(d))).replace(/[^0-9.]/g, '');
const MAX_PHONES = 6;

/* ---------- the mixer: one audio graph shared by all sources ---------- */
const MIX = {
  ctx: null, node: null, dest: null, keep: null, rate: 48000, FR: 480, active: null, switches: 0, stats: new Map(),
  hist: new Map(), lastEst: 0, joined: new Map(), shifts: new Map(), building: null, sysTalk: false, echo: 0, sides: [],
  ensure() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {}); return Promise.resolve(); }
    if (!this.building) {
      this.building = (async () => {
        const AC = window.AudioContext || window.webkitAudioContext;
        let ctx;
        try { ctx = new AC({ sampleRate: 48000, latencyHint: 'playback' }); } catch { ctx = new AC({ latencyHint: 'playback' }); }
        if (ctx.state === 'suspended') { try { await ctx.resume(); } catch { /* needs a click first */ } }
        await ctx.audioWorklet.addModule(mixWorkletURL());
        const node = new AudioWorkletNode(ctx, 'kl-mix', { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [1] });
        node.port.onmessage = (e) => this.onReport(e.data);
        const dest = ctx.createMediaStreamDestination();
        dest.channelCount = 1;
        node.connect(dest);
        const mute = ctx.createGain(); mute.gain.value = 0;
        node.connect(mute); mute.connect(ctx.destination);
        this.ctx = ctx; this.node = node; this.dest = dest; this.rate = ctx.sampleRate; this.FR = Math.round(ctx.sampleRate / 100);
      })().finally(() => { this.building = null; });
    }
    return this.building;
  },
  add(id) { if (!this.node) return; this.node.port.postMessage({ cmd: 'add', id }); this.joined.set(id, Date.now()); this.hist.delete(id); this.shifts.set(id, 0); this.clock(); },
  del(id) { if (this.node) this.node.port.postMessage({ cmd: 'del', id }); this.joined.delete(id); this.hist.delete(id); this.stats.delete(id); this.shifts.delete(id); this.clock(); },
  clock() { // the real clock, but only while something is connected: it keeps the computer awake
    if (this.joined.size && !this.keep) this.keep = keepClock(this.ctx); else if (!this.joined.size && this.keep) { this.keep.stop(); this.keep.disconnect(); this.keep = null; }
  },
  reset(id) { if (this.node) this.node.port.postMessage({ cmd: 'reset', id }); this.hist.delete(id); },
  push(id, p, e, n, q, g) { if (this.node) this.node.port.postMessage({ cmd: 'b', id, p, e, n, q, g }, [p.buffer]); },
  shift(id, n) { if (this.node && n) { this.node.port.postMessage({ cmd: 'shift', id, n }); this.shifts.set(id, (this.shifts.get(id) || 0) + n); } },
  ok(id) { if (this.node) this.node.port.postMessage({ cmd: 'ok', id }); },
  micStream() { if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume().catch(() => {}); return new MediaStream([this.dest.stream.getAudioTracks()[0].clone()]); },
  track() { return this.dest ? this.dest.stream.getAudioTracks()[0].clone() : null; },
  // Online meeting: did this stretch come from the computer ('o') or from the microphones in the room ('r')?
  sideOf(t0, t1) {
    let o = 0, r = 0;
    for (let i = this.sides.length - 1; i >= 0 && this.sides[i][0] > t0; i--) if (this.sides[i][0] < t1) { if (this.sides[i][1] > 0) o++; else r++; }
    return o + r < 4 ? null : o > 3 * r ? 'o' : r > 3 * o ? 'r' : null;
  },
  activeBuf() { let b = 0; for (const id of [this.active, 'system']) { const s = this.stats.get(id); if (s && s.buf > b) b = s.buf; } return b; },
  async drain(ms) { await sleep(Math.min(ms, this.activeBuf() / this.rate * 1000 + 150)); }, // before stopping, let what is still in the buffer reach the recorder
  onReport(d) {
    const before = this.active + this.sysTalk;
    this.active = d.act; this.switches = d.sw; this.sysTalk = !!d.talk; this.echo = d.echo;
    if (SYSSRC.on && REC.state === 'recording' && (d.talk || d.room)) { this.sides.push([CLOCK.now(), d.talk ? 1 : -1]); if (this.sides.length > 3000) this.sides.splice(0, 1500); }
    const a = d.ch.find((c) => c.id === d.act);
    if (a && !a.ok) this.ok(a.id);   // the source being played is the time reference for the others
    let reset = false;
    for (const c of d.ch) {
      const old = this.stats.get(c.id);
      if (old && old.pend && !c.pend) reset = true;                          // a waiting correction just happened
      if (old && (c.under !== old.under || c.drop !== old.drop)) this.hist.delete(c.id);   // its timing moved
      this.stats.set(c.id, c);
    }
    if (reset) this.hist.clear();
    for (const c of d.ch) {
      let h = this.hist.get(c.id);
      if (!h) { h = { a: new Float32Array(1500), n: 0 }; this.hist.set(c.id, h); }
      if (h.n + c.env.length > h.a.length) { h.a.copyWithin(0, h.n + c.env.length - h.a.length, h.n); h.n = h.a.length - c.env.length; }
      h.a.set(c.env, h.n); h.n += c.env.length;
    }
    if (before !== this.active + this.sysTalk) renderPhone();
    const now = Date.now();
    if (now - this.lastEst > 2000) { this.lastEst = now; this.align(); }
  },
  // How much later (in samples) source `id` hears the room than the source being played.
  measure(refId, id) {
    const A = this.hist.get(refId), B = this.hist.get(id);
    if (!A || !B) return null;
    const W = Math.min(800, A.n, B.n), L = 150;
    if (W < 450) return null;
    const prep = (h) => {
      const x = h.a.subarray(h.n - W, h.n), y = new Float32Array(W), m = new Uint8Array(W);
      let s = 0, k = 0;
      for (let i = 0; i < W; i++) if (Number.isFinite(x[i])) { s += x[i]; k++; }
      if (k < W * 0.6) return null;
      const mean = s / k;
      for (let i = 0; i < W; i++) { if (Number.isFinite(x[i])) { y[i] = x[i]; m[i] = 1; } else y[i] = mean; }
      const hp = new Float32Array(W); let acc = 0; const R = 25;   // remove slow level changes (±250 ms window)
      const pre = new Float64Array(W + 1); for (let i = 0; i < W; i++) pre[i + 1] = pre[i] + y[i];
      for (let i = 0; i < W; i++) { const a = Math.max(0, i - R), b = Math.min(W, i + R + 1); acc = (pre[b] - pre[a]) / (b - a); hp[i] = Math.max(-20, Math.min(20, y[i] - acc)) * m[i]; }
      return hp;
    };
    const a = prep(A), b = prep(B);
    if (!a || !b) return null;
    const r = new Float32Array(2 * L + 1);
    for (let lag = -L; lag <= L; lag++) {
      let sab = 0, saa = 0, sbb = 0;
      const i0 = Math.max(0, -lag), i1 = Math.min(W, W - lag);
      for (let i = i0; i < i1; i++) { const u = a[i], v = b[i + lag]; sab += u * v; saa += u * u; sbb += v * v; }
      r[lag + L] = saa > 0 && sbb > 0 ? sab / Math.sqrt(saa * sbb) : 0;
    }
    let bi = 0; for (let i = 1; i < r.length; i++) if (r[i] > r[bi]) bi = i;
    let second = -1; for (let i = 0; i < r.length; i++) if (Math.abs(i - bi) > 6 && r[i] > second) second = r[i];
    let frac = 0;
    if (bi > 0 && bi < r.length - 1) { const y0 = r[bi - 1], y1 = r[bi], y2 = r[bi + 1], den = y0 - 2 * y1 + y2; if (den < 0) frac = Math.max(-0.5, Math.min(0.5, 0.5 * (y0 - y2) / den)); }
    return { lag: (bi - L + frac) * this.FR, peak: r[bi], second };
  },
  align() {
    const A = this.active;
    if (!A || this.stats.size < 2) return;
    const sa = this.stats.get(A);
    if (!sa || sa.pend) return;   // a correction of the played source is still waiting for a pause
    for (const [id, st] of this.stats) {
      if (id === A || id === 'system' || !st.avail || st.pend) continue;
      const m = this.measure(A, id);
      const waited = Date.now() - (this.joined.get(id) || Date.now());
      if (!m || m.peak < 0.4 || m.peak - m.second < 0.06) {
        if (!st.ok && waited > 25000) this.ok(id);   // never sure (very quiet room): allow it anyway
        continue;
      }
      const d = Math.round(m.lag);
      if (Math.abs(d) < this.rate * 0.004) { if (!st.ok) this.ok(id); continue; }
      if (d > 0) { // `id` is late: skip ahead in it, or (if it has too little buffered) wait on the played source
        const can = Math.max(0, Math.round(st.buf - this.rate * 0.15));
        if (can >= d) this.shift(id, d);
        else { if (can > 0) this.shift(id, can); this.shift(A, -(d - can)); this.hist.clear(); this.ok(id); return; }
      } else this.shift(id, d);
      this.hist.delete(id);
      this.ok(id);
    }
  },
};

/* ---------- sound from Kalorob.exe ----------
   Over a WebSocket: some virus scanners hold back the first five seconds of an ordinary answer that has no end, and
   Chrome allows only six such answers at a time. If a WebSocket cannot be opened, an ordinary answer has to do.
   Gives what fetch() gives, as far as it is used here. */
let noSocket = false;
function openSound(path, signal) {
  const plain = () => fetch(path, { headers: { 'X-KL-Token': TOKEN }, signal, cache: 'no-store' });
  if (noSocket) return plain();
  return new Promise((res, rej) => {
    const ws = new WebSocket(`ws://${location.host}${path}${path.includes('?') ? '&' : '?'}t=${TOKEN}`), q = [];
    ws.binaryType = 'arraybuffer';
    let wake = null, over = false, told = false;
    const give = () => { if (wake && (q.length || over)) { const w = wake; wake = null; w(q.length ? { value: q.shift(), done: false } : { value: undefined, done: true }); } };
    const instead = () => { if (told) return; told = true; clearTimeout(late); try { ws.close(); } catch { /* ignore */ } if (signal.aborted) rej(new Error('aborted')); else plain().then((r) => { noSocket = true; res(r); }, rej); };
    const late = setTimeout(() => { if (ws.readyState !== 1) instead(); }, 3000);
    ws.onmessage = (e) => {
      if (typeof e.data !== 'string') { q.push(new Uint8Array(e.data)); give(); return; }
      if (told) return; told = true; clearTimeout(late);
      const m = safeJSON(e.data) || { status: 502, info: {} };
      res({ ok: m.status === 200, status: m.status, headers: { get: (k) => m.info[k] || null }, json: async () => m.info,
        body: { getReader: () => ({ read: () => new Promise((r) => { wake = r; give(); }), cancel: async () => ws.close() }) } });
    };
    ws.onclose = () => { over = true; give(); if (!told) { if (ws.opened) { told = true; clearTimeout(late); rej(new Error('closed')); } else instead(); } };
    ws.onopen = () => { ws.opened = true; };
    signal.addEventListener('abort', () => { over = true; q.length = 0; ws.close(); give(); if (!told) { told = true; clearTimeout(late); rej(new Error('aborted')); } });
  });
}

/* ---------- one connected phone ---------- */
class PhoneLink {
  constructor(dev) {
    this.dev = dev; this.st = 'off'; this.err = ''; this.want = false; this.gen = 0; this.ctrl = null;
    this.next = -1; this.session = ''; this.everLive = false; this.lastData = 0; this.level = 0; this.noise = -60;
    this.received = 0; this.lastScan = 0; this.pend = new Float32Array(480); this.pn = 0; this.rs = null; this.startFrom = 0;
    this.raw = false; this.agc = new SrcAgc();
  }
  get id() { return this.dev.id; }
  start() { this.want = true; this.gen++; this.st = 'connecting'; this.err = ''; PHONES.emit(); this.loop(this.gen); }
  stop() { this.want = false; this.gen++; try { if (this.ctrl) this.ctrl.abort(); } catch { /* ignore */ } this.st = 'off'; }
  fail(kind) { this.want = false; this.gen++; this.st = 'error'; this.err = kind; PHONES.emit(); }
  waitLive(ms) {
    return new Promise((res) => {
      const t0 = Date.now();
      const chk = () => { if (this.st === 'live') res(true); else if (this.st === 'error' || !this.want || Date.now() - t0 > ms) res(false); else setTimeout(chk, 100); };
      chk();
    });
  }
  async rescan() { // the phone may have a new address (Wi-Fi gave it another one)
    this.lastScan = Date.now();
    const p = (await PHONES.scan(this.dev.ip)).find((x) => x.id === this.dev.id);
    if (p && (p.ip !== this.dev.ip || p.port !== this.dev.port)) { this.dev.ip = p.ip; this.dev.port = p.port; PHONES.save(); }
  }
  async loop(gen) {
    let backoff = 400, fails = 0;
    while (this.want && gen === this.gen) {
      const ctrl = new AbortController(); this.ctrl = ctrl;
      const d = this.dev;
      const resume = PHONES.links.size <= 1 && !LAPSRC.on;   // with other mics live, just rejoin live
      let resp = null;
      try {
        const q = `ip=${enc(d.ip)}&port=${d.port}&code=${enc(d.code)}&from=${resume ? this.next : -1}&session=${enc(resume ? this.session : '')}`;
        resp = await openSound('/api/phone/stream?' + q, ctrl.signal);
      } catch { resp = null; }
      if (gen !== this.gen || !this.want) { try { ctrl.abort(); } catch { /* ignore */ } return; }
      if (resp && (resp.status === 403 || resp.status === 429)) {
        const j = await resp.json().catch(() => ({}));
        if (j.error === 'token') { staleToken(); this.fail('token'); return; }
        this.fail(resp.status === 429 ? 'locked' : 'code'); return;
      }
      if (!resp || !resp.ok || !resp.body) {
        fails++;
        const s = this.everLive ? 'lost' : 'connecting';
        if (this.st !== s) { this.st = s; PHONES.emit(); }
        if (!this.everLive && fails >= 4) { this.fail('unreachable'); return; }
        if (fails >= 2 && Date.now() - this.lastScan > 8000) await this.rescan();
        await sleep(backoff); backoff = Math.min(backoff * 1.6, 3000);
        continue;
      }
      fails = 0; backoff = 400;
      const rate = +resp.headers.get('X-KL-Rate') || 48000, from = +resp.headers.get('X-KL-From') || 0, sess = resp.headers.get('X-KL-Session') || '';
      this.raw = resp.headers.get('X-KL-Raw') === '1';   // app 1.1 and newer send the sound without automatic volume
      const nm = resp.headers.get('X-KL-Name');
      if (nm && !d.label) { try { d.name = decodeURIComponent(nm.replace(/\+/g, ' ')); } catch { /* keep */ } }
      try { await MIX.ensure(); } catch (e) { console.warn('phone audio', e); this.fail('audio'); return; }
      this.rs = rate === MIX.rate ? null : { step: rate / MIX.rate, pos: 0, last: 0 };
      if (resume && sess && sess === this.session && this.next >= 0 && from > this.next) this.silence(Math.min(from - this.next, rate * 30));
      if (sess !== this.session) this.startFrom = from;
      this.session = sess; this.next = from;
      await this.pump(resp, ctrl, gen);
      if (gen !== this.gen || !this.want) return;
      this.st = 'lost'; PHONES.emit();
      await sleep(250);
    }
  }
  async pump(resp, ctrl, gen) { // read the sound until the connection drops or is no longer wanted
    this.st = 'live'; this.everLive = true; this.lastData = Date.now(); PHONES.emit();
    const wd = setInterval(() => { if (Date.now() - this.lastData > 4000) { try { ctrl.abort(); } catch { /* ignore */ } } }, 1000);
    const reader = resp.body.getReader();
    let carry = null;
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done || gen !== this.gen) break;
        this.lastData = Date.now();
        carry = this.feed(value, carry);
      }
    } catch { /* dropped or aborted */ }
    clearInterval(wd);
    try { reader.cancel().catch(() => {}); } catch { /* ignore */ }
  }
  feed(u8, carry) {
    let bytes = u8;
    if (carry) { const b = new Uint8Array(carry.length + u8.length); b.set(carry); b.set(u8, carry.length); bytes = b; }
    const n = bytes.length >> 1;
    const dv = new DataView(bytes.buffer, bytes.byteOffset, n * 2);
    for (let i = 0; i < n; i++) this.sample(dv.getInt16(i * 2, true) / 32768);
    this.next += n; this.received += n;
    return bytes.length & 1 ? bytes.slice(bytes.length - 1) : null;
  }
  sample(v) {
    if (!this.rs) { this.put(v); return; }
    const r = this.rs;   // simple linear resampler for phones that could not give 48 kHz
    while (r.pos <= 1) { this.put(r.last + (v - r.last) * r.pos); r.pos += r.step; }
    r.pos -= 1; r.last = v;
  }
  put(v) {
    this.pend[this.pn++] = v;
    if (this.pn === this.pend.length) { const p = this.pend; this.pend = new Float32Array(MIX.FR); this.pn = 0; pushBlock(this, p); }
  }
  silence(n) { const blk = MIX.FR; for (let k = 0; k < n; k += blk) pushBlock(this, new Float32Array(Math.min(blk, n - k)), true); }
}

/* ---------- online meetings: what the computer plays, i.e. the other people ----------
   Kalorob.exe takes it straight from Windows (/api/system/stream). Without the exe, or if Windows refuses, Chrome's own
   "share a tab or the screen, with sound" is used. No bot joins the meeting. */
let SYSTEM_OK = false;   // Kalorob.exe can hand over the computer's sound
class SystemLink extends PhoneLink {
  constructor() { super({ id: 'system', name: 'মিটিংয়ের শব্দ' }); this.raw = true; this.shared = null; this.node = null; this.heard = 0; }
  get on() { return this.st === 'live'; }
  async open() { // true when sound (or silence) is arriving
    if (this.on) return true;
    try { await MIX.ensure(); } catch { return false; }
    MIX.add(this.id); this.heard = 0; this.everLive = false; this.next = -1;
    if (SERVER && SYSTEM_OK) { this.start(); if (await this.waitLive(6000)) return true; this.stop(); }
    if (await this.share()) return true;
    this.close();
    return false;
  }
  close() {
    this.stop();
    if (this.node) { try { this.node.disconnect(); } catch { /* ignore */ } this.node = null; }
    if (this.shared) { this.shared.getTracks().forEach((t) => t.stop()); this.shared = null; }
    MIX.del(this.id); PHONES.emit();
  }
  async loop(gen) {
    while (this.want && gen === this.gen) {
      const ctrl = new AbortController(); this.ctrl = ctrl;
      let resp = null;
      try { resp = await openSound('/api/system/stream', ctrl.signal); } catch { resp = null; }
      if (gen !== this.gen || !this.want) { try { ctrl.abort(); } catch { /* ignore */ } return; }
      if (!resp || !resp.ok || !resp.body) {
        if (!this.everLive) { this.fail('system'); return; }
        if (this.st !== 'lost') { this.st = 'lost'; PHONES.emit(); }
        await sleep(1000); continue;
      }
      const rate = +resp.headers.get('X-KL-Rate') || 48000;
      this.rs = rate === MIX.rate ? null : { step: rate / MIX.rate, pos: 0, last: 0 };
      await this.pump(resp, ctrl, gen);
      if (gen !== this.gen || !this.want) return;
      this.st = 'lost'; PHONES.emit();
      await sleep(300);
    }
  }
  async share() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) return false;
    const r = await ask({ title: 'মিটিংয়ের শব্দ নিতে', ok: 'ঠিক আছে',
      text: 'এরপর Chrome জানতে চাইবে কী শেয়ার করবেন। মিটিং যে ট্যাবে চলছে সেটি বাছুন, অথবা Entire screen। জানালার নিচের “audio” লেখা সুইচটি চালু রাখুন। ছবি রেকর্ড হয় না, শুধু শব্দ।' });
    if (!r.ok) return false;
    let s;
    try { s = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 1 }, audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false }, systemAudio: 'include', selfBrowserSurface: 'exclude' }); }
    catch { return false; }
    const a = s.getAudioTracks()[0];
    if (!a) { s.getTracks().forEach((t) => t.stop()); toast('শব্দ শেয়ার হয়নি। আবার চেষ্টা করুন আর “audio” লেখা সুইচটি চালু রাখুন।', 'warn', [], 10000); return false; }
    this.shared = s;
    a.addEventListener('ended', () => { if (this.shared === s) { this.shared = null; this.st = 'lost'; PHONES.emit(); } });
    const src = MIX.ctx.createMediaStreamSource(new MediaStream([a]));
    this.node = new AudioWorkletNode(MIX.ctx, 'kl-cap', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1], channelCount: 1, channelCountMode: 'explicit' });
    this.node.port.onmessage = (e) => pushBlock(this, e.data);
    const mute = MIX.ctx.createGain(); mute.gain.value = 0;
    src.connect(this.node); this.node.connect(mute); mute.connect(MIX.ctx.destination);
    this.st = 'live'; this.everLive = true; PHONES.emit();
    return true;
  }
}
const mixedInput = () => CFG.input === 'phone' || CFG.input === 'meeting';
// Automatic volume, one per source: far voices are lifted, the hiss between sentences is not.
// It runs here, after the loudness was measured, so that the mixer still sees which phone is really nearest.
class SrcAgc {
  constructor() { this.gain = 2; this.noise = 0.004; this.g = 1; }
  run(p, rms) {
    this.noise = Math.max(0.0002, this.noise + (rms - this.noise) * (rms < this.noise ? 0.078 : 0.0001));
    if (rms > Math.max(this.noise * 2.5, 0.0015)) {
      const want = Math.max(1, Math.min(12, 0.08 / rms));
      this.gain += (want - this.gain) * (want < this.gain ? 0.29 : 0.015);
    }
    const g0 = this.g, g1 = Math.min(this.gain, Math.max(1, 0.016 / this.noise)), n = p.length;
    for (let i = 0; i < n; i++) { const v = p[i] * (g0 + (g1 - g0) * i / n), a = Math.abs(v); p[i] = a > 0.73 ? Math.sign(v) * Math.min(1, 0.73 + (a - 0.73) * 0.25) : v; }
    this.g = g1;
    return (g0 + g1) / 2;
  }
}
// Every source sends 10 ms blocks with their loudness and background level.
function pushBlock(src, p, keep) {
  let s = 0; for (let i = 0; i < p.length; i++) s += p[i] * p[i];
  const rms = Math.sqrt(s / (p.length || 1)), e = 20 * Math.log10(rms + 1e-6);
  if (!keep) { if (e < src.noise) src.noise += (e - src.noise) * 0.15; else src.noise += (e - src.noise) * 0.002; }
  if (src.id === 'system') { src.noise = Math.max(-90, src.noise); if (e > -55) src.heard = Date.now(); }
  const g = src.raw && !keep && CFG.autoGain !== false ? src.agc.run(p, rms) : 1;
  src.level = src.level * 0.85 + rms * g * 0.15;
  // A pause is what comes close to the quietest moment of the last seconds. Only pauses may be shortened (see "max" in the mixer).
  const f = src.floor || (src.floor = { n: 0, a: 0, b: 0 }); if (f.n++ % 300 === 0) { f.b = f.n > 1 ? f.a : e; f.a = e; } else if (e < f.a) f.a = e;
  MIX.push(src.id, p, e, src.noise, !keep && e < Math.max(src.raw ? -62 : -44, Math.min(f.a, f.b) + 5), g);
}

/* ---------- the laptop microphone as one more source (optional) ---------- */
const LAPSRC = {
  id: 'laptop', on: false, want: false, st: 'off', stream: null, src: null, node: null, opening: null, meet: false, level: 0, noise: -60,
  dev: { id: 'laptop', name: 'ল্যাপটপের মাইক' }, raw: true, agc: new SrcAgc(),
  // again: the microphone was lost and is being looked for, so say nothing if there is none yet
  start(again) { this.want = true; return this.opening || (this.opening = this.open(again).finally(() => { this.opening = null; })); },
  async open(again) {
    if (this.on) return true;
    try {
      await MIX.ensure();
      const others = SYSSRC.on || SYSSRC.want;   // a meeting is playing: ask Chrome to take the loudspeakers out of the microphone
      const base = { echoCancellation: others ? 'all' : false, noiseSuppression: !!CFG.noiseSup, autoGainControl: false, channelCount: 1 };
      let s = null;
      if (CFG.micId) { try { s = await navigator.mediaDevices.getUserMedia({ audio: { ...base, deviceId: { exact: CFG.micId } } }); } catch (e) { if (e.name !== 'OverconstrainedError' && e.name !== 'NotFoundError') throw e; if (!again) toast('বেছে নেওয়া মাইকটি পাওয়া যায়নি, Windows-এর সাধারণ মাইক ব্যবহার হচ্ছে', 'warn'); } }
      if (!s) s = await navigator.mediaDevices.getUserMedia({ audio: base });
      if (!this.want) { s.getTracks().forEach((t) => t.stop()); return false; }   // switched off while Windows was opening it
      this.stream = s; this.meet = !!others;
      s.getAudioTracks()[0].addEventListener('ended', () => { if (this.stream === s) this.gone(); });
      this.src = MIX.ctx.createMediaStreamSource(this.stream);
      this.node = new AudioWorkletNode(MIX.ctx, 'kl-cap', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1], channelCount: 1, channelCountMode: 'explicit' });
      this.node.port.onmessage = (e) => pushBlock(this, e.data);
      const mute = MIX.ctx.createGain(); mute.gain.value = 0;
      this.src.connect(this.node); this.node.connect(mute); mute.connect(MIX.ctx.destination);
      MIX.add(this.id);
      this.on = true; this.st = 'live'; PHONES.emit();
      return true;
    } catch (e) {
      const lost = again && this.want; this.stop();
      if (lost) { this.want = true; this.st = 'lost'; PHONES.emit(); } else micError(e);
      return false;
    }
  },
  // The headset was unplugged or its battery is empty: go on with another microphone, now or as soon as one is there.
  async gone() {
    if (!this.want) return;
    this.stop(); this.want = true; this.st = 'lost'; PHONES.emit();
    await sleep(700); this.back();
  },
  async back() { if (this.want && !this.on && !this.opening && this.st === 'lost' && await this.start(true)) toast('মাইক বদলেছে। এখন শুনছে: ' + (this.stream.getAudioTracks()[0].label || 'Windows-এর সাধারণ মাইক'), 'ok', [], 8000); },
  stop() {
    this.want = false;
    try { if (this.src) this.src.disconnect(); if (this.node) this.node.disconnect(); } catch { /* ignore */ }
    if (this.stream) this.stream.getTracks().forEach((t) => t.stop());
    if (this.on) MIX.del(this.id);
    this.stream = this.src = this.node = null; this.on = false; this.st = 'off';
  },
};

if (navigator.mediaDevices && navigator.mediaDevices.addEventListener) navigator.mediaDevices.addEventListener('devicechange', () => { setTimeout(() => LAPSRC.back(), 500); });

const SYSSRC = new SystemLink();

/* ---------- all phones ---------- */
const PHONES = {
  links: new Map(),
  async scan(hint) {
    try { const r = await api('/api/phone/scan' + (hint ? '?hint=' + enc(hint) : ''), { timeout: 6000 }); return r.phones || []; } catch { return []; }
  },
  liveCount() { let n = 0; for (const l of this.links.values()) if (l.st === 'live') n++; return n; },
  sources() { return this.liveCount() + (LAPSRC.on ? 1 : 0); },
  ready() { return !!MIX.dest && (this.sources() > 0 || SYSSRC.on); },
  saved() { return Array.isArray(CFG.phoneDevs) ? CFG.phoneDevs : []; },
  codeOf(id) { return (CFG.phoneCodes || {})[id]; },
  save() {
    const list = this.saved().filter((d) => !this.links.has(d.id));
    for (const l of this.links.values()) list.push({ id: l.dev.id, name: l.dev.name, label: l.dev.label || '', ip: l.dev.ip, port: l.dev.port });
    CFG.phoneDevs = list.slice(-12);
    const codes = Object.assign({}, CFG.phoneCodes);
    for (const l of this.links.values()) codes[l.dev.id] = l.dev.code;
    CFG.phoneCodes = codes;
    saveCfg();
  },
  forget(id) { CFG.phoneDevs = this.saved().filter((d) => d.id !== id); saveCfg(); },
  async connect(dev) { // resolves when the phone streams (true) or fails (false)
    await MIX.ensure();
    let l = this.links.get(dev.id);
    if (l) { l.stop(); MIX.reset(dev.id); }
    l = new PhoneLink({ ...dev });
    this.links.set(dev.id, l);
    MIX.add(dev.id);
    l.start();
    return l.waitLive(7000);
  },
  disconnect(id) {
    const l = this.links.get(id);
    if (l) { l.stop(); this.links.delete(id); }
    MIX.del(id);
    this.emit();
  },
  stopAll() { for (const id of [...this.links.keys()]) this.disconnect(id); LAPSRC.stop(); SYSSRC.close(); },
  async rejoinSaved(wait) { // reconnect remembered phones that are not connected now
    const todo = this.saved().filter((d) => this.codeOf(d.id) && !(this.links.has(d.id) && ['live', 'connecting', 'lost'].includes(this.links.get(d.id).st)));
    if (!todo.length) return;
    const found = await this.scan(todo.map((d) => d.ip).join(','));
    const jobs = [];
    for (const d of todo) {
      const p = found.find((x) => x.id === d.id);
      if (!p) continue;
      if (this.links.size >= MAX_PHONES) break;
      jobs.push(this.connect({ ...d, ip: p.ip, port: p.port, code: this.codeOf(d.id) }));
    }
    if (wait && jobs.length) await Promise.all(jobs);
  },
  emit() {
    renderPhone();
    const meetGone = (CFG.input === 'meeting' || CFG.mixSystem) && mixedInput() && REC.state !== 'idle' && SYSSRC.st === 'lost';
    if (meetGone) banner('meet', 'warn', 'মিটিংয়ের শব্দ আর আসছে না, মাইকে রেকর্ড চলছে।', [{ label: 'মাইক দেখুন', fn: showPhone }]); else banner('meet', null);
    if (LAPSRC.want && LAPSRC.st === 'lost' && mixedInput() && REC.state !== 'idle') banner('lapmic', 'warn', 'আপনার মাইক আর পাওয়া যাচ্ছে না। মাইক বা হেডসেট লাগালে নিজে থেকেই আবার শুনবে।', [{ label: 'মাইক দেখুন', fn: showPhone }]); else banner('lapmic', null);
    if (CFG.input === 'phone' && REC.state !== 'idle') {
      const gone = [...this.links.values()].filter((l) => l.st !== 'live');
      if (!gone.length) banner('phone', null);
      else {
        const names = gone.map((l) => l.dev.label || l.dev.name).join(', ');
        const anyLive = this.sources() > 0;
        const msg = anyLive ? `“${names}” ফোনের সংযোগ নেই, বাকি মাইকে রেকর্ড চলছে` : `“${names}” ফোনের সংযোগ নেই, আবার যুক্ত হওয়ার চেষ্টা চলছে`;
        banner('phone', 'warn', msg + '।' + (anyLive ? '' : ' কাটা সময়ের অডিও (২ মিনিট পর্যন্ত) ফোন থেকে পরে চলে আসবে।'), [{ label: 'মাইক দেখুন', fn: showPhone }]);
      }
    } else banner('phone', null);
    if (PHONE_UI.refresh) PHONE_UI.refresh();
  },
};

function phoneErrText(k) {
  return {
    code: 'কোড মেলেনি। ফোনের স্ক্রিনে দেখানো কোডটি লিখুন।',
    locked: 'বারবার ভুল কোড দেওয়ায় ফোন কিছুক্ষণ সংযোগ নেবে না। একটু পরে আবার চেষ্টা করুন।',
    unreachable: 'ফোনে পৌঁছানো যাচ্ছে না। ফোনে মাইক চালু আছে কিনা, আর ফোন ও ল্যাপটপ একই Wi-Fi বা হটস্পটে আছে কিনা দেখুন।',
    audio: 'ফোনের অডিও চালু করা গেল না।',
    token: 'পাতাটি পুরোনো। উইন্ডো বন্ধ করে কলরব আবার চালু করুন।',
  }[k] || 'সংযোগ ব্যর্থ।';
}

/* ---------- the microphone button ---------- */
function renderPhone() {
  const b = $('#btnPhone'); if (!b) return;
  if (CFG.input === 'meeting') {
    b.querySelector('.pdot').className = 'pdot' + (SYSSRC.on ? ' live' : SYSSRC.st === 'lost' ? ' bad' : '');
    b.querySelector('span').textContent = 'অনলাইন মিটিং';
    b.title = 'কম্পিউটারের শব্দ আর আপনার মাইক, দুটোই রেকর্ড হবে'; b.dataset.src = activeSourceName();
    return;
  }
  const on = CFG.input === 'phone';
  const live = [...PHONES.links.values()].filter((l) => l.st === 'live').map((l) => l.dev.label || l.dev.name);
  const n = PHONES.sources(), total = PHONES.links.size + (LAPSRC.on ? 1 : 0);
  const bad = [...PHONES.links.values()].some((l) => l.st !== 'live');
  b.querySelector('.pdot').className = 'pdot' + (!on ? '' : n === 0 ? ' bad' : bad ? ' warn' : ' live');
  b.querySelector('span').textContent = !on ? 'ল্যাপটপের মাইক' : n > 1 ? `${toBn(n)}টি মাইক` : live.length ? live[0] : 'ফোন যুক্ত নেই';
  const act = activeSourceName();
  b.title = on && n ? `শুনছে: ${live.concat(LAPSRC.on ? ['ল্যাপটপ'] : []).join(', ')}${act && n > 1 ? '। এই মুহূর্তে ' + act : ''}` : 'কোন মাইক দিয়ে রেকর্ড হবে';
  b.dataset.src = act;
}
function activeSourceName() {
  if (MIX.sysTalk) return 'মিটিং';
  const id = MIX.active;
  if (!id) return '';
  if (id === 'laptop') return 'ল্যাপটপ';
  const l = PHONES.links.get(id);
  return l ? (l.dev.label || l.dev.name) : '';
}

/* ---------- connect dialog ---------- */
const PHONE_UI = { refresh: null };
async function askPhoneCode(dev, again) {
  const r = await ask({
    title: `“${dev.label || dev.name}” যুক্ত করুন`,
    text: (again ? 'কোড মেলেনি। ' : '') + 'ফোনের “কলরব মাইক” অ্যাপে বড় করে লেখা ৪ অঙ্কের কোডটি লিখুন। একবার দিলেই হবে।',
    input: true, placeholder: '৪৮২১', ok: 'যুক্ত করুন',
  });
  if (!r.ok) return null;
  const code = toAsciiDigits(r.value).replace(/\./g, '');
  if (!/^\d{4,8}$/.test(code)) { toast('কোডটি ৪ অঙ্কের সংখ্যা হতে হবে', 'warn'); return null; }
  return code;
}
async function connectPhone(dev) {
  if (REC.state !== 'idle' && CFG.input !== 'phone') { toast('রেকর্ডিং চলার সময় মাইক বদলানো যায় না, আগে শেষ করুন', 'warn'); return false; }
  if (!PHONES.links.has(dev.id) && PHONES.links.size >= MAX_PHONES) { toast(`একসাথে ${toBn(MAX_PHONES)}টির বেশি ফোন যুক্ত করা যায় না`, 'warn'); return false; }
  const saved = PHONES.saved().find((d) => d.id === dev.id);
  if (saved && saved.label) dev = { ...dev, label: saved.label };
  let code = PHONES.codeOf(dev.id), again = false;
  for (let tries = 0; tries < 4; tries++) {
    if (!code) { code = await askPhoneCode(dev, again); if (!code) return false; }
    const ok = await PHONES.connect({ ...dev, code });
    const l = PHONES.links.get(dev.id);
    if (ok) {
      CFG.input = 'phone'; PHONES.save(); renderPhone();
      if (chromeMajor() && chromeMajor() < 135) toast('ফোনের অডিও থেকে অনলাইনে লেখার জন্য Chrome ১৩৫ বা নতুন লাগে। Chrome আপডেট করুন।', 'warn', [], 12000);
      const n = PHONES.liveCount();
      if (!openModals.length) toast(`“${l.dev.label || l.dev.name}” যুক্ত হয়েছে` + (n > 1 ? `। এখন ${toBn(n)}টি ফোন একসাথে শুনছে` : '। এখন ফোনের মাইকে রেকর্ড হবে'), 'ok');
      return true;
    }
    if (l && l.st === 'error' && l.err === 'code') {
      code = null; again = true;
      const c = Object.assign({}, CFG.phoneCodes); delete c[dev.id]; CFG.phoneCodes = c; saveCfg();
      PHONES.disconnect(dev.id);
      continue;
    }
    const err = l ? l.err : 'unreachable';
    PHONES.disconnect(dev.id);
    toast(phoneErrText(err || 'unreachable'), 'err', [], 10000);
    return false;
  }
  return false;
}
// Online meeting: the computer's sound (the others) + the laptop microphone (you).
async function useMeeting() {
  if (REC.state !== 'idle') { toast('রেকর্ডিং চলার সময় মাইক বদলানো যায় না, আগে শেষ করুন', 'warn'); return false; }
  for (const id of [...PHONES.links.keys()]) PHONES.disconnect(id);   // the phones stay remembered
  CFG.input = 'meeting'; saveCfg(); renderPhone();
  if (chromeMajor() && chromeMajor() < 135) toast('মিটিংয়ের কথা অনলাইনে লেখার জন্য Chrome ১৩৫ বা নতুন লাগে। Chrome আপডেট করুন।', 'warn', [], 12000);
  return startMeeting();
}
async function startMeeting() {
  const sys = await SYSSRC.open();
  if (!sys) toast('কম্পিউটারের শব্দ নেওয়া গেল না। স্পিকার বা হেডফোন চালু আছে কিনা দেখুন।', 'warn', [], 10000);
  if (sys && LAPSRC.on && !LAPSRC.meet) LAPSRC.stop();   // it was opened without taking the loudspeakers out
  const mic = await LAPSRC.start();
  renderPhone();
  return sys || mic;
}
function leaveMeeting() { // to the phones: only what the phone view itself asks for stays on
  if (CFG.input !== 'meeting') return;
  if (!CFG.mixSystem) SYSSRC.close();
  if (!CFG.mixLaptop) LAPSRC.stop();
}
function endMeeting() { // between recordings nothing listens (a tab shared through Chrome stays shared, or it would ask again)
  if (CFG.input !== 'meeting' || REC.state !== 'idle' || SYSSRC.shared) return;
  SYSSRC.close(); LAPSRC.stop(); renderPhone();
}
function meetingWatch() { // nothing at all heard from the meeting: say so, once
  if (REC.state !== 'recording' || CFG.input !== 'meeting' || !SYSSRC.on || SYSSRC.heard) { if (SYSSRC.heard || REC.state === 'idle') banner('meetq', null); return; }
  if (CLOCK.now() - (REC.m0 || 0) > 45 && !REC.toldQuiet) { REC.toldQuiet = true; banner('meetq', 'warn', 'মিটিংয়ের কোনো শব্দ পাওয়া যাচ্ছে না। মিটিং কি এই কম্পিউটারেই চলছে?', [{ label: 'মাইক দেখুন', fn: showPhone }]); }
}
function useLaptopMic() {
  if (REC.state !== 'idle') { toast('রেকর্ডিং চলার সময় মাইক বদলানো যায় না, আগে শেষ করুন', 'warn'); return; }
  CFG.input = 'laptop'; saveCfg();
  PHONES.stopAll();
  renderPhone();
}
async function renamePhone(l) {
  const r = await ask({ title: 'ফোনের নাম', text: 'কয়েকটি ফোন থাকলে আলাদা নাম দিন, যেমন “বাম পাশ”, “ডান পাশ”।', input: true, value: l.dev.label || l.dev.name, ok: 'রাখুন' });
  if (!r.ok || !r.value) return;
  l.dev.label = r.value.slice(0, 40);
  PHONES.save(); PHONES.emit();
}
function micSelect() { // which of the laptop's own microphones
  const sel = h('select', { class: 'minput', 'aria-label': 'ল্যাপটপের কোন মাইক' }, h('option', { value: '' }, 'Windows-এর সাধারণ মাইক'));
  sel.addEventListener('change', () => { CFG.micId = sel.value; saveCfg(); if (REC.state !== 'idle') toast('নতুন মাইক পরের রেকর্ডিং থেকে কাজ করবে'); else if (LAPSRC.on) { LAPSRC.stop(); LAPSRC.start(); } });
  if (navigator.mediaDevices && navigator.mediaDevices.enumerateDevices) {
    navigator.mediaDevices.enumerateDevices().then((ds) => {
      ds.filter((d) => d.kind === 'audioinput' && d.deviceId && d.deviceId !== 'default' && d.deviceId !== 'communications')
        .forEach((d, i) => sel.append(h('option', { value: d.deviceId }, d.label || 'মাইক্রোফোন ' + toBn(i + 1))));
      sel.value = CFG.micId || '';
    }).catch(() => {});
  }
  return sel;
}
function showPhone(first) {
  let scanning = false, closed = false, found = [], view = first === 'phone' || first === 'meeting' ? first : CFG.input;
  const meters = new Map();
  const conn = h('div', { class: 'ph-list' }), list = h('div', { class: 'ph-list' });
  const ipIn = h('input', { class: 'minput', type: 'text', placeholder: '192.168.0.105', style: 'flex:1', 'aria-label': 'ফোনের ঠিকানা' });
  const manualBtn = h('button', { class: 'mbtn', onclick: async () => {
    const ip = toAsciiDigits(ipIn.value).trim();
    if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(ip)) { toast('ঠিকানাটি এভাবে লিখুন: 192.168.0.105', 'warn'); return; }
    manualBtn.disabled = true;
    try { const p = await api(`/api/phone/info?ip=${enc(ip)}&port=47150`, { timeout: 6000 }); await connectPhone(p); draw(); }
    catch { toast('এই ঠিকানায় “কলরব মাইক” পাওয়া গেল না। ফোনে মাইক চালু আছে কিনা দেখুন।', 'err', [], 9000); }
    finally { manualBtn.disabled = false; }
  } }, 'যুক্ত করুন');
  const lapChk = h('input', { type: 'checkbox', checked: LAPSRC.on, onchange: async () => {
    if (lapChk.checked) { CFG.mixLaptop = true; saveCfg(); if (await LAPSRC.start()) { CFG.input = 'phone'; saveCfg(); } else { lapChk.checked = false; CFG.mixLaptop = false; saveCfg(); } }
    else { CFG.mixLaptop = false; saveCfg(); LAPSRC.stop(); }
    PHONES.emit();
  } });
  const sysChk = h('input', { type: 'checkbox', id: 'chkSystem', checked: SYSSRC.on, onchange: async () => {
    CFG.mixSystem = sysChk.checked; saveCfg();
    if (!sysChk.checked) SYSSRC.close();
    else if (!await SYSSRC.open()) { CFG.mixSystem = sysChk.checked = false; saveCfg(); toast('কম্পিউটারের শব্দ নেওয়া গেল না।', 'warn'); }
    PHONES.emit();
  } });
  const meetRadio = h('input', { type: 'radio', name: 'phin', value: 'meeting', onchange: async () => { view = 'meeting'; draw(); if (!await useMeeting() && !closed) view = CFG.input; draw(); } });
  const lapRadio = h('input', { type: 'radio', name: 'phin', onchange: () => { useLaptopMic(); view = CFG.input; draw(); } });
  const phRadio = h('input', { type: 'radio', name: 'phin', onchange: async () => {
    if (REC.state !== 'idle' && CFG.input !== 'phone') { toast('রেকর্ডিং চলার সময় মাইক বদলানো যায় না, আগে শেষ করুন', 'warn'); view = CFG.input; draw(); return; }
    leaveMeeting(); view = 'phone'; draw();
    if (PHONES.sources()) { CFG.input = 'phone'; saveCfg(); renderPhone(); }
    else if (PHONES.saved().length) { await PHONES.rejoinSaved(true); if (PHONES.sources()) { CFG.input = 'phone'; saveCfg(); renderPhone(); } }
    draw();
  } });
  const apkLink = SERVER ? h('a', { href: '#', onclick: (e) => { e.preventDefault(); api('/api/open?what=apk', { method: 'POST' }).catch(() => toast('ফাইলটি পাওয়া গেল না। zip-এর পুরো ফোল্ডারটি বের করেছেন কি?', 'warn')); } }, 'ফাইলটি দেখান') : null;
  const micRow = h('div', { style: 'padding:2px 0 8px 29px;max-width:420px' }, micSelect());
  const meetRows = h('div', { class: 'ph-list' });
  const meetBox = h('div', { class: 'ph-wrap', id: 'meetBox', style: 'padding-left:29px' }, meetRows,
    h('label', { class: 'field', style: 'max-width:420px' }, h('span', null, 'কোন মাইক'), micSelect()),
    h('ul', { class: 'note', style: 'margin:4px 0 8px;padding-left:20px' },
      h('li', null, 'মিটিংয়ে কেউ কথা বললে প্রথম দাগটি নড়বে। যাচাই করতে যেকোনো ভিডিও চালিয়ে দেখুন।'),
      h('li', null, 'হেডফোন পরলে লেখা সবচেয়ে পরিষ্কার হয়।'),
      h('li', null, 'মিটিংয়ে কোনো বট ঢোকে না, তাই অন্যরা জানতে পারেন না। শুরুতেই সবাইকে বলে সম্মতি নিন।')));
  const phoneBox = h('div', { class: 'ph-wrap', style: 'padding-left:29px' },
    conn, list,
    h('label', { class: 'check' }, lapChk, h('span', null, 'ল্যাপটপের মাইকও সাথে রাখুন', h('small', null, 'ল্যাপটপের কাছে যিনি বসেছেন তাঁর কথার জন্য'))),
    h('label', { class: 'check' }, sysChk, h('span', null, 'অনলাইনেও কেউ যুক্ত আছেন', h('small', null, 'Zoom, Meet বা Teams-এ যাঁরা আছেন তাঁদের কথাও নেবে'))),
    h('details', { class: 'more-set', open: !PHONES.saved().length },
      h('summary', null, 'ফোনে অ্যাপটি বসাবেন কীভাবে'),
      h('ol', { style: 'margin:4px 0 10px;padding-left:22px;line-height:1.7' },
        h('li', null, 'Kalorob.exe-এর পাশের ', h('b', null, 'Kalorob-Mic.apk'), ' ফোনে পাঠান (WhatsApp বা USB কেবল দিয়ে)। ', apkLink),
        h('li', null, 'ফোনে খুলে ইনস্টল করুন। “অজানা অ্যাপ” অনুমতি চাইলে দিন; Play Protect আটকালে More details, তারপর Install anyway।'),
        h('li', null, 'ফোন ও ল্যাপটপ একই Wi-Fi-তে রাখুন। Wi-Fi না থাকলে ফোনের হটস্পটে ল্যাপটপ যুক্ত করুন।'),
        h('li', null, 'ফোনে “কলরব মাইক” খুলে মাইক চালু করুন। ফোনটি উপরের তালিকায় চলে আসবে।'),
        h('li', null, 'বড় ঘরে কয়েকটি ফোন টেবিলের বিভিন্ন দিকে রাখুন (সর্বোচ্চ ৬টি)। যার কাছে কথা হচ্ছে, সেই ফোনের অডিও নেওয়া হয়।')),
      h('p', { class: 'note' }, 'তালিকায় না এলে ফোনের স্ক্রিনে লেখা ঠিকানাটি দিন:'), h('div', { style: 'display:flex;gap:8px;margin:0 0 6px;max-width:420px' }, ipIn, manualBtn)));
  const body = h('div', null,
    h('label', { class: 'opt' }, lapRadio, h('span', null, h('b', null, 'ল্যাপটপের মাইক'), h('small', null, 'কাছ থেকে কথা বললে যথেষ্ট'))),
    micRow,
    h('label', { class: 'opt' }, meetRadio, h('span', null, h('b', null, 'অনলাইন মিটিং'), h('small', null, 'Zoom, Google Meet, Teams: অন্যদের কথা কম্পিউটার থেকে, আপনার কথা মাইক থেকে'))),
    meetBox,
    h('label', { class: 'opt' }, phRadio, h('span', null, h('b', null, 'ফোনের মাইক'), h('small', null, 'ফোন বক্তাদের কাছে রাখুন, দূরের কথাও পরিষ্কার আসবে'))),
    phoneBox);
  function meterFor(id) { let m = meters.get(id); if (!m) { m = h('i'); meters.set(id, m); } return m; }
  function draw() {
    lapRadio.checked = view === 'laptop'; phRadio.checked = view === 'phone'; meetRadio.checked = view === 'meeting';
    micRow.classList.toggle('hidden', view !== 'laptop'); phoneBox.classList.toggle('hidden', view !== 'phone'); meetBox.classList.toggle('hidden', view !== 'meeting');
    lapChk.checked = LAPSRC.on; sysChk.checked = SYSSRC.on;
    meetRows.textContent = '';
    if (view === 'meeting') for (const [l, name] of [[SYSSRC, 'মিটিংয়ের শব্দ'], [LAPSRC, 'আপনার মাইক']]) {
      const wait = l.st === 'connecting' || (l.st === 'off' && CFG.input === 'meeting' && REC.state === 'idle');
      meetRows.append(h('div', { class: 'ph-dev ' + (l.st === 'live' ? 'live' : wait ? 'warn' : 'bad') }, h('div', { class: 'ph-name' }, h('b', null, name), h('small', null, l.st === 'live' ? 'শুনছে' : wait ? 'চালু হচ্ছে…' : 'পাওয়া যায়নি')),
        h('div', { class: 'ph-meter' }, meterFor(l.id)), l.st === 'live' || wait ? null : h('button', { class: 'mbtn sm', onclick: () => (l === LAPSRC ? LAPSRC.start() : SYSSRC.open()).then(draw) }, 'আবার চেষ্টা')));
    }
    conn.textContent = '';
    const act = MIX.active, rows = view === 'phone' ? [...PHONES.links.values()] : [];   // (each meter exists once)
    if (view === 'phone' && LAPSRC.on) rows.push(LAPSRC);
    if (view === 'phone' && (SYSSRC.on || SYSSRC.st === 'lost')) rows.push(SYSSRC);
    for (const l of rows) {
      const live = l.st === 'live', isLap = l === LAPSRC || l === SYSSRC;
      const st = l === SYSSRC && live ? 'শুনছে' : live ? (act === l.id && rows.length > 1 ? 'এই মুহূর্তে এর কথা নেওয়া হচ্ছে' : 'যুক্ত') : l.st === 'error' ? phoneErrText(l.err) : l.st === 'lost' ? 'সংযোগ নেই, আবার চেষ্টা চলছে' : 'যুক্ত হচ্ছে…';
      conn.append(h('div', { class: 'ph-dev ' + (live ? 'live' : l.st === 'error' ? 'bad' : 'warn') + (act === l.id && rows.length > 1 ? ' act' : '') },
        h('div', { class: 'ph-name' },
          h('b', null, l.dev.label || l.dev.name), isLap ? null : h('button', { class: 'ph-ren', title: 'নাম বদলান', 'aria-label': 'নাম বদলান', onclick: () => renamePhone(l) }, icon('edit')),
          h('small', null, st)),
        h('div', { class: 'ph-meter' }, meterFor(l.id)),
        h('button', { class: 'mbtn sm', onclick: () => { if (isLap) { const c = l === SYSSRC ? sysChk : lapChk; c.checked = false; c.dispatchEvent(new Event('change')); } else { PHONES.disconnect(l.id); if (!PHONES.sources() && REC.state === 'idle') { CFG.input = 'laptop'; saveCfg(); } renderPhone(); } draw(); } }, 'সরান')));
    }
    list.textContent = '';
    const shown = found.filter((p) => !PHONES.links.has(p.id));
    if (!shown.length && (!rows.length || !found.length)) { if (!rows.length) list.append(h('div', { class: 'ph-empty' }, scanning && !found.length ? 'কাছের ফোন খোঁজা হচ্ছে…' : 'কোনো ফোন পাওয়া যায়নি। ফোনে “কলরব মাইক” খুলে মাইক চালু করুন।')); }
    for (const p of shown) {
      const sv = PHONES.saved().find((d) => d.id === p.id);
      list.append(h('div', { class: 'ph-item' },
        h('div', { class: 'ph-name' }, h('b', null, (sv && sv.label) || p.name), h('small', null, p.busy ? 'অন্য ল্যাপটপে যুক্ত আছে' : 'তৈরি আছে')),
        h('button', { class: 'mbtn primary sm', onclick: async (e) => { e.currentTarget.disabled = true; await connectPhone(p); draw(); } }, 'যুক্ত করুন')));
    }
  }
  async function scanLoop() {
    while (!closed) {
      if (view !== 'phone') { await sleep(200); continue; }
      scanning = true; draw();
      const hint = PHONES.saved().map((d) => d.ip).join(',');
      found = await PHONES.scan(hint);
      scanning = false;
      if (!closed) draw();
      for (let i = 0; i < 25 && !closed; i++) await sleep(100);
    }
  }
  let raf = 0;
  const anim = () => {
    for (const [id, m] of meters) {
      const l = id === 'laptop' ? LAPSRC : id === 'system' ? SYSSRC : PHONES.links.get(id);
      const db = 20 * Math.log10(Math.max(l ? l.level : 0, 1e-6));
      m.style.width = (l && l.st === 'live' ? Math.max(0, Math.min(1, (db + 58) / 52)) * 100 : 0).toFixed(0) + '%';
    }
    raf = requestAnimationFrame(anim);
  };
  const m = modal({
    title: 'কোন মাইক শুনবে?', body, wide: true,
    foot: [h('button', { class: 'mbtn primary', onclick: () => m.close() }, 'ঠিক আছে')],
    onClose: () => { closed = true; cancelAnimationFrame(raf); PHONE_UI.refresh = null; endMeeting(); renderPhone(); },
  });
  let lastAct = MIX.active;
  PHONE_UI.refresh = () => { if (!closed) draw(); };
  const actWatch = setInterval(() => { if (closed) { clearInterval(actWatch); return; } if (MIX.active !== lastAct) { lastAct = MIX.active; draw(); } }, 300);
  draw(); anim();
  if (view === 'meeting' && REC.state === 'idle') useMeeting().then(() => { if (!closed) draw(); else endMeeting(); });
  if (SERVER) scanLoop(); else list.replaceChildren(h('div', { class: 'ph-empty' }, 'ফোনের মাইকের জন্য Kalorob.exe চালাতে হবে।'));
}

// Remembered phones reconnect by themselves: after the first click/key (browsers start audio only
// after one), and later every few seconds while phone input is chosen — a phone switched on in the
// middle of a meeting simply joins in.
function phoneAutoStart() {
  if (CFG.phoneDev && !Array.isArray(CFG.phoneDevs)) { CFG.phoneDevs = [CFG.phoneDev]; delete CFG.phoneDev; saveCfg(); }
  renderPhone();
  if (!SERVER) return;
  const go = () => {
    window.removeEventListener('pointerdown', go, true); window.removeEventListener('keydown', go, true);
    if (CFG.input !== 'phone') return;
    PHONES.rejoinSaved(false);
    if (CFG.mixLaptop) LAPSRC.start();
    if (CFG.mixSystem && SYSTEM_OK) SYSSRC.open();
    setInterval(() => { if (CFG.input === 'phone' && PHONES.links.size < MAX_PHONES) PHONES.rejoinSaved(false); }, 12000);
  };
  window.addEventListener('pointerdown', go, true); window.addEventListener('keydown', go, true);
}

// Used by startRec(): the mixed sound of all connected mics as the "microphone".
async function phoneMic() {
  if (CFG.input === 'meeting') {
    if (!await startMeeting() || !PHONES.ready()) { const e = new Error('meeting'); e.name = 'MeetingError'; throw e; }
    return MIX.micStream();
  }
  if (CFG.mixSystem && !SYSSRC.on) await SYSSRC.open();
  if (!PHONES.ready()) {
    await PHONES.rejoinSaved(true);
    if (CFG.mixLaptop && !LAPSRC.on) await LAPSRC.start();
    for (const l of PHONES.links.values()) if (l.st !== 'live') await l.waitLive(4000);
  }
  if (!PHONES.ready()) { const e = new Error('phone'); e.name = 'PhoneError'; throw e; }
  if (!PHONES.liveCount() && LAPSRC.on && !SYSSRC.on) toast('কোনো ফোন যুক্ত নেই, শুধু ল্যাপটপের মাইকে রেকর্ড হচ্ছে', 'warn', [{ label: 'মাইক দেখুন', fn: showPhone }], 9000);
  return MIX.micStream();
}
