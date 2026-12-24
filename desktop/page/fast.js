// SPDX-FileCopyrightText: 2026 Md Ismay Azam Badhon
// SPDX-License-Identifier: GPL-3.0-or-later
/* =====================================================================
   Writing down a whole file at once with the offline engine (much faster than listening to it)
   ===================================================================== */
const FAST = { on: false, stop: false, pos: 0, dur: 0, t0: 0, name: '' };

// Runs the offline engine over a file; every finished sentence becomes a line with its own voice.
async function fastTranscribe(blob, name, dur) {
  Object.assign(FAST, { on: true, stop: false, pos: 0, dur: dur || 0, t0: Date.now(), name });
  ENGINE = ENG.local;
  renderRec(); renderFile(); renderHome();
  wakeLock(true); heartbeat();
  const N = 16000 * 60, keep = new Int16Array(N); let fed = 0, sid = null, lines = 0;
  const cut = (a, b) => { // the voice of one sentence
    a = Math.max(0, Math.floor(a), fed - N + 1); b = Math.min(fed, Math.ceil(b));
    if (b - a < 4800) return null;
    const o = new Int16Array(b - a); for (let i = a, k = 0; i < b; i++, k++) o[k] = keep[i % N]; return o;
  };
  const add = (finals) => { for (const f of finals || []) if (addSegment(f.text, f.s / 16000, CFG.spkMode === 'auto' && SPK_READY ? null : S.cur, 'file', { te: f.e / 16000, p0: 0, pcm: cut(f.s, f.e) })) lines++; };
  const S0 = S; let err = null;
  try {
    sid = (await asrStart()).sid;
    outer: for await (const x of pcm16k(blob)) {
      for (let i = 0; i < x.length; i += 64000) {
        if (FAST.stop || S !== S0) break outer;
        const f = x.subarray(i, i + 64000), pcm = new Int16Array(f.length);
        let mx = 0;
        for (let k = 0; k < f.length; k++) { const v = Math.max(-1, Math.min(1, f[k])); pcm[k] = v < 0 ? v * 0x8000 : v * 0x7fff; keep[(fed + k) % N] = pcm[k]; mx = Math.max(mx, Math.abs(v)); if ((fed + k) % 1600 === 1599) { PEAKS.push(mx); mx = 0; } }
        fed += f.length;
        const r = await api('/api/asr/feed?sid=' + sid, { method: 'POST', body: pcm.buffer, timeout: 120000 });
        add(r.finals); FAST.pos = fed / 16000; S.dur = Math.max(S.dur || 0, FAST.pos);
        renderFile();
        for (let q = 0; q < 100 && S.segs.filter((g) => g.pend).length > 4; q++) await sleep(30);   // let the voice matching keep up
      }
    }
  } catch (e) { err = e; console.warn('fast transcription', e); }
  if (sid) { try { const r = await api('/api/asr/stop?sid=' + sid, { method: 'POST', timeout: 60000 }); if (S === S0) add(r.finals); } catch { /* the lines so far are kept */ } }
  const stopped = FAST.stop, took = (Date.now() - FAST.t0) / 1000;
  FAST.on = false; FAST.stop = false;
  wakeLock(false); renderFile(); renderRec(); renderLive();
  if (S !== S0) return false;
  await PEAKS.save(); touch(50); playerRefresh(true);
  if (err) { toast(err.message === 'too-big' ? 'ফাইলটি খুব বড়। MP3 করে আবার দিন, অথবা Chrome দিয়ে লেখান।' : 'এই ফাইলটি পড়া গেল না। MP3, M4A, WAV বা OGG ফাইল দিন।', 'err', [], 9000); return lines > 0; }
  if (!lines) toast(stopped ? 'থামানো হলো।' : 'এই অডিওতে বাংলা কথা পাওয়া যায়নি।', 'warn');
  else toast(stopped ? `থামানো হলো। প্রথম ${durWords(fed / 16000)} লেখা হয়েছে।` : `${bnOf(durWords(fed / 16000))} অডিও লেখা হলো ${bnIn(durWords(Math.max(1, took)))}।`, 'ok', [{ label: 'Word-এ সেভ', fn: saveWord }], 9000);
  autoRegroup();
  return true;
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
async function fastFile(file) {
  pausePlayer(); PEAKS.clear();
  S.mode = 'file'; S.source = file.name; S.lang = CFG.bnVariant; renderLang();
  if (!S.title) { S.title = file.name.replace(/\.[^.]+$/, '').slice(0, 100); $('#title').value = S.title; }
  try { if (SERVER) await ensureSession(); } catch (e) { toast('ফোল্ডার তৈরি করা যায়নি: ' + e.message, 'err'); }
  const copy = keepCopy(file);
  const url = URL.createObjectURL(file), dur = await mediaDuration(url);
  URL.revokeObjectURL(url);
  await fastTranscribe(file, file.name, dur);
  await copy.catch(() => {}); playerRefresh(true); renderHome();
}
// The text of a recording that was made without text, or a second try with the offline engine.
async function textFromRecording() {
  const name = playerSource();
  if (!name || REC.state !== 'idle' || FAST.on || FILE.active) return;
  if (!OFFLINE_OK) { toast('অফলাইন ইঞ্জিন নেই। Kalorob.exe-এর পাশে engine ফোল্ডারটি আছে কিনা দেখুন।', 'err'); return; }
  const old = S.segs.filter((g) => g.src === 'mic' || g.src === 'file');
  if (old.length) {
    const r = await ask({ title: 'আবার লেখা বানাবেন?', text: `এখনকার ${toBn(old.length)}টি লাইন সরে গিয়ে অডিও থেকে নতুন করে লেখা হবে, অফলাইনে। শেষে “আগের লেখা” চাপলে পুরোনোটা ফিরে পাবেন।`, ok: 'নতুন করে লিখুন' });
    if (!r.ok) return;
  }
  pausePlayer();
  const back = { segs: S.segs.slice(), speakers: S.speakers.map((p) => ({ ...p })), autoNo: S.autoNo, cur: S.cur }, S0 = S;
  let blob;
  try {
    const resp = await fetch(`/api/session/file?id=${enc(S.id)}&name=${enc(name)}&t=${TOKEN}`, { cache: 'no-store' });
    if (!resp.ok) throw new Error('HTTP ' + resp.status);
    blob = await resp.blob();
  } catch (e) { toast('অডিও পড়া গেল না: ' + e.message, 'err'); return; }
  S.segs = S.segs.filter((g) => !old.includes(g)); S.lang = CFG.bnVariant; renderLang();
  SPKM.rebuild(); renderAll();
  const pk = PEAKS.arr.slice(0, PEAKS.n); PEAKS.clear();
  const ok = await fastTranscribe(blob, S.title || 'রেকর্ডিং', S.dur || 0);
  if (S !== S0) return;
  if (pk.length > PEAKS.n) PEAKS.set(pk);
  const restore = () => { if (S !== S0 || REC.state !== 'idle') return; Object.assign(S, back); SPKM.rebuild(); renderAll(); renderSpeakers(); touch(); drawWave(); };
  if (!ok && old.length) restore();
  else {
    S.segs.sort((a, b) => a.t - b.t); renderAll(); touch();
    if (old.length) setTimeout(() => toast('নতুন লেখা তৈরি।', 'ok', [{ label: 'আগের লেখা', fn: restore }], 15000), 400);
  }
}
