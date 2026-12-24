// SPDX-FileCopyrightText: 2026 Md Ismay Azam Badhon
// SPDX-License-Identifier: GPL-3.0-or-later
/* =====================================================================
   Kalorob (কলরব) — basics
   Made by Md Ismay Azam Badhon with Claude
   ===================================================================== */
const $ = (s, r = document) => r.querySelector(s);
const SERVER = ($('meta[name=kl-server]') || {}).content === '1';
const TOKEN = ($('meta[name=kl-token]') || {}).content || '';
const SR = window.SpeechRecognition || window.webkitSpeechRecognition || null;
const IS_EDGE = /\bEdg\//.test(navigator.userAgent);
const VERSION = '3.2.0';
const COLORS = ['#0b7a62', '#b4531b', '#6a3fc0', '#0a6fae', '#b02a6b', '#8a6400', '#3f7a14', '#a3302b', '#2f56c6', '#8b3b9c', '#0c7f86', '#955a2c', '#4a6b2a', '#c0365a', '#5b5bb0', '#1f7f4b', '#9c4a00', '#7a2f7f', '#37708f', '#7b6a1c', '#a8323f', '#3c4a86'];
const BN_DIGITS = '০১২৩৪৫৬৭৮৯';
const toBn = (v) => String(v).replace(/[0-9]/g, (d) => BN_DIGITS[d]);
const enc = encodeURIComponent;
// While the window is minimised a page's own timers may run only once a minute; those of a worker keep their time.
const TICKS = { on: new Map(), n: 0, w: null };
try {
  TICKS.w = new Worker(URL.createObjectURL(new Blob(['const T = new Map(); onmessage = ({ data: [id, ms, again] }) => { if (ms < 0) { clearInterval(T.get(id)); T.delete(id); } else if (again) T.set(id, setInterval(() => postMessage(id), ms)); else setTimeout(() => postMessage(id), ms); };'], { type: 'text/javascript' })));
  TICKS.w.onmessage = ({ data: id }) => { const t = TICKS.on.get(id); if (!t) return; if (!t.again) TICKS.on.delete(id); t.fn(); };
} catch (e) { console.warn('no worker for the timers', e); }
function every(ms, fn) { // gives a function that ends it
  const id = ++TICKS.n, own = setInterval(fn, Math.max(ms, 250)); TICKS.on.set(id, { fn, again: true }); if (TICKS.w) TICKS.w.postMessage([id, ms, true]);
  return () => { clearInterval(own); TICKS.on.delete(id); if (TICKS.w) TICKS.w.postMessage([id, -1]); };
}
const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); if (TICKS.w && ms > 0) { const id = ++TICKS.n; TICKS.on.set(id, { fn: r }); TICKS.w.postMessage([id, ms]); } });
// A piece of code for the sound thread. A page opened from the disk may not load it from a blob: address, only from a data: one.
const moduleURL = (src) => (location.protocol === 'file:' ? 'data:text/javascript,' + encodeURIComponent(src) : URL.createObjectURL(new Blob([src], { type: 'text/javascript' })));
const safeJSON = (s) => { try { return JSON.parse(s); } catch { return null; } };
const GEMINI_WS = 'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent';

