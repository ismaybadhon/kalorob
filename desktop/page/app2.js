// SPDX-FileCopyrightText: 2026 Md Ismay Azam Badhon
// SPDX-License-Identifier: GPL-3.0-or-later
/* =====================================================================
   Speech engines
   ===================================================================== */
// 1) Chrome's built-in speech service (free, no key) with auto-restart.
class ChromeEngine {
  constructor(handlers) {
    this.h = handlers; this.want = false; this.sr = null; this.track = null; this.lang = 'bn-BD';
    this.timer = 0; this.lastEvent = 0; this.startedAt = 0; this.err = null; this.interim = ''; this.fails = 0; this.fileMode = false;
  }
  get active() { return this.want; }
  get label() { return 'Chrome'; }
  start(lang, opts = {}) {
    this.lang = lang; this.track = opts.track || null; this.fileMode = !!opts.fileMode; this.strict = !!opts.strict; this.want = true; this.fails = 0;
    if (this.sr) this.restart(); else this.spawn();
  }
  stop() {
    this.want = false; clearTimeout(this.timer); this.timer = 0;
    if (this.sr) { try { this.sr.stop(); } catch { /* ignore */ } }
  }
  restart() {
    if (!this.sr) { this.spawn(); return; }
    try { this.sr.stop(); } catch { this.sr = null; this.spawn(); }
  }
  kick() { this.restart(); }
  spawnIfIdle() { if (this.want && !this.sr && !this.timer) this.spawn(); }
  setLang(lang) { this.lang = lang; if (this.want) this.restart(); }
  spawn() {
    clearTimeout(this.timer); this.timer = 0;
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
      let delay = 120;
      if (this.err === 'network') { this.fails++; delay = Math.min(1000 * 2 ** Math.min(this.fails, 4), 15000); }
      else if (this.err === 'audio-capture') { this.fails++; delay = 3000; }
      else if (this.err && this.err !== 'no-speech' && this.err !== 'aborted') { this.fails++; delay = Math.min(600 * this.fails, 6000); }
      this.h.onState('restarting', this.err);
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

// 2) Google Gemini live transcription (optional, needs a free API key; adds punctuation & clean-up).
function pcm16b64(f32) {
  const b = new Uint8Array(f32.length * 2), dv = new DataView(b.buffer);
  for (let i = 0; i < f32.length; i++) { const s = Math.max(-1, Math.min(1, f32[i])); dv.setInt16(i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true); }
  let bin = '';
  for (let i = 0; i < b.length; i += 0x8000) bin += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000));
  return btoa(bin);
}
class GeminiEngine {
  constructor(handlers) {
    this.h = handlers; this.want = false; this.cur = null; this.old = null; this.interim = ''; this.lastEvent = 0; this.startedAt = 0;
    this.timer = 0; this.queue = []; this.finalBuf = ''; this.finalTimer = 0; this.fails = 0; this.lang = 'bn-BD';
  }
  get active() { return this.want; }
  get sr() { return this.cur && this.cur.ready ? this.cur.ws : null; }
  get label() { return 'Gemini'; }
  start(lang, opts = {}) {
    this.lang = lang; this.want = true; this.fails = 0; this.fileMode = !!opts.fileMode;
    ANALYSIS.listen(this);
    if (!this.cur) this.connect();
  }
  stop() {
    this.want = false; ANALYSIS.unlisten(this); clearTimeout(this.timer); this.timer = 0;
    const c = this.cur; this.cur = null;
    if (c) { this.endStream(c); setTimeout(() => { this.commitFinal(); this.closeConn(c); }, 1800); }
    this.queue = [];
    this.h.onState('stopped');
  }
  restart() { const c = this.cur; if (c && c.ready) this.endStream(c); }
  kick() { this.rotate(true); }
  spawnIfIdle() { if (this.want && !this.cur && !this.timer) this.connect(); }
  setLang(lang) {
    this.lang = lang;
    if (this.want) { const c = this.cur; this.cur = null; if (c) { this.endStream(c); setTimeout(() => this.closeConn(c), 1500); } this.connect(); }
  }
  url() { return (CFG.geminiURL || GEMINI_WS) + '?key=' + enc(CFG.geminiKey || ''); }
  connect() {
    clearTimeout(this.timer); this.timer = 0;
    if (!this.want) return;
    let ws;
    try { ws = new WebSocket(this.url()); } catch (e) { this.h.onError('gemini-failed', String(e)); this.want = false; return; }
    const c = { ws, ready: false, opened: Date.now() };
    this.cur = c; this.startedAt = Date.now(); this.lastEvent = Date.now();
    ws.onopen = () => {
      const vocab = wordLines().map((p) => p[1] || p[0]).slice(0, 1000);
      const iat = { languageCodes: CFG.geminiAutoLang ? [] : [this.lang], mode: CFG.geminiMode === 'VERBATIM' ? 'VERBATIM' : 'SMART' };
      if (vocab.length) iat.customVocabulary = vocab;
      this.send(c, { setup: { model: 'models/' + (CFG.geminiModel || 'gemini-3.5-transcribe-live'), generationConfig: { responseModalities: ['TEXT'] }, inputAudioTranscription: iat } });
    };
    ws.onmessage = (ev) => this.onMsg(c, ev);
    ws.onclose = (ev) => this.onClose(c, ev);
  }
  async onMsg(c, ev) {
    let txt = ev.data;
    if (typeof txt !== 'string') { try { txt = await new Response(txt).text(); } catch { return; } }
    const m = safeJSON(txt);
    if (!m) return;
    this.lastEvent = Date.now();
    if (m.setupComplete) {
      c.ready = true; this.fails = 0;
      if (c === this.cur) {
        for (const q of this.queue) this.send(c, q);
        this.queue = [];
        this.h.onState('listening');
        if (this.old) { const o = this.old; this.old = null; this.endStream(o); setTimeout(() => this.closeConn(o), 5000); }
      }
      return;
    }
    if (m.error) { this.h.onError('gemini', String(m.error.message || JSON.stringify(m.error)).slice(0, 200)); return; }
    if (m.goAway) { this.rotate(); return; }
    const sc = m.serverContent;
    if (!sc) return;
    const ft = sc.inputTranscription && sc.inputTranscription.text;
    const it = sc.interimInputTranscription && sc.interimInputTranscription.text;
    if (ft) { this.interim = ''; this.finalBuf = this.finalBuf ? this.finalBuf + ' ' + ft : ft; clearTimeout(this.finalTimer); this.finalTimer = setTimeout(() => this.commitFinal(), 700); }
    if (typeof it === 'string') { if (it && this.finalBuf) this.commitFinal(); this.interim = it; this.h.onInterim(it); }
    if (sc.turnComplete) this.commitFinal();
  }
  commitFinal() {
    clearTimeout(this.finalTimer);
    const t = this.finalBuf.trim(); this.finalBuf = '';
    if (t) { this.interim = ''; this.h.onFinal(t); }
  }
  onClose(c, ev) {
    if (c === this.old) { this.old = null; return; }
    if (c !== this.cur) return;
    this.cur = null; this.commitFinal(); this.interim = ''; this.h.onInterim('');
    if (!this.want) return;
    const reason = String((ev && ev.reason) || '');
    if (!c.ready) {
      this.fails++;
      if (this.fails >= 3 || /key|permission|not found|quota|exhaust|invalid|denied|unauth|billing|model/i.test(reason)) {
        this.want = false; ANALYSIS.unlisten(this);
        this.h.onError('gemini-failed', reason || ('code ' + (ev && ev.code)));
        return;
      }
    }
    this.h.onState('restarting');
    this.timer = setTimeout(() => { this.timer = 0; this.connect(); }, Math.min(600 * 2 ** this.fails, 8000));
  }
  rotate(force) { // fresh session before the 10-minute limit (or when stuck)
    if (!this.want || !this.cur || this.old) return;
    if (!this.cur.ready && !force) return;
    this.old = this.cur; this.cur = null; this.connect();
  }
  endStream(c) { this.send(c, { realtimeInput: { audioStreamEnd: true } }); }
  closeConn(c) { try { c.ws.close(1000); } catch { /* ignore */ } }
  send(c, obj) { if (c && c.ws.readyState === 1) c.ws.send(JSON.stringify(obj)); }
  onPCM(f32) {
    if (!this.want) return;
    const msg = { realtimeInput: { audio: { data: pcm16b64(f32), mimeType: 'audio/pcm;rate=16000' } } };
    const c = this.cur;
    if (c && c.ready) {
      this.send(c, msg);
      if (Date.now() - c.opened > (CFG.geminiRotateMs || 9.3 * 60000)) this.rotate();
    } else { this.queue.push(msg); if (this.queue.length > 150) this.queue.shift(); }
    if (this.old && this.old.ready && this.old.ws.readyState === 1 && !this.cur) this.send(this.old, msg);
  }
}

