// SPDX-FileCopyrightText: 2026 Md Ismay Azam Badhon
// SPDX-License-Identifier: GPL-3.0-or-later
/* =====================================================================
   Top bar and bottom bar
   ===================================================================== */
function renderLang() {
  const bn = isBnLang(S.lang);
  document.querySelectorAll('#langSeg button').forEach((b) => { const on = (b.dataset.lang === 'bn') === bn; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
}
function setLang(which) {
  const lang = which === 'bn' ? CFG.bnVariant : CFG.enVariant;
  if (lang === S.lang || FAST.on) return;
  S.lang = lang; renderLang(); touch(2000);
  if (REC.state === 'recording' || FILE.playing) {
    if (ENGINE === ENG.local || CFG.engine === 'offline') { engineStop(); note('engine', null); engineStart(FILE.active ? fileEngineOpts() : micEngineOpts()); }
    else if (ENGINE.active) ENGINE.setLang(lang);
  }
}

/* ---------- how speech becomes text: one choice instead of several switches ---------- */
const ENGINES = [
  ['chrome', 'Chrome', 'ইন্টারনেট দিয়ে, বাংলা ও English। সংযোগ চলে গেলে নিজে থেকে অফলাইনে লেখে।'],
  ['offline', 'অফলাইন', 'শুধু বাংলা। কথা এই কম্পিউটারের বাইরে যায় না।'],
  ['gemini', 'Gemini', 'যতিচিহ্নসহ গোছানো লেখা। Google-এর একটি ফ্রি key লাগে।'],
  ['claude', 'Claude ডিকটেশন', 'Claude Desktop-এর Quick write দিয়ে। Right Ctrl চেপে ধরে বলতে হয়।'],
  ['none', 'শুধু অডিও', 'এখন লেখা হবে না। পরে রেকর্ডিং থেকে বানানো যাবে।'],
];
const engineChoice = () => (CFG.transcribe ? CFG.engine : 'none');
function renderEngine() {
  const running = ENGINE && ENGINE.active ? ENGINE : null;
  let t = !CFG.transcribe ? 'শুধু অডিও' : running ? running.label : (ENGINES.find((e) => e[0] === CFG.engine) || ENGINES[0])[1];
  if (CFG.transcribe && !running && CFG.engine === 'chrome' && !chromeSpeech() && OFFLINE_OK) t = 'অফলাইন';
  $('#engTag').textContent = t;
  $('#engTag').dataset.eng = running ? (running === ENG.local ? 'offline' : running === ENG.gemini ? 'gemini' : running === ENG.claude ? 'claude' : 'chrome') : engineChoice();
  $('#btnEngine').disabled = FAST.on;
}
function setEngine(v) {
  if (v === 'gemini' && !CFG.geminiKey) { showSettings('gemini'); return; }
  if (v === 'offline' && !OFFLINE_OK) { toast('অফলাইন ইঞ্জিন পাওয়া যায়নি। Kalorob.exe-এর পাশে engine ফোল্ডারটি আছে কিনা দেখুন।', 'err'); return; }
  const live = REC.state === 'recording' || FILE.playing;
  if (live) { engineStop(); }
  CFG.transcribe = v !== 'none'; if (v !== 'none') CFG.engine = v;
  if (v === 'offline') { TR.yes = false; if (CFG.translate) { CFG.translate = false; renderAll(true); toast('অফলাইনে অনুবাদ বন্ধ থাকে, কারণ অনুবাদ করে Google।', '', [], 8000); } }
  saveCfg();
  if (live && CFG.transcribe) engineStart(FILE.active ? fileEngineOpts() : micEngineOpts());
  renderEngine(); renderStatus(); renderLive();
  if (v === 'claude' && !CFG.claudeSeen) { CFG.claudeSeen = true; saveCfg(); showClaudeSetup(); }
}
function engineMenu() {
  const cur = engineChoice();
  popover($('#btnEngine'), [
    h('div', { class: 'pop-title' }, 'কথা থেকে লেখা কীভাবে হবে'),
    ENGINES.map(([v, name, sub]) => h('button', { class: 'pop-item' + (cur === v ? ' on' : ''), role: 'menuitemradio', 'aria-checked': cur === v, 'data-eng': v, onclick: () => { closePop(); setEngine(v); } },
      h('span', { class: 't' }, name, h('small', null, sub)), cur === v ? h('span', { class: 'end' }, icon('check')) : null)),
  ], { toggle: true, right: true });
}

function renderRec() {
  const st = REC.state, b = $('#btnMain'), ic = $('#mainIc'), lbl = $('#mainLbl');
  b.classList.remove('pause', 'resume');
  b.classList.toggle('hidden', FILE.active || FAST.on);
  b.disabled = st === 'starting' || st === 'stopping';
  if (st === 'recording') { b.classList.add('pause'); setIcon(ic, 'pause'); lbl.textContent = 'বিরতি'; b.title = 'বিরতি (F2)'; }
  else if (st === 'paused') { b.classList.add('resume'); setIcon(ic, 'mic'); lbl.textContent = 'আবার শুরু'; b.title = 'আবার শুরু (F2)'; }
  else {
    setIcon(ic, 'mic'); b.title = 'রেকর্ড শুরু (F2)';
    lbl.textContent = st === 'starting' ? 'চালু হচ্ছে…' : st === 'stopping' ? 'সেভ হচ্ছে…' : S.dur > 0 ? 'আরও রেকর্ড' : 'রেকর্ড শুরু';
  }
  const live = st === 'recording' || st === 'paused', idle = st === 'idle' && !FILE.playing && !FAST.on;
  $('#btnStop').classList.toggle('hidden', !live);
  $('#btnMark').classList.toggle('hidden', !live && !FILE.active);
  $('#recdot').classList.toggle('hidden', st !== 'recording');
  $('#timer').classList.toggle('hidden', !live && st !== 'stopping');
  $('#meterBox').classList.toggle('hidden', st !== 'recording');
  $('#btnNew').disabled = !idle; $('#btnHistory').disabled = !idle;
  document.querySelectorAll('#langSeg button').forEach((x) => { x.disabled = FAST.on; });
  $('#btnPhone').disabled = FILE.active;
  $('.deck').classList.toggle('hidden', FAST.on);
  document.title = (st === 'recording' ? '● ' : '') + (S.title ? S.title + ', ' : '') + 'কলরব';
  playerRefresh(); renderEngine(); renderStatus(); renderLive(); renderSpeakers();
}
function renderStatus() {
  const el = $('#stext'), st = REC.state;
  el.textContent = '';
  const notes = [...NOTES.values()];
  if (notes.length) { for (const n of notes) el.append(h('div', { class: n.kind }, n.text)); el.title = el.textContent; return; }
  let main = '';
  if (st === 'recording') {
    if (!CFG.transcribe) main = 'শুধু অডিও রেকর্ড হচ্ছে';
    else if (ENGINE === ENG.claude) main = ENG.claude.k0 != null && ENG.claude.k1 == null ? 'বলুন, শেষ হলে Right Ctrl ছেড়ে দিন' : 'Right Ctrl চেপে ধরে বলুন';
    else main = ENGINE && ENGINE.sr ? 'শুনছি' : 'চালু হচ্ছে…';
  } else if (st === 'paused') main = 'বিরতি চলছে';
  else if (FILE.active) main = FILE.playing ? 'শুনে শুনে লেখা হচ্ছে' : '';
  else if (!S.segs.length && !playerSource() && st === 'idle' && !FAST.on) main = 'লাল বোতাম বা F2 চাপুন';
  el.textContent = main; el.title = '';
}
function tick() {
  if (!FILE.active) clockText($('#timer'), fmtTime(CLOCK.now()));
  setMeter(REC.state === 'recording' ? ANALYSIS.level : 0);
}
function moreMenu() {
  const it = (id, ic, label, fn, o = {}) => h('button', { class: 'pop-item' + (o.on ? ' on' : ''), id, role: 'menuitem', disabled: o.off, onclick: () => { closePop(); fn(); } }, icon(ic), h('span', null, label), o.end ? h('span', { class: 'end' }, o.end) : null);
  const idle = REC.state === 'idle' && !FILE.playing && !FAST.on, any = S.segs.some((g) => g.src !== 'mark');
  const lines = S.segs.length > 0, started = lines || !!S.id || !idle;
  popover($('#btnMore'), [
    it('btnFile', 'file-audio', 'অডিও ফাইল থেকে লেখা', pickFile, { off: !idle }),
    playerSource() && (OFFLINE_OK || canChromeFile()) ? it('btnRetext', 'text', any ? 'রেকর্ডিং থেকে আবার লেখা বানান' : 'রেকর্ডিং থেকে লেখা বানান', textFromRecording, { off: !idle }) : null,
    h('div', { class: 'pop-sep' }),
    it('btnTr', 'translate', isBnLang(S.lang) ? 'English অনুবাদ দেখান' : 'বাংলা অনুবাদ দেখান', () => setTranslate(!CFG.translate), { on: CFG.translate, end: CFG.translate ? icon('check') : null }),
    any ? it('btnClaude', 'chat', 'Claude দিয়ে গুছিয়ে নিন', showClaude) : null,
    any ? it('btnFind', 'search', 'খুঁজে বদলান', showFind) : null,
    lines ? it('btnCopy', 'copy', 'সব লেখা কপি', copyAll) : null,
    started ? it('btnNote', 'keyboard', 'নোট লিখুন', addNote) : null,
    SERVER ? it('btnFolder', 'folder', 'ফাইলের ফোল্ডার', openFolder) : null,
    h('div', { class: 'pop-sep' }),
    it('btnSettings', 'sliders', 'সেটিংস', () => showSettings()),
    it('btnHelp', 'help', 'কীভাবে ব্যবহার করবেন', showHelp),
    it('btnAbout2', 'info', 'কলরব সম্পর্কে', showAbout),
  ], { toggle: true, right: true });
}
function openFolder() { api(S.id ? `/api/open?id=${enc(S.id)}` : '/api/open', { method: 'POST' }).catch((e) => toast('ফোল্ডার খোলা যায়নি: ' + e.message, 'err')); }
function addNote() { // a line typed by hand, at this moment of the recording
  const t = FILE.active ? FILE.audio.currentTime : REC.state !== 'idle' ? CLOCK.now() : PLAYER.a && PLAYER.a.currentTime > 0 ? PLAYER.a.currentTime : S.dur || 0;
  const seg = addSegment('নোট', t, null, 'typed', { te: t });
  scrollBottom(true);
  const el = $(`#segs .seg[data-id="${seg.id}"] .seg-text`); if (el) { el.focus(); document.getSelection().selectAllChildren(el); }
}

/* =====================================================================
   Library
   ===================================================================== */
async function showLibrary(trash) {
  if (REC.state !== 'idle' || FILE.playing || FAST.on) { toast('আগে চলতি কাজটি শেষ করুন', 'warn'); return; }
  if (!SERVER) { toast('লাইব্রেরি দেখতে Kalorob.exe দিয়ে চালান', 'warn'); return; }
  let list = [];
  try { list = await api('/api/sessions' + (trash ? '?trash=1' : '')); } catch (e) { toast('তালিকা আনা যায়নি: ' + e.message, 'err'); return; }
  const search = h('input', { class: 'minput', type: 'search', placeholder: 'শিরোনাম বা নাম দিয়ে খুঁজুন', 'aria-label': 'খুঁজুন', autofocus: true });
  const box = h('div', { class: 'hist' + (trash ? ' trash' : '') });
  const act = (ic, title, fn) => h('button', { class: 'mbtn quiet', title, 'aria-label': title, onclick: (e) => { e.stopPropagation(); fn(); } }, icon(ic));
  const draw = () => {
    const q = search.value.trim().toLowerCase();
    box.textContent = '';
    const items = list.filter((x) => !q || (String(x.meta.title || '') + ' ' + x.id + ' ' + (x.meta.speakers || []).join(' ')).toLowerCase().includes(q));
    if (!items.length) box.append(h('p', { class: 'hint', style: 'padding:6px 12px' }, list.length ? 'এমন কিছু পাওয়া যায়নি।' : trash ? 'ট্র্যাশ খালি।' : 'এখনো কোনো রেকর্ডিং নেই।'));
    for (const x of items) {
      const m = x.meta || {};
      const sub = [fmtDate(m.created || m.updated, true), m.dur ? durWords(m.dur) : null, (m.speakers || []).length ? toBn(m.speakers.length) + ' জন বক্তা' : null, m.segs ? null : 'লেখা নেই', x.size ? null : 'অডিও নেই'].filter(Boolean).join(', ');
      const open = () => { if (trash) return; m0.close(); loadSession(x.id); };
      const actions = trash ? [
        h('button', { class: 'mbtn sm', onclick: async () => { try { await api(`/api/session/restore?id=${enc(x.id)}`, { method: 'POST' }); list = list.filter((y) => y !== x); draw(); toast('ফেরত আনা হয়েছে', 'ok'); } catch (e) { toast('ফেরত আনা যায়নি: ' + e.message, 'err'); } } }, icon('restore'), 'ফেরত আনুন'),
        act('trash', 'চিরতরে মুছুন', async () => {
          const r = await ask({ title: 'চিরতরে মুছবেন?', text: `“${m.title || x.id}”-এর অডিও ও লেখা পুরোপুরি মুছে যাবে, আর ফেরত আনা যাবে না।`, ok: 'চিরতরে মুছুন', danger: true });
          if (!r.ok) return;
          try { await api(`/api/session/purge?id=${enc(x.id)}`, { method: 'POST' }); list = list.filter((y) => y !== x); draw(); } catch (e) { toast('মোছা যায়নি: ' + e.message, 'err'); }
        }),
      ] : [
        act('edit', 'নাম বদলান', async () => {
          const r = await ask({ title: 'রেকর্ডিংয়ের নাম', input: true, value: m.title || '', ok: 'সেভ করুন' });
          if (!r.ok) return;
          try {
            if (x.id === S.id) { S.title = r.value; $('#title').value = S.title; renderRec(); await saveDisk(); }
            else await api(`/api/session/rename?id=${enc(x.id)}&title=${enc(r.value)}`, { method: 'POST' });
            m.title = r.value; draw();
          } catch (e) { toast('নাম বদলানো যায়নি: ' + e.message, 'err'); }
        }),
        act('folder', 'ফোল্ডার খুলুন', () => api(`/api/open?id=${enc(x.id)}`, { method: 'POST' }).catch(() => {})),
        act('trash', 'ট্র্যাশে সরান', async () => {
          const r = await ask({ title: 'ট্র্যাশে সরাবেন?', text: `“${m.title || x.id}” ট্র্যাশে যাবে। পরে ফেরত আনা যাবে।`, ok: 'ট্র্যাশে সরান', danger: true });
          if (!r.ok) return;
          try {
            if (x.id === S.id) { pausePlayer(); PLAYER.a.removeAttribute('src'); PLAYER.a.load(); PLAYER.url = null; await sleep(120); }
            await api(`/api/session/delete?id=${enc(x.id)}`, { method: 'POST' });
            list = list.filter((y) => y !== x); draw();
            if (x.id === S.id) { S.id = null; await startNewSession(false); }
            toast('ট্র্যাশে সরানো হয়েছে', 'ok');
          } catch (e) { toast(/in-use/.test(e.message) ? 'ফোল্ডারটি অন্য কোনো প্রোগ্রামে খোলা আছে। বন্ধ করে আবার চেষ্টা করুন।' : 'সরানো যায়নি: ' + e.message, 'err'); }
        }),
      ];
      box.append(h('div', { class: 'hitem' + (x.id === S.id && !trash ? ' cur' : ''), tabindex: trash ? null : '0', role: trash ? null : 'button', onclick: open, onkeydown: (e) => { if (e.key === 'Enter' && e.target === e.currentTarget) open(); } },
        h('div', { class: 'hm' }, h('b', null, m.title || 'শিরোনাম নেই'), h('small', null, sub)), actions));
    }
  };
  search.addEventListener('input', draw);
  const tabs = h('div', { class: 'tabs' },
    h('button', { class: trash ? '' : 'on', onclick: () => { if (trash) { m0.close(); showLibrary(false); } } }, 'সব রেকর্ডিং'),
    h('button', { class: trash ? 'on' : '', onclick: () => { if (!trash) { m0.close(); showLibrary(true); } } }, 'ট্র্যাশ'));
  const m0 = modal({ title: 'লাইব্রেরি', wide: true, body: [tabs, search, box],
    foot: [h('button', { class: 'mbtn', onclick: () => api('/api/open', { method: 'POST' }).catch(() => {}) }, icon('folder'), 'ফাইলের ফোল্ডার')] });
  draw();
}
async function loadSession(id) {
  if (id === S.id) return;
  try {
    const data = await api(`/api/session/get?id=${enc(id)}&name=transcript.json`);
    const obj = typeof data === 'string' ? safeJSON(data) : data;
    if (!obj) throw new Error('ফাইলটি পড়া যায়নি');
    await saveDisk();
    closeFile(true); pausePlayer();
    S = migrate(obj); S.id = id; PEOPLE_OPEN = false;
    CLOCK.set(S.dur || 0);
    await PEAKS.load();
    SPKM.rebuild(); saveLocal(); renderEverything();
    $('#transcript').scrollTop = 0;
  } catch (e) { toast('খোলা যায়নি: ' + e.message, 'err'); }
}

/* =====================================================================
   New recording
   ===================================================================== */
async function startNewSession(keepSpeakers) {
  closeFile(true); pausePlayer();
  if (PEAKS.dirty) await PEAKS.save();
  S = blankSession(keepSpeakers ? S.speakers : null);
  S.lang = isBnLang(S.lang) ? CFG.bnVariant : CFG.enVariant;
  CLOCK.set(0); LIVE = ''; UTT = null; LAST_P1 = RING.pos; PEOPLE_OPEN = false;
  PEAKS.clear(); SPKM.rebuild(); PLAYER.url = null; setSaved('');
  saveLocal(); renderEverything();
}
async function newSessionFlow() {
  if (REC.state !== 'idle' || FILE.playing || FAST.on) { toast('আগে চলতি কাজটি শেষ করুন', 'warn'); return; }
  if (!SERVER && S.segs.length) {
    const r = await ask({ title: 'নতুন শুরু করবেন?', text: 'সরাসরি HTML খোলা আছে, তাই এখনকার লেখা মুছে যাবে। আগে Word-এ সেভ করে নিন।', ok: 'নতুন শুরু করুন', danger: true });
    if (!r.ok) return;
  }
  const old = S.id, names = S.speakers.filter((p) => !p.auto);
  if (SERVER) await saveDisk();
  await startNewSession(false);
  // nothing is lost, so nothing is asked; one click brings the names or the old work back
  const acts = [];
  if (names.length) acts.push({ label: 'আগের নামগুলো রাখুন', fn: () => { if (S.segs.length) return; S.speakers = names.map((p) => ({ ...p })); S.cur = names[0].id; S.spkSeq = Math.max(S.spkSeq, ...names.map((p) => (+String(p.id).replace(/\D/g, '') || 0) + 1)); renderSpeakers(); renderHome(); touch(); } });
  if (old && SERVER) acts.push({ label: 'আগেরটিতে ফিরুন', fn: () => { if (REC.state === 'idle') loadSession(old); } });
  if (acts.length) toast('আগের রেকর্ডিং লাইব্রেরিতে আছে', '', acts, 9000);
}

/* =====================================================================
   Claude: tidy up the text with the ordinary Claude app or website (free plan included)
   ===================================================================== */
const CLAUDE_HELP = 'https://support.claude.com/en/articles/18981055';
const CL_FIX = `নিচে একটি আলোচনার লেখা আছে, কথা থেকে যন্ত্র দিয়ে তোলা। প্রতিটি লাইনের শুরুতে [নম্বর] আছে।
বানান, যতিচিহ্ন আর ভুল শোনা শব্দ ঠিক করে দাও।
নিয়ম:
১. বক্তার কথা বদলাবে না; কিছু যোগ বা বাদ দেবে না। আঞ্চলিক শব্দ যেমন আছে তেমন রাখবে।
২. প্রতিটি লাইন একই [নম্বর] দিয়ে শুরু করে আলাদা লাইনে দেবে। লাইন জোড়া বা ভাগ করবে না।
৩. নিশ্চিত না হলে শব্দটি যেমন আছে তেমন রাখবে।
৪. শুধু লাইনগুলো দেবে, আর কিছু লিখবে না।`;
const CL_ASKS = [
  ['সারাংশ ও সিদ্ধান্ত', 'নিচের আলোচনার সারাংশ করো বাংলায়: মূল কথা, কে কী বলেছেন, কী সিদ্ধান্ত হয়েছে, কার কী কাজ। যা আলোচনায় নেই তা যোগ করবে না।'],
  ['বিষয় ধরে সাজানো', 'নিচের আলোচনাটি গবেষণার কাজে লাগবে। বিষয় (থিম) ধরে সাজাও বাংলায়। প্রতিটি থিমে এক-দুই লাইনের ব্যাখ্যা, আর বক্তার নাম ও সময়সহ হুবহু উদ্ধৃতি দাও। উদ্ধৃতি বদলাবে না, যা আলোচনায় নেই তা যোগ করবে না।'],
  ['English অনুবাদ', 'Translate the discussion below into clear English. Keep every speaker name and time. Do not add or leave out anything; mark unclear parts as [unclear].'],
];
const claudeLines = () => S.segs.filter((g) => g.src !== 'mark' && g.text.trim());
function claudeParts() { // Claude has to write every line again, so long talks go in parts
  const out = []; let cur = [], n = 0;
  for (const g of claudeLines()) { if (cur.length && (n + g.text.length > 9000 || cur.length >= 130)) { out.push(cur); cur = []; n = 0; } cur.push(g); n += g.text.length; }
  if (cur.length) out.push(cur);
  return out;
}
async function copyText(t) {
  try { await navigator.clipboard.writeText(t); return true; } catch { /* old way */ }
  const ta = h('textarea', { style: 'position:fixed;left:-9999px' }); ta.value = t; document.body.append(ta); ta.select();
  const ok = document.execCommand('copy'); ta.remove(); return ok;
}
// Puts the corrected lines back in their places. Times, speakers and audio stay as they were.
function applyFixed(reply) {
  const got = new Map(); let cur = null;
  for (const raw of String(reply).split(/\r?\n/)) {
    const line = raw.replace(/^[\s>*`#-]+/, ''), m = line.match(/^\[?\s*([0-9০-৯]{1,6})\s*[\])]\s*(.*)$/);
    if (m) { cur = +toAsciiDigits(m[1]); got.set(cur, m[2].trim()); } else if (cur != null && line.trim() && !/^```/.test(raw.trim())) got.set(cur, (got.get(cur) + ' ' + line.trim()).trim());
  }
  const undo = []; let same = 0, odd = 0;
  for (const [id, t0] of got) {
    const g = segById(id); if (!g || g.src === 'mark') { odd++; continue; }
    const sp = spkById(g.spk), who = sp && bnForm(sp.name); let t = bnForm(t0.replace(/\*\*/g, '')).trim();
    if (who && t.startsWith(who)) t = t.slice(who.length).replace(/^\s*[:：]\s*/, '');
    if (!t || t.length > g.text.length * 2.2 + 25 || t.length < g.text.length * 0.4 - 10) { odd++; continue; }
    if (t === g.text) { same++; continue; }
    undo.push([g, g.text, g.edited]); if (g.heard == null) g.heard = g.text;   // what the machine heard stays in transcript.json
    g.text = t; g.edited = true;
  }
  return { n: undo.length, same, odd, total: got.size, undo };
}
function showClaude() {
  if (!claudeLines().length) return;
  const parts = claudeParts(); let k = 0;
  const partText = () => CL_FIX + '\n\n' + parts[k].map((g) => { const sp = spkById(g.spk); return `[${g.id}] ${sp ? sp.name + ': ' : ''}${g.text.replace(/\s*\n\s*/g, ' ')}`; }).join('\n');
  const send = async (text, msg) => { if (await copyText(text)) { window.open('https://claude.ai/new', '_blank'); toast(msg, 'ok', [], 8000); } else toast('কপি করা গেল না', 'err'); };
  const ta = h('textarea', { class: 'minput', rows: '4', placeholder: 'Claude-এর উত্তর কপি করে এখানে বসান (Ctrl+V)', 'aria-label': 'Claude-এর উত্তর' });
  const which = h('p', { class: 'note' });
  const put = h('button', { class: 'mbtn primary', disabled: true, onclick: () => {
    const r = applyFixed(ta.value);
    if (!r.total) { toast('এতে [নম্বর] দেওয়া লাইন পাওয়া গেল না। Claude-এর পুরো উত্তরটি কপি করুন।', 'warn'); return; }
    renderAll(true); touch(200); ta.value = ''; put.disabled = true;
    toast(`${toBn(r.n)}টি লাইন ঠিক হলো` + (r.odd ? `, ${toBn(r.odd)}টি না মেলায় বাদ` : ''), 'ok', r.n ? [{ label: 'আগের মতো করুন', fn: () => { for (const [g, t, e] of r.undo) { g.text = t; g.edited = e; } renderAll(true); touch(200); } }] : [], 12000);
    if (k < parts.length - 1) { k++; draw(); } else m.close();
  } }, 'লেখায় বসান');
  ta.addEventListener('input', () => { put.disabled = !ta.value.trim(); });
  const draw = () => { which.textContent = parts.length > 1 ? `লেখা বড়, তাই ${toBn(parts.length)} ভাগে হবে। এখন ভাগ ${toBn(k + 1)}।` : ''; which.classList.toggle('hidden', parts.length < 2); };
  const m = modal({ title: 'Claude দিয়ে গুছিয়ে নিন', wide: true, body: [
    h('p', null, 'লেখা কপি হয়ে claude.ai খুলবে, সেখানে Ctrl+V চেপে পাঠান। ফ্রি অ্যাকাউন্টেও চলে।'),
    h('div', { class: 'sect' }, h('h3', null, 'বানান ও যতিচিহ্ন ঠিক করান'), which,
      h('p', { style: 'margin-top:0' }, h('button', { class: 'mbtn', id: 'clFix', onclick: () => send(partText(), 'কপি হয়েছে। Claude-এ Ctrl+V চেপে পাঠান, তারপর উত্তর এখানে আনুন।') }, icon('copy'), 'কপি করে Claude খুলুন')),
      ta, h('p', { style: 'text-align:right;margin:10px 0 0' }, put)),
    h('div', { class: 'sect' }, h('h3', null, 'আর যা করানো যায়'),
      h('p', { style: 'display:flex;flex-wrap:wrap;gap:8px' }, CL_ASKS.map(([name, prompt]) => h('button', { class: 'mbtn', onclick: () => send(prompt + '\n\n' + plainText({}), 'কপি হয়েছে। Claude-এ Ctrl+V চেপে পাঠান।') }, name)))),
    h('p', { class: 'note' }, 'এতে লেখাটি Claude-এ যায়। গোপন সাক্ষাৎকার হলে আগে নাম বদলে নিন।'),
  ] });
  draw();
}
function showClaudeSetup() {
  const li = (...x) => h('li', null, ...x);
  const m = modal({ title: 'Claude-এর ডিকটেশন দিয়ে লেখা', wide: true, body: [
    h('p', null, 'Claude Desktop অ্যাপে “Quick write” নামে একটি সুবিধা আছে: কি চেপে ধরে বলুন, ছেড়ে দিলে কথাগুলো লেখা হয়ে কার্সরের জায়গায় বসে। কলরব সেই লেখা নিয়ে সময়, বক্তা ও অডিওর সাথে মিলিয়ে রাখে।'),
    h('ol', { style: 'line-height:1.75;padding-left:22px' },
      li('Claude Desktop নামিয়ে লগইন করুন (ফ্রি অ্যাকাউন্টেও চলে): ', h('a', { href: 'https://claude.com/download', target: '_blank' }, 'claude.com/download')),
      li('Claude Desktop-এ Settings, Desktop app, Quick write খুলে ', h('b', null, 'Dictate anywhere'), ' চালু করুন।'),
      li('হুবহু কথা চাইলে সেখানেই ', h('b', null, 'Clean up dictation'), ' বন্ধ করুন।'),
      li('কলরবে রেকর্ড শুরু করুন। তারপর ', h('kbd', null, 'Right Ctrl'), ' চেপে ধরে বলুন, শেষ হলে ছেড়ে দিন। একবারে সর্বোচ্চ ২ মিনিট।')),
    h('p', { class: 'note' }, 'Claude-এর ডিকটেশনে বাংলা নতুন (বেটা), তাই আগে দু-একটি বাক্য বলে দেখে নিন। এটি ল্যাপটপের মাইকে শোনে, ফোনের মাইকে নয়, আর অডিও Claude-এ যায়। টানা মিটিংয়ের জন্য Chrome বা অফলাইন সুবিধাজনক। ', h('a', { href: CLAUDE_HELP, target: '_blank' }, 'Claude-এর নিজের নির্দেশনা')),
  ], foot: [h('button', { class: 'mbtn primary', onclick: () => { m.close(); ENG.claude.focus(); } }, 'বুঝেছি')] });
}

/* =====================================================================
   Settings
   ===================================================================== */
function showSettings(focus) {
  const chk = (key, label, sub, after) => {
    const inp = h('input', { type: 'checkbox', checked: CFG[key], 'data-key': key });
    inp.addEventListener('change', () => { CFG[key] = inp.checked; saveCfg(); if (after) after(); });
    return h('label', { class: 'check' }, inp, h('span', null, label, sub ? h('small', null, sub) : null));
  };
  const radios = (key, opts, after) => h('div', { class: 'radios' }, opts.map(([v, label]) => {
    const inp = h('input', { type: 'radio', name: 'r-' + key, checked: CFG[key] === v, value: v });
    inp.addEventListener('change', () => { if (inp.checked) { CFG[key] = v; saveCfg(); if (after) after(); } });
    return h('label', null, inp, label);
  }));
  const sel = (key, opts, after) => {
    const s = h('select', null, opts.map(([v, label]) => h('option', { value: v }, label)));
    s.value = CFG[key];
    s.addEventListener('change', () => { CFG[key] = s.value; saveCfg(); if (after) after(); });
    return s;
  };
  const relang = () => {
    const nl = isBnLang(S.lang) ? CFG.bnVariant : CFG.enVariant;
    if (nl !== S.lang) { S.lang = nl; touch(); if (ENGINE.active) ENGINE.setLang(nl); }
    renderLang();
  };
  const range = (key, min, max, step, fmt, after) => {
    const r = h('input', { type: 'range', min, max, step, value: CFG[key] }), v = h('span', null, fmt(CFG[key]));
    r.addEventListener('input', () => { CFG[key] = +r.value; v.textContent = fmt(CFG[key]); saveCfg(); if (after) after(); });
    return [r, v];
  };
  const [fsR, fsV] = range('fontSize', 14, 30, 1, (x) => toBn(x), () => document.documentElement.style.setProperty('--fs', CFG.fontSize + 'px'));
  const [thR, thV] = range('spkTh', 0.38, 0.62, 0.01, (x) => x <= 0.45 ? 'কম আলাদা করবে' : x >= 0.56 ? 'বেশি আলাদা করবে' : 'মাঝামাঝি (ঠিক আছে)', () => { CFG.reTh = Math.round((CFG.spkTh - 0.1) * 100) / 100; });

  const keyInp = h('input', { type: 'password', value: CFG.geminiKey || '', placeholder: 'AIza…', autocomplete: 'off' });
  keyInp.addEventListener('change', () => { CFG.geminiKey = keyInp.value.trim(); if (CFG.geminiKey) { CFG.engine = 'gemini'; CFG.transcribe = true; } saveCfg(); drawEng(); renderEngine(); });
  const vocab = h('textarea', { placeholder: 'ইউনিয়ন পরিষদ\nরহিমা বেগম\nইউনিসেফ = UNICEF' }); vocab.value = CFG.geminiVocab || '';
  vocab.addEventListener('change', () => { CFG.geminiVocab = vocab.value; saveCfg(); ENG.local.newWords(); });
  const model = h('input', { type: 'text', value: CFG.geminiModel || '' });
  model.addEventListener('change', () => { CFG.geminiModel = model.value.trim() || DEF.geminiModel; saveCfg(); });
  const gem = h('div', { id: 'setGemini', style: 'padding:2px 0 8px 29px' },
    h('label', { class: 'field' }, h('span', null, 'Gemini API key'), keyInp,
      h('small', { class: 'note' }, 'ফ্রি key: ', h('a', { href: 'https://aistudio.google.com/apikey', target: '_blank' }, 'aistudio.google.com/apikey'), ' খুলে Google দিয়ে লগইন করুন, “Create API key” চেপে কপি করে এখানে বসান।')),
    radios('geminiMode', [['SMART', 'গোছানো, যতিচিহ্নসহ'], ['VERBATIM', 'হুবহু, “আ” “মানে” সহ']], renderEngine),
    chk('geminiAutoLang', 'বাংলা-English মেশানো কথা'),
    h('label', { class: 'field' }, h('span', null, 'মডেল'), model),
    h('div', { class: 'warnbox' }, 'ফ্রি key ব্যবহার করলে Google অডিও ও লেখা তাদের পণ্য উন্নত করতে ব্যবহার করতে পারে। গোপন আলোচনায় অফলাইন বেছে নিন।'));
  const words = h('label', { class: 'field', id: 'setWords' }, h('span', null, 'বিশেষ শব্দ ও নাম, প্রতি লাইনে একটি'), vocab,
    h('small', { class: 'note' }, 'সংস্থা, জায়গা বা মানুষের নাম। অফলাইন ও Gemini এগুলো বেশি ঠিকমতো লেখে। “ইউনিসেফ = UNICEF” লিখলে বাঁয়েরটির জায়গায় ডানেরটি বসে, সব পদ্ধতিতেই।'));
  const engBox = h('div');
  function drawEng() {
    engBox.textContent = '';
    const cur = focus === 'gemini' && !CFG.geminiKey ? 'gemini' : engineChoice();
    for (const [v, name, sub] of ENGINES) {
      const inp = h('input', { type: 'radio', name: 'r-eng', value: v, checked: cur === v });
      inp.addEventListener('change', () => { if (v === 'gemini' && !CFG.geminiKey) { focus = 'gemini'; drawEng(); keyInp.focus(); return; } focus = null; setEngine(v); drawEng(); });
      engBox.append(h('label', { class: 'opt' }, inp, h('span', null, h('b', null, name), h('small', null, sub)),
        v === 'claude' ? h('button', { class: 'mbtn sm side', onclick: (e) => { e.preventDefault(); showClaudeSetup(); } }, 'কীভাবে') : null));
      if (v === 'gemini' && cur === 'gemini') engBox.append(gem);
    }
    words.classList.toggle('hidden', cur === 'none');
  }
  drawEng();
  const spkState = SPK_ERR ? h('p', { class: 'badline' }, 'কণ্ঠ চেনার অংশ চালু হয়নি: ' + SPK_ERR + '। Kalorob.exe-এর পাশে “engine” ফোল্ডারটি আছে কিনা দেখুন।') : null;
  const m = modal({
    title: 'সেটিংস', wide: true,
    body: [
      h('div', { class: 'sect' }, h('h3', null, 'কথা থেকে লেখা'), engBox, words),
      h('div', { class: 'sect' }, h('h3', null, 'বক্তা'), spkState,
        radios('spkMode', [['auto', 'কণ্ঠ শুনে নিজে চিনুক'], ['manual', 'আমি নামে ক্লিক করে বলে দেব']], () => { renderSpeakers(); segsClass(); }),
        h('label', { class: 'field', style: 'max-width:300px' }, h('span', null, 'নাম না দেওয়া পর্যন্ত লেখা থাকবে'), sel('spkPrefix', [['অংশগ্রহণকারী', 'অংশগ্রহণকারী ১, ২, ৩'], ['বক্তা', 'বক্তা ১, ২, ৩'], ['Participant', 'Participant 1, 2, 3'], ['Speaker', 'Speaker 1, 2, 3']]))),
      h('div', { class: 'sect' }, h('h3', null, 'Word ফাইল'),
        radios('docLayout', [['para', 'অনুচ্ছেদ'], ['table', 'টেবিল']]),
        chk('docTime', 'সময় থাকবে'), chk('docTr', 'অনুবাদ থাকলে সেটিও'), chk('docStats', 'শুরুতে কে কতক্ষণ বলেছেন তার টেবিল')),
      h('div', { class: 'sect' }, h('h3', null, 'লেখার আকার'), h('div', { class: 'inline' }, fsR, fsV)),
      h('details', { class: 'more-set', open: focus === 'more' }, h('summary', null, 'আরও সেটিংস'),
        h('h3', null, 'অডিও'),
        radios('audioQ', [['speech', 'কথার মান, ঘণ্টায় প্রায় ২১ MB'], ['high', 'উঁচু মান, ঘণ্টায় প্রায় ৫৬ MB']]),
        radios('audioFmt', [['mp3', 'MP3'], ['webm', 'WebM']]),
        chk('noiseSup', 'আশপাশের শব্দ কমাও', 'ফ্যান বা রাস্তার শব্দ বেশি হলে'),
        chk('autoGain', 'কাছের ও দূরের গলা সমান জোরে করো'),
        chk('recordAudio', 'অডিও সেভ করো', 'বন্ধ করলে শুধু লেখা থাকবে'),
        chk('keepFileCopy', 'অডিও ফাইল থেকে লেখার সময় ফাইলটির কপি রাখো'),
        h('h3', null, 'ভাষা ও লেখা'),
        h('div', { class: 'inline' }, h('label', { class: 'field' }, h('span', null, 'বাংলা'), sel('bnVariant', [['bn-BD', 'বাংলাদেশ'], ['bn-IN', 'ভারত']], relang)),
          h('label', { class: 'field' }, h('span', null, 'English'), sel('enVariant', [['en-US', 'US'], ['en-GB', 'UK'], ['en-IN', 'India']], relang))),
        chk('autoOffline', 'ইন্টারনেট চলে গেলে অফলাইনে লিখতে থাকো'),
        chk('autoPunct', 'লাইনের শেষে দাঁড়ি বসাও'),
        chk('voiceCmd', 'মুখে বলা যতিচিহ্ন বোঝো', '“দাঁড়ি”, “কমা”, “প্রশ্নবোধক”, “নতুন লাইন”। আলোচনা রেকর্ডের সময় বন্ধ রাখুন।'),
        chk('showTime', 'লাইনের পাশে সময় দেখাও', null, () => renderAll(true)),
        SERVER ? chk('updates', 'নতুন সংস্করণ এলে জানাও', 'দিনে একবার GitHub-এ দেখে। রেকর্ড বা লেখার কিছুই যায় না, শুধু কতটি কম্পিউটারে চলছে তা গোনা যায়। অফলাইন ইঞ্জিন বাছলে দেখে না।', checkUpdates) : null,
        h('h3', null, 'কণ্ঠ চেনা'),
        h('div', { class: 'inline' }, thR, thV),
        h('p', { class: 'note' }, 'একজনকে দুজন ভাবলে কমান, দুজনকে একজন ভাবলে বাড়ান।'),
        chk('autoRegroup', 'রেকর্ড শেষে সব কণ্ঠ আবার মিলিয়ে দেখো'),
        h('h3', null, 'Word ফাইল'),
        chk('docMerge', 'একই বক্তার পরপর কথা এক অনুচ্ছেদে'), chk('docCredit', 'শেষে “কলরব দিয়ে তৈরি” লেখা রাখো'),
        h('h3', null, 'ফাইল যেখানে থাকে'), h('div', { class: 'path' }, HELLO.dataDir || (SERVER ? '…' : 'Downloads ফোল্ডার')),
        SERVER ? h('p', null, h('button', { class: 'mbtn', onclick: () => api('/api/open', { method: 'POST' }).catch(() => {}) }, icon('folder'), 'ফোল্ডার খুলুন'), ' ', h('button', { class: 'mbtn', onclick: () => findOld(true) }, 'আগের রেকর্ডিং খুঁজুন')) : null),
    ],
    foot: [h('button', { class: 'mbtn primary', onclick: () => m.close() }, 'হয়েছে')],
    onClose: () => { renderAll(true); renderSpeakers(); renderEngine(); },
  });
  if (focus === 'gemini') setTimeout(() => { gem.scrollIntoView({ block: 'center' }); keyInp.focus(); }, 60);
}

/* =====================================================================
   Help, about, find & replace
   ===================================================================== */
function showHelp() {
  const li = (...x) => h('li', null, ...x), b = (t) => h('b', null, t);
  const m = modal({
    title: 'কীভাবে ব্যবহার করবেন', wide: true,
    body: h('div', { class: 'help' },
      h('ol', null,
        li(b('রেকর্ড শুরু'), ' চাপুন। প্রথমবার মাইক্রোফোনের অনুমতি চাইলে Allow দিন। কথা বললেই লেখা উঠবে।'),
        li('ডান পাশে বক্তারা আসবেন “অংশগ্রহণকারী ১, ২” নামে। ', b('নামে ক্লিক করে'), ' আসল নাম লিখুন, সব লাইনে বদলে যাবে।'),
        li('জরুরি কথায় ', b('চিহ্ন'), ' চাপুন, পরে সহজে খুঁজে পাবেন।'),
        li(b('শেষ'), ' চাপলে সব কণ্ঠ আরেকবার মিলিয়ে বক্তা ঠিক করা হয়। অডিও ও লেখা নিজে থেকেই সেভ থাকে।'),
        li('লেখায় ক্লিক করে ভুল ঠিক করুন। লাইনের সময়ে ক্লিক করলে সেই জায়গার অডিও শোনা যায়।'),
        li(b('Word-এ সেভ'), ' চাপলে নাম ও সময়সহ Word ফাইল তৈরি হয়।')),
      h('details', { class: 'more-set' }, h('summary', null, 'বক্তা ভুল হলে'), h('ul', null,
        li('একটি লাইনের বক্তা ভুল: লাইনের নামে ক্লিক করে ঠিক নামটি বাছুন।'),
        li('একই মানুষ দুইবার এসেছেন: ডান পাশে নামের ⋯ চেপে “আরেকজনের সাথে মেলান”।'),
        li('অনেক লাইন ভুল: “আবার মিলিয়ে দেখুন” চেপে কতজন ছিলেন বলে দিন।'))),
      h('details', { class: 'more-set' }, h('summary', null, 'নাম বা শব্দ বারবার ভুল হলে'), h('ul', null,
        li('উপরের ⋯ থেকে “খুঁজে বদলান” খুলে ঠিক করুন, আর “এরপর থেকে নিজেই এভাবে লিখবে” ঘরে টিক দিন।'),
        li('সংস্থা, জায়গা ও মানুষের নাম আগে থেকেই সেটিংসের “বিশেষ শব্দ ও নাম” ঘরে লিখে রাখা যায়।'))),
      h('details', { class: 'more-set' }, h('summary', null, 'অনলাইন মিটিং: Zoom, Meet, Teams'), h('ul', null,
        li('নিচে বাঁ দিকে মাইকের বোতাম চেপে “অনলাইন মিটিং” বাছুন, তারপর রেকর্ড শুরু করুন।'),
        li('অন্যদের কথা কম্পিউটার থেকে, আপনার কথা মাইক থেকে নেয়। মিটিংয়ে কোনো বট ঢোকে না।'),
        li('হেডফোন পরলে সবচেয়ে পরিষ্কার হয়। শুরুতেই সবাইকে জানিয়ে সম্মতি নিন।'))),
      h('details', { class: 'more-set' }, h('summary', null, 'দূরের কথা ধরতে ফোনের মাইক'), h('ul', null,
        li('Kalorob.exe-এর পাশের Kalorob-Mic.apk ফোনে ইনস্টল করে মাইক চালু করুন।'),
        li('নিচে বাঁ দিকে মাইকের বোতাম চেপে “ফোনের মাইক” বাছুন, তারপর ফোনটি যুক্ত করুন।'),
        li('একসাথে ৬টি পর্যন্ত ফোন যুক্ত করা যায়।'))),
      h('details', { class: 'more-set' }, h('summary', null, 'কোন ইঞ্জিন কখন'), h('ul', null, ENGINES.map(([, n, s]) => li(b(n), ': ', s)))),
      h('details', { class: 'more-set' }, h('summary', null, 'কিবোর্ড'), h('div', { class: 'keys' },
        [['F2', 'রেকর্ড শুরু, বিরতি'], ['F4', 'রেকর্ড শেষ'], ['M', 'চিহ্ন'], ['Space', 'শুনুন, থামান'], ['← →', '৫ সেকেন্ড পিছনে, সামনে'], ['1 থেকে 9', 'চলতি কথাটি ওই নম্বর বক্তার'], ['Ctrl S', 'Word-এ সেভ']].flatMap(([k, t]) => [h('kbd', null, k), h('span', null, t)]))),
      h('details', { class: 'more-set' }, h('summary', null, 'গোপনীয়তা'), h('ul', null,
        li('অফলাইন ইঞ্জিনে অডিও ও লেখা আপনার কম্পিউটারের বাইরে যায় না। কণ্ঠ চেনাও সব সময় এই কম্পিউটারেই হয়।'),
        li('Chrome ও Gemini অডিও Google-এ পাঠায়। অনুবাদ চালু থাকলে লেখা Google Translate-এ যায়।'),
        li('রেকর্ড করার আগে অংশগ্রহণকারীদের সম্মতি নিন।')))),
    foot: [h('button', { class: 'mbtn primary', onclick: () => m.close() }, 'বুঝেছি')],
  });
}
function showAbout() {
  const m = modal({ title: 'কলরব', body: [
    h('p', { style: 'font-size:18px;margin-top:0' }, 'কলরব মানে অনেক মানুষের একসাথে কথা বলার শব্দ। সেই কথা রেকর্ড করে, আর কে কী বললেন লিখে রাখে।'),
    h('p', { style: 'font-weight:550' }, 'Made by Md Ismay Azam Badhon with Claude'),
    h('p', { style: 'margin:0 0 4px' }, 'কিছু জানাতে: ', h('a', { href: 'mailto:' + MAIL }, MAIL)),
    h('p', { style: 'margin:0 0 10px' }, 'ওয়েবসাইট: ', h('a', { href: HOME_URL, target: '_blank', rel: 'noopener' }, 'ismaybadhon.github.io/kalorob')),
    h('p', { class: 'note' }, 'সংস্করণ ' + toBn(VERSION) + '। বিনামূল্যের ওপেন সোর্স সফটওয়্যার (GPL-3.0): সবাই ব্যবহার, শেয়ার ও উন্নত করতে পারেন।'),
    h('details', { class: 'more-set' }, h('summary', null, 'যা দিয়ে তৈরি'),
      h('p', { class: 'note' }, 'অনলাইন লেখা: Google Chrome, Google Gemini। অফলাইন বাংলা: Alpha Cephei-র Vosk মডেল (Apache 2.0)। কণ্ঠ চেনা: WeSpeaker ResNet34 (CC BY 4.0)। ইঞ্জিন: sherpa-onnx (Apache 2.0), ONNX Runtime (MIT)। অনুবাদ: Google Translate। MP3: lamejs (LGPL)। হরফ: Anek Bangla, Ek Type (OFL)।')),
  ], foot: [h('button', { class: 'mbtn primary', onclick: () => m.close() }, 'বন্ধ')] });
}
function showFind() {
  if (!S.segs.length) return;
  const f = h('input', { class: 'minput', type: 'text', autofocus: true });
  const r = h('input', { class: 'minput', type: 'text' });
  const info = h('p', { class: 'hint' }, '\u00a0');
  const always = h('input', { type: 'checkbox', id: 'findAlways' });
  const count = () => {
    const q = f.value; if (!q) { info.textContent = '\u00a0'; return 0; }
    const re = new RegExp(escRe(bnForm(q)), 'gi'); let n = 0;
    for (const g of S.segs) { n += (bnForm(g.text).match(re) || []).length; if (CFG.translate && g.tr) n += (bnForm(g.tr).match(re) || []).length; }
    info.textContent = n ? toBn(n) + ' জায়গায় আছে' : 'কোথাও নেই';
    return n;
  };
  f.addEventListener('input', count);
  const m = modal({
    title: 'খুঁজে বদলান',
    body: [h('label', { class: 'field' }, h('span', null, 'যা আছে'), f), h('label', { class: 'field' }, h('span', null, 'যা হবে'), r), info,
      h('label', { class: 'check' }, always, h('span', null, 'এরপর থেকে নিজেই এভাবে লিখবে'))],
    foot: [h('button', { class: 'mbtn', onclick: () => m.close() }, 'বাতিল'), h('button', { class: 'mbtn primary', onclick: () => {
      const n = count(); if (!n) return;
      const re = new RegExp(escRe(bnForm(f.value)), 'gi'), undo = [];
      for (const g of S.segs) { const by = () => bnForm(r.value), t = bnForm(g.text).replace(re, by), tr = CFG.translate && g.tr ? bnForm(g.tr).replace(re, by) : g.tr; if (t !== g.text || tr !== g.tr) { undo.push([g, g.text, g.tr]); g.text = t; g.tr = tr; } }
      const from = bnForm(f.value).trim(), to = bnForm(r.value).trim(), list0 = CFG.geminiVocab;
      if (always.checked && from && to && !/[=\n;,،]/.test(from + to)) { // goes to the list of special words in the settings
        CFG.geminiVocab = [...(CFG.geminiVocab || '').split('\n').filter((l) => l.trim() && !(l.includes('=') && bnForm(l.split('=')[0]).trim() === from)), from + ' = ' + to].join('\n');
        saveCfg(); ENG.local.newWords();
      }
      renderAll(true); touch(300); m.close();
      toast(toBn(n) + ' জায়গায় বদলানো হয়েছে', 'ok', [{ label: 'আগের মতো করুন', fn: () => { for (const [g, t, tr] of undo) { g.text = t; g.tr = tr; } CFG.geminiVocab = list0; saveCfg(); renderAll(true); touch(300); } }]);
    } }, 'সব বদলান')],
  });
}

/* =====================================================================
   Keyboard & wiring
   ===================================================================== */
function onKey(e) {
  const t = e.target;
  const editing = t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName);
  if (e.key === 'Escape') { if (openPop) { closePop(); return; } if (openModals.length) { openModals[openModals.length - 1].close(); return; } }
  if (openModals.length) return;
  ENG.claude.onKey(e, true);
  if (e.key === 'F2') { e.preventDefault(); mainButton(); return; }
  if (e.key === 'F4') { e.preventDefault(); if (FILE.active) filePause(); else stopRec(); return; }
  if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.key === 's' || e.key === 'S' || e.code === 'KeyS')) { e.preventDefault(); saveWord(); return; }
  if ((e.code === 'KeyM' || e.key === 'm' || e.key === 'M') && !e.ctrlKey && !e.metaKey && (e.altKey || !editing) && (REC.state === 'recording' || REC.state === 'paused' || FILE.active)) { e.preventDefault(); addMark(); return; }
  if (!editing && REC.state === 'idle' && !FILE.active && !FAST.on && !/^(BUTTON|SUMMARY|A)$/.test(t.tagName) && playerSource() && !e.ctrlKey && !e.altKey && !e.metaKey) {
    if (e.code === 'Space') { e.preventDefault(); $('#pPlay').click(); return; }
    if (e.key === 'ArrowLeft') { e.preventDefault(); PLAYER.a.currentTime = Math.max(0, PLAYER.a.currentTime - 5); return; }
    if (e.key === 'ArrowRight') { e.preventDefault(); PLAYER.a.currentTime = Math.min(PLAYER.a.duration || 0, PLAYER.a.currentTime + 5); return; }
  }
  let digit = NaN;
  if (/^Digit[0-9]$/.test(e.code)) digit = +e.code.slice(5);
  else if (/^Numpad[0-9]$/.test(e.code)) digit = +e.code.slice(6);
  else if (BN_DIGITS.includes(e.key)) digit = BN_DIGITS.indexOf(e.key);
  else if (/^[0-9]$/.test(e.key)) digit = +e.key;
  if (!isNaN(digit) && !e.ctrlKey && !e.metaKey && (e.altKey || !editing)) {
    const idx = digit === 0 ? 9 : (e.shiftKey ? 9 + digit : digit - 1);
    const p = S.speakers[idx];
    if (p) { e.preventDefault(); setSpeaker(p.id, 'key'); }
  }
}
let HELLO = {};
let SPK_ERR = '';
function renderEverything() {
  $('#title').value = S.title || '';
  renderLang(); renderSpeakers(); renderAll(); renderRec(); renderFile(); tick();
  playerRefresh(true);
}
function wire() {
  mountIcons();
  wireTranscript(); wireFile(); wirePlayer();
  $('#title').addEventListener('input', (e) => { S.title = e.target.value; document.title = (S.title ? S.title + ', ' : '') + 'কলরব'; touch(1500); });
  $('#title').addEventListener('keydown', (e) => { if (e.key === 'Enter') e.target.blur(); });
  document.querySelectorAll('#langSeg button').forEach((b) => b.addEventListener('click', () => setLang(b.dataset.lang)));
  $('#autoSpk').addEventListener('change', (e) => { CFG.spkMode = e.target.checked ? 'auto' : 'manual'; saveCfg(); renderSpeakers(); segsClass(); renderLive(); });
  const on = (id, fn) => $(id).addEventListener('click', fn);
  on('#btnRedetect', redetectFlow); on('#btnStats', showStats);
  on('#btnMain', mainButton); on('#btnStop', stopRec); on('#btnMark', addMark);
  on('#btnWord', saveWord); on('#btnHistory', () => showLibrary(false)); on('#btnNew', newSessionFlow);
  on('#btnMore', moreMenu); on('#btnEngine', engineMenu); on('#btnPhone', () => showPhone()); on('#btnAbout', showAbout);
  on('#wMeet', () => showPhone('meeting')); on('#wPhone', () => showPhone('phone')); on('#wFile', pickFile);
  on('#wNames', () => { PEOPLE_OPEN = true; renderHome(); addSpeakerFlow(); });
  on('#jump', () => scrollBottom(true));
  $('#transcript').addEventListener('scroll', () => { const sc = $('#transcript'); if (sc.scrollHeight - sc.scrollTop - sc.clientHeight < 60) $('#jump').classList.add('hidden'); });
  const cb = ENG.claude.box = $('#claudeBox');
  cb.placeholder = 'Right Ctrl চেপে ধরে বলুন, ছেড়ে দিলে লেখা এখানে আসবে';
  cb.addEventListener('input', (e) => ENG.claude.onInput(e));
  cb.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); ENG.claude.commit(); } });
  cb.addEventListener('blur', () => { cb.placeholder = 'এখানে ক্লিক করুন, তারপর Right Ctrl চেপে ধরে বলুন'; });
  cb.addEventListener('focus', () => { cb.placeholder = 'Right Ctrl চেপে ধরে বলুন, ছেড়ে দিলে লেখা এখানে আসবে'; });
  document.addEventListener('keydown', onKey);
  document.addEventListener('keyup', (e) => ENG.claude.onKey(e, false));
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && (REC.state === 'recording' || FILE.playing || FAST.on)) wakeLock(true); heartbeat(); });
  addEventListener('beforeunload', (e) => {
    saveLocal();
    if (REC.state === 'recording' || REC.state === 'paused' || FILE.playing || FAST.on) { e.preventDefault(); e.returnValue = ''; }
  });
  addEventListener('pagehide', () => {
    saveLocal();
    if (!SERVER) return;
    try {
      if (REC.state === 'recording') S.dur = Math.max(S.dur || 0, CLOCK.now());
      if (S.id) navigator.sendBeacon(`/api/session/save?id=${enc(S.id)}&name=meta.json&t=${TOKEN}`, JSON.stringify(metaOf(S)));
      const up = REC.mic && REC.mic.up;
      if (up && S.id && up.q.length && !up.flushing) navigator.sendBeacon(`/api/session/audio?id=${enc(S.id)}&name=${up.name}&offset=${up.offset}&t=${TOKEN}`, concatU8(up.q));
      if (S.id) navigator.sendBeacon(`/api/session/save?id=${enc(S.id)}&name=transcript.json&t=${TOKEN}`, JSON.stringify(S));
    } catch { /* best effort */ }
    navigator.sendBeacon('/api/bye?t=' + TOKEN);
  });
  addEventListener('online', () => { if (!NETSW.off) note('engine', null); else { NETSW.wait = Math.min(NETSW.wait, 15000); watchNet(); } });
  addEventListener('offline', () => { if (REC.state === 'recording' && ENGINE === ENG.chrome) H.onError('network'); });
  addEventListener('resize', () => drawWave());
  new ResizeObserver(() => document.documentElement.style.setProperty('--dock', $('.dock').offsetHeight + 'px')).observe($('.dock'));
  setInterval(tick, 200);
  setInterval(heartbeat, 10000); setInterval(meetingWatch, 3000);
  // watchdog: restart the speech engine if it silently stops producing text while someone talks
  setInterval(() => {
    if (!ENGINE || !ENGINE.active) return;
    const now = Date.now();
    ENGINE.spawnIfIdle();
    const voice = FILE.active ? FILE.playing : now - ANALYSIS.lastVoice < 8000;
    if (ENGINE.sr && voice && now - ENGINE.lastEvent > 25000 && now - ENGINE.startedAt > 25000) ENGINE.kick();
  }, 5000);
}
async function checkEngines() {
  if (!SERVER) { SPK_READY = false; SPK_ERR = 'Kalorob.exe ছাড়া চলে না'; renderSpeakers(); return; }
  for (let i = 0; i < 40; i++) {
    try {
      const st = await api('/api/status', { timeout: 8000 });
      const ok = st.offline === 'ready'; SYSTEM_OK = !!st.system;
      if (ok !== OFFLINE_OK || !i) { OFFLINE_OK = ok; browserBanner(); renderEngine(); renderHome(); }
      if (st.speaker === 'ready') { SPK_READY = true; SPK_ERR = ''; break; }
      if (st.speaker === 'error') { SPK_READY = false; SPK_ERR = st.speakerError || 'কারণ জানা যায়নি'; break; }
    } catch { /* retry */ }
    await sleep(1500);
  }
  if (!SPK_READY && CFG.spkMode === 'auto') banner('spk', '', 'কণ্ঠ শুনে বক্তা চেনার অংশটি চালু হয়নি' + (SPK_ERR ? ' (' + SPK_ERR + ')' : '') + '। আপাতত নামে ক্লিক করে বক্তা বদলান।');
  renderSpeakers(); segsClass();
}
function browserBanner() {
  if (wantGemini() || CFG.engine === 'offline' || !CFG.transcribe) return;
  if (chromeSpeech()) { banner('browser', null); return; }
  if (OFFLINE_OK) banner('browser', 'info', (IS_EDGE ? 'এটি Microsoft Edge' : 'এই ব্রাউজারে') + (IS_EDGE ? ', এখানে' : '') + ' অনলাইনে বাংলা লেখা হয় না, তাই অফলাইন ইঞ্জিনে লেখা হবে।', [{ label: 'Chrome নামান', fn: () => window.open('https://www.google.com/chrome/', '_blank') }]);
  else browserProblem('no-sr');
}
async function reconcileWithDisk() {
  if (!SERVER || !S.id) return;
  try {
    const disk = await api(`/api/session/get?id=${enc(S.id)}&name=transcript.json`);
    if (disk && typeof disk === 'object') {
      const d = migrate(disk); d.id = S.id;
      if ((d.updated || '') >= (S.updated || '')) S = d;
      else { const m = new Map(d.segs.map((g) => [g.id, g])); for (const g of S.segs) { const o = m.get(g.id); if (o && o.emb && !g.emb) { g.emb = o.emb; g.vd = o.vd; } } }
    }
  } catch (e) { if (e.status === 404) { S.lost = S.id; S.id = null; } }
  await PEAKS.load();
}
// Recordings of the earlier versions (KothaLipi, Mukhor, Colorob) in other folders: offer to bring them in.
async function findOld(asked) {
  if (!SERVER) return;
  let places = [];
  try { places = (await api('/api/old/find', { timeout: 15000 })).places || []; } catch { return; }
  const skip = safeJSON(localStorage.getItem('mukhor.old.v1')) || [];
  if (!asked) places = places.filter((p) => !skip.includes(p.path + '|' + p.ids.length));
  const n = places.reduce((a, p) => a + p.ids.length, 0);
  if (!n) { if (asked) toast('আগের কোনো রেকর্ডিং পাওয়া যায়নি'); return; }
  const done = () => { banner('old', null); try { localStorage.setItem('mukhor.old.v1', JSON.stringify([...skip, ...places.map((p) => p.path + '|' + p.ids.length)].slice(-40))); } catch { /* ignore */ } };
  const bring = async () => {
    done(); const w = toast('আগের রেকর্ডিং আনা হচ্ছে…', '', [], 600000);
    try { const r = await api('/api/old/import', { method: 'POST', json: { paths: places.map((p) => p.path) }, timeout: 30 * 60000 }); w.remove(); toast(`${toBn(r.done)}টি রেকর্ডিং লাইব্রেরিতে এসেছে` + (r.failed ? `, ${toBn(r.failed)}টি আনা যায়নি` : ''), r.failed ? 'warn' : 'ok', [{ label: 'লাইব্রেরি', fn: () => showLibrary(false) }]); }
    catch (e) { w.remove(); toast('আনা যায়নি: ' + e.message, 'err'); }
  };
  const bytes = places.reduce((a, p) => a + p.bytes, 0);
  banner('old', 'info', `আগের সংস্করণের ${toBn(n)}টি রেকর্ডিং অন্য ফোল্ডারে আছে (${toBn(fmtSize(bytes) || '০ KB')})। এখানে আনবেন? আগের ফোল্ডার যেমন আছে তেমনই থাকবে।`, [{ label: 'এখানে আনুন', fn: bring }, { label: 'থাক', fn: done }]);
  return places;
}