const ICONS = {
  mic: '<rect x="9" y="2.5" width="6" height="11.5" rx="3"/><path d="M5 10.5v.5a7 7 0 0 0 14 0v-.5M12 18v3.5M8.5 21.5h7"/>',
  pause: '<rect x="6.5" y="4.5" width="3.8" height="15" rx="1"/><rect x="13.7" y="4.5" width="3.8" height="15" rx="1"/>',
  play: '<path d="M7 4.5v15l12.5-7.5z"/>',
  stop: '<rect x="5.5" y="5.5" width="13" height="13" rx="2"/>',
  bookmark: '<path d="M6.5 3.5h11v17l-5.5-4-5.5 4z"/>',
  'file-audio': '<path d="M14 2.5H6.5a2 2 0 0 0-2 2v15a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2V8z"/><path d="M14 2.5V8h5.5"/><circle cx="10" cy="16.5" r="1.9"/><path d="M11.9 16.5v-5l3 .9"/>',
  word: '<path d="M14 2.5H6.5a2 2 0 0 0-2 2v15a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2V8z"/><path d="M14 2.5V8h5.5"/><path d="M8 12.5l1.4 5 2.6-4.6 2.6 4.6 1.4-5"/>',
  copy: '<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4.5a2 2 0 0 1-2-2V4.5a2 2 0 0 1 2-2H13a2 2 0 0 1 2 2V5"/>',
  folder: '<path d="M3 7.5a2 2 0 0 1 2-2h4l2 2.2h8a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  library: '<path d="M4 4.5h4v15H4zM10 4.5h4v15h-4z"/><path d="M16.2 5.2l3.7-1 3.1 14.6-3.7 1z"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  sliders: '<path d="M4 6h9M17 6h3M4 12h3M11 12h9M4 18h11M19 18h1"/><circle cx="15" cy="6" r="2"/><circle cx="9" cy="12" r="2"/><circle cx="17" cy="18" r="2"/>',
  help: '<circle cx="12" cy="12" r="9.5"/><path d="M9.2 9.2a2.9 2.9 0 0 1 5.6 1c0 1.9-2.8 2.6-2.8 2.6"/><path d="M12 17h.01"/>',
  translate: '<path d="M4 5h8M8 3v2M6 5c.4 3.6 2.6 6.4 6 7.6M10.2 5C9.4 8.8 7 11.6 3.5 12.8"/><path d="M13 21l4-9 4 9M14.4 18h5.2"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="M20.5 20.5l-4.6-4.6"/>',
  trash: '<path d="M4 6.5h16M9 6.5V4.5h6v2M6.5 6.5l.9 13h9.2l.9-13"/>',
  x: '<path d="M18 6 6 18M6 6l12 12"/>',
  edit: '<path d="M12 20h8.5"/><path d="M16.4 3.6a2 2 0 0 1 2.9 2.9L7.5 18.3 3.5 19.5l1.2-4z"/>',
  keyboard: '<rect x="2.5" y="6" width="19" height="12" rx="2"/><path d="M6.5 10h.01M10 10h.01M13.5 10h.01M17 10h.01M7.5 14h9"/>',
  refresh: '<path d="M20.5 12a8.5 8.5 0 1 1-2.5-6l2.5 2.5"/><path d="M20.5 3.5v5h-5"/>',
  wand: '<path d="M4 20 15 9M14 4v2M19 9h2M17.5 5.5l1.5-1.5M10 4.5l1 1"/><path d="m15 9 1.5-1.5"/>',
  chart: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  merge: '<path d="M7 4v5a5 5 0 0 0 5 5h5M7 20v-6"/><path d="m14 11 3 3-3 3"/>',
  restore: '<path d="M3.5 12a8.5 8.5 0 1 0 2.6-6.1L3.5 8.5"/><path d="M3.5 3.5v5h5"/>',
  dots: '<path d="M5.5 12h.01M12 12h.01M18.5 12h.01" stroke-width="3"/>',
  down: '<path d="m5 9 7 7 7-7"/>',
  back5: '<path d="M4 12a8 8 0 1 0 2.6-5.9L4 8.5"/><path d="M4 3.5v5h5"/><path d="M13.8 9.6h-3l-.3 2.6c1.9-.8 3.6 0 3.6 1.5 0 1.7-2.2 2.3-3.7 1.2" stroke-width="1.6"/>',
  fwd5: '<path d="M20 12a8 8 0 1 1-2.6-5.9L20 8.5"/><path d="M20 3.5v5h-5"/><path d="M13.8 9.6h-3l-.3 2.6c1.9-.8 3.6 0 3.6 1.5 0 1.7-2.2 2.3-3.7 1.2" stroke-width="1.6"/>',
  people: '<circle cx="9" cy="8.2" r="3.4"/><path d="M2.8 19.5c.4-3.5 2.9-5.6 6.2-5.6s5.8 2.1 6.2 5.6"/><path d="M15.8 5.2a3.2 3.2 0 0 1 0 6M17.8 14.4c1.9.8 3.1 2.6 3.4 5.1"/>',
  user: '<circle cx="12" cy="8" r="3.7"/><path d="M4.8 20c.5-3.9 3.4-6.2 7.2-6.2s6.7 2.3 7.2 6.2"/>',
  check: '<path d="m4.5 12.5 5 5 10-11"/>',
  text: '<path d="M4 6h16M4 11h16M4 16h10"/>',
  chat: '<path d="M4 5.5h16v11.5h-9l-4.5 3.5V17H4z"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5.5M12 7.5h.01"/>',
  open: '<path d="M14 3h7v7M10 14 21 3M21 14v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5"/>',
  meet: '<rect x="3" y="4" width="18" height="12.5" rx="2"/><path d="M8.5 20.5h7M12 16.5v4M8 9v2.5M12 7.5v5.5M16 9v2.5"/>',
  phone: '<rect x="6.5" y="2.5" width="11" height="19" rx="2.2"/><path d="M10.5 18.5h3"/><path d="M9.6 9.2a3.4 3.4 0 0 1 4.8 0M8 7.4a5.7 5.7 0 0 1 8 0"/><circle cx="12" cy="11.6" r=".9"/>',
};
function icon(name, cls) {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('class', 'i' + (cls ? ' ' + cls : ''));
  s.setAttribute('aria-hidden', 'true');
  setIcon(s, name);
  return s;
}
function setIcon(svg, name) {
  if (!svg) return;
  svg.innerHTML = ICONS[name] || '';
  const solid = name === 'play' || name === 'stop' || name === 'pause';
  svg.style.fill = solid ? 'currentColor' : 'none';
  svg.style.strokeWidth = solid ? '1.2' : '2';
}
function mountIcons(root = document) {
  root.querySelectorAll('i[data-ic]').forEach((el) => {
    const svg = icon(el.dataset.ic);
    if (el.id) svg.id = el.id;
    el.replaceWith(svg);
  });
}
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'text') el.textContent = v;
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
      else if (k === 'value') el.value = v;
      else if (k === 'checked') el.checked = !!v;
      else el.setAttribute(k, v === true ? '' : v);
    }
  }
  for (const kid of kids.flat(Infinity)) {
    if (kid == null || kid === false) continue;
    el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  }
  return el;
}
function fmtTime(sec) {
  sec = Math.max(0, Math.floor(sec || 0));
  const hh = Math.floor(sec / 3600), mm = Math.floor((sec % 3600) / 60), ss = sec % 60;
  return [hh, mm, ss].map((n) => String(n).padStart(2, '0')).join(':');
}
function fmtShort(sec) {
  sec = Math.max(0, Math.floor(sec || 0));
  const hh = Math.floor(sec / 3600), mm = Math.floor((sec % 3600) / 60), ss = sec % 60;
  return (hh ? hh + ':' + String(mm).padStart(2, '0') : String(mm).padStart(2, '0')) + ':' + String(ss).padStart(2, '0');
}
// Bangla digits, each in a cell of equal width so that a running clock does not jitter.
function clockText(el, txt) {
  txt = toBn(txt);
  if (el._txt === txt) return;
  el._txt = txt; el.textContent = '';
  for (const c of txt) el.append(BN_DIGITS.includes(c) ? h('span', { class: 'dg' }, c) : c === ':' ? h('span', { class: 'dg c' }, c) : c);
}
const bnTime = (sec) => toBn(fmtShort(sec));
function durWords(sec) {
  sec = Math.round(sec || 0); if (sec < 60) return toBn(sec) + ' সেকেন্ড';
  const m = Math.round(sec / 60), hh = Math.floor(m / 60), mm = m % 60;
  return [hh && toBn(hh) + ' ঘণ্টা', mm && toBn(mm) + ' মিনিট'].filter(Boolean).join(' ');
}
const bnOf = (w) => (w.endsWith('ঘণ্টা') ? w + 'র' : w + 'ের');       // ২ মিনিটের
const bnIn = (w) => (w.endsWith('ঘণ্টা') ? w + 'য়' : w + 'ে');         // ২ মিনিটে
const BN_MONTHS = ['জানুয়ারি', 'ফেব্রুয়ারি', 'মার্চ', 'এপ্রিল', 'মে', 'জুন', 'জুলাই', 'আগস্ট', 'সেপ্টেম্বর', 'অক্টোবর', 'নভেম্বর', 'ডিসেম্বর'];
function fmtDate(iso, bn = true) { // ২৩ ডিসেম্বর ২০২৬, বিকেল ৪:০৫
  const d = new Date(iso); if (isNaN(d)) return String(iso || '');
  if (!bn) return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', hour: 'numeric', minute: '2-digit' }).format(d);
  const hr = d.getHours(), part = hr < 4 ? 'রাত' : hr < 6 ? 'ভোর' : hr < 12 ? 'সকাল' : hr < 15 ? 'দুপুর' : hr < 18 ? 'বিকেল' : hr < 20 ? 'সন্ধ্যা' : 'রাত';
  return `${toBn(d.getDate())} ${BN_MONTHS[d.getMonth()]} ${toBn(d.getFullYear())}, ${part} ${toBn(hr % 12 || 12)}:${toBn(String(d.getMinutes()).padStart(2, '0'))}`;
}
function fmtSize(b) {
  if (!b) return '';
  if (b < 1024 * 1024) return (b / 1024).toFixed(0) + ' KB';
  return (b / 1024 / 1024).toFixed(b < 100 * 1024 * 1024 ? 1 : 0) + ' MB';
}
const isBnLang = (l) => String(l || '').startsWith('bn');
const LANG_NAMES = { 'bn-BD': 'বাংলা (বাংলাদেশ)', 'bn-IN': 'বাংলা (ভারত)', 'en-US': 'English (US)', 'en-GB': 'English (UK)', 'en-IN': 'English (India)' };

