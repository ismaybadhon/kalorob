// SPDX-FileCopyrightText: 2026 Md Ismay Azam Badhon
// SPDX-License-Identifier: GPL-3.0-or-later
/* =====================================================================
   Audio: MP3 recorder (lamejs), 16 kHz analysis stream, waveform peaks
   ===================================================================== */
const WORKLET_SRC = `class P extends AudioWorkletProcessor{constructor(){super();this.b=new Float32Array(4096);this.n=0}
process(i){const c=i[0]&&i[0][0];if(c){for(let k=0;k<c.length;k++){this.b[this.n++]=c[k];if(this.n===this.b.length){this.port.postMessage(this.b.slice(0));this.n=0}}}return true}}
class A extends AudioWorkletProcessor{constructor(){super();this.b=new Float32Array(1600);this.n=0}
process(i){const c=i[0]&&i[0][0];if(c){for(let k=0;k<c.length;k++){this.b[this.n++]=c[k];if(this.n===1600){this.port.postMessage(this.b.slice(0));this.n=0}}}return true}}
registerProcessor('kl-pcm',P);registerProcessor('kl-a',A);`;
let _workletURL = null;
const workletURL = () => _workletURL || (_workletURL = moduleURL(WORKLET_SRC));

function concatU8(chunks) {
  let n = 0; for (const c of chunks) n += c.length;
  const out = new Uint8Array(n); let o = 0;
  for (const c of chunks) { out.set(c, o); o += c.length; }
  return out;
}

// The last 2 minutes at 16 kHz: from here every sentence's voice is cut out, and Chrome gets its sound.
class Ring {
  constructor() { this.N = 16000 * 120; this.buf = new Float32Array(this.N); this.pos = 0; }
  push(f) { let p = this.pos % this.N; for (let i = 0; i < f.length; i++) { this.buf[p++] = f[i]; if (p === this.N) p = 0; } this.pos += f.length; }
  floats(a, b) { // plain copy (for the offline engine)
    a = Math.max(Math.floor(a), this.pos - this.N, 0); b = Math.min(Math.floor(b), this.pos);
    const out = new Float32Array(Math.max(0, b - a)); for (let i = a, k = 0; i < b; i++, k++) out[k] = this.buf[i % this.N]; return out;
  }
  slice(a, b) {
    a = Math.max(Math.floor(a), this.pos - this.N + 1, 0); b = Math.min(Math.floor(b), this.pos);
    if (b - a < 4800) return null;
    if (b - a > 16000 * 60) a = b - 16000 * 60;
    const out = new Int16Array(b - a);
    for (let i = a, k = 0; i < b; i++, k++) { const s = Math.max(-1, Math.min(1, this.buf[i % this.N])); out[k] = s < 0 ? s * 0x8000 : s * 0x7fff; }
    return out;
  }
}
const RING = new Ring();

// Waveform: one peak value per 100 ms, saved as peaks.json next to the audio.
const PEAKS = {
  arr: new Uint8Array(0), n: 0, dirty: false,
  ensure(k) { if (k > this.arr.length) { const a = new Uint8Array(Math.max(k, this.arr.length * 2, 6000)); a.set(this.arr.subarray(0, this.n)); this.arr = a; } },
  push(mx) { this.ensure(this.n + 1); this.arr[this.n++] = Math.min(255, Math.round(Math.sqrt(mx) * 255)); this.dirty = true; if (this.n % 10 === 0) drawWave(); },
  padTo(n) { if (n > this.n && n - this.n < 10 * 3600 * 12) { this.ensure(n); this.n = n; this.dirty = true; } },
  set(u8) { this.arr = new Uint8Array(u8); this.n = u8.length; this.dirty = true; },
  clear() { this.arr = new Uint8Array(0); this.n = 0; this.dirty = false; },
  b64() { let s = ''; const a = this.arr.subarray(0, this.n); for (let i = 0; i < a.length; i += 0x8000) s += String.fromCharCode.apply(null, a.subarray(i, i + 0x8000)); return btoa(s); },
  async save() {
    if (!SERVER || !S.id || !this.n) return;
    const body = JSON.stringify({ rate: 10, data: this.b64() });
    this.dirty = false;
    try { await api(`/api/session/save?id=${enc(S.id)}&name=peaks.json`, { method: 'POST', body }); } catch { this.dirty = true; }
  },
  async load() {
    this.clear();
    if (!SERVER || !S.id) return;
    try {
      const j = await api(`/api/session/get?id=${enc(S.id)}&name=peaks.json`);
      if (j && j.data) { const s = atob(j.data); const u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); this.arr = u; this.n = u.length; this.dirty = false; }
    } catch { /* no waveform yet */ }
  },
};

// Chrome lets go of the loudspeakers' clock when a page has played nothing but silence for half a minute. The clock
// it uses instead skips time whenever the computer is busy, and that sound is lost. A signal far too faint to hear
// (one ten-millionth of full volume) keeps the real clock running.
function keepClock(ctx) { const k = ctx.createConstantSource(); k.offset.value = 1e-7; k.connect(ctx.destination); k.start(); return k; }

