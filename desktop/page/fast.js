// SPDX-FileCopyrightText: 2026 Md Ismay Azam Badhon
// SPDX-License-Identifier: GPL-3.0-or-later
/* =====================================================================
   Writing down a whole file at once, without playing it: with the offline engine or, four times as fast as
   listening, with Chrome's speech service
   ===================================================================== */
const FAST = { on: false, stop: false, pos: 0, dur: 0, t0: 0, name: '', note: '' };

// The two ways. start, feed and end are awaited; feed and end tell how far they are through step(position).
const localFile = (write) => { // the offline engine, as fast as the computer can
  let sid = null, at = 0;
  const add = (r) => { for (const f of (r && r.finals) || []) write(f.text, f.s, f.e); };
  return {
    start: async () => { sid = (await asrStart()).sid; },
    feed: async (f, step) => {
      const pcm = new Int16Array(f.length); for (let k = 0; k < f.length; k++) { const v = Math.max(-1, Math.min(1, f[k])); pcm[k] = v < 0 ? v * 0x8000 : v * 0x7fff; }
      add(await api('/api/asr/feed?sid=' + sid, { method: 'POST', body: pcm.buffer, timeout: 120000 })); step(at += f.length);
    },
    end: async () => { if (sid) try { add(await api('/api/asr/stop?sid=' + sid, { method: 'POST', timeout: 60000 })); } catch { /* the lines so far are kept */ } },
  };
};
const chromeFile = (write, ring) => { // Chrome's speech service, four times as fast as listening
  let fault = '';
  const eng = new ChromeEngine({
    onFinal: (text, at) => write(text, at.p0, at.p1, at.lang), onInterim() {}, onState() {},
    onError: (code) => { if (code === 'network') FAST.note = 'ইন্টারনেটের অপেক্ষায়'; else fault = code; },
  }, ring);
  const tell = (step) => { if (fault) throw new Error('chrome'); if (!eng.fails && eng.mute < 2) FAST.note = ''; step(eng.at); };
  return {
    start: async () => eng.start(S.lang, { from: 0 }),
    feed: async (f, step) => { for (;;) { tell(step); if (FAST.stop || ring.pos - eng.at < 16000 * 20) return; await sleep(100); } },   // the buffer holds two minutes
    end: async (step) => {
      if (FAST.stop || fault) eng.drop(true); else eng.stop();
      const off = every(250, () => { if (FAST.stop) eng.drop(true); else if (!fault) tell(step); });
      await eng.drained(Infinity); off(); if (fault) throw new Error('chrome');
    },
  };
};

