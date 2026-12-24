// SPDX-FileCopyrightText: 2026 Md Ismay Azam Badhon
// SPDX-License-Identifier: GPL-3.0-or-later
// Every way of getting text: Gemini (stand-in), bad key, internet lost and back, offline, Edge, Claude Quick write, audio only → text, files
const { sleep, check, open, done, fs, HERE, AUDIO } = require('./lib.js'); const cp = require('child_process');
const BN1 = (t) => t.normalize('NFC').replace(/\u09AF\u09BC/g, '\u09DF').replace(/\u09A1\u09BC/g, '\u09DC');   // the letter form that the app keeps
const BN = AUDIO + 'bnconv.wav%noloop', which = (process.env.ONLY || 'gemini,net,edge,claude,later,words,file,play,fix').split(',');
const T = JSON.parse(fs.readFileSync(AUDIO + 'bnconv.json', 'utf8'));
(async () => {
  let a;
  if (which.includes('gemini')) {
    const gm = cp.spawn('node', [HERE + 'gemini_mock.js'], { env: { ...process.env }, stdio: 'ignore' }); await sleep(700);
    a = await open({ mock: 'mock_sr', cfg: { engine: 'gemini', geminiKey: 'TESTKEY', geminiURL: 'ws://127.0.0.1:9799/ws', geminiRotateMs: 4000 } });
    check((await a.page.textContent('#engTag')) === 'Gemini', 'engine: Gemini'); await a.page.click('#btnMain'); await sleep(9000); await a.page.click('#btnStop'); await a.idle(); await sleep(2500);
    let s = await a.S(); check(s.segs.length >= 3 && s.segs.every((g) => /।$/.test(g.text)), `Gemini wrote ${s.segs.length} lines`);
    await a.K(() => { window.__KL.CFG.geminiKey = 'BADKEY'; }); await a.page.click('#btnMain'); await sleep(4500); check(/Gemini চালু হলো না/.test(await a.toast()) && (await a.page.textContent('#engTag')) === 'Chrome', 'bad key: says so and goes on with Chrome');
    await a.page.click('#btnStop'); await a.idle(); check(a.errors.length === 0, 'no page errors'); await a.browser.close(); gm.kill();
  }
  if (which.includes('net')) {
    a = await open({ wav: BN, mock: 'mock_sr_net' }); const { page, K } = a; let netok = false;
    await page.route('**/api/net', (r) => r.fulfill({ json: { ok: netok } }));
    await K(() => { window.__KL.NETSW.wait = 1500; }); await page.click('#btnMain'); await page.waitForFunction(() => document.querySelector('#engTag').textContent === 'অফলাইন', null, { timeout: 8000 });
    check(/ইন্টারনেট নেই/.test(await page.textContent('#stext')), 'no internet: goes on offline and says so'); await page.waitForFunction(() => window.__KL.S.segs.length >= 3, null, { timeout: 40000 });
    netok = true; await K(() => { window.__netok = true; window.__srFail = 500; }); await page.waitForFunction(() => document.querySelector('#engTag').textContent === 'Chrome', null, { timeout: 25000 }); check(!/ইন্টারনেট নেই/.test(await page.textContent('#stext')), 'internet back: Chrome again, notice gone');
    await K(() => { window.__say = 'এটি আবার অনলাইনে লেখা'; window.__KL.ENG.chrome.restart(); }); await sleep(2500); let s = await a.S(); check(s.segs.some((g) => g.text.startsWith('এটি আবার অনলাইনে')), 'Chrome writes again');
    const t = s.segs.map((g) => g.t); check(t.every((x, i) => !i || x >= t[i - 1] - 0.31), 'lines stay in order of time'); const first = s.segs[0]; check(Math.abs(first.t - T[0].s) < 1.5, `the first words, spoken before the switch, are not lost (${first.t}s: ${first.text})`);
    await page.click('#btnStop'); await a.idle(); check(a.errors.length === 0, 'no page errors'); await a.browser.close();
  }
  if (which.includes('edge')) {
    a = await open({ wav: BN, mock: 'mock_sr', ua: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0' });
    await sleep(300); check((await a.page.textContent('#banners')).includes('অফলাইন ইঞ্জিনে') && (await a.page.textContent('#engTag')) === 'অফলাইন', 'Edge: offline engine, with an explanation'); await a.shot('e1-edge');
    await a.page.click('#btnMain'); await a.page.waitForFunction(() => window.__KL.S.segs.length >= 2, null, { timeout: 30000 }); check(await a.K(() => window.__mockLog.length === 0), 'Edge: Chrome speech is never called');
    await a.page.click('#langSeg [data-lang=en]'); await sleep(900); await a.page.click('#btnStop'); await a.idle(); check(a.errors.length === 0, 'no page errors'); await a.browser.close();
  }
  if (which.includes('claude')) {
    a = await open({ wav: BN, mock: 'mock_sr' }); const { page, K } = a;
    await page.click('#btnEngine'); await page.click('.pop [data-eng=claude]'); await sleep(300); check(await page.isVisible('.modal:has-text("Quick write")'), 'choosing Claude shows how to turn on Quick write'); await a.shot('e2-claude-setup'); await page.click('.modal-foot .primary');
    await page.click('#btnMain'); await page.waitForFunction(() => window.__KL.REC.state === 'recording'); await sleep(300);
    check(await K(() => document.activeElement && document.activeElement.id === 'claudeBox') && /Right Ctrl/.test(await page.textContent('#stext')), 'the box waits with the cursor in it');
    await sleep(1300); await page.keyboard.down('ControlRight'); await sleep(200); check(/ছেড়ে দিন/.test(await page.textContent('#stext')), 'the held key is noticed'); await a.shot('e3-claude-live'); await sleep(5200); await page.keyboard.up('ControlRight'); await sleep(700);
    await page.keyboard.insertText('হাটে এখন মেয়েরাও দোকান দিচ্ছে, আগে এটা ভাবাই যেত না।'); await sleep(1600);
    let s = await a.S(); check(s.segs.length === 1 && s.segs[0].text === BN1('হাটে এখন মেয়েরাও দোকান দিচ্ছে, আগে এটা ভাবাই যেত না।'), 'dictated words became a line, unchanged'); check(Math.abs(s.segs[0].te - s.segs[0].t - 5.4) < 0.7, `its time is the time the key was held (${s.segs[0].t}–${s.segs[0].te})`);
    // the key cannot be seen (another program may swallow it): fall back to where the voice was; typed letter by letter, very fast
    await sleep(3000); for (const c of 'সমিতিতে আমরা জমাই') await page.keyboard.insertText(c); await sleep(1700); s = await a.S(); check(s.segs.length === 2 && s.segs[1].text.startsWith('সমিতিতে আমরা জমাই'), 'also without seeing the key: ' + (s.segs[1] || {}).text);
    await page.keyboard.type('hi', { delay: 260 }); await sleep(1500); check((await a.S()).segs.length === 2, 'slow typing by hand is not cut off'); await page.keyboard.press('Enter'); await sleep(300); check((await a.S()).segs.length === 3, 'Enter finishes a typed line');
    await sleep(1500); s = await a.S(); check(s.segs[0].spk && s.segs[0].emb, 'the voice of the dictated line is matched too'); await page.click('#btnStop'); await a.idle(); check(!(await page.isVisible('#claudeBox')), 'box gone after stop'); check(a.errors.length === 0, 'no page errors'); await a.browser.close();
  }
  if (which.includes('later')) {
    a = await open({ wav: BN, mock: 'mock_sr' }); const { page } = a;
    await page.click('#btnEngine'); await page.click('.pop [data-eng=none]'); await page.click('#btnMain'); await sleep(600); check((await page.textContent('#stext')).includes('শুধু অডিও'), 'audio only: says so'); await sleep(33000); await page.click('#btnStop'); await a.idle(); await sleep(900);
    check((await a.S()).segs.length === 0 && await page.isVisible('#btnTextNow'), 'no text, and an offer to write it'); await a.shot('e4-audio-only'); await page.click('#btnTextNow'); await page.waitForSelector('.modal .opt'); check(await page.isChecked('.modal input[value=fast]') && !(await page.isVisible('#fLang')), 'nothing is sent online without asking'); await page.click('.modal-foot .primary'); await sleep(700); await a.shot('e5-fast'); await a.idle(); await sleep(1500);
    let s = await a.S(); const want = T.filter((x) => x.e < 33).length; check(Math.abs(s.segs.length - want) <= 1 && s.speakers.length >= 3, `the recording was written down afterwards: ${s.segs.length} lines (${want} sentences), ${s.speakers.length} speakers`); await a.shot('e6-after');
    await page.click('#btnMore'); await page.click('#btnRetext'); await page.click('.modal-foot .primary'); await sleep(600); await a.idle(); await sleep(1200); check(/নতুন লেখা তৈরি/.test(await a.toast()), 'writing it again offers the old text back'); await page.click('#toasts button:has-text("আগের লেখা")'); await sleep(300); const s2 = await a.S(); check(JSON.stringify(s2.segs.map((g) => g.text)) === JSON.stringify(s.segs.map((g) => g.text)), 'old text restored');
    check(a.errors.length === 0, 'no page errors'); await a.browser.close();
  }
  if (which.includes('words')) {
    a = await open({ wav: BN, mock: 'mock_sr' }); const { page, K } = a, sent = [];
    page.on('request', (r) => { if (/\/api\/asr\/(start|words)/.test(r.url())) sent.push([r.url().includes('/start') ? 'start' : 'words', r.postDataJSON().words]); });
    await page.click('#btnMore'); await page.click('#btnSettings'); check(await page.isVisible('#setWords'), 'the word list is in the settings'); await page.click('.modal input[value=none]'); check(!(await page.isVisible('#setWords')), 'but not when only audio is recorded'); await page.click('.modal input[value=offline]');
    await page.fill('#setWords textarea', 'ইউনিয়ন পরিষদ\nওয়ার্ড সভা\nNGO\nসমিতি = Samiti'); await a.shot('e12-words'); await page.click('.modal-foot .primary');
    await page.click('#btnMain'); await page.waitForFunction(() => window.__KL.S.segs.length >= 3 && window.__KL.S.speakers.length >= 1, null, { timeout: 40000 });
    check(sent.length && sent[0][0] === 'start' && sent[0][1].includes(BN1('ইউনিয়ন পরিষদ')) && sent[0][1].includes('সমিতি') && sent[0][1].length === 5, 'the words go to the engine, in the letter form it writes'); check((await a.S()).segs.some((g) => g.text.includes('Samiti-তে')), 'and “সমিতি = Samiti” is obeyed, with the ending: ' + (await a.S()).segs[1].text);
    await page.click('#chips .chip >> nth=0'); await page.keyboard.type('রহিমা আপা'); await page.keyboard.press('Enter'); await sleep(600); const l = sent[sent.length - 1]; check(l[0] === 'words' && l[1].includes('রহিমা আপা') && l[1].includes('রহিমা') && !l[1].includes('আপা'), "a speaker's name is added while recording: " + l[1].slice(5).join(', '));
    await page.waitForFunction(() => window.__KL.S.segs.some((g) => g.text.includes('\u0987\u0989\u09a8\u09bf\u09df\u09a8 \u09aa\u09b0\u09bf\u09b7\u09a6')), null, { timeout: 90000 }).catch(() => 0); const s = await a.S(); check(s.segs.some((g) => g.text.includes(BN1('ইউনিয়ন পরিষদ'))), 'and is written: ' + (s.segs.find((g) => g.text.includes(BN1('ইউনিয়ন পরিষদ'))) || {}).text);
    await page.click('#btnStop'); await a.idle(); await sleep(900); await page.click('#btnMore'); await page.click('#btnFind'); await page.fill('.modal input >> nth=0', 'ইউনিয়ন'); await sleep(200); check(/জায়গায় আছে/.test((await page.textContent('.modal .hint')).normalize('NFC')) || /আছে/.test(await page.textContent('.modal .hint')), 'searching finds the word in either letter form'); await page.keyboard.press('Escape');
    check(a.errors.length === 0, 'no page errors'); await a.browser.close();
  }
  if (which.includes('file')) {
    cp.execSync('ffmpeg -v error -y -i ' + AUDIO + 'bnconv16.wav -t 146 -ar 44100 -ac 2 -c:a aac -b:a 96k /tmp/meeting.m4a');
    a = await open({ mock: 'mock_sr' }); const { page } = a; const t0 = Date.now();
    await page.setInputFiles('#filePick', '/tmp/meeting.m4a'); await page.waitForSelector('.modal .opt'); await sleep(500); await a.shot('e7-file'); check(await page.isChecked('.modal input[value=fast]'), 'file: the offline way is preselected for Bangla'); await page.click('.modal .opt:has(input[value=chrome])'); check(await page.isVisible('#fLang') && !(await page.isVisible('.modal input[value=play]')), 'Chrome is offered too, with the language'); await page.click('.modal .opt:has(input[value=fast])'); check(!(await page.isVisible('#fLang')), 'offline there is no language to choose'); await page.click('.modal-foot .primary'); await sleep(5000); await a.shot('e8-file-run'); check(await page.isVisible('#filebar.fast') && /%/.test(await page.textContent('#fTime')), 'progress is shown: ' + (await page.textContent('#fTime')));
    await a.idle(); const took = (Date.now() - t0) / 1000; await sleep(2500); let s = await a.S(); check(Math.abs(s.segs.length - T.length) <= 2 && s.segs.every((g) => g.src === 'file'), `146 s file: ${s.segs.length} lines for ${T.length} sentences in ${took.toFixed(0)} s`); check(s.speakers.length >= 4, `${s.speakers.length} speakers in the file`);
    const dt = s.segs.map((g) => Math.min(...T.map((x) => Math.abs(x.s - g.t)))); check(dt.reduce((x, y) => x + y, 0) / dt.length < 0.5, `times fit the file (mean error ${(dt.reduce((x, y) => x + y, 0) / dt.length).toFixed(2)} s)`); check(s.audio.includes('source.m4a') && await page.isVisible('#player'), 'the file is kept and can be played'); check(await a.K(() => window.__KL.PEAKS.n) > 1400, 'waveform of the file'); await a.shot('e9-file-done');
    // stop in the middle
    await page.setInputFiles('#filePick', '/tmp/meeting.m4a'); await page.click('.modal .opt:has(input[value=fast])'); await page.click('.modal-foot .primary'); await page.waitForFunction(() => window.__KL.FAST.on && window.__KL.S.segs.length >= 3, null, { timeout: 60000 }); await page.click('#fClose'); await a.idle(); await sleep(500); s = await a.S(); check(s.segs.length >= 3 && s.segs.length < 25 && /থামানো হলো/.test(await a.toast()), `stopping keeps what is written (${s.segs.length} lines)`);
    fs.writeFileSync('/tmp/notaudio.mp3', 'this is not audio at all, really'); await page.setInputFiles('#filePick', '/tmp/notaudio.mp3'); await page.click('.modal .opt:has(input[value=fast])'); await page.click('.modal-foot .primary'); await sleep(1500); await a.idle(); check(/পড়া গেল না/.test(await a.toast()), 'a broken file gives a clear message'); check(a.errors.length === 0, 'no page errors'); await a.browser.close();
  }
  if (which.includes('play')) {
    a = await open({ mock: 'mock_sr', init: () => { delete window.MediaStreamTrackGenerator; } }); const { page } = a; cp.execSync('ffmpeg -v error -y -i ' + AUDIO + 'bnconv16.wav -t 14 -b:a 64k /tmp/short.mp3');
    await page.setInputFiles('#filePick', '/tmp/short.mp3'); await page.click('.modal .opt:has(input[value=play])'); check(!(await page.isVisible('.modal input[value=chrome]')), 'a Chrome that takes no sound from a page has to listen to it'); await page.click('.modal-foot .primary'); await sleep(4000); check(await a.K(() => window.__KL.FILE.playing && window.__mockLog.some((x) => x[0] === 'start' && x[2])), 'file played into Chrome speech'); await a.shot('f1-file-play'); await page.waitForFunction(() => !window.__KL.FILE.playing, null, { timeout: 30000 }); await sleep(800);
    check((await a.S()).segs.length >= 4, `${(await a.S()).segs.length} lines from the played file`); await page.click('#fClose'); await sleep(500); check(await page.isVisible('#player') && await page.isVisible('#btnMain'), 'closing the file brings the player and the record button back'); check(a.errors.length === 0, 'no page errors'); await a.browser.close();
  }
  if (which.includes('fix')) {
    a = await open({ wav: AUDIO + 'talk16_48k.wav', mock: 'mock_sr' }); const { page, K } = a; await a.ctx.route('https://claude.ai/**', (r) => r.fulfill({ body: '<p>claude</p>', contentType: 'text/html' }));
    await page.click('#btnMain'); await sleep(5500); await page.click('#btnStop'); await a.idle(); await sleep(1200); const before = await a.S();
    await page.click('#btnMore'); await page.click('#btnClaude'); const [pop] = await Promise.all([a.ctx.waitForEvent('page'), page.click('#clFix')]); check(pop.url().startsWith('https://claude.ai/new'), 'opens claude.ai'); await pop.close(); const clip = await K(() => navigator.clipboard.readText()); const ids = before.segs.filter((g) => g.src === 'mic').map((g) => g.id); check(ids.every((i) => clip.includes(`[${i}] `)) && clip.includes('বানান, যতিচিহ্ন'), 'numbered lines and instructions are on the clipboard');
    const bnD = (n) => String(n).replace(/\d/g, (d) => '০১২৩৪৫৬৭৮৯'[d]); const sp = (g) => (before.speakers.find((p) => p.id === g.spk) || {}).name; const g0 = before.segs[0], g1 = before.segs[1], g2 = before.segs[2];
    const reply = `এই নিন ঠিক করা লেখা:\n\n[${g0.id}] ${sp(g0)}: ${g0.text.replace('।', '')}, তাই না?\n**[${bnD(g1.id)}]** ${g1.text}\n[${g2.id}] ${'অনেক লম্বা বানানো কথা '.repeat(20)}\n[99999] নেই এমন লাইন`;
    await page.fill('.modal textarea', reply); await a.shot('f2-claude-paste'); await page.click('.modal .primary:has-text("লেখায় বসান")'); await sleep(400); let s = await a.S(); check(s.segs[0].text === g0.text.replace('।', '') + ', তাই না?' && s.segs[0].heard === g0.text, 'corrected line put back in its place, name stripped, original kept in the file'); check(s.segs[1].text === g1.text && s.segs[2].text === g2.text, 'unchanged and suspicious lines are left alone'); check(/১টি লাইন ঠিক হলো, ২টি/.test(await a.toast()), 'says how many: ' + (await a.toast()).slice(0, 60)); check(s.segs[0].spk === g0.spk && s.segs[0].t === g0.t, 'time and speaker unchanged');
    await page.click('#toasts button:has-text("আগের মতো করুন")'); await sleep(200); check((await a.S()).segs[0].text === g0.text, 'undone'); check(a.errors.length === 0, 'no page errors'); await a.browser.close();
  }
  await done();
})().catch((e) => { console.error(e); process.exit(2); });