/* =====================================================================
   Utterances → lines
   ===================================================================== */
let UTT = null;     // the sentence being spoken now: { t, spk, p0, manual }
let LIVE = '';
let LAST_P1 = 0;    // where the previous sentence ended in the 16 kHz buffer
const nowSpk = () => CFG.spkMode === 'auto' && SPK_READY ? null : S.cur;   // null: the voice decides
const H = {
  onInterim(text) {
    LIVE = text || '';
    if (LIVE && !UTT) {
      const lead = ENGINE === ENG.gemini ? 0.7 : 1.1;
      UTT = { t: Math.max(0, clockNow() - lead), spk: nowSpk(), p0: Math.max(LAST_P1 - 1600, RING.pos - lead * 16000) };
    }
    renderLive();
  },
  onFinal(text, at) {
    if (at) { // the offline engine and Claude mode know exactly which stretch of the recording this is
      const pos = RING.pos, t = (x) => Math.max(0, clockNow() - (pos - x) / 16000), u0 = UTT;
      UTT = null; LIVE = ''; LAST_P1 = at.p1;
      renderLive();
      addSegment(text, t(at.p0), (u0 && u0.spk) || nowSpk(), 'mic', { te: t(at.p1), p0: at.p0, p1: at.p1, manual: !!(u0 && u0.manual) });
      return;
    }
    const lag = ENGINE === ENG.gemini ? 0.2 : 0.3;
    const p1 = RING.pos - lag * 16000;
    let u = UTT;
    UTT = null; LIVE = '';
    if (!u) {
      const est = Math.min(15, Math.max(1.5, String(text).length / 13));
      u = { t: Math.max(0, clockNow() - est - lag), spk: nowSpk(), p0: Math.max(LAST_P1 - 1600, p1 - est * 16000) };
    }
    LAST_P1 = p1;
    renderLive();
    addSegment(text, u.t, u.spk || nowSpk(), FILE.active ? 'file' : 'mic', { te: Math.max(u.t + 0.4, clockNow() - lag), p0: u.p0, p1, manual: u.manual });
  },
  onState(st) {
    if (st === 'listening') {
      if (!NETSW.off) note('engine', null);
      if (FILE.autoPaused && FILE.active) { FILE.autoPaused = false; FILE.audio.play().catch(() => {}); }
    } else if (st === 'restarting') {
      if (FILE.active && FILE.playing && !FILE.audio.paused && ENGINE === ENG.chrome) { FILE.audio.pause(); FILE.autoPaused = true; }
    }
    renderStatus();
  },
  onError(code, msg) {
    switch (code) {
      case 'no-speech': case 'aborted': break;
      case 'network':
        if (goOffline()) break;
        note('engine', 'warn', navigator.onLine ? 'ইন্টারনেটে সমস্যা, লেখা একটু থেমে আছে' : 'ইন্টারনেট নেই, লেখা থেমে আছে। অডিও রেকর্ড চলছে');
        break;
      case 'offline-lang':
        note('engine', 'warn', 'অফলাইনে শুধু বাংলা লেখা যায়। এখন শুধু অডিও রেকর্ড হচ্ছে');
        break;
      case 'offline-failed':
        note('engine', 'err', 'অফলাইন ইঞ্জিন চালু হলো না');
        toast('অফলাইন ইঞ্জিন চালু হলো না। Kalorob.exe-এর পাশে engine ফোল্ডারটি আছে কিনা দেখুন।', 'err', [], 9000);
        break;
      case 'audio-capture': if (goOffline('mic')) break; note('engine', 'err', 'মাইক্রোফোন পাওয়া যাচ্ছে না'); break;
      case 'not-allowed': micHelp(); break;
      case 'service-not-allowed': case 'language-not-supported': if (!goOffline('service')) browserProblem(code); break;
      case 'track-failed':
        if (FILE.active) { toast('এই Chrome-এ ফাইল চালিয়ে লেখা গেল না। Chrome আপডেট করে আবার চেষ্টা করুন।', 'err'); filePause(); }
        else if (OFFLINE_OK && isBnLang(S.lang) && REC.state === 'recording') { ENGINE = ENG.local; ENGINE.start(S.lang, { from: Math.max(LAST_P1, REC.p0 || 0) }); renderEngine(); toast('এই Chrome-এ ফোন বা মিটিংয়ের অডিও থেকে লেখা চলে না, তাই অফলাইন ইঞ্জিনে লেখা হচ্ছে। Chrome আপডেট করলে ঠিক হবে।', 'warn', [], 10000); }
        else toast('এই Chrome-এ ফোন বা মিটিংয়ের অডিও থেকে লেখা চালু করা গেল না। Chrome আপডেট করুন। অডিও রেকর্ড ঠিকই চলছে।', 'err', [], 14000);
        break;
      case 'gemini':
        note('engine', 'warn', 'Gemini: ' + msg);
        break;
      case 'gemini-failed':
        toast('Gemini চালু হলো না (' + (msg || 'সংযোগ ব্যর্থ') + ')। key ও ইন্টারনেট দেখুন। এখন Chrome দিয়ে লেখা চলবে।', 'err', [{ label: 'সেটিংস', fn: () => showSettings('gemini') }], 12000);
        if (REC.state === 'recording' || FILE.playing) { ENGINE = ENG.chrome; engineStart(FILE.active ? fileEngineOpts() : micEngineOpts(), true); }
        renderEngine();
        break;
      default: note('engine', 'warn', 'লেখায় সমস্যা (' + code + '), আবার চেষ্টা হচ্ছে');
    }
    renderStatus();
  },
};
const ENG = { chrome: new ChromeEngine(H), gemini: new GeminiEngine(H), local: new LocalEngine(H), claude: new ClaudeEngine(H) };
let ENGINE = ENG.chrome;
function wantGemini() { return CFG.engine === 'gemini' && !!CFG.geminiKey; }
// Is Chrome's own speech service usable here? (Edge has the function but not Bangla.)
const chromeSpeech = () => !!SR && !IS_EDGE;
function pickEngine() {
  NETSW.off = false; clearTimeout(NETSW.timer);
  if (wantGemini()) return ENG.gemini;
  if (CFG.engine === 'claude' && !FILE.active) return ENG.claude;
  if (CFG.engine === 'offline') return ENG.local;            // chosen for privacy: never switch to an online one by itself
  if (canGoOffline() && !FILE.active) {
    if (!chromeSpeech()) return ENG.local;
    if (!navigator.onLine) { NETSW.off = true; note('engine', 'warn', 'ইন্টারনেট নেই, অফলাইনে লেখা চলছে'); watchNet(); return ENG.local; }
  }
  return ENG.chrome;
}
function engineStart(opts, keepCurrent) {
  if (!CFG.transcribe) return;
  if (!keepCurrent) ENGINE = pickEngine();
  if (ENGINE === ENG.chrome && !SR) { browserProblem('no-sr'); return; }
  ENGINE.start(S.lang, opts || {});
  renderEngine();
}
function engineStop() { for (const e of Object.values(ENG)) if (e.active || e === ENG.chrome) e.stop(); UTT = null; NETSW.off = false; clearTimeout(NETSW.timer); note('engine', null); }

/* =====================================================================
   Text clean-up and spoken punctuation
   ===================================================================== */