/* =====================================================================
   Settings & session state
   ===================================================================== */
const CFG_KEY = 'kothalipi.settings.v1';
const CUR_KEY = 'kothalipi.current.v1';
const DEF = {
  bnVariant: 'bn-BD', enVariant: 'en-US', translate: false, autoPunct: true, voiceCmd: false,
  showTime: true, recordAudio: true, audioFmt: 'mp3', audioQ: 'speech', noiseSup: false, autoGain: true, micId: '', fontSize: 19,
  docLayout: 'para', docTime: true, docTr: true, docMerge: true, docStats: true, keepFileCopy: true, fileRate: 1,
  transcribe: true, engine: 'chrome', geminiKey: '', geminiMode: 'SMART', geminiModel: 'gemini-3.5-transcribe-live', geminiVocab: '', geminiAutoLang: false,
  autoOffline: true, docCredit: true,
  spkMode: 'auto', spkTh: 0.5, reTh: 0.4, autoRegroup: true, input: 'laptop', phoneDev: null, phoneCodes: {}, spkPrefix: 'অংশগ্রহণকারী', follow: true,
};
let CFG = Object.assign({}, DEF, safeJSON(localStorage.getItem(CFG_KEY)) || {});
function saveCfg() { try { localStorage.setItem(CFG_KEY, JSON.stringify(CFG)); } catch { /* ignore */ } }