// Every finished sentence becomes a line with its own voice.
async function fastTranscribe(blob, name, dur, online) {
  Object.assign(FAST, { on: true, stop: false, pos: 0, dur: dur || 0, t0: Date.now(), name, note: '' });
  ENGINE = online ? ENG.chrome : ENG.local;
  renderRec(); renderFile(); renderHome();
  wakeLock(true); heartbeat();
  const S0 = S, ring = new Ring(); let lines = 0, err = null;
  const write = (text, a, b, lang) => { if (S === S0 && addSegment(text, a / 16000, CFG.spkMode === 'auto' && SPK_READY ? null : S.cur, 'file', { te: b / 16000, p0: 0, pcm: ring.slice(a, b), lang, late: true })) lines++; };
  const way = (online ? chromeFile : localFile)(write, ring), step = (at) => { FAST.pos = at / 16000; S.dur = Math.max(S.dur || 0, FAST.pos); renderFile(); };
  try {
    await way.start();
    outer: for await (const x of pcm16k(blob)) {
      for (let i = 0; i < x.length; i += 64000) {
        if (S !== S0) FAST.stop = true;
        if (FAST.stop) break outer;
        const f = x.subarray(i, i + 64000); let mx = 0;
        for (let k = 0; k < f.length; k++) { mx = Math.max(mx, Math.abs(f[k])); if ((ring.pos + k) % 1600 === 1599) { PEAKS.push(Math.min(1, mx)); mx = 0; } }
        ring.push(f); await way.feed(f, step);
        for (let q = 0; q < 100 && S.segs.filter((g) => g.pend).length > 4; q++) await sleep(30);   // let the voice matching keep up
      }
    }
  } catch (e) { err = e; console.warn('fast transcription', e); }
  try { await way.end(step); } catch (e) { err = err || e; }
  const stopped = FAST.stop, took = (Date.now() - FAST.t0) / 1000, done = online && stopped ? FAST.pos : ring.pos / 16000;
  FAST.on = false; FAST.stop = false;
  wakeLock(false); renderFile(); renderRec(); renderLive();
  if (S !== S0) return false;
  await PEAKS.save(); touch(50); playerRefresh(true);
  if (err) {
    if (err.message === 'chrome') toast('Chrome দিয়ে লেখা গেল না। ইন্টারনেট দেখুন, অথবা অফলাইন বেছে আবার চেষ্টা করুন।', 'err', [], 9000);
    else toast(err.message === 'too-big' ? 'ফাইলটি খুব বড়। MP3 করে আবার দিন।' : 'এই ফাইলটি পড়া গেল না। MP3, M4A, WAV বা OGG ফাইল দিন।', 'err', [], 9000);
    return lines > 0;
  }
  if (!lines) toast(stopped ? 'থামানো হলো।' : `এই অডিওতে ${isBnLang(S.lang) ? 'বাংলা কথা' : 'কথা'} পাওয়া যায়নি।`, 'warn');
  else toast(stopped ? `থামানো হলো। প্রথম ${durWords(done)} লেখা হয়েছে।` : `${bnOf(durWords(done))} অডিও লেখা হলো ${bnIn(durWords(Math.max(1, took)))}।`, 'ok', [{ label: 'Word-এ সেভ', fn: saveWord }], 9000);
  autoRegroup();
  return lines > 0;
}
// How should a recording be written down? Gives { way, lang }, way being 'chrome', 'fast' (offline) or 'play'
// (Gemini, or a Chrome that takes no sound from a page: they have to listen to it); null if nothing should happen.
const canChromeFile = () => chromeSpeech() && canFeedChrome();
async function askWay(o) {
  const bn = isBnLang(S.lang), gem = !!o.play && wantGemini(), chrome = canChromeFile() && !gem, play = gem || (!!o.play && chromeSpeech() && !canChromeFile());
  const first = OFFLINE_OK && (bn || !(chrome || play)) ? 'fast' : chrome ? 'chrome' : 'play'; let lang = S.lang;   // Bangla: as good as Chrome in our tests, much faster, and nothing leaves the computer
  if (o.direct && chrome + play + OFFLINE_OK === 1) return { way: first, lang: first === 'fast' ? CFG.bnVariant : lang };
  const opt = (v, title, sub) => h('label', { class: 'opt' }, h('input', { type: 'radio', name: 'fmode', value: v, checked: v === first }), h('span', null, h('b', null, title), h('small', null, sub)));
  const lb = [['বাংলা', 'bnVariant', bn], ['English', 'enVariant', !bn]].map(([t, k, now]) => h('button', { type: 'button', class: now ? 'on' : '', 'aria-pressed': now, onclick: (e) => { lang = CFG[k]; for (const x of lb) { x.classList.toggle('on', x === e.currentTarget); x.setAttribute('aria-pressed', x === e.currentTarget); } } }, t));
  const langs = h('div', { class: 'inline', style: 'margin:10px 0 2px' }, h('span', null, 'অডিওর ভাষা'), h('div', { class: 'segc', id: 'fLang', role: 'group', 'aria-label': 'অডিওর ভাষা' }, lb));
  const el = h('div', { style: 'margin-top:6px' },
    OFFLINE_OK ? opt('fast', 'অফলাইনে, শুধু বাংলা', 'এক ঘণ্টার অডিও কয়েক মিনিটে। কিছুই ইন্টারনেটে যায় না।') : null,
    chrome ? opt('chrome', 'Chrome দিয়ে, বাংলা বা English', 'এক ঘণ্টার অডিওতে ১৫-২০ মিনিট। ইন্টারনেট লাগে, অডিও যায় Google-এর কাছে।') : null,
    play ? opt('play', `${gem ? 'Gemini' : 'Chrome'} দিয়ে শুনে শুনে, বাংলা বা English`, 'এক ঘণ্টার অডিওতে এক ঘণ্টা লাগে। ইন্টারনেট লাগে।') : null, langs);
  const way = () => (el.querySelector('input:checked') || {}).value, show = () => { langs.style.visibility = way() === 'fast' ? 'hidden' : ''; };
  el.addEventListener('change', show); show();
  const r = await ask({ title: o.title, text: o.text, extra: { el, get: way }, ok: o.ok, check: o.check, checked: true });
  return r.ok ? { way: r.extra, lang: r.extra === 'fast' ? CFG.bnVariant : lang, checked: r.checked } : null;
}
function mediaDuration(url) {
  return new Promise((res) => {
    const a = new Audio(); let t = setTimeout(() => res(0), 6000);
    a.preload = 'metadata';
    a.onloadedmetadata = () => { clearTimeout(t); res(isFinite(a.duration) ? a.duration : 0); a.removeAttribute('src'); a.load(); };
    a.onerror = () => { clearTimeout(t); res(0); };
    a.src = url;
  });
}
async function fastFile(file, how) {
  pausePlayer(); PEAKS.clear();
  S.mode = 'file'; S.source = file.name; S.lang = how.lang; renderLang();
  if (!S.title) { S.title = file.name.replace(/\.[^.]+$/, '').slice(0, 100); $('#title').value = S.title; }
  try { if (SERVER) await ensureSession(); } catch (e) { toast('ফোল্ডার তৈরি করা যায়নি: ' + e.message, 'err'); }
  const copy = keepCopy(file);
  const url = URL.createObjectURL(file), dur = await mediaDuration(url);
  URL.revokeObjectURL(url);
  await fastTranscribe(file, file.name, dur, how.way === 'chrome');
  await copy.catch(() => {}); playerRefresh(true); renderHome();
}
// The text of a recording that was made without text, or a second try.
async function textFromRecording() {
  const name = playerSource();
  if (!name || REC.state !== 'idle' || FAST.on || FILE.active) return;
  if (!OFFLINE_OK && !canChromeFile()) { toast('অফলাইন ইঞ্জিন নেই। Kalorob.exe-এর পাশে engine ফোল্ডারটি আছে কিনা দেখুন।', 'err'); return; }
  const old = S.segs.filter((g) => g.src === 'mic' || g.src === 'file');
  const how = await askWay({ title: old.length ? 'আবার লেখা বানাবেন?' : 'রেকর্ডিং থেকে লেখা', ok: old.length ? 'নতুন করে লিখুন' : 'শুরু করুন', direct: !old.length,
    text: old.length ? `এখনকার ${toBn(old.length)}টি লাইন সরে গিয়ে অডিও থেকে নতুন করে লেখা হবে। শেষে “আগের লেখা” চাপলে পুরোনোটা ফিরে পাবেন।` : 'কীভাবে লেখা হবে?' });
  if (!how) return;
  pausePlayer();
  const back = { segs: S.segs.slice(), speakers: S.speakers.map((p) => ({ ...p })), autoNo: S.autoNo, cur: S.cur }, S0 = S;
  let blob;
  try {
    const resp = await fetch(`/api/session/file?id=${enc(S.id)}&name=${enc(name)}&t=${TOKEN}`, { cache: 'no-store' });
    if (!resp.ok) throw new Error('HTTP ' + resp.status);
    blob = await resp.blob();
  } catch (e) { toast('অডিও পড়া গেল না: ' + e.message, 'err'); return; }
  S.segs = S.segs.filter((g) => !old.includes(g)); S.lang = how.lang; renderLang();
  SPKM.rebuild(); renderAll();
  const pk = PEAKS.arr.slice(0, PEAKS.n); PEAKS.clear();
  const ok = await fastTranscribe(blob, S.title || 'রেকর্ডিং', S.dur || 0, how.way === 'chrome');
  if (S !== S0) return;
  if (pk.length > PEAKS.n) PEAKS.set(pk);
  const restore = () => { if (S !== S0 || REC.state !== 'idle') return; Object.assign(S, back); SPKM.rebuild(); renderAll(); renderSpeakers(); touch(); drawWave(); };
  if (!ok && old.length) restore();
  else {
    S.segs.sort((a, b) => a.t - b.t); renderAll(); touch();
    if (old.length) setTimeout(() => toast('নতুন লেখা তৈরি।', 'ok', [{ label: 'আগের লেখা', fn: restore }], 15000), 400);
  }
}