const VC = {
  bn: [
    [['নতুন অনুচ্ছেদ', 'নতুন প্যারা', 'নতুন প্যারাগ্রাফ'], '\n\n'], [['নতুন লাইন', 'পরের লাইন'], '\n'],
    [['প্রশ্নবোধক চিহ্ন', 'প্রশ্নবোধক', 'প্রশ্ন চিহ্ন'], '?'], [['বিস্ময়সূচক চিহ্ন', 'আশ্চর্যবোধক চিহ্ন', 'বিস্ময় চিহ্ন'], '!'],
    [['সেমিকোলন'], ';'], [['কোলন'], ':'], [['দাঁড়ি চিহ্ন', 'দাঁড়ি', 'দাড়ি', 'পূর্ণচ্ছেদ'], '।'], [['কমা চিহ্ন', 'কমা'], ','],
  ],
  en: [
    [['new paragraph'], '\n\n'], [['new line', 'next line'], '\n'], [['question mark'], '?'],
    [['exclamation mark', 'exclamation point'], '!'], [['semicolon'], ';'], [['colon'], ':'], [['full stop', 'period'], '.'], [['comma'], ','],
  ],
};
const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function applyVoiceCommands(text, lang) {
  const list = VC[isBnLang(lang) ? 'bn' : 'en'].flatMap(([ps, sym]) => ps.map((p) => [p.normalize('NFC'), sym])).sort((a, b) => b[0].length - a[0].length);
  let t = ' ' + text.normalize('NFC') + ' ';
  for (const [p, sym] of list) t = t.replace(new RegExp('\\s' + escRe(p) + '(?=[\\s,.!?।;:])', isBnLang(lang) ? 'g' : 'gi'), sym);
  return t.replace(/[ \t]+([।,;:?!.])/g, '$1').replace(/[ \t]*\n[ \t]*/g, '\n').replace(/[ \t]{2,}/g, ' ').trim();
}
// য়, ড় and ঢ় can be stored in two ways that look the same. Keyboards type the single-letter one, so that
// one is kept everywhere; otherwise a search in Word would miss half of the words.
const bnForm = (t) => String(t).normalize('NFC').replace(/\u09AF\u09BC/g, '\u09DF').replace(/\u09A1\u09BC/g, '\u09DC').replace(/\u09A2\u09BC/g, '\u09DD');
// "ইউনিসেফ = UNICEF" in the list of special words: the left side is written as the right side, with its ending:
// ইউনিসেফের becomes UNICEF-এর. Only whole words are changed.
const ENDINGS = 'েদের|েরা|ের|দের|রা|গুলো|টা|টি|কে|তে|\u09DFের|\u09DF|র|ে|ই|ও';
const wordLines = () => (CFG.geminiVocab || '').split(/[\n;,،]+/).map((l) => l.split('=').map((x) => bnForm(x).trim())).filter((p) => p[0]);
function wordPairs() {
  if (wordPairs.src !== CFG.geminiVocab) {
    wordPairs.src = CFG.geminiVocab;
    wordPairs.list = wordLines().filter((p) => p.length === 2 && p[1]).map(([a, b]) => [new RegExp(`(?<![\\p{L}\\p{M}\\p{N}])${escRe(a)}((?:${ENDINGS}){0,2})(?![\\p{L}\\p{M}\\p{N}])`, 'giu'), b]);
  }
  return wordPairs.list;
}
function writeAs(t) {
  for (const [re, to] of wordPairs()) t = t.replace(re, (m, end) => to + (end && /[A-Za-z0-9]$/.test(to) ? '-' + end.replace(/^ে/, 'এ') : end));
  return t;
}
function polish(raw, lang) {
  let t = String(raw || '').replace(/\s+/g, ' ').trim();
  if (!t) return '';
  if (CFG.voiceCmd) t = applyVoiceCommands(t, lang);
  if (!isBnLang(lang)) t = t.replace(/(^|[.?!]\s+|\n)([a-z])/g, (m, a, b) => a + b.toUpperCase()).replace(/\bi\b/g, 'I');
  const smart = ENGINE === ENG.gemini && CFG.geminiMode !== 'VERBATIM';
  if (CFG.autoPunct && !smart && t && !/[।?!.,;:…)"'\]\n]$/.test(t)) t += isBnLang(lang) ? '।' : '.';
  return writeAs(bnForm(t));
}

/* =====================================================================
   Lines (segments)
   ===================================================================== */
const spkById = (id) => S.speakers.find((p) => p.id === id) || null;
const segById = (id) => S.segs.find((g) => g.id === id) || null;
const prevSeg = (seg) => { const i = S.segs.indexOf(seg); for (let k = i - 1; k >= 0; k--) if (S.segs[k].src !== 'mark') return S.segs[k]; return null; };

function addSegment(raw, t, spk, src, extra = {}) {
  const lang = S.lang;
  const text = src === 'typed' || src === 'mark' ? bnForm(raw).trim() : polish(raw, lang);
  if (!text) return null;
  const seg = { id: S.seq++, t: Math.round((t || 0) * 10) / 10, te: Math.round((extra.te || t || 0) * 10) / 10, spk: spk || null, text, src, lang };
  if (extra.manual) seg.manual = true;
  if (src === 'mic' && SYSSRC.on) { const side = MIX.sideOf(seg.t, seg.te); if (side) seg.side = side; }
  Object.defineProperty(seg, '_at', { value: Date.now(), writable: true, enumerable: false, configurable: true });
  const auto = (src === 'mic' || src === 'file') && SPK_READY && extra.p0 != null;
  if (auto && CFG.spkMode === 'auto' && !seg.manual) seg.pend = true;
  let at = S.segs.length;
  if (src === 'mic') while (at > 0 && S.segs[at - 1].t > seg.t + 0.3) at--;
  S.segs.splice(at, 0, seg);
  if (!FILE.active && !FAST.on) S.dur = Math.max(S.dur || 0, CLOCK.now());
  appendRow(seg);
  touch();
  if (CFG.translate && src !== 'mark') queueTr(seg);
  if (auto) requestEmbed(seg, extra.p0, extra.p1, extra.pcm);
  return seg;
}
function isCont(seg, prev) { // same person still talking: no name again, unless there was a long pause
  return !!(prev && seg.spk && prev.spk === seg.spk && seg.src !== 'mark' && prev.src !== 'mark' && seg.t - Math.max(prev.t, prev.te || 0) < 45);
}
function rowFor(seg, prev) {
  const sp = spkById(seg.spk), mark = seg.src === 'mark';
  const row = h('div', { class: 'seg' + (isCont(seg, prev) ? ' cont' : '') + (mark ? ' mark' : ''), 'data-id': seg.id });
  row.append(h('button', { class: 'seg-time', 'data-act': 'seek', tabindex: '-1', title: 'এখান থেকে শুনুন' }, bnTime(seg.t)));
  let badge;
  if (seg.pend) badge = h('button', { class: 'seg-spk pending', 'data-act': 'spk' }, 'কণ্ঠ মেলানো হচ্ছে…');
  else {
    badge = h('button', { class: 'seg-spk' + (sp ? '' : ' none') + (seg.low && sp ? ' low' : ''), title: seg.low ? 'নিশ্চিত নয়। ক্লিক করে ঠিক করুন' : 'এই লাইনের বক্তা বদলান', 'data-act': mark ? 'none' : 'spk' }, sp ? sp.name : seg.src === 'typed' ? 'নোট' : 'নাম নেই');
    if (sp) badge.style.setProperty('--c', sp.color);
  }
  const main = h('div', { class: 'seg-main seg-body' }, badge,
    h('div', { class: 'seg-text', contenteditable: 'plaintext-only', spellcheck: 'false', 'data-act': 'text' }, seg.text));
  if (CFG.translate && !mark) main.append(trEl(seg));
  row.append(main);
  row.append(h('span', { class: 'seg-tools' },
    mark ? null : h('button', { title: 'এই লাইনের বক্তা বদলান', 'aria-label': 'এই লাইনের বক্তা বদলান', 'data-act': 'spk', 'data-only': 'cont' }, icon('user')),
    CFG.translate && !mark ? h('button', { title: 'আবার অনুবাদ করুন', 'aria-label': 'আবার অনুবাদ করুন', 'data-act': 'retr' }, icon('refresh')) : null,
    h('button', { title: 'মুছুন', 'aria-label': 'মুছুন', 'data-act': 'del' }, icon('trash'))));
  return row;
}
function trEl(seg) {
  if (seg.tr && seg.trState !== 'wait') return h('div', { class: 'seg-tr', contenteditable: 'plaintext-only', spellcheck: 'false', 'data-act': 'tr' }, seg.tr);
  if (seg.trState === 'err') return h('div', { class: 'seg-tr err', 'data-act': 'retr' }, 'অনুবাদ হয়নি। আবার চেষ্টা করতে ক্লিক করুন');
  return h('div', { class: 'seg-tr wait' }, 'অনুবাদ হচ্ছে…');
}
function segsClass() {
  const anySpk = S.speakers.length > 0 || S.segs.some((g) => g.spk) || (CFG.spkMode === 'auto' && SPK_READY);
  $('#segs').className = 'segs' + (anySpk ? '' : ' no-spk') + (CFG.showTime ? '' : ' no-time');
  $('#transcript').classList.toggle('has-audio', !!playerSource());
}
function renderAll(keepScroll) {
  const sc = $('#transcript'), top0 = sc.scrollTop;
  const box = $('#segs');
  box.textContent = '';
  segsClass();
  const frag = document.createDocumentFragment();
  S.segs.forEach((g, i) => frag.append(rowFor(g, S.segs[i - 1])));
  box.append(frag);
  document.documentElement.style.setProperty('--fs', CFG.fontSize + 'px');
  PLAYER.hl = null;
  renderStats(); renderLive();
  if (keepScroll) sc.scrollTop = top0; else scrollBottom(true);
}
function appendRow(seg) {
  const sc = $('#transcript');
  const near = sc.scrollHeight - sc.scrollTop - sc.clientHeight < 160;
  segsClass();
  // a line that ended earlier than the last one (offline catching up after a switch) goes to its place
  const i = S.segs.indexOf(seg), next = S.segs[i + 1];
  const row = rowFor(seg, S.segs[i - 1]);
  if (next) { const n = $(`#segs .seg[data-id="${next.id}"]`); if (n) { n.before(row); n.classList.toggle('cont', isCont(next, seg)); } else $('#segs').append(row); } else $('#segs').append(row);
  renderHome();
  if (near) scrollBottom(true); else $('#jump').classList.remove('hidden');
}
function rerenderSeg(seg) {
  const i = S.segs.indexOf(seg);
  const old = $(`#segs .seg[data-id="${seg.id}"]`);
  if (!old || i < 0) return;
  if (old.contains(document.activeElement)) return; // do not disturb typing
  const row = rowFor(seg, S.segs[i - 1]);
  if (old.classList.contains('playing')) row.classList.add('playing');
  old.replaceWith(row);
  const next = S.segs[i + 1];
  if (next) { const n = $(`#segs .seg[data-id="${next.id}"]`); if (n) n.classList.toggle('cont', isCont(next, seg)); }
}
function scrollBottom(force) {
  const sc = $('#transcript');
  if (force) sc.scrollTop = sc.scrollHeight;
  $('#jump').classList.add('hidden');
}
function isLive() { return REC.state === 'recording' || REC.state === 'paused' || (FILE.active && FILE.playing); }
function renderLive() {
  const live = $('#live'), on = isLive();
  live.classList.toggle('hidden', !on);
  renderHome();
  if (!on) { LIVELINE.stop(); return; }
  const sc = $('#transcript');
  const near = sc.scrollHeight - sc.scrollTop - sc.clientHeight < 160;
  const claude = ENGINE === ENG.claude && ENG.claude.active;
  $('#claudeBox').classList.toggle('hidden', !claude);
  live.classList.toggle('claude', claude);
  const sp = spkById(UTT ? UTT.spk : S.cur);
  const auto = CFG.spkMode === 'auto' && SPK_READY && !(UTT && UTT.manual);
  $('#liveTime').textContent = LIVE ? bnTime(UTT ? UTT.t : clockNow()) : '';
  const b = $('#liveSpk'), who = auto ? '' : sp ? sp.name : '';
  b.textContent = who; b.classList.toggle('hidden', !who);
  if (sp) b.style.setProperty('--c', sp.color);
  $('#liveText').textContent = LIVE || '\u200b';
  LIVELINE.start();
  if (near) sc.scrollTop = sc.scrollHeight;
}
function renderStats() {
  const lines = S.segs.filter((g) => g.src !== 'mark').length;
  $('#btnWord').classList.toggle('hidden', !S.segs.length);
  $('#btnStats').classList.toggle('hidden', !S.segs.some((g) => g.spk));
  $('#btnRedetect').classList.toggle('hidden', S.segs.filter((g) => g.emb).length < 2);
  $('#title').title = lines ? `${toBn(lines)} লাইন, ${toBn(wordCount())} শব্দ` + (S.dur > 0 ? ', ' + durWords(S.dur) : '') : '';
}
// The first screen, or (for a recording without text) the offer to write it down.
function renderHome() {
  const blank = !S.segs.length && !isLive() && !FILE.active && !FAST.on;
  const audioOnly = blank && !!playerSource();
  $('#empty').classList.toggle('hidden', !blank || audioOnly);
  if (blank && !audioOnly) HOMELINE.start(); else HOMELINE.stop();
  let nt = $('#noText');
  if (audioOnly && !nt) $('#segs').before(h('div', { id: 'noText', class: 'segs', style: 'padding:8px 0 0 var(--gut)' },
    h('p', { style: 'font-size:20px;margin:0 0 14px;max-width:30em' }, 'এই রেকর্ডিংয়ের অডিও আছে, লেখা নেই।'),
    h('button', { class: 'mbtn primary', id: 'btnTextNow', onclick: () => textFromRecording() }, icon('text'), 'লেখা বানান')));
  else if (!audioOnly && nt) nt.remove();
  $('#people').classList.toggle('hidden', blank && !audioOnly && !S.speakers.length && !PEOPLE_OPEN);
  $('#stage').classList.toggle('with-people', !$('#people').classList.contains('hidden'));
}
let PEOPLE_OPEN = false;

function wireTranscript() {
  const box = $('#segs');
  box.addEventListener('input', (e) => {
    const t = e.target, row = t.closest('.seg'); if (!row) return;
    const seg = segById(+row.dataset.id); if (!seg) return;
    if (t.dataset.act === 'text') { seg.text = t.innerText.replace(/\n+$/, ''); seg.edited = true; touch(1500); }
    if (t.dataset.act === 'tr') { seg.tr = t.innerText.replace(/\n+$/, ''); seg.trEdited = true; touch(1500); }
  });
  box.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && e.target.isContentEditable) { e.preventDefault(); e.target.blur(); }
    if (e.key === 'Escape' && e.target.isContentEditable) e.target.blur();
  });
  box.addEventListener('focusout', (e) => {
    const t = e.target, row = t.closest && t.closest('.seg'); if (!row) return;
    const seg = segById(+row.dataset.id); if (!seg) return;
    if (t.dataset.act === 'text') {
      if (!seg.text.trim()) { removeSeg(seg); return; }
      if (CFG.translate && seg.tr && seg.trSrc !== seg.text && !seg.trEdited) queueTr(seg, true);
    }
  });
  box.addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]'); if (!b) return;
    const row = b.closest('.seg'); const seg = row && segById(+row.dataset.id); if (!seg) return;
    const act = b.dataset.act;
    if (act === 'del') removeSeg(seg);
    else if (act === 'retr') { seg.trEdited = false; queueTr(seg, true); }
    else if (act === 'spk') segSpeakerMenu(seg, b);
    else if (act === 'seek') playFrom(seg.t);
  });
}
function removeSeg(seg) {
  const i = S.segs.indexOf(seg); if (i < 0) return;
  S.segs.splice(i, 1);
  const el = $(`#segs .seg[data-id="${seg.id}"]`); if (el) el.remove();
  const next = S.segs[i]; if (next) rerenderSeg(next);
  SPKM.rebuild(); touch(); renderLive(); renderSpeakers(); drawWave();
  toast(seg.src === 'mark' ? 'চিহ্ন মুছেছে' : 'লাইন মুছেছে', '', [{ label: 'ফেরত আনুন', fn: () => { S.segs.splice(Math.min(i, S.segs.length), 0, seg); SPKM.rebuild(); renderAll(true); renderSpeakers(); touch(); } }]);
}