// The 16 kHz stream feeds: the voice buffer, the waveform, the level meter, the offline engine and Gemini.
const ANALYSIS = {
  ctx: null, node: null, src: null, listeners: new Set(), paused: false, peaks: false, level: 0, lastVoice: 0, rate: 16000,
  async start(stream, { peaks }) {
    await this.stop();
    const AC = window.AudioContext || window.webkitAudioContext;
    let ctx;
    try { ctx = new AC({ sampleRate: 16000 }); } catch { ctx = new AC(); }
    this.ctx = ctx; this.rate = ctx.sampleRate;
    if (ctx.state === 'suspended') { try { await ctx.resume(); } catch { /* ignore */ } }
    await ctx.audioWorklet.addModule(workletURL());
    this.src = ctx.createMediaStreamSource(stream);
    this.node = new AudioWorkletNode(ctx, 'kl-a', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1], channelCount: 1, channelCountMode: 'explicit' });
    this.node.port.onmessage = (e) => this.onChunk(e.data);
    const mute = ctx.createGain(); mute.gain.value = 0;
    this.src.connect(this.node); this.node.connect(mute); mute.connect(ctx.destination); keepClock(ctx);
    this.peaks = !!peaks; this.paused = false;
  },
  resample(f) { // only used if the browser refused a 16 kHz context
    const ratio = this.rate / 16000, n = Math.floor(f.length / ratio), out = new Float32Array(n);
    for (let i = 0; i < n; i++) { const x = i * ratio, k = Math.floor(x), fr = x - k; out[i] = f[k] * (1 - fr) + (f[Math.min(k + 1, f.length - 1)] || 0) * fr; }
    return out;
  },
  onChunk(f32) {
    if (this.rate !== 16000) f32 = this.resample(f32);
    let mx = 0, s = 0;
    for (let i = 0; i < f32.length; i++) { const a = Math.abs(f32[i]); if (a > mx) mx = a; s += f32[i] * f32[i]; }
    const rms = Math.sqrt(s / (f32.length || 1));
    this.level = rms;
    if (rms > 0.02) this.lastVoice = Date.now();
    if (this.paused) return;
    RING.push(f32);
    if (this.peaks) PEAKS.push(mx);
    for (const l of this.listeners) l.onPCM(f32);
  },
  listen(l) { this.listeners.add(l); },
  unlisten(l) { this.listeners.delete(l); },
  pause() { this.paused = true; },
  resume() { this.paused = false; },
  async stop() {
    try { if (this.src) this.src.disconnect(); if (this.node) this.node.disconnect(); } catch { /* ignore */ }
    if (this.ctx) { try { await this.ctx.close(); } catch { /* ignore */ } }
    this.ctx = this.src = this.node = null; this.level = 0;
  },
};

class Uploader {
  constructor(name) { this.name = name; this.q = []; this.offset = 0; this.flushing = false; this.again = false; this.mem = []; this.ready = null; this.failed = 0; }
  init() {
    if (!this.ready) {
      this.ready = (async () => {
        if (!SERVER || !S.id) return;
        try { const r = await api(`/api/session/size?id=${enc(S.id)}&name=${this.name}`); this.offset = r.size || 0; } catch { this.offset = 0; }
      })();
    }
    return this.ready;
  }
  push(u8) { if (!u8 || !u8.length) return; this.q.push(u8); if (!SERVER || !S.id) this.mem.push(u8); }
  async flush() {
    await this.init();
    if (!SERVER || !S.id) { this.q = []; return; }
    if (this.flushing) { this.again = true; return; }
    this.flushing = true;
    try {
      while (this.q.length) {
        const body = concatU8(this.q.splice(0, this.q.length));
        try {
          const r = await api(`/api/session/audio?id=${enc(S.id)}&name=${this.name}&offset=${this.offset}`, { method: 'POST', body, timeout: 60000 });
          this.offset = r.size; this.failed = 0; note('audio', null);
        } catch (e) {
          this.q.unshift(body); this.failed++;
          if (this.failed > 1) note('audio', 'warn', 'অডিও ডিস্কে লেখা যাচ্ছে না, আবার চেষ্টা হচ্ছে');
          break;
        }
      }
    } finally {
      this.flushing = false;
      if (this.again) { this.again = false; if (this.q.length && !this.failed) await this.flush(); }
    }
  }
}