/* ---------- new versions: only after the user said yes, and never while the offline engine is chosen ---------- */
const HOME_URL = 'https://ismaybadhon.github.io/kalorob/', MAIL = 'ismaybadhon100@gmail.com';
const newer = (a, b) => { const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number); for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); return false; };
async function checkUpdates() {
  if (!SERVER || CFG.updates !== true || CFG.engine === 'offline') return;
  const day = new Date().toLocaleDateString('en-CA');
  if (CFG.updDay !== day) {
    try {
      const r = await api('/api/update' + (CFG.updFirst ? '' : '?first=1'), { method: 'POST', timeout: 40000 });
      CFG.updDay = day; if (r.first) CFG.updFirst = true;
      CFG.updSeen = { version: String(r.version || ''), bn: String(r.bn || '').slice(0, 200) }; saveCfg();
    } catch { return; }
  }
  const v = CFG.updSeen;
  if (v && newer(v.version, VERSION) && !(CFG.updLater && CFG.updLater.version === v.version && Date.now() < CFG.updLater.until)) banner('update', 'info', `কলরবের নতুন সংস্করণ ${toBn(v.version)} এসেছে। ${v.bn}`, [
    { label: 'দেখুন', fn: () => window.open(HOME_URL, '_blank') }, { label: 'পরে', fn: () => { CFG.updLater = { version: v.version, until: Date.now() + 7 * 864e5 }; saveCfg(); banner('update', null); } }]);
}
async function askUpdates() { // asked once, from the second start on, when nothing else is being said
  if (!SERVER || typeof CFG.updates === 'boolean' || CFG.engine === 'offline') return;
  await sleep(4000);
  let n = 0; try { n = (await api('/api/sessions')).length; } catch { return; }
  if (!n || BANNERS.size || REC.state !== 'idle') return;
  const say = (v) => () => { CFG.updates = v; saveCfg(); banner('updask', null); if (v) checkUpdates(); };
  banner('updask', 'info', 'কলরবের নতুন সংস্করণ এলে জানাব? দিনে একবার GitHub-এ দেখা হবে। আপনার রেকর্ড বা লেখার কিছুই যাবে না, শুধু কতটি কম্পিউটারে কলরব চলছে তা গোনা যাবে।', [{ label: 'হ্যাঁ, জানান', fn: say(true) }, { label: 'না', fn: say(false) }]);
}