/* =====================================================================
   Speakers: automatic voice grouping + names
   ===================================================================== */
let SPK_READY = false;
function qEmb(v) { // unit vector -> compact base64 (float32 scale + int8 values)
  let mx = 1e-9; for (let i = 0; i < v.length; i++) mx = Math.max(mx, Math.abs(v[i]));
  const sc = mx / 127, b = new Uint8Array(4 + v.length);
  new DataView(b.buffer).setFloat32(0, sc, true);
  for (let i = 0; i < v.length; i++) b[4 + i] = (Math.round(v[i] / sc) + 256) & 255;
  let s = ''; for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]);
  return btoa(s);
}
function vecOf(g) {
  if (!g.emb) return null;
  if (g._v && g._vsrc === g.emb) return g._v;
  const s = atob(g.emb), n = s.length - 4;
  const b = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i);
  const sc = new DataView(b.buffer).getFloat32(0, true);
  const v = new Float32Array(n);
  for (let i = 0; i < n; i++) { const q = b[4 + i]; v[i] = (q > 127 ? q - 256 : q) * sc; }
  Object.defineProperty(g, '_v', { value: v, writable: true, enumerable: false, configurable: true });
  Object.defineProperty(g, '_vsrc', { value: g.emb, writable: true, enumerable: false, configurable: true });
  return v;
}
const SPKM = {
  cent: new Map(), side: new Map(),   // side: lines heard online / in the room (online meetings)
  rebuild() { this.cent.clear(); this.side.clear(); for (const g of S.segs) if (g.emb && g.spk && !g.low) this.add(g.spk, vecOf(g), g.vd || 1, g.side); },
  add(id, v, w = 1, side) {
    if (!v) return;
    if (side) { const n = this.side.get(id) || { o: 0, r: 0 }; n[side]++; this.side.set(id, n); }
    w = Math.min(4, Math.max(0.5, w));
    let c = this.cent.get(id);
    if (!c || c.length !== v.length) { c = new Float32Array(v.length); this.cent.set(id, c); }
    for (let i = 0; i < v.length; i++) c[i] += v[i] * w;
  },
  otherSide(id, side) { const n = side && this.side.get(id); return !!n && (side === 'o' ? n.r > 2 * n.o : n.o > 2 * n.r); },
  sims(v, side) {
    const out = [];
    for (const [id, c] of this.cent) {
      if (!spkById(id) || c.length !== v.length || this.otherSide(id, side)) continue;   // nobody is both online and in the room
      let dot = 0, n = 0;
      for (let i = 0; i < v.length; i++) { dot += v[i] * c[i]; n += c[i] * c[i]; }
      out.push({ id, sim: dot / (Math.sqrt(n) || 1) });
    }
    return out.sort((a, b) => b.sim - a.sim);
  },
};
function autoName(n) {
  const p = CFG.spkPrefix || 'অংশগ্রহণকারী';
  return p + ' ' + (/^[\x20-\x7e]+$/.test(p) ? n : toBn(n));
}
function nextColor() {
  const used = new Set(S.speakers.map((p) => p.color));
  return COLORS.find((c) => !used.has(c)) || COLORS[S.speakers.length % COLORS.length];
}
function newSpeaker(name, auto) {
  const p = { id: 'p' + (S.spkSeq++), name: String(name).slice(0, 40), color: nextColor(), auto: !!auto };
  S.speakers.push(p);
  return p;
}
function newAutoSpeaker() { return newSpeaker(autoName(S.autoNo++), true); }