class MicRecorder {
  constructor(stream, opt) { this.stream = stream; this.opt = opt; this.paused = false; this.fmt = null; this.pend = Promise.resolve(); }
  async start() {
    if (!this.opt.record) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    const high = this.opt.quality === 'high';
    let ctx;
    try { ctx = high ? new AC({ latencyHint: 'playback' }) : new AC({ sampleRate: 24000, latencyHint: 'playback' }); } catch { ctx = new AC(); }
    this.ctx = ctx;
    if (ctx.state === 'suspended') { try { await ctx.resume(); } catch { /* ignore */ } }
    const rate = ctx.sampleRate;
    const mp3ok = this.opt.fmt !== 'webm' && window.lamejs && ctx.audioWorklet && [16000, 22050, 24000, 32000, 44100, 48000].includes(rate);
    if (!mp3ok) { try { ctx.close(); } catch { /* ignore */ } return this.startMediaRecorder(); }
    try {
      this.src = ctx.createMediaStreamSource(this.stream);
      await ctx.audioWorklet.addModule(workletURL());
      this.enc = new window.lamejs.Mp3Encoder(1, rate, high ? 128 : (rate <= 24000 ? 48 : 64));
      this.up = new Uploader('audio.mp3');
      await this.up.init();
      this.node = new AudioWorkletNode(ctx, 'kl-pcm', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1], channelCount: 1, channelCountMode: 'explicit' });
      this.node.port.onmessage = (ev) => this.onPCM(ev.data);
      const mute = ctx.createGain(); mute.gain.value = 0;
      this.src.connect(this.node); this.node.connect(mute); mute.connect(ctx.destination); keepClock(ctx);
      this.fmt = 'mp3';
      if (!S.audio.includes('audio.mp3')) S.audio.push('audio.mp3');
      this.timer = setInterval(() => this.up.flush(), 4000);
    } catch (e) {
      console.warn('MP3 recorder failed, using WebM', e);
      this.enc = null; try { ctx.close(); } catch { /* ignore */ }
      return this.startMediaRecorder();
    }
  }
  onPCM(f32) {
    if (this.paused || !this.enc) return;
    const i16 = new Int16Array(f32.length);
    for (let i = 0; i < f32.length; i++) { const s = Math.max(-1, Math.min(1, f32[i])); i16[i] = s < 0 ? s * 0x8000 : s * 0x7fff; }
    const mp3 = this.enc.encodeBuffer(i16);
    if (mp3.length) this.up.push(new Uint8Array(mp3.buffer, mp3.byteOffset, mp3.length));
  }
  async startMediaRecorder() {
    if (!window.MediaRecorder) { toast('এই ব্রাউজারে অডিও রেকর্ড করা যাচ্ছে না, শুধু লেখা হবে', 'warn'); return; }
    const type = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus'].find((t) => MediaRecorder.isTypeSupported(t));
    const ext = type && type.includes('ogg') ? 'ogg' : 'webm';
    let n = 1, name = `audio.${ext}`;
    while (S.audio.includes(name)) { n++; name = `audio-${n}.${ext}`; }
    S.audio.push(name);
    this.up = new Uploader(name); this.fmt = ext;
    await this.up.init();
    this.mr = new MediaRecorder(this.stream, type ? { mimeType: type, audioBitsPerSecond: 48000 } : undefined);
    this.mr.ondataavailable = (e) => { if (e.data && e.data.size) { const d = e.data; this.pend = this.pend.then(() => d.arrayBuffer()).then((b) => this.up.push(new Uint8Array(b))); } };
    this.mr.start(4000);
    this.timer = setInterval(() => this.up.flush(), 4000);
  }
  pause() { this.paused = true; if (this.mr && this.mr.state === 'recording') this.mr.pause(); }
  resume() { this.paused = false; if (this.mr && this.mr.state === 'paused') this.mr.resume(); }
  async stop() {
    clearInterval(this.timer);
    if (this.enc) { const last = this.enc.flush(); if (last.length) this.up.push(new Uint8Array(last.buffer, last.byteOffset, last.length)); this.enc = null; }
    if (this.mr && this.mr.state !== 'inactive') await new Promise((res) => { this.mr.onstop = res; this.mr.stop(); });
    await this.pend;
    try { if (this.src) this.src.disconnect(); if (this.node) this.node.disconnect(); } catch { /* ignore */ }
    if (this.ctx) { try { await this.ctx.close(); } catch { /* ignore */ } }
    if (this.up) { await this.up.flush(); if (this.up.q.length) { await sleep(800); await this.up.flush(); } }
  }
}
function setMeter(rms) {
  const db = 20 * Math.log10(Math.max(rms, 1e-6));
  const lv = Math.max(0, Math.min(1, (db + 58) / 52));
  $('#meter').style.width = (lv * 100).toFixed(0) + '%';
}

/* =====================================================================
   Recording (microphone)
   ===================================================================== */
const REC = { state: 'idle', stream: null, mic: null, wake: null, peaksTimer: 0, p0: 0 };
const NOTES = new Map();
function note(id, kind, text) { if (!kind) NOTES.delete(id); else NOTES.set(id, { kind, text }); renderStatus(); }

