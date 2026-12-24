// SPDX-FileCopyrightText: 2026 Md Ismay Azam Badhon
// SPDX-License-Identifier: GPL-3.0-or-later
// An online meeting: one voice at the microphone, five voices out of the computer (KL_FAKE_SYSTEM on Linux).
// MIC=meet_mic.wav (headset) or meet_echo.wav (loudspeakers). Chosen and started through the page like a user does.
const { sleep, check, open, done, fs, AUDIO } = require('./lib.js'); const MIC = process.env.MIC || 'meet_mic.wav', TAG = MIC.replace(/\W|wav/g, '');
const truth = JSON.parse(fs.readFileSync(AUDIO + 'meeting.json', 'utf8')), T = AUDIO;
(async () => {
  const a = await open({ wav: T + MIC + '%noloop', mock: 'mock_sr_net', cfg: { engine: 'offline', updates: false } }); const { page, K } = a;
  await page.waitForFunction(() => window.__KL.SYSTEM_OK && window.__KL.OFFLINE_OK, null, { timeout: 30000 });
  await page.click('#wMeet'); await page.waitForFunction(() => window.__KL.SYSSRC.on && window.__KL.LAPSRC.on, null, { timeout: 15000 }); check(true, 'the first-screen link turns on the computer sound and the microphone');
  await sleep(2600); await a.shot('m1-choice-' + TAG); const w = await page.$$eval('#meetBox .ph-meter i', (x) => x.map((e) => e.style.width)); console.log('  meters', w.join(' ')); check(w.length === 2, 'two meters');
  await page.click('.modal-foot .primary'); await sleep(400); check(await K(() => !window.__KL.SYSSRC.on && !window.__KL.LAPSRC.on), 'nothing listens before the recording starts'); check((await page.textContent('#btnPhone')).trim() === 'অনলাইন মিটিং', 'the button says what will be recorded');
  await page.fill('#title', 'অনলাইন সমন্বয় সভা'); if (process.env.PLAY) require('child_process').spawn('paplay', ['--device=' + process.env.PLAY, T + 'meet_sys.wav'], { stdio: 'ignore' });   // the Windows program under Wine: really played, really captured
  await page.click('#btnMain'); await page.waitForFunction(() => window.__KL.REC.state === 'recording', null, { timeout: 15000 }); const t0 = Date.now(), end = truth[truth.length - 1].e + 5; let gates = [], src = new Set();
  while ((Date.now() - t0) / 1000 < end) { await sleep(500); const s = await K(() => ({ e: window.__KL.MIX.echo, src: document.querySelector('#btnPhone').dataset.src })); gates.push(Math.round(s.e)); src.add(s.src); if (Math.abs((Date.now() - t0) / 1000 - 60) < 0.4) await a.shot('m2-recording-' + TAG); }
  console.log('  learned echo level (dB):', gates.filter((_, i) => i % 40 === 0).join(' '), '| label values:', [...src].join(', '));
  await page.click('#btnStop'); await a.idle(); await sleep(1500); check(await K(() => !window.__KL.SYSSRC.on && !window.__KL.LAPSRC.on), 'both are released afterwards'); await a.shot('m3-done-' + TAG);
  const S = await a.S(), words = (t) => t.normalize('NFC').replace(/[।,?!.]/g, '').split(/\s+/).filter(Boolean);
  const ed = (a, c) => { const d = Array.from({ length: a.length + 1 }, (_, i) => [i]); for (let j = 0; j <= c.length; j++) d[0][j] = j; for (let i = 1; i <= a.length; i++) for (let j = 1; j <= c.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === c[j - 1] ? 0 : 1)); return d[a.length][c.length]; };
  const all = words(S.segs.map((g) => g.text).join(' ')), ref = words(truth.map((x) => x.text).join(' ')), wer = ed(ref, all) / ref.length * 100; const off = S.segs[0].t - truth[0].s; const pair = {}; let hit = 0;
  for (const g of S.segs) { let best = null, bo = 0; for (const x of truth) { const o = Math.min(g.te - off, x.e) - Math.max(g.t - off, x.s); if (o > bo) { bo = o; best = x; } } if (best) { hit++; const k = g.spk + '|' + best.spk; pair[k] = (pair[k] || 0) + 1; } }
  const map = {}; for (const [k] of Object.entries(pair).sort((a, c) => c[1] - a[1])) { const [p, q] = k.split('|'); if (!(p in map) && !Object.values(map).includes(q)) map[p] = q; } let right = 0; for (const [k, n] of Object.entries(pair)) { const [p, q] = k.split('|'); if (map[p] === q) right += n; }
  console.log(`  ${S.segs.length} lines for ${truth.length} sentences, ${S.speakers.length} speakers (6 real), speaker right on ${right}/${hit}, word error ${wer.toFixed(1)} %, dur ${S.dur.toFixed(1)}`);
  for (const g of S.segs.slice(0, 5)) console.log('  ', g.t, g.te, g.spk, g.text);
  check(Math.abs(S.segs.length - truth.length) <= 4 && wer < 38, 'both sides of the meeting are written down'); check(right / hit > 0.8, 'the voices are told apart'); await done(a);
})().catch((e) => { console.log('TEST ERROR', e); process.exit(1); });