async function requestEmbed(seg, p0, p1, ready) {
  const pcm = ready || RING.slice(p0, p1);
  if (!pcm) { finishAssign(seg, null, 0); return; }
  try {
    const r = await api('/api/embed', { method: 'POST', body: pcm.buffer, timeout: 15000 });
    if (r && r.emb) {
      const v = Float32Array.from(r.emb);
      seg.emb = qEmb(v); seg.vd = r.voiced;
      finishAssign(seg, v, r.voiced);
    } else finishAssign(seg, null, r ? r.voiced : 0);
  } catch { finishAssign(seg, null, 0); }
}
function finishAssign(seg, v, voiced) {
  const pending = seg.pend;
  delete seg.pend;
  if (!S.segs.includes(seg)) return;
  if (seg.manual) { if (v) SPKM.add(seg.spk, v, voiced, seg.side); }
  else if (pending && CFG.spkMode === 'auto') {
    const th = CFG.spkTh;
    const best = v ? SPKM.sims(v, seg.side)[0] : null;
    let id, low = false;
    if (v && best && best.sim >= th) id = best.id;
    else if (v && voiced >= 1.2) id = newAutoSpeaker().id;
    else {
      low = true;
      const prev = prevSeg(seg);
      id = (best && best.sim >= th - 0.15) ? best.id : (prev && prev.spk) || (best && best.id) || null;
      if (!id) { id = newAutoSpeaker().id; low = !v; }
    }
    seg.spk = id; seg.low = low;
    if (v && !low) SPKM.add(id, v, voiced, seg.side);
    S.cur = id;
  } else if (v && seg.spk && !seg.low) SPKM.add(seg.spk, v, voiced, seg.side);
  rerenderSeg(seg); renderSpeakers(); touch(); drawWave();
}