async function getMic() {
  if (mixedInput()) return phoneMic();
  const base = { echoCancellation: false, noiseSuppression: !!CFG.noiseSup, autoGainControl: CFG.autoGain !== false, channelCount: 1 };
  if (CFG.micId) {
    try { return await navigator.mediaDevices.getUserMedia({ audio: { ...base, deviceId: { exact: CFG.micId } } }); }
    catch (e) { if (e.name !== 'OverconstrainedError' && e.name !== 'NotFoundError') throw e; CFG.micId = ''; saveCfg(); toast('বেছে নেওয়া মাইকটি পাওয়া যায়নি, Windows-এর সাধারণ মাইক ব্যবহার হচ্ছে', 'warn'); }
  }
  return navigator.mediaDevices.getUserMedia({ audio: base });
}
function micEngineOpts() {
  if (mixedInput() && MIX.dest) return { track: () => MIX.track(), strict: true };
  return { track: CFG.micId && REC.stream ? REC.stream.getAudioTracks()[0].clone() : null };
}
async function startRec() {
  if (REC.state !== 'idle' || FILE.active || FAST.on) return;
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { browserProblem('no-media'); return; }
  if (CFG.engine === 'gemini' && !CFG.geminiKey && CFG.transcribe) { toast('Gemini-র key দেওয়া নেই, এবার Chrome দিয়ে লেখা হবে', 'warn', [{ label: 'key দিন', fn: () => showSettings('gemini') }]); }
  REC.state = 'starting'; renderRec();
  if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur();   // so that M, 1–9 … work at once
  pausePlayer();
  if (SERVER) { try { await ensureSession(); } catch (e) { toast('ফোল্ডার তৈরি করা যায়নি: ' + e.message, 'err'); } }
  try { REC.stream = await getMic(); }
  catch (e) { REC.state = 'idle'; renderRec(); micError(e); return; }
  REC.stream.getAudioTracks().forEach((t) => t.addEventListener('ended', () => { if (REC.state !== 'idle') { toast('মাইক্রোফোন বিচ্ছিন্ন হয়ে গেছে', 'err'); stopRec(); } }));
  REC.mic = new MicRecorder(REC.stream, { record: CFG.recordAudio, fmt: CFG.audioFmt, quality: CFG.audioQ });
  try { await REC.mic.start(); } catch (e) { console.warn(e); toast('অডিও রেকর্ড শুরু করা যায়নি, শুধু লেখা চলবে', 'warn'); }
  const withPeaks = CFG.recordAudio && REC.mic.fmt === 'mp3';
  if (withPeaks) PEAKS.padTo(Math.round((S.dur || 0) * 10));
  try { await ANALYSIS.start(REC.stream, { peaks: withPeaks }); } catch (e) { console.warn('analysis', e); if (ENG.chrome instanceof ChromeEngine) ENG.chrome = new ChromeTrackEngine(H); }   // no sound for the page: Chrome listens by itself
  if (S.mode !== 'file' || !S.segs.length) S.mode = 'mic';
  CLOCK.set(S.dur || 0); CLOCK.start(); REC.m0 = CLOCK.now(); REC.toldQuiet = false;
  REC.state = 'recording'; REC.p0 = LAST_P1 = RING.pos; REC.c0 = CLOCK.now();
  engineStart(micEngineOpts());
  if (mixedInput() && ENGINE === ENG.claude) toast('Claude ডিকটেশন শুধু ল্যাপটপের মাইকে আপনার কথা শোনে। অন্যদের কথাও লিখতে Chrome বা অফলাইন বাছুন।', 'warn', [], 12000);
  REC.peaksTimer = setInterval(() => { if (PEAKS.dirty) PEAKS.save(); }, 60000);
  wakeLock(true); renderRec(); heartbeat(); touch(300);
}
function pauseRec() {
  if (REC.state !== 'recording') return;
  engineStop(); if (REC.mic) REC.mic.pause(); ANALYSIS.pause(); CLOCK.pause();
  S.dur = CLOCK.now(); REC.state = 'paused';
  wakeLock(false); renderRec(); touch(300); heartbeat();
}
function resumeRec() {
  if (REC.state !== 'paused') return;
  if (REC.mic) REC.mic.resume();
  ANALYSIS.resume(); CLOCK.start(); REC.state = 'recording'; REC.p0 = LAST_P1 = RING.pos; REC.c0 = CLOCK.now();
  engineStart(micEngineOpts());
  wakeLock(true); renderRec(); heartbeat();
}
async function stopRec() {
  if (REC.state !== 'recording' && REC.state !== 'paused') return;
  if (REC.state === 'recording' && mixedInput()) { // let the last buffered words arrive first
    if (REC.draining) return;
    REC.draining = true;
    try { await MIX.drain(3000); } finally { REC.draining = false; }
    if (REC.state !== 'recording' && REC.state !== 'paused') return;
  }
  engineStop(); ANALYSIS.pause(); CLOCK.pause(); S.dur = CLOCK.now();
  REC.state = 'stopping'; renderRec();
  clearInterval(REC.peaksTimer);
  const mic = REC.mic; REC.mic = null;
  try { if (mic) await mic.stop(); } catch (e) { console.warn(e); }
  await Promise.all([ENG.local.drained(6000), ENG.chrome.drained && ENG.chrome.drained(7000)]);   // the last words are still being written
  await ANALYSIS.stop();
  if (REC.stream) REC.stream.getTracks().forEach((t) => t.stop());
  REC.stream = null; REC.state = 'idle'; endMeeting();
  await PEAKS.save();
  wakeLock(false); renderRec(); touch(50); heartbeat();
  playerRefresh(true);
  const acts = [];
  const spoken = S.segs.some((g) => g.src !== 'mark');
  if (spoken) acts.push({ label: 'Word-এ সেভ', fn: saveWord });
  else if (playerSource() && (canChromeFile() || (OFFLINE_OK && isBnLang(S.lang)))) acts.push({ label: 'লেখা বানান', fn: textFromRecording });
  if (!SERVER && mic && mic.up && mic.up.mem.length) acts.push({ label: 'অডিও ডাউনলোড', fn: () => downloadBlob(new Blob(mic.up.mem, { type: mic.fmt === 'mp3' ? 'audio/mpeg' : 'audio/webm' }), fileBase() + '.' + (mic.fmt || 'webm')) });
  toast(SERVER ? (spoken ? 'রেকর্ডিং শেষ। অডিও ও লেখা সেভ হয়েছে।' : 'রেকর্ডিং শেষ। অডিও সেভ হয়েছে।') : 'রেকর্ডিং শেষ।', 'ok', acts);
  autoRegroup();
}
function addMark() {
  const live = REC.state === 'recording' || REC.state === 'paused' || FILE.active;
  if (!live) { toast('রেকর্ডিং চলার সময় চিহ্ন দেওয়া যায়'); return; }
  const t = Math.max(0, clockNow() - 0.5);
  const n = S.segs.filter((g) => g.src === 'mark').length + 1;
  const seg = addSegment('গুরুত্বপূর্ণ মুহূর্ত ' + toBn(n), t, null, 'mark', { te: t });
  drawWave();
  toast('চিহ্ন দেওয়া হলো', 'ok', [{ label: 'নোট লিখুন', fn: () => { const el = $(`#segs .seg[data-id="${seg.id}"] .seg-text`); if (el) { el.focus(); document.getSelection().selectAllChildren(el); } } }], 5000);
}
function mainButton() {
  if (FAST.on) return;
  if (FILE.active) { if (FILE.playing) filePause(); else filePlay(); return; }
  if (REC.state === 'idle') startRec();
  else if (REC.state === 'recording') pauseRec();
  else if (REC.state === 'paused') resumeRec();
}
async function wakeLock(on) {
  try {
    if (on) {
      if (!REC.wake && navigator.wakeLock) { REC.wake = await navigator.wakeLock.request('screen'); REC.wake.addEventListener('release', () => { REC.wake = null; }); }
    } else if (REC.wake) { await REC.wake.release(); REC.wake = null; }
  } catch { /* not available */ }
}
function micError(e) {
  if (e && e.name === 'MeetingError') {
    toast('মিটিংয়ের শব্দ বা আপনার মাইক, কোনোটিই পাওয়া গেল না।', 'err', [{ label: 'মাইক দেখুন', fn: showPhone }, { label: 'ল্যাপটপের মাইকে রেকর্ড করুন', fn: () => { useLaptopMic(); startRec(); } }], 14000);
    return;
  }
  if (e && e.name === 'PhoneError') {
    toast('ফোন যুক্ত নেই। ফোনে “কলরব মাইক” অ্যাপে মাইক চালু আছে কিনা দেখুন।', 'err', [
      { label: 'ফোন যুক্ত করুন', fn: showPhone },
      { label: 'ল্যাপটপের মাইকে রেকর্ড করুন', fn: () => { useLaptopMic(); startRec(); } }], 14000);
    return;
  }
  if (e && (e.name === 'NotAllowedError' || e.name === 'SecurityError')) micHelp();
  else if (e && e.name === 'NotFoundError') toast('কোনো মাইক্রোফোন পাওয়া যায়নি। মাইক লাগিয়ে আবার চেষ্টা করুন।', 'err');
  else if (e && e.name === 'NotReadableError') toast('মাইক্রোফোন চালু করা যাচ্ছে না। অন্য কোনো অ্যাপ (Zoom, Meet, Teams) মাইক ব্যবহার করছে কিনা দেখুন।', 'err', [], 9000);
  else toast('মাইক্রোফোন চালু করা যায়নি: ' + (e && e.message ? e.message : e), 'err');
}
function micHelp() {
  engineStop();
  modal({
    title: 'মাইক্রোফোনের অনুমতি দিন',
    body: [
      h('p', null, 'কলরব আপনার কথা শুনতে পারছে না, কারণ মাইক্রোফোনের অনুমতি বন্ধ আছে।'),
      h('ol', { style: 'line-height:1.8;padding-left:22px' },
        h('li', null, 'উইন্ডোর উপরের দিকে মাইক্রোফোন বা তালার চিহ্নে ক্লিক করে ', h('b', null, 'Microphone: Allow'), ' দিন।'),
        h('li', null, 'না পেলে Chrome-এ এই ঠিকানা খুলে ', h('b', null, location.host), ' কে Allow করুন: ', h('span', { class: 'path' }, 'chrome://settings/content/microphone')),
        h('li', null, 'Windows-এ Settings, Privacy & security, Microphone পাতায় “Let desktop apps access your microphone” চালু রাখুন।')),
    ],
    foot: [h('button', { class: 'mbtn', onclick: () => { navigator.clipboard.writeText('chrome://settings/content/microphone').then(() => toast('ঠিকানা কপি হয়েছে')); } }, 'ঠিকানা কপি করুন'),
      h('button', { class: 'mbtn primary', onclick: () => location.reload() }, 'আবার চেষ্টা করুন')],
  });
  if (REC.state === 'recording' || REC.state === 'paused') stopRec();
}
function browserProblem(code) {
  const msg = IS_EDGE
    ? 'এটি Microsoft Edge। এখানে অনলাইনে বাংলা লেখা হয় না। Google Chrome ইনস্টল করে কলরব আবার চালান।'
    : 'এই ব্রাউজারে Chrome-এর কথা থেকে লেখা চলে না। Google Chrome ইনস্টল করে কলরব আবার চালান। অডিও রেকর্ড করা যাবে।';
  banner('browser', 'err', msg + (code && code !== 'no-sr' ? ` [${code}]` : ''), [{ label: 'Chrome নামান', fn: () => window.open('https://www.google.com/chrome/', '_blank') }]);
}

