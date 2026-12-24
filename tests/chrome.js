// SPDX-FileCopyrightText: 2026 Md Ismay Azam Badhon
// SPDX-License-Identifier: GPL-3.0-or-later
// Chrome's speech service gets the sound in pieces, because it goes quiet after 33 seconds. Every sentence of a talk of
// two and a half minutes without long pauses must arrive, once, in order and at the right time; also when a session does
// not answer or forgets sentences, and when the internet is gone for a while. The same talk as a file takes a quarter of the time.
const { sleep, check, open, done, fs, AUDIO } = require('./lib.js'), cp = require('child_process'); const which = (process.env.ONLY || 'talk,deaf,forget,stop,net,file,old').split(',');
const truth = JSON.parse(fs.readFileSync(AUDIO + 'bnconv.json', 'utf8')), words = (t) => t.normalize('NFC').replace(/[।,?!.]/g, '').split(/\s+/).filter(Boolean);
const ed = (a, c) => { const d = Array.from({ length: a.length + 1 }, (_, i) => [i]); for (let j = 0; j <= c.length; j++) d[0][j] = j; for (let i = 1; i <= a.length; i++) for (let j = 1; j <= c.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === c[j - 1] ? 0 : 1)); return d[a.length][c.length]; };
function compare(name, S, log) {
  const ref = words(truth.map((x) => x.text).join(' ')), all = words(S.segs.filter((g) => g.src === 'mic' || g.src === 'file').map((g) => g.text).join(' ')), e = ed(ref, all), wer = e / ref.length * 100;
  // the same sentence comes several times: compare with the one that is nearest in time
  const spread = S.segs.map((g) => Math.min(...truth.filter((r) => ed(words(r.text), words(g.text)) < words(r.text).length * 0.5).map((r) => Math.abs(g.t - r.s)))).filter(Number.isFinite).sort((p, q) => p - q);
  const ends = S.segs.map((g) => Math.min(...truth.filter((r) => Math.abs(g.t - r.s) < 0.8).map((r) => Math.abs(g.te - r.e)))).filter(Number.isFinite).sort((p, q) => p - q);
  const lost = truth.filter((x) => !S.segs.some((g) => Math.min(g.te, x.e) - Math.max(g.t, x.s) > (x.e - x.s) * 0.5 && ed(words(x.text), words(g.text)) < words(x.text).length * 0.85));
  console.log(`  ${name}: ${S.segs.length} lines for ${truth.length} sentences, word error ${wer.toFixed(1)} % (${all.length} of ${ref.length} words), start times within ${spread[Math.floor(spread.length * 0.9)].toFixed(2)} s, end times ${ends[Math.floor(ends.length * 0.9)].toFixed(2)} s`);
  console.log('  sessions: ' + log.map((x) => `${x.heard.toFixed(1)}s/${x.why}${x.forgot ? '/forgot ' + x.forgot : ''}`).join(' '));
  if (process.env.SHOW) for (const g of S.segs) console.log('   ', g.t, g.te, g.spk, g.text);
  return { S, log, wer, lost, spread, ends, all, ref };
}
async function talk(name, during) {
  const a = await open({ wav: AUDIO + 'bnconv.wav%noloop', mock: 'mock_sr_heard', cfg: { updates: false, autoOffline: false } }), { page, K } = a;
  await page.waitForFunction(() => window.__KL.OFFLINE_OK, null, { timeout: 30000 });
  await page.click('#btnMain'); await page.waitForFunction(() => window.__KL.REC.state === 'recording'); const t0 = Date.now(), at = (s) => sleep(s * 1000 - (Date.now() - t0));
  if (during) await during(a, at); await at(148); await page.click('#btnStop'); await a.idle(); await sleep(1500);
  return { a, ...compare(name, await a.S(), await K(() => window.__sr.log)) };
}
(async () => {
  let base = 30, r;
  if (which.includes('talk')) {
    r = await talk('talk'); base = r.wer; check(r.lost.length === 0, 'no sentence is missing' + (r.lost.length ? ': ' + r.lost.map((x) => x.text).join(' | ') : '')); check(r.wer < 26, 'the words are right'); check(r.log.every((x) => x.heard < 30), 'no session is longer than 30 s'); check(r.log.length >= 6, r.log.length + ' sessions');
    check(r.all.length < r.ref.length * 1.06, 'nothing is written twice'); check(r.spread[Math.floor(r.spread.length * 0.9)] < 0.5 && r.ends[Math.floor(r.ends.length * 0.9)] < 0.5, 'the times are right'); check(r.S.segs.every((g, i, s) => !i || g.t >= s[i - 1].t - 0.31), 'lines are in order'); check(r.S.segs.every((g) => g.spk), 'every line has a speaker'); check(r.a.errors.length === 0, 'no page errors'); await r.a.browser.close();
  }
  if (which.includes('deaf')) {
    r = await talk('a session goes quiet after 5 s', async ({ K }) => K(() => { window.__sr.deaf = { n: 2, after: 5 }; })); check(r.lost.length === 0 && r.wer < base + 6, 'the stretch without an answer was sent again' + (r.lost.length ? ': ' + r.lost.map((x) => x.text).join(' | ') : '')); check(r.all.length < r.ref.length * 1.08, 'nothing is written twice'); check(r.a.errors.length === 0, 'no page errors'); await r.a.browser.close();
  }
  if (which.includes('forget')) {
    r = await talk('sentences are forgotten', async ({ K }) => K(() => { window.__sr.forget = [{ n: 2, from: 0, to: 6 }, { n: 7, from: 0, to: 6 }]; })); check(r.log.some((x) => x.forgot), 'a session forgot ' + r.log.map((x) => x.forgot).join('')); check(r.lost.length === 0 && r.wer < base + 6, 'they were asked for again'); check(r.all.length < r.ref.length * 1.08, 'nothing is written twice'); check(r.S.segs.every((g, i, s) => !i || g.t >= s[i - 1].t - 0.31), 'and stand in their place'); check(r.a.errors.length === 0, 'no page errors'); await r.a.browser.close();
  }
  if (which.includes('stop')) { // the end is pressed while nothing gets through: what was heard is kept, and it does not take forever
    const a = await open({ wav: AUDIO + 'bnconv.wav%noloop', mock: 'mock_sr_heard', cfg: { updates: false, autoOffline: false } }), { page, K } = a; await page.waitForFunction(() => window.__KL.OFFLINE_OK, null, { timeout: 30000 });
    await page.click('#btnMain'); await page.waitForFunction(() => window.__KL.REC.state === 'recording'); await sleep(12000); await K(() => { window.__sr.net = true; }); await sleep(9000); const t = Date.now(); await page.click('#btnStop'); await a.idle(); const s = await a.S();
    check(Date.now() - t < 20000, `without internet stopping takes ${((Date.now() - t) / 1000).toFixed(0)} s`); check(s.segs.length >= 2 && s.audio.length === 1, `${s.segs.length} lines and the audio are kept`); check(await K(() => !window.__KL.ENG.chrome.list.length && !window.__KL.ENG.chrome.mends.length), 'nothing goes on in the background'); check(a.errors.length === 0, 'no page errors'); await a.browser.close();
  }
  if (which.includes('net')) {
    r = await talk('12 s without internet, a pause', async ({ K, page }, at) => {
      await K(() => { window.__sr.net = true; }); await at(1); await K(() => { window.__sr.net = false; }); await at(40); await K(() => { window.__sr.net = true; }); await at(52); check(/ইন্টারনেট|সমস্যা/.test(await page.textContent('#stext')), 'the page says that the internet is a problem'); await K(() => { window.__sr.net = false; });
      await at(80); check(!/ইন্টারনেট|সমস্যা/.test(await page.textContent('#stext')), 'and that it is over'); });
    check(r.lost.length === 0 && r.wer < base + 6, 'what was said in the meantime was written afterwards'); check(r.all.length < r.ref.length * 1.08, 'nothing is written twice'); check(r.a.errors.length === 0, 'no page errors'); await r.a.browser.close();
  }
  if (which.includes('file')) {
    cp.execSync('ffmpeg -v error -y -i ' + AUDIO + 'bnconv.wav -ar 44100 -ac 2 -c:a aac -b:a 96k /tmp/talk.m4a');
    const a = await open({ mock: 'mock_sr_heard', cfg: { updates: false } }), { page, K } = a; await page.waitForFunction(() => window.__KL.OFFLINE_OK, null, { timeout: 30000 });
    const write = async (go, during) => { await K(() => { window.__sr.log.length = 0; }); const t = Date.now(); await go(); if (during) await during(); await a.idle(); const s = (Date.now() - t) / 1000; await sleep(2000); return { s, S: await a.S(), log: await K(() => window.__sr.log) }; };
    let w = await write(async () => { await page.setInputFiles('#filePick', '/tmp/talk.m4a'); await page.click('.modal .opt:has(input[value=chrome])'); await page.click('.modal-foot .primary'); }, async () => { await sleep(9000); check(/%/.test(await page.textContent('#fTime')), 'with the time that is left: ' + (await page.textContent('#fTime'))); await a.shot('c1-file'); });
    r = compare(`a file of ${truth[truth.length - 1].e.toFixed(0)} s in ${w.s.toFixed(0)} s`, w.S, w.log); check(r.lost.length === 0 && r.wer < base + 6, 'no sentence of the file is missing' + (r.lost.length ? ': ' + r.lost.map((x) => x.text).join(' | ') : '')); check(w.s < 75, `faster than listening (${w.s.toFixed(0)} s)`); check(r.all.length < r.ref.length * 1.06, 'nothing is written twice');
    check(r.spread[Math.floor(r.spread.length * 0.9)] < 0.5, 'the times are right'); check(r.S.segs.every((g, i, s) => !i || g.t >= s[i - 1].t - 0.31), 'lines are in order'); check(r.S.segs.every((g) => g.spk) && r.S.speakers.length >= 4, `${r.S.speakers.length} speakers`); check(/অডিও লেখা হলো/.test(await a.toast()), (await a.toast()).slice(0, 60)); await a.shot('c2-file-done');
    // once more from the kept copy, over a slow line and with the internet gone for 6 s; the old text can be brought back
    w = await write(async () => { await K(() => { window.__sr.slow = true; }); await page.click('#btnMore'); await page.click('#btnRetext'); await page.click('.modal .opt:has(input[value=chrome])'); await page.click('.modal-foot .primary'); }, async () => { await sleep(12000); await K(() => { window.__sr.net = true; }); await sleep(3000); check(/ইন্টারনেটের অপেক্ষায়/.test(await page.textContent('#fTime')), 'it says that it waits for the internet'); await sleep(3000); await K(() => { window.__sr.net = false; }); });
    await K(() => { window.__sr.slow = false; }); r = compare('again, a slow line and 6 s without internet', w.S, w.log); check(r.lost.length === 0 && r.wer < base + 6, 'and nothing is missing afterwards' + (r.lost.length ? ': ' + r.lost.map((x) => x.text).join(' | ') : '')); check(r.spread[Math.floor(r.spread.length * 0.9)] < 0.5 && r.ends[Math.floor(r.ends.length * 0.9)] < 0.8, 'the times are right all the same'); check(r.all.length < r.ref.length * 1.08, 'nothing is written twice'); check(await page.isVisible('#toasts button:has-text("আগের লেখা")'), 'the old text can come back');
    // stopped in the middle
    w = await write(async () => { await page.click('#btnMore'); await page.click('#btnRetext'); await page.click('.modal .opt:has(input[value=chrome])'); await page.click('.modal-foot .primary'); }, async () => { await page.waitForFunction(() => window.__KL.FAST.on && window.__KL.FAST.pos > 1 && window.__KL.S.segs.length >= 5, null, { timeout: 60000 }); await page.click('#fClose'); }); check(w.s < 40 && w.S.segs.length >= 5 && w.S.segs.length < 25 && /থামানো হলো/.test(await a.toast()), `stopping keeps what is written (${w.S.segs.length} lines)`);
    check(await K(() => { const e = window.__KL; return !document.querySelector('#filebar:not(.hidden)') && e.REC.state === 'idle'; }), 'and everything is ready again'); check(a.errors.length === 0, 'no page errors'); await a.browser.close();
  }
  if (which.includes('old')) { // a Chrome that does not take sound from a page: it listens by itself, and is asked again before it goes quiet
    for (const [name, init] of [['no way to hand over sound', () => { delete window.MediaStreamTrackGenerator; }], ['handing over sound fails', () => { window.__noFeed = true; }]]) {
      const a = await open({ wav: AUDIO + 'bnconv.wav%noloop', mock: 'mock_sr', cfg: { updates: false }, init }), { page, K } = a;
      await page.click('#btnMain'); await page.waitForFunction(() => window.__KL.REC.state === 'recording'); await sleep(name.startsWith('no') ? 36000 : 6000); const s = await K(() => ({ kind: 'drained' in window.__KL.ENG.chrome, n: window.__KL.S.segs.length, starts: window.__mockLog.filter((x) => x[0] === 'start').length, eng: document.querySelector('#engTag').textContent }));
      check(!s.kind && s.n >= 3 && s.eng === 'Chrome', `${name}: ${s.n} lines all the same`); if (name.startsWith('no')) check(s.starts >= 2 && s.starts <= 5, `${s.starts} sessions in 36 s`); await page.click('#btnStop'); await a.idle(); check(a.errors.length === 0, 'no page errors'); await a.browser.close();
    }
  }
  await done();
})().catch((e) => { console.error(e); process.exit(2); });