// Re-detect: group all lines again by voice (optionally with a known number of people).
// The grouping itself (average-linkage + spectral clustering, see spectral.js) runs in a background worker.
let GW = null, GWseq = 0;
const GWwait = new Map();
function groupVoicesBg(vecs, K, th) {
  return new Promise((resolve) => {
    const sync = () => resolve(groupVoices(vecs, K, th));
    try {
      if (!GW) {
        const src = [simMatrix, symEig, kmeansRows, spectralGroups, avgLinkGroups, silhouetteScore, groupVoices].map(String).join('\n') +
          '\nonmessage = (e) => { const d = e.data; try { const r = groupVoices(d.vecs, d.K, d.th); postMessage({ id: d.id, labels: r.labels, k: r.k, method: r.method }); } catch (err) { postMessage({ id: d.id, error: String(err) }); } };';
        const url = URL.createObjectURL(new Blob([src], { type: 'text/javascript' }));
        GW = new Worker(url);
        URL.revokeObjectURL(url);
        GW.onmessage = (e) => { const f = GWwait.get(e.data.id); if (f) { GWwait.delete(e.data.id); f(e.data); } };
        GW.onerror = (e) => { e.preventDefault && e.preventDefault(); const fs = [...GWwait.values()]; GWwait.clear(); try { GW.terminate(); } catch {} GW = null; fs.forEach((f) => f(null)); };
      }
      const id = ++GWseq;
      const timer = setTimeout(() => { const f = GWwait.get(id); if (f) { GWwait.delete(id); f(null); } }, 45000);
      GWwait.set(id, (r) => { clearTimeout(timer); if (r && r.labels) resolve(r); else sync(); });
      GW.postMessage({ id, vecs, K, th });
    } catch { sync(); }
  });
}
// In an online meeting nobody can be both online and in the room. Where a voice group holds lines of both sides, the
// lines of the smaller side go to the closest voice of their own side, or become a voice of their own.
function splitSides(res, lines, V) {
  const cnt = Array.from({ length: res.k }, () => ({ o: 0, r: 0 })), D = V[0].length;
  lines.forEach((g, i) => { if (g.side) cnt[res.labels[i]][g.side]++; });
  const main = cnt.map((c) => (!c.o && !c.r ? null : c.o > c.r ? 'o' : 'r')), unit = cnt.map(() => new Float32Array(D));
  lines.forEach((g, i) => { const c = res.labels[i]; if (!g.side || g.side === main[c]) for (let d = 0; d < D; d++) unit[c][d] += V[i][d]; });
  for (const u of unit) { let n = 0; for (const x of u) n += x * x; n = Math.sqrt(n) || 1; for (let d = 0; d < D; d++) u[d] /= n; }
  const labels = [...res.labels], own = new Map(); let k = res.k;
  lines.forEach((g, i) => {
    const c = labels[i]; if (!g.side || g.side === main[c]) return;
    let b = -1, bs = 0.35;
    for (let q = 0; q < res.k; q++) if (main[q] === g.side) { let x = 0; for (let d = 0; d < D; d++) x += V[i][d] * unit[q][d]; if (x > bs) { bs = x; b = q; } }
    if (b < 0) { if (!own.has(c)) own.set(c, k++); b = own.get(c); }
    labels[i] = b;
  });
  return { labels, k, method: res.method };
}
async function groupLines(lines, k) {
  const V = lines.map(vecOf), two = lines.some((g) => g.side === 'o') && lines.some((g) => g.side === 'r');
  for (let n = k || 0; ; n--) {
    const res = await groupVoicesBg(V, Math.min(n, V.length), CFG.reTh);
    if (!two || k === 1) return res;
    const out = splitSides(res, lines, V);
    if (!k || out.k <= k || n <= 2) return out;
  }
}
function spkSnapshot() {
  return { segs: S.segs.map((g) => [g, g.spk, g.low]), speakers: S.speakers.map((p) => ({ ...p })), autoNo: S.autoNo, cur: S.cur };
}
function spkRestore(sn) {
  if (REC.state !== 'idle' || FILE.playing) { toast('রেকর্ডিং/চালানো চলার সময় আগের অবস্থায় ফেরানো যায় না'); return; }
  for (const [g, spk, low] of sn.segs) { g.spk = spk; g.low = low; }
  S.speakers = sn.speakers; S.autoNo = sn.autoNo; S.cur = sn.cur;
  SPKM.rebuild(); renderAll(); renderSpeakers(); touch(); drawWave();
  toast('আগের অবস্থায় ফিরিয়ে আনা হয়েছে');
}
let REGROUPING = false;
async function recluster(k) {
  const items = S.segs.filter((g) => g.emb && g.src !== 'mark' && g.src !== 'typed');
  if (items.length < 2) return { n: 0, changed: 0 };
  // only fingerprints from the current voice model (same size) can be compared
  const dims = new Map();
  for (const g of items) { const d = vecOf(g).length; dims.set(d, (dims.get(d) || 0) + 1); }
  const D = [...dims].sort((a, b) => b[1] - a[1])[0][0];
  const its = items.filter((g) => vecOf(g).length === D);
  // very short lines give weak fingerprints: they are placed afterwards, by closeness
  let anchors = its.filter((g) => g.manual || (g.vd || 0) >= 1.0);
  if (anchors.length < Math.min(its.length, 4)) anchors = its.slice();
  if (anchors.length > 2500) anchors = anchors.slice().sort((a, b) => (b.vd || 0) - (a.vd || 0)).slice(0, 2500);
  const V = anchors.map(vecOf);
  REGROUPING = true;
  let res;
  try { res = await groupLines(anchors, k); } finally { REGROUPING = false; }
  if (!S.segs.includes(anchors[0])) return { n: 0, changed: 0 }; // session changed meanwhile
  const kk = res.k, sums = Array.from({ length: kk }, () => new Float32Array(D)), cnt = new Int32Array(kk);
  const cside = new Array(kk).fill(null);
  anchors.forEach((g, i) => { const c = res.labels[i], w = Math.min(4, Math.max(0.5, g.vd || 1)); if (g.side) cside[c] = cside[c] && cside[c] !== g.side ? 'both' : g.side; cnt[c]++; for (let d = 0; d < D; d++) sums[c][d] += V[i][d] * w; });
  const units = sums.map((c) => { let n = 0; for (let d = 0; d < D; d++) n += c[d] * c[d]; n = Math.sqrt(n) || 1; return c.map((x) => x / n); });
  const label = new Map(); anchors.forEach((g, i) => label.set(g, res.labels[i]));
  const weak = new Set();
  for (const g of its) {
    if (label.has(g)) continue;
    const v = vecOf(g); let b = -1, bs = -2;
    for (let c = 0; c < kk; c++) { if (!cnt[c] || (g.side && cside[c] && cside[c] !== 'both' && cside[c] !== g.side)) continue; let s2 = 0; const u = units[c]; for (let d = 0; d < D; d++) s2 += v[d] * u[d]; if (s2 > bs) { bs = s2; b = c; } }
    if (b < 0) continue;
    label.set(g, b); if (bs < 0.3) weak.add(g);
  }
  // keep existing names: each new group takes the old speaker it overlaps most (hand-fixed lines count triple)
  const ov = new Map();
  for (const [g, ci] of label) {
    const old = g.spk; if (!old || !spkById(old)) continue;
    const key = ci + '|' + old, w = Math.min(4, Math.max(0.5, g.vd || 1)) * (g.manual ? 3 : 1);
    ov.set(key, (ov.get(key) || 0) + w);
  }
  const pairs = [...ov].map(([key, w]) => { const i = key.indexOf('|'); return { ci: +key.slice(0, i), old: key.slice(i + 1), w }; }).sort((a, b) => b.w - a.w);
  const map = new Array(kk).fill(null), used = new Set();
  for (const p of pairs) if (map[p.ci] == null && !used.has(p.old)) { map[p.ci] = p.old; used.add(p.old); }
  // new groups get new names, in order of first appearance
  const firstSeen = new Map();
  for (const g of S.segs) { const ci = label.get(g); if (ci != null && !firstSeen.has(ci)) firstSeen.set(ci, firstSeen.size); }
  [...firstSeen.keys()].forEach((ci) => { if (map[ci] == null) map[ci] = newAutoSpeaker().id; });
  let changed = 0;
  for (const [g, ci] of label) {
    if (g.manual || map[ci] == null) continue;
    const low = weak.has(g);
    if (g.spk !== map[ci]) changed++;
    g.spk = map[ci]; g.low = low;
  }
  // lines too short for a fingerprint: if their speaker no longer has any voice data, follow the nearest line
  const hasVoice = new Set(); for (const g of S.segs) if (g.emb && g.spk) hasVoice.add(g.spk);
  const lines = S.segs.filter((g) => g.src !== 'mark');
  lines.forEach((g, i) => {
    if (g.emb || g.manual || !g.spk || hasVoice.has(g.spk)) return;
    const p = spkById(g.spk); if (p && !p.auto) return;
    let nb = null;
    for (let d = 1; d < lines.length && !nb; d++) {
      const a2 = lines[i - d], b2 = lines[i + d];
      if (a2 && a2.emb && a2.spk) nb = a2.spk; else if (b2 && b2.emb && b2.spk) nb = b2.spk;
    }
    if (nb) { g.spk = nb; g.low = true; changed++; }
  });
  cleanupSpeakers();
  renumberAuto();
  SPKM.rebuild();
  const n = new Set(S.segs.filter((g) => g.src !== 'mark' && g.spk).map((g) => g.spk)).size;
  return { n, changed, method: res.method };
}
// Participants with automatic names are numbered 1, 2, 3… again in the order they first spoke
// (no gaps after regrouping). Names you typed are never touched.
function renumberAuto() {
  const first = new Map();
  S.segs.forEach((g, i) => { if (g.spk && !first.has(g.spk)) first.set(g.spk, i); });
  const slots = [], autos = [];
  S.speakers.forEach((p, i) => { if (p.auto && first.has(p.id)) { slots.push(i); autos.push(p); } });
  autos.sort((a, b) => first.get(a.id) - first.get(b.id));
  autos.forEach((p, k) => { p.name = autoName(k + 1); S.speakers[slots[k]] = p; });
  S.autoNo = autos.length + 1;
}
// After a recording / file ends: quietly regroup all lines; one click undoes it.
async function autoRegroup() {
  if (CFG.spkMode !== 'auto' || !CFG.autoRegroup || REGROUPING) return;
  for (let i = 0; i < 80 && S.segs.some((g) => g.pend); i++) await sleep(100);
  if (REC.state !== 'idle' || FILE.playing) return; // started again meanwhile
  if (S.segs.filter((g) => g.emb && !g.manual).length < 6) return;
  const sid = S.id, snap = spkSnapshot();
  const res = await recluster(0);
  if (S.id !== sid || !res.changed) return;
  if (REC.state !== 'idle' || FILE.playing) { renderAll(); renderSpeakers(); return; }
  renderAll(true); renderSpeakers(); touch(); drawWave();
  toast(`সব কণ্ঠ মিলিয়ে ${toBn(res.changed)}টি লাইনের বক্তা ঠিক করা হলো, মোট ${toBn(res.n)} জন`, 'ok', [{ label: 'আগের মতো করুন', fn: () => spkRestore(snap) }], 12000);
}
function cleanupSpeakers() {
  const used = new Set(S.segs.map((g) => g.spk));
  S.speakers = S.speakers.filter((p) => used.has(p.id) || !p.auto);
  if (S.cur && !spkById(S.cur)) S.cur = null;
}
function speakerStats() {
  const map = new Map(); let total = 0;
  const lines = S.segs.filter((g) => g.src !== 'mark');
  lines.forEach((g, i) => {
    if (!g.spk) return;
    const next = lines[i + 1];
    let d = g.te && g.te > g.t ? g.te - g.t : (next && next.t > g.t ? Math.min(next.t - g.t, 30) : Math.max(1, g.text.length / 13));
    d = Math.max(0.3, Math.min(120, d));
    const st = map.get(g.spk) || { dur: 0, turns: 0, words: 0, lines: 0 };
    st.dur += d; st.lines++; st.words += wordsOf(g.text);
    const prev = lines[i - 1];
    if (!prev || prev.spk !== g.spk) st.turns++;
    map.set(g.spk, st); total += d;
  });
  return { map, total };
}