/* =====================================================================
   Transcribe an existing audio / video file
   ===================================================================== */
const FILE = { active: false, playing: false, autoPaused: false, file: null, url: null, audio: null, stream: null, analysing: false };
function pickFile() {
  if (REC.state !== 'idle' || FAST.on) { toast('আগে চলতি কাজটি শেষ করুন', 'warn'); return; }
  $('#filePick').click();
}
async function openFile(file) {
  if (!OFFLINE_OK && !wantGemini() && !chromeSpeech()) { browserProblem('no-sr'); return; }
  const busy = !!(S.segs.length || S.id), named = S.speakers.some((p) => !p.auto && S.segs.length);
  const r = await askWay({ title: 'অডিও থেকে লেখা', text: `“${file.name}”` + (busy ? '। লেখা হবে নতুন একটি কাজে, এখনকারটি লাইব্রেরিতে থাকবে।' : ''), ok: 'শুরু করুন', check: named ? 'আমার দেওয়া নামগুলো রেখে দিন' : null, play: true });
  if (!r) return;
  if (busy) await startNewSession(r.checked);
  if (r.way !== 'play') { await fastFile(file, r); return; }
  S.lang = r.lang; renderLang();
  closeFile(true);
  pausePlayer();
  S.mode = 'file'; S.source = file.name;
  if (!S.title) { S.title = file.name.replace(/\.[^.]+$/, '').slice(0, 100); $('#title').value = S.title; }
  FILE.active = true; FILE.file = file; FILE.url = URL.createObjectURL(file);
  const a = FILE.audio;
  a.src = FILE.url; a.playbackRate = CFG.fileRate; $('#fRate').value = String(CFG.fileRate);
  $('#fname').textContent = file.name; $('#fname').title = file.name;
  renderFile(); renderRec(); touch(300);
  filePeaks(file);
  keepCopy(file);
  filePlay();
}
function keepCopy(file) { // the original goes next to the text, so that it can be played later
  if (!SERVER || !CFG.keepFileCopy || file.size > 600 * 1024 * 1024) return Promise.resolve();
  return (async () => {
      try {
        await ensureSession();
        const ext = (file.name.split('.').pop() || 'mp3').toLowerCase().replace(/[^a-z0-9]/g, '');
        const name = 'source.' + (/^(mp3|webm|ogg|oga|opus|m4a|mp4|wav|aac|flac|amr|3gp|wma|mkv|mov)$/.test(ext) ? ext : 'mp3');
        const sid = S.id;
        await api(`/api/session/audio?id=${enc(sid)}&name=${name}&offset=0`, { method: 'POST', body: file, timeout: 15 * 60000 });
        if (S.id !== sid) return;
        if (!S.audio.includes(name)) S.audio.push(name);
        touch(500);
      } catch (e) { console.warn('copy source failed', e); }
  })();
}
async function filePeaks(file) {
  if (file.size > 500 * 1024 * 1024) return;
  try {
    const buf = await file.arrayBuffer();
    const ctx = new OfflineAudioContext(1, 1, 8000);
    const ab = await ctx.decodeAudioData(buf);
    const ch0 = ab.getChannelData(0), ch1 = ab.numberOfChannels > 1 ? ab.getChannelData(1) : null;
    const per = Math.round(ab.sampleRate / 10), n = Math.ceil(ch0.length / per), out = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      let mx = 0;
      for (let k = i * per, e = Math.min(ch0.length, (i + 1) * per); k < e; k++) { const v = Math.abs(ch1 ? (ch0[k] + ch1[k]) / 2 : ch0[k]); if (v > mx) mx = v; }
      out[i] = Math.min(255, Math.round(Math.sqrt(mx) * 255));
    }
    PEAKS.set(out); drawWave();
    await ensureSession().catch(() => {});
    await PEAKS.save();
  } catch (e) { console.warn('waveform', e); }
}
function fileEngineOpts() {
  const a = FILE.audio;
  return {
    fileMode: true,
    track: () => {
      let tr = FILE.stream && FILE.stream.getAudioTracks()[0];
      if (!tr || tr.readyState !== 'live') { FILE.stream = a.captureStream(); tr = FILE.stream.getAudioTracks()[0]; }
      return tr;
    },
  };
}
async function filePlay() {
  if (!FILE.active) return;
  const a = FILE.audio;
  if (a.readyState < 2) await new Promise((res) => { a.addEventListener('canplay', res, { once: true }); setTimeout(res, 4000); });
  try { if (SERVER) await ensureSession(); } catch { /* keep going */ }
  try { await a.play(); } catch (e) { toast('ফাইলটি চালানো যাচ্ছে না: ' + e.message, 'err'); return; }
  if (!FILE.stream) FILE.stream = a.captureStream ? a.captureStream() : null;
  if (!FILE.stream) { a.pause(); toast('এই ব্রাউজারে ফাইল শুনে লেখা যায় না, Google Chrome ব্যবহার করুন', 'err'); return; }
  if (!FILE.analysing) { try { await ANALYSIS.start(FILE.stream, { peaks: false }); FILE.analysing = true; } catch (e) { console.warn(e); } }
  ANALYSIS.resume();
  FILE.playing = true; FILE.autoPaused = false;
  engineStart(fileEngineOpts());
  wakeLock(true); renderFile(); renderRec(); heartbeat();
}
function filePause() {
  FILE.autoPaused = false;
  if (FILE.audio) FILE.audio.pause();
  engineStop(); ANALYSIS.pause(); FILE.playing = false;   // silence between two parts would shift the times
  S.dur = Math.max(S.dur || 0, FILE.audio ? FILE.audio.currentTime : 0);
  wakeLock(false); renderFile(); renderRec(); touch(300); setMeter(0);
}
function closeFile(silent) {
  if (!FILE.active && !FILE.url) return;
  filePause();
  if (FILE.analysing) { ANALYSIS.stop(); FILE.analysing = false; }
  FILE.stream = null;
  if (FILE.url) URL.revokeObjectURL(FILE.url);
  FILE.url = null; FILE.file = null; FILE.active = false;
  FILE.audio.removeAttribute('src'); FILE.audio.load();
  renderFile(); renderRec(); playerRefresh(true); renderLive();
}
function renderFile() {
  const a = FILE.audio, b = $('#fPlay'), bar = $('#filebar');
  bar.classList.toggle('hidden', !FILE.active && !FAST.on);
  bar.classList.toggle('fast', FAST.on);
  $('#fRate').classList.toggle('hidden', FAST.on); b.classList.toggle('hidden', FAST.on);
  $('#fClose').textContent = FAST.on ? 'থামান' : 'বন্ধ';
  if (FAST.on) {
    const k = FAST.dur ? Math.min(1, FAST.pos / FAST.dur) : 0;
    $('#fname').textContent = FAST.name;
    $('#fProg i').style.width = (k * 100).toFixed(1) + '%';
    const spent = (Date.now() - FAST.t0) / 1000, left = k > 0.02 && spent > 4 ? spent * (1 - k) / k : 0;
    $('#fTime').textContent = FAST.note ? FAST.note + '…' : FAST.dur ? toBn(Math.round(k * 100)) + '%' + (left ? ', বাকি প্রায় ' + durWords(Math.max(5, Math.round(left / 5) * 5)) : '') : bnTime(FAST.pos) + ' লেখা হয়েছে';
    return;
  }
  const d = isFinite(a.duration) ? a.duration : 0;
  $('#fTime').textContent = bnTime(a.currentTime) + (d ? ' / ' + bnTime(d) : '');
  $('#fProg i').style.width = d ? (a.currentTime / d * 100).toFixed(2) + '%' : '0';
  b.textContent = '';
  b.append(icon(FILE.playing ? 'pause' : 'play'), h('span', null, FILE.playing ? 'বিরতি' : (a.currentTime > 0.5 ? 'আবার চালান' : 'লেখা শুরু')));
}
function wireFile() {
  const a = FILE.audio = $('#fileAudio');
  a.addEventListener('timeupdate', () => { renderFile(); if (FILE.active) { clockText($('#timer'), fmtTime(a.currentTime)); drawWave(); } });
  a.addEventListener('loadedmetadata', () => { renderFile(); if (FILE.active && isFinite(a.duration)) { S.dur = Math.max(S.dur || 0, a.duration); } });
  a.addEventListener('ended', () => {
    if (!FILE.active) return;
    filePause(); S.dur = a.duration || S.dur; touch(100);
    toast('ফাইল শেষ, লেখা তৈরি।', 'ok', [{ label: 'Word-এ সেভ', fn: saveWord }]);
    autoRegroup();
  });
  a.addEventListener('error', () => {
    if (!FILE.active) return;
    toast('এই ফাইলটি চালানো যাচ্ছে না। MP3, M4A, WAV, OGG বা MP4 ফাইল দিন।', 'err', [], 8000);
    closeFile(true);
  });
  $('#filePick').addEventListener('change', (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) openFile(f); });
  $('#fPlay').addEventListener('click', () => (FILE.playing ? filePause() : filePlay()));
  $('#fClose').addEventListener('click', () => { if (FAST.on) FAST.stop = true; else closeFile(); });
  $('#fRate').addEventListener('change', (e) => { CFG.fileRate = +e.target.value || 1; saveCfg(); a.playbackRate = CFG.fileRate; });
  $('#fProg').addEventListener('click', (e) => {
    const r = e.currentTarget.getBoundingClientRect(); const d = a.duration;
    if (FAST.on || !isFinite(d) || !d) return;
    a.currentTime = Math.max(0, Math.min(d, (e.clientX - r.left) / r.width * d));
    if (ENGINE.active) ENGINE.restart();
    renderFile();
  });
}