function blankSession(keepSpeakers) {
  const speakers = keepSpeakers ? keepSpeakers.filter((p) => !p.auto).map((p) => ({ ...p })) : [];
  return {
    v: 3, app: 'Kalorob', id: null, dir: null, title: '', created: new Date().toISOString(), updated: null,
    lang: CFG.bnVariant, speakers, cur: speakers[0] ? speakers[0].id : null, spkSeq: 1, autoNo: 1,
    segs: [], seq: 1, dur: 0, audio: [], mode: 'mic', source: null,
  };
}
function migrate(o) {
  const s = Object.assign(blankSession(), o || {});
  s.v = 3;
  s.speakers = Array.isArray(s.speakers) ? s.speakers.filter((p) => p && p.id && p.name) : [];
  s.segs = Array.isArray(s.segs) ? s.segs.filter((g) => g && typeof g.text === 'string') : [];
  s.audio = Array.isArray(s.audio) ? s.audio : [];
  s.seq = Math.max(s.seq || 1, ...s.segs.map((g) => (g.id || 0) + 1), 1);
  const nums = s.speakers.map((p) => +String(p.id).replace(/\D/g, '') || 0);
  s.spkSeq = Math.max(s.spkSeq || 1, ...nums.map((n) => n + 1), s.speakers.length + 1);
  s.autoNo = Math.max(s.autoNo || 1, s.speakers.filter((p) => p.auto).length + 1);
  for (const g of s.segs) { delete g.trState; delete g.pend; if (!g.lang) g.lang = s.lang; }
  if (!LANG_NAMES[s.lang]) s.lang = CFG.bnVariant;
  return s;
}
let S = migrate(safeJSON(localStorage.getItem(CUR_KEY)));