function keyLabel(i) { return i < 9 ? String(i + 1) : i === 9 ? '0' : i < 19 ? '⇧' + (i - 9) : '•'; }
function renderSpeakers() {
  const box = $('#chips');
  if (box.contains(document.activeElement) && document.activeElement.tagName === 'INPUT') { renderSpeakers.later = true; return; } // a name is being typed
  renderSpeakers.later = false;
  const manual = CFG.spkMode !== 'auto' || !SPK_READY;
  box.textContent = '';
  box.classList.toggle('manual', manual);
  const { map, total } = speakerStats();
  S.speakers.forEach((p, i) => {
    const st = map.get(p.id);
    const pct = st && total > 0 ? Math.round(st.dur / total * 100) : null;
    const key = i < 19 ? keyLabel(i).replace('⇧', 'Shift+') : '';
    const chip = h('div', { class: 'chip' + (S.cur === p.id && (manual || isLive()) ? ' on' : ''), 'data-id': p.id, tabindex: '0', role: 'button',
      title: manual ? `${p.name} কথা বলছেন${key ? ' (কিবোর্ডে ' + toBn(key) + ')' : ''}` : 'নাম বদলাতে ক্লিক করুন' },
      h('span', { class: 'k' }, i < 9 ? toBn(i + 1) : i === 9 ? '০' : ''),
      h('span', { class: 'n' + (p.auto ? ' new' : '') }, p.name),
      pct != null ? h('span', { class: 'pct' }, toBn(pct) + '%') : null,
      h('button', { class: 'more', title: 'আরও', 'aria-label': p.name + ': আরও', 'data-more': '1' }, icon('dots')));
    chip.style.setProperty('--c', p.color);
    chip.addEventListener('click', (e) => {
      if (e.target.closest('[data-more]')) { e.stopPropagation(); speakerMenu(p, chip.querySelector('.more')); return; }
      if (e.target.tagName === 'INPUT') return;
      if (manual) setSpeaker(p.id, true); else renameInline(p, chip);
    });
    chip.addEventListener('keydown', (e) => { if (e.target === chip && e.key === 'Enter') { e.preventDefault(); chip.click(); } });
    chip.addEventListener('dblclick', (e) => { if (e.target.tagName !== 'INPUT') renameInline(p, chip); });
    chip.addEventListener('contextmenu', (e) => { e.preventDefault(); speakerMenu(p, chip.querySelector('.more')); });
    box.append(chip);
  });
  if (!S.speakers.length) box.append(h('div', { class: 'hint' }, manual ? 'নাম লিখে রাখুন। কেউ কথা শুরু করলে তাঁর নামে ক্লিক করুন।' : 'কথা শুরু হলে কণ্ঠ শুনে নাম বসবে। পরে ক্লিক করে আসল নাম দিন।'));
  box.append(h('button', { class: 'add-spk', id: 'addSpk', onclick: addSpeakerFlow }, icon('plus'), 'নাম যোগ করুন'));
  $('#autoSpk').checked = CFG.spkMode === 'auto' && (SPK_READY || !SPK_ERR);
  $('#autoSpk').disabled = !SPK_READY && !!SPK_ERR;
}
// Change a name where it stands; it changes in every line at once.
function renameInline(p, chip) {
  const n = chip.querySelector('.n'); if (!n) return;
  const inp = h('input', { type: 'text', maxlength: '40', value: p.auto ? '' : p.name, placeholder: p.name, 'aria-label': 'বক্তার নাম' });
  n.replaceWith(inp); inp.focus(); inp.select();
  let done = false;
  const finish = (save) => {
    if (done) return; done = true;
    const v = inp.value.trim();
    inp.blur();
    if (save && v && v !== p.name) {
      const used = S.segs.filter((g) => g.spk === p.id).length;
      p.name = v.slice(0, 40); p.auto = false;
      renderNames(p); touch(); ENG.local.newWords();
      if (used) toast(`${toBn(used)}টি লাইনে নাম হলো “${p.name}”`);
    }
    renderSpeakers();
  };
  inp.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') { e.preventDefault(); finish(true); } else if (e.key === 'Escape') finish(false); });
  inp.addEventListener('blur', () => finish(true));
}
function renderNames(p) { // only the names, so that scrolling and typing are not disturbed
  for (const g of S.segs) if (g.spk === p.id) { const b = $(`#segs .seg[data-id="${g.id}"] .seg-spk`); if (b && !g.pend) b.textContent = p.name; }
  renderLive();
}
// Clicking a name / pressing 1-9.
function setSpeaker(id, fromClick) {
  if (CFG.spkMode === 'auto' && SPK_READY) {
    // in automatic mode a name click corrects the sentence being spoken, or the last line
    if (UTT) { UTT.spk = id; UTT.manual = true; renderLive(); flashChip(id); return; }
    const last = [...S.segs].reverse().find((g) => g.src !== 'mark' && g.src !== 'typed');
    if (last && (Date.now() - (last._at || 0) < 20000 || fromClick === 'key')) {
      assignManual(last, id);
      toast(`শেষ লাইনটি এখন “${spkById(id).name}”-এর নামে`, '', [], 2500);
    }
    S.cur = id; renderSpeakers(); flashChip(id);
    return;
  }
  if (S.cur === id) { flashChip(id); return; }
  S.cur = id;
  if (ENGINE.interim && ENGINE.active) ENGINE.restart(); // finish the current sentence under the previous speaker
  renderSpeakers(); flashChip(id); renderLive(); touch(3000);
}
function assignManual(seg, id) {
  seg.spk = id; seg.manual = true; seg.low = false; delete seg.pend;
  SPKM.rebuild(); rerenderSeg(seg); renderSpeakers(); touch();
}
function flashChip(id) {
  const c = $(`#chips .chip[data-id="${id}"]`);
  if (c) { c.classList.remove('flash'); void c.offsetWidth; c.classList.add('flash'); }
}
function addSpeakerFlow() {
  const btn = $('#addSpk');
  const inp = h('input', { class: 'spk-input', type: 'text', placeholder: 'নাম, একাধিক হলে কমা দিয়ে', 'aria-label': 'বক্তার নাম' });
  btn.replaceWith(inp);
  inp.focus();
  let done = false;
  const finish = (save) => {
    if (done) return; done = true;
    inp.blur();
    if (save) {
      const names = inp.value.split(/[,،;\n]+/).map((x) => x.trim()).filter(Boolean);
      for (const name of names) {
        if (S.speakers.length >= 30) { toast('সর্বোচ্চ ৩০ জন বক্তা রাখা যায়', 'warn'); break; }
        const p = newSpeaker(name, false);
        if (!S.cur) S.cur = p.id;
      }
      if (names.length) { touch(); renderAll(); ENG.local.newWords(); }
    }
    renderSpeakers();
  };
  inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); const more = !!inp.value.trim(); finish(true); if (more && $('#addSpk')) addSpeakerFlow(); } else if (e.key === 'Escape') { e.stopPropagation(); finish(false); } });
  inp.addEventListener('blur', () => finish(true));
}
function speakerMenu(p, anchor) {
  const others = S.speakers.filter((x) => x !== p);
  popover(anchor, [
    h('button', { class: 'pop-item', onclick: () => { closePop(); const c = $(`#chips .chip[data-id="${p.id}"]`); if (c) renameInline(p, c); } }, icon('edit'), 'নাম বদলান'),
    others.length ? h('button', { class: 'pop-item', onclick: () => { closePop(); mergeMenu(p, anchor); } }, icon('merge'), 'আরেকজনের সাথে মেলান') : null,
    h('button', { class: 'pop-item', onclick: () => { closePop(); jumpToSpeaker(p); } }, icon('search'), 'এঁর কথাগুলো দেখুন'),
    h('div', { class: 'pop-sep' }),
    h('button', { class: 'pop-item red', onclick: () => { closePop(); deleteSpeaker(p); } }, icon('trash'), 'মুছুন'),
  ], { right: true });
}
function mergeMenu(p, anchor) {
  popover(anchor, [
    h('div', { class: 'pop-title' }, `“${p.name}” আসলে কে?`),
    ...S.speakers.filter((x) => x !== p).map((x) => h('button', { class: 'pop-item', onclick: () => { closePop(); mergeSpeakers(p, x); } },
      h('span', { class: 'sw', style: 'background:' + x.color }), x.name)),
  ], { right: true });
}
function mergeSpeakers(from, into) {
  let n = 0;
  for (const g of S.segs) if (g.spk === from.id) { g.spk = into.id; n++; }
  S.speakers = S.speakers.filter((x) => x !== from);
  if (S.cur === from.id) S.cur = into.id;
  SPKM.rebuild(); renderSpeakers(); renderAll(true); touch(); drawWave();
  toast(`“${from.name}”-এর ${toBn(n)}টি লাইন এখন “${into.name}”-এর নামে`, 'ok');
}
function jumpToSpeaker(p) {
  const rows = S.segs.filter((g) => g.spk === p.id);
  if (!rows.length) { toast('এই বক্তার কোনো লাইন নেই'); return; }
  let i = (p._jump || 0) % rows.length; p._jump = i + 1;
  const el = $(`#segs .seg[data-id="${rows[i].id}"]`);
  if (el) { el.scrollIntoView({ block: 'center' }); el.classList.remove('hit'); void el.offsetWidth; el.classList.add('hit'); }
}
function renameSpeaker(p) { const c = $(`#chips .chip[data-id="${p.id}"]`); if (c) { c.scrollIntoView({ block: 'nearest' }); renameInline(p, c); } }
async function deleteSpeaker(p) {
  const used = S.segs.filter((g) => g.spk === p.id).length;
  if (used) {
    const r = await ask({ title: 'বক্তা মুছবেন?', text: `“${p.name}”-এর ${toBn(used)}টি লাইনের নাম মুছে যাবে, লেখা থাকবে। একই মানুষ দুইবার এলে মোছার বদলে “আরেকজনের সাথে মেলান” ব্যবহার করুন।`, ok: 'মুছে ফেলুন', danger: true });
    if (!r.ok) return;
  }
  S.speakers = S.speakers.filter((x) => x !== p);
  for (const g of S.segs) if (g.spk === p.id) { g.spk = null; g.manual = false; }
  if (S.cur === p.id) S.cur = S.speakers[0] ? S.speakers[0].id : null;
  SPKM.rebuild(); renderSpeakers(); renderAll(true); touch();
}
function segSpeakerMenu(seg, anchor) {
  if (seg.src === 'mark') return;
  const follow = h('input', { type: 'checkbox' });
  const pick = (id) => {
    const old = seg.spk;
    assignManual(seg, id);
    if (follow.checked) {
      const i = S.segs.indexOf(seg);
      for (let k = i + 1; k < S.segs.length && (S.segs[k].spk === old || S.segs[k].src === 'mark'); k++) if (S.segs[k].src !== 'mark') { S.segs[k].spk = id; S.segs[k].manual = true; S.segs[k].low = false; }
      SPKM.rebuild();
    }
    closePop(); renderAll(true); renderSpeakers(); touch(); drawWave();
    const row = $(`#segs .seg[data-id="${seg.id}"]`); if (row) { row.scrollIntoView({ block: 'nearest' }); row.classList.add('hit'); }
  };
  const items = S.speakers.map((p, i) => h('button', { class: 'pop-item' + (seg.spk === p.id ? ' on' : ''), onclick: () => pick(p.id) },
    h('span', { class: 'sw', style: 'background:' + p.color }), p.name));
  popover(anchor, [
    h('div', { class: 'pop-title' }, 'এই কথা কে বলেছেন?'),
    ...items,
    h('button', { class: 'pop-item' + (!seg.spk ? ' on' : ''), onclick: () => pick(null) }, h('span', { class: 'sw', style: 'background:#cdd3e6' }), 'নাম নেই'),
    h('div', { class: 'pop-sep' }),
    h('label', { class: 'pop-check' }, follow, 'পরের টানা লাইনগুলোও'),
    h('div', { class: 'pop-sep' }),
    h('button', { class: 'pop-item', onclick: () => { closePop(); const p = newSpeaker(autoName(S.autoNo++), true); pick(p.id); renameSpeaker(p); } }, icon('plus'), 'নতুন বক্তা'),
  ]);
}
async function redetectFlow() {
  const n = S.segs.filter((g) => g.emb).length;
  if (n < 2) { toast('আবার শনাক্ত করার মতো যথেষ্ট কণ্ঠের তথ্য নেই'); return; }
  if (REGROUPING) { toast('কণ্ঠ মেলানো চলছে, একটু অপেক্ষা করুন'); return; }
  const sel = h('select', { class: 'minput' }, h('option', { value: '0' }, 'জানি না, নিজে বুঝে নিক'), Array.from({ length: 39 }, (_, i) => h('option', { value: String(i + 2) }, toBn(i + 2) + ' জন')));
  const r = await ask({
    title: 'কণ্ঠ আবার মিলিয়ে দেখুন',
    text: 'সব লাইনের কণ্ঠ একসাথে মিলিয়ে বক্তা ঠিক করা হবে। আপনার দেওয়া নাম আর হাতে ঠিক করা লাইন বদলাবে না।',
    extra: { el: h('label', { class: 'field' }, h('span', null, 'কতজন কথা বলেছেন?'), sel), get: () => +sel.value },
    ok: 'মিলিয়ে দেখুন',
  });
  if (!r.ok) return;
  const wait = toast('কণ্ঠ মেলানো হচ্ছে…', '', [], 60000);
  const snap = spkSnapshot();
  const res = await recluster(r.extra || 0);
  wait.remove();
  renderAll(); renderSpeakers(); touch(); drawWave();
  toast(`${toBn(res.n)} জন বক্তা, ${toBn(res.changed)}টি লাইন বদলেছে`, 'ok', res.changed ? [{ label: 'আগের মতো করুন', fn: () => spkRestore(snap) }] : [], 9000);
}
function showStats() {
  const { map, total } = speakerStats();
  const rows = S.speakers.filter((p) => map.has(p.id)).sort((a, b) => map.get(b.id).dur - map.get(a.id).dur);
  const top = rows.length ? map.get(rows[0].id).dur || 1 : 1;
  const body = rows.length ? [
    h('p', { class: 'note' }, 'লাইনগুলোর সময় যোগ করে আনুমানিক হিসাব।'),
    ...rows.map((p) => {
      const st = map.get(p.id), pct = total ? st.dur / total * 100 : 0;
      return h('div', { class: 'sbar' }, h('span', { class: 'nm', style: 'color:' + p.color }, p.name),
        h('span', { class: 'bar' }, h('i', { style: `width:${Math.max(2, st.dur / top * 100).toFixed(1)}%;background:${p.color}` })),
        h('span', { class: 'num' }, `${bnTime(st.dur)}, ${toBn(Math.round(pct))}%, ${toBn(st.turns)} বার`));
    }),
    
  ] : [h('p', null, 'এখনো কোনো লাইনে বক্তার নাম নেই।')];
  const m = modal({ title: 'কে কতক্ষণ কথা বলেছেন', wide: true, body, foot: [h('button', { class: 'mbtn primary', onclick: () => m.close() }, 'বন্ধ')] });
}

/* =====================================================================
   Clock
   ===================================================================== */
const CLOCK = {
  base: 0, t0: 0, run: false,
  now() { return this.run ? this.base + (performance.now() - this.t0) / 1000 : this.base; },
  start() { if (!this.run) { this.t0 = performance.now(); this.run = true; } },
  pause() { if (this.run) { this.base = this.now(); this.run = false; } },
  set(v) { this.base = v || 0; if (this.run) this.t0 = performance.now(); },
};
function clockNow() { return FILE.active ? (FILE.audio.currentTime || 0) : CLOCK.now(); }