/* =====================================================================
   Player: listen to a recording, waveform, follow the text
   ===================================================================== */
const PLAYER = { a: null, url: null, hl: null, touched: 0 };   // touched: when the reader last scrolled by hand
function playerSource() {
  if (!SERVER || !S.id) return null;
  if (S.audio.includes('audio.mp3')) return 'audio.mp3';
  return S.audio.find((x) => x.startsWith('source.')) || S.audio.find((x) => /^audio/.test(x)) || null;
}
function playerRefresh(force) {
  const name = playerSource();
  const recording = REC.state !== 'idle';
  $('#player').classList.toggle('hidden', !name || recording || FILE.active || FAST.on);
  $('#transcript').classList.toggle('has-audio', !!name);
  if (!name || recording) { drawWave(); return; }
  const url = `/api/session/file?id=${enc(S.id)}&name=${enc(name)}&t=${TOKEN}`;
  if (force || PLAYER.url !== url) {
    PLAYER.url = url;
    PLAYER.a.src = url + '&v=' + Date.now();
    PLAYER.a.load();
  }
  drawWave();
}
function pausePlayer() { if (PLAYER.a && !PLAYER.a.paused) PLAYER.a.pause(); }
function playFrom(t) {
  if (FILE.active) { FILE.audio.currentTime = Math.max(0, t - 0.3); return; }
  if (REC.state !== 'idle' || FAST.on) return;
  if (!playerSource()) { toast('এই কাজের অডিও নেই'); return; }
  const a = PLAYER.a;
  const go = () => { a.currentTime = Math.max(0, t - 0.3); a.play().catch(() => {}); };
  if (a.readyState >= 1) go(); else a.addEventListener('loadedmetadata', go, { once: true });
}
function totalDur() {
  const a = PLAYER.a;
  if (FILE.active && isFinite(FILE.audio.duration) && FILE.audio.duration > 0) return FILE.audio.duration;
  if (REC.state === 'idle' && a && isFinite(a.duration) && a.duration > 0) return a.duration;
  return Math.max(PEAKS.n / 10, S.dur || 0, 1);
}
let waveQueued = false;
function drawWave() {
  if (waveQueued) return;
  waveQueued = true;
  requestAnimationFrame(() => { waveQueued = false; drawWaveNow(); });
}
function drawWaveNow() {
  const cv = $('#wave');
  if (!cv || cv.offsetParent === null) return;
  const w = cv.clientWidth, hh = cv.clientHeight; if (!w || !hh) return;
  const dpr = window.devicePixelRatio || 1;
  if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(hh * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(hh * dpr); }
  const g = cv.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, hh);
  const recording = REC.state !== 'idle';
  const total = totalDur();
  const cur = recording ? total : (FILE.active ? FILE.audio.currentTime : (PLAYER.a.currentTime || 0));
  const top = 2, bottom = hh - 9, mid = (top + bottom) / 2, half = (bottom - top) / 2;
  const n = PEAKS.n;
  for (let x = 0; x < w; x += 3) {
    const i0 = Math.floor(x / w * total * 10), i1 = Math.max(i0 + 1, Math.floor((x + 3) / w * total * 10));
    let mx = 0; for (let i = i0; i < i1 && i < n; i++) if (PEAKS.arr[i] > mx) mx = PEAKS.arr[i];
    const bh = Math.max(0.75, mx / 255 * half);
    g.fillStyle = x / w * total <= cur ? '#2b3a9e' : '#bcc4e2';
    g.fillRect(x, mid - bh, 2, bh * 2);
  }
  for (const s of S.segs) {
    if (s.src === 'mark') { const x = s.t / total * w; g.fillStyle = '#e0a21b'; g.beginPath(); g.moveTo(x - 4, 0); g.lineTo(x + 4, 0); g.lineTo(x + 4, 9); g.lineTo(x, 6); g.lineTo(x - 4, 9); g.fill(); g.fillRect(x - 0.75, 0, 1.5, hh - 7); continue; }
    const sp = spkById(s.spk); if (!sp) continue;
    const x0 = s.t / total * w, x1 = Math.max(x0 + 1.5, (s.te && s.te > s.t ? s.te : s.t + 2) / total * w);
    g.fillStyle = sp.color; g.fillRect(x0, hh - 4, x1 - x0, 3);
  }
  if (!recording && cur > 0) { const x = cur / total * w; g.fillStyle = '#1c2340'; g.fillRect(x - 1, 0, 2, hh); }
}
function highlightPlaying() {
  if (REC.state !== 'idle' || FILE.active) return;
  const t = PLAYER.a.currentTime;
  let found = null;
  for (const s of S.segs) { if (s.src === 'mark') continue; if (s.t <= t + 0.2) found = s; else break; }
  if (found === PLAYER.hl) return;
  if (PLAYER.hl) { const o = $(`#segs .seg[data-id="${PLAYER.hl.id}"]`); if (o) o.classList.remove('playing'); }
  PLAYER.hl = found;
  if (found && !PLAYER.a.paused) {
    const el = $(`#segs .seg[data-id="${found.id}"]`);
    if (el) { el.classList.add('playing'); if (Date.now() - PLAYER.touched > 6000 && !el.contains(document.activeElement)) el.scrollIntoView({ block: 'center', behavior: CALM.matches ? 'auto' : 'smooth' }); }
  }
}
function renderPlayer() {
  const a = PLAYER.a, d = isFinite(a.duration) ? a.duration : 0;
  $('#pTime').textContent = bnTime(a.currentTime) + ' / ' + bnTime(d || S.dur);
  setIcon($('#pPlayIc'), a.paused ? 'play' : 'pause');
  drawWave();
}
function wirePlayer() {
  const a = PLAYER.a = $('#playAudio');
  a.addEventListener('timeupdate', () => { renderPlayer(); highlightPlaying(); });
  a.addEventListener('play', renderPlayer);
  a.addEventListener('pause', () => { renderPlayer(); if (PLAYER.hl) { const o = $(`#segs .seg[data-id="${PLAYER.hl.id}"]`); if (o) o.classList.remove('playing'); PLAYER.hl = null; } });
  a.addEventListener('loadedmetadata', renderPlayer);
  a.addEventListener('ended', renderPlayer);
  $('#pPlay').addEventListener('click', () => { if (a.paused) a.play().catch(() => toast('অডিও চালানো যাচ্ছে না', 'err')); else a.pause(); });
  $('#pBack').addEventListener('click', () => { a.currentTime = Math.max(0, a.currentTime - 5); });
  $('#pFwd').addEventListener('click', () => { a.currentTime = Math.min(a.duration || 0, a.currentTime + 5); });
  $('#pRate').addEventListener('change', (e) => { a.playbackRate = +e.target.value || 1; });
  for (const ev of ['wheel', 'touchmove', 'pointerdown']) $('#transcript').addEventListener(ev, () => { PLAYER.touched = Date.now(); }, { passive: true });
  const cv = $('#wave');
  const seek = (e) => {
    const r = cv.getBoundingClientRect(), t = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * totalDur();
    if (FILE.active) { FILE.audio.currentTime = t; return; }
    if (REC.state !== 'idle') return;
    a.currentTime = t; drawWave();
  };
  cv.addEventListener('mousedown', (e) => { seek(e); const mv = (ev) => seek(ev); const up = () => { removeEventListener('mousemove', mv); removeEventListener('mouseup', up); }; addEventListener('mousemove', mv); addEventListener('mouseup', up); });
  new ResizeObserver(() => drawWave()).observe(cv);
}