/* =====================================================================
   Local server API
   ===================================================================== */
let serverDown = false;
async function api(path, opt = {}) {
  if (!SERVER) { const e = new Error('no-server'); e.noServer = true; throw e; }
  const headers = { 'X-KL-Token': TOKEN };
  let body = opt.body;
  if (opt.json !== undefined) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(opt.json); }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), opt.timeout || 20000);
  let r;
  try {
    r = await fetch(path, { method: opt.method || 'GET', headers, body, signal: ctrl.signal, cache: 'no-store' });
  } catch (e) {
    setServerDown(true);
    const err = new Error('offline'); err.offline = true; throw err;
  } finally { clearTimeout(timer); }
  setServerDown(false);
  const ct = r.headers.get('content-type') || '';
  const data = ct.includes('json') ? await r.json().catch(() => null) : await r.text().catch(() => '');
  if (!r.ok) {
    const err = new Error((data && data.error) || ('HTTP ' + r.status));
    err.status = r.status;
    if (r.status === 403 && data && data.error === 'token') staleToken();
    throw err;
  }
  return data;
}
function setServerDown(down) {
  if (down === serverDown) return;
  serverDown = down;
  if (down) {
    banner('server', 'err', 'Kalorob.exe বন্ধ হয়ে গেছে, তাই ফাইল সেভ হচ্ছে না। Kalorob.exe আবার চালান। এখন পর্যন্ত লেখা এই উইন্ডোতে আছে।',
      [{ label: 'লেখা কপি করুন', fn: () => copyAll() }, { label: 'আবার চেষ্টা', fn: () => location.reload() }]);
  } else banner('server', null);
}
let staleShown = false;
function staleToken() {
  if (staleShown) return; staleShown = true;
  saveLocal();
  if (REC.state === 'idle' && !FILE.playing) { location.reload(); return; }
  banner('stale', 'err', 'কলরব নতুন করে চালু হয়েছে। রেকর্ডিং শেষ করে “রিলোড” চাপুন।', [{ label: 'রিলোড', fn: () => location.reload() }]);
}
function heartbeat() {
  if (!SERVER) return;
  const rec = REC.state === 'recording' || FILE.playing || FAST.on ? 1 : 0;
  api('/api/heartbeat?rec=' + rec, { method: 'POST', timeout: 8000 }).catch(() => {});
}

/* =====================================================================
   Saving (browser + disk)
   ===================================================================== */