async function init() {
  if (CFG.translate && !trAllowed()) { CFG.translate = false; saveCfg(); }
  document.documentElement.style.setProperty('--fs', CFG.fontSize + 'px');
  wire();
  if (SERVER) await reconcileWithDisk();
  if (S.lost) { // the open work belongs to the old folder: it is safe there, start clean here
    const id = S.lost, places = await findOld();
    if (places && places.some((p) => p.ids.includes(id))) S = blankSession();
    delete S.lost;
  } else findOld();
  if (S.segs.length) CLOCK.set(S.dur || 0);
  SPKM.rebuild();
  renderEverything();
  if (!SERVER) { if (!SR) browserProblem('no-sr'); banner('noserver', 'info', 'আপনি সরাসরি HTML ফাইলটি খুলেছেন। লাইব্রেরি, অফলাইন লেখা ও কণ্ঠ চেনার জন্য Kalorob.exe চালান।'); }
  if (SERVER) {
    try {
      HELLO = await api('/api/hello', { method: 'POST' });
      if (HELLO.fromTemp) banner('temp', '', 'আপনি zip ফাইলের ভেতর থেকে চালাচ্ছেন। zip-টিতে ডান ক্লিক করে Extract All দিন, তারপর Kalorob.exe চালান।');
    } catch { /* banner shown by api() */ }
    if (S.segs.length) saveDisk(); // sync anything that only reached the browser before a crash
  }
  checkEngines();
  phoneAutoStart();
  checkUpdates(); askUpdates();
  if (window.outerWidth < 900 || window.outerHeight < 640) { try { window.resizeTo(1280, 860); } catch { /* ignore */ } }
}
window.__KL = { get S() { return S; }, CFG, ENG, get ENGINE() { return ENGINE; }, REC, FILE, FAST, PLAYER, PEAKS, RING, SPKM, NETSW, ANALYSIS, get OFFLINE_OK() { return OFFLINE_OK; }, get SPK_READY() { return SPK_READY; }, buildDocx, plainText, polish, applyVoiceCommands, saveDisk, recluster, speakerStats, loadSession, renderAll, renderSpeakers, PHONES, MIX, LAPSRC, SYSSRC, showPhone, connectPhone, useLaptopMic, useMeeting, get SYSTEM_OK() { return SYSTEM_OK; }, set SYSTEM_OK(v) { SYSTEM_OK = v; }, checkUpdates, askUpdates, newer, CLOCK, setEngine };
init();