let saveTimer = 0, saveBusy = false, saveAgain = false, savedAt = null;
function saveLocal() {
  // voice fingerprints stay on disk only, to keep the browser copy small
  try { localStorage.setItem(CUR_KEY, JSON.stringify(S, (k, v) => (k === 'emb' ? undefined : v))); } catch (e) { console.warn('localStorage', e); }
}
function touch(delay = 1200) {
  S.updated = new Date().toISOString();
  saveLocal();
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveDisk, delay);
  renderStats();
}
function wordsOf(t) { return (String(t).match(/[^\s।,.!?;:]+/g) || []).length; }
function wordCount() { let n = 0; for (const g of S.segs) if (g.src !== 'mark') n += wordsOf(g.text); return n; }
function metaOf(s) {
  return {
    id: s.id, title: s.title, created: s.created, updated: s.updated, dur: Math.round(s.dur || 0), segs: s.segs.filter((g) => g.src !== 'mark').length,
    marks: s.segs.filter((g) => g.src === 'mark').length, words: wordCount(), lang: s.lang,
    speakers: s.speakers.filter((p) => s.segs.some((g) => g.spk === p.id)).map((p) => p.name), audio: s.audio, mode: s.mode, source: s.source,
  };
}
async function ensureSession() {
  if (!SERVER || S.id) return;
  const r = await api('/api/session/new', { method: 'POST', json: { title: S.title } });
  S.id = r.id; S.dir = r.dir;
  saveLocal();
}
async function saveDisk() {
  if (!SERVER) { setSaved('local'); return; }
  if (!S.id && !S.segs.length) return;
  if (saveBusy) { saveAgain = true; return; }
  saveBusy = true; setSaved('saving');
  try {
    await ensureSession();
    const id = enc(S.id);
    await api(`/api/session/save?id=${id}&name=transcript.json`, { method: 'POST', body: JSON.stringify(S) });
    await api(`/api/session/save?id=${id}&name=meta.json`, { method: 'POST', body: JSON.stringify(metaOf(S)) });
    await api(`/api/session/save?id=${id}&name=transcript.txt`, { method: 'POST', body: plainText({ crlf: true, tr: true }) });
    if (PEAKS.dirty) await PEAKS.save();
    savedAt = new Date(); setSaved('ok');
  } catch (e) {
    if (e.status === 404) { S.id = null; S.dir = null; saveAgain = true; }
    setSaved('err');
    clearTimeout(saveTimer); saveTimer = setTimeout(saveDisk, 8000);
  } finally {
    saveBusy = false;
    if (saveAgain) { saveAgain = false; clearTimeout(saveTimer); saveTimer = setTimeout(saveDisk, 600); }
  }
}
function setSaved(st) {
  const el = $('#saved');
  el.className = 'saved' + (st === 'err' ? ' bad' : '');
  if (st === 'saving') { if (!el.textContent) el.textContent = 'সেভ হচ্ছে…'; }
  else if (st === 'ok') { el.textContent = 'সেভ করা আছে'; el.title = 'শেষ সেভ ' + toBn(savedAt.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })); }
  else if (st === 'err') el.textContent = 'ডিস্কে সেভ হয়নি';
  else if (st === 'local') el.textContent = 'ব্রাউজারে রাখা আছে';
  else el.textContent = '';
}

/* =====================================================================
   Banners, toasts, modals, popovers
   ===================================================================== */
const BANNERS = new Map();
function banner(id, kind, msg, actions) {
  const old = BANNERS.get(id);
  if (old) { old.remove(); BANNERS.delete(id); }
  if (!kind) return;
  const el = h('div', { class: 'banner ' + kind }, h('span', { class: 'msg' }, msg),
    (actions || []).map((a) => h('button', { onclick: a.fn }, a.label)),
    h('button', { class: 'x', title: 'সরান', 'aria-label': 'সরান', onclick: () => banner(id, null) }, '✕'));
  $('#banners').append(el); BANNERS.set(id, el);
}
function toast(msg, kind = '', actions = [], ms) {
  const el = h('div', { class: 'toast ' + kind, role: 'status' }, h('span', null, msg),
    actions.map((a) => h('button', { onclick: () => { el.remove(); a.fn(); } }, a.label)));
  $('#toasts').append(el);
  setTimeout(() => el.remove(), ms || (actions.length ? 9000 : 4500));
  while ($('#toasts').children.length > 2) $('#toasts').firstChild.remove();
  return el;
}
let openModals = [];
function modal({ title, body, foot, wide, onClose }) {
  $('#toasts').textContent = '';
  closePop();
  const box = h('div', { class: 'modal' + (wide ? ' wide' : ''), role: 'dialog', 'aria-modal': 'true' },
    h('div', { class: 'modal-head' }, h('h2', null, title), h('button', { class: 'icon-btn', title: 'বন্ধ (Esc)', onclick: () => close() }, icon('x'))),
    h('div', { class: 'modal-body' }, body),
    foot ? h('div', { class: 'modal-foot' }, foot) : null);
  const back = h('div', { class: 'backdrop', onmousedown: (e) => { if (e.target === back) close(); } }, box);
  $('#modalRoot').append(back);
  const m = { close, box, closed: false };
  openModals.push(m);
  function close(v) {
    if (m.closed) return; m.closed = true;
    back.remove(); openModals = openModals.filter((x) => x !== m);
    if (onClose) onClose(v);
  }
  setTimeout(() => { const f = box.querySelector('[autofocus]') || box.querySelector('.modal-foot .primary'); if (f && !box.contains(document.activeElement)) f.focus(); }, 30);
  return m;
}
function ask({ title, text, input, value, placeholder, ok = 'ঠিক আছে', cancel = 'বাতিল', danger, check, checked, extra }) {
  return new Promise((resolve) => {
    let done = false;
    const inp = input ? h('input', { class: 'minput', type: 'text', value: value || '', placeholder: placeholder || '', autofocus: true }) : null;
    const cb = check ? h('input', { type: 'checkbox', checked: !!checked }) : null;
    const finish = (okd) => { if (done) return; done = true; m.close(); resolve(okd ? { ok: true, value: inp ? inp.value.trim() : '', checked: cb ? cb.checked : false, extra: extra && extra.get ? extra.get() : null } : { ok: false }); };
    const okBtn = h('button', { class: 'mbtn ' + (danger ? 'danger' : 'primary'), onclick: () => finish(true) }, ok);
    const m = modal({
      title,
      body: [text ? h('p', { style: 'margin:4px 0 10px' }, text) : null, inp, extra ? extra.el : null, cb ? h('label', { class: 'check' }, cb, h('span', null, check)) : null],
      foot: [h('button', { class: 'mbtn', onclick: () => finish(false) }, cancel), okBtn],
      onClose: () => { if (!done) { done = true; resolve({ ok: false }); } },
    });
    if (inp) inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); finish(true); } });
  });
}
let openPop = null;
function popover(anchor, content, opt = {}) {
  if (openPop && openPop._anchor === anchor && opt.toggle) { closePop(); return null; }
  closePop();
  const el = h('div', { class: 'pop', role: 'menu' }, content);
  el._anchor = anchor;
  document.body.append(el);
  const r = anchor.getBoundingClientRect();
  const w = el.offsetWidth, hgt = el.offsetHeight;
  const x = Math.min(opt.right ? r.right - w : r.left, innerWidth - w - 10);
  let y = r.bottom + 6;
  if (y + hgt > innerHeight - 10) y = Math.max(10, r.top - hgt - 6);
  el.style.left = Math.max(10, x) + 'px'; el.style.top = y + 'px';
  el.style.setProperty('--ox', opt.right ? 'right' : 'left'); el.style.setProperty('--oy', y < r.top ? 'bottom' : 'top');
  openPop = el;
  setTimeout(() => document.addEventListener('mousedown', outside, true), 0);
  function outside(e) { if (!el.contains(e.target) && !(opt.toggle && anchor.contains(e.target))) closePop(); }
  el._off = () => document.removeEventListener('mousedown', outside, true);
  return el;
}
function closePop() { if (openPop) { if (openPop._off) openPop._off(); openPop.remove(); openPop = null; } }
