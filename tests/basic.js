// SPDX-FileCopyrightText: 2026 Md Ismay Azam Badhon
// SPDX-License-Identifier: GPL-3.0-or-later
// Recording with Chrome's speech (stand-in), names, marks, notes, manual mode, find, new, library, Word
const { sleep, check, open, done, fs, OUT, AUDIO } = require('./lib.js');
(async () => {
  const a = await open({ wav: AUDIO + 'talk16_48k.wav', mock: 'mock_sr' }), { page, K, S } = a;
  check(await page.isVisible('#hlText') && !(await page.isVisible('#people')) && !(await page.isVisible('#btnWord')), 'first screen: headline only, no speaker panel, no Word button');
  check((await page.textContent('.credit')).trim() === 'Made by Md Ismay Azam Badhon with Claude', 'credit on the first screen');
  check((await page.title()) === 'কলরব', 'window title is the one-word name');
  await page.fill('#title', 'পরীক্ষা এক');
  await page.keyboard.press('F2'); await page.waitForFunction(() => window.__KL.REC.state === 'recording'); await sleep(3500);
  check(await page.isVisible('#btnStop') && await page.isVisible('#btnMark') && (await page.textContent('#mainLbl')) === 'বিরতি', 'recording: pause, stop and mark are there');
  check(await page.isVisible('#live') && await page.isVisible('#people') && !(await page.isVisible('#hlText')), 'recording: live line and speaker panel');
  check((await page.textContent('#engTag')) === 'Chrome', 'engine: Chrome');
  const ink = await K(() => { const c = document.querySelector('#liveLine'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 60) n++; return n; }); check(ink > 200, `the voice line is drawn (${ink} px)`);
  await page.keyboard.press('m'); await sleep(300);
  await page.keyboard.press('F2'); await sleep(300); const n1 = (await S()).segs.length; check(await K(() => window.__KL.REC.state) === 'paused', 'F2 pauses'); await sleep(1500);
  check((await S()).segs.length - n1 <= 1, 'nothing is written during a pause');
  await page.keyboard.press('F2'); await sleep(2500);
  await page.click('#btnMore'); await page.click('#btnNote'); await page.keyboard.type('হাতে লেখা নোট'); await page.keyboard.press('Enter'); await sleep(1200);
  await page.click('#langSeg [data-lang=en]'); await sleep(2600); await page.click('#langSeg [data-lang=bn]'); await sleep(1500);
  await page.keyboard.press('F4'); await a.idle(); await sleep(1500);
  let s = await S(); const mic = s.segs.filter((g) => g.src === 'mic');
  check(mic.length >= 6, `${mic.length} lines written`);
  check(mic.filter((g) => g.lang.startsWith('bn')).every((g) => /।$/.test(g.text)) && mic.some((g) => g.lang.startsWith('en') && /\.$/.test(g.text)), 'full stops: । for Bangla, . for English');
  check(s.segs.some((g) => g.src === 'mark') && s.segs.some((g) => g.src === 'typed' && g.text === 'হাতে লেখা নোট'), 'bookmark and typed note kept');
  check(s.speakers.length >= 1 && mic.every((g) => g.spk), `voices matched (${s.speakers.length} speakers)`);
  check(await page.isVisible('#player') && s.audio.includes('audio.mp3'), 'player appears after recording');
  // rename where the name stands
  const first = s.speakers[0], used = s.segs.filter((g) => g.spk === first.id).length;
  await page.click('#chips .chip >> nth=0'); await page.keyboard.type('সালমা আপা'); await page.keyboard.press('Enter'); await sleep(300);
  check((await S()).speakers[0].name === 'সালমা আপা' && (await page.$$eval('#segs .seg-spk', (e) => e.filter((x) => x.textContent === 'সালমা আপা').length)) === used, `one rename changes all ${used} lines`);
  // manual correction of one line
  await page.hover('#segs .seg >> nth=0'); await page.click('#segs .seg:not(.cont):not(.mark) .seg-spk >> nth=0'); await page.click('.pop .pop-item:has-text("নতুন বক্তা")'); await sleep(200); await page.keyboard.type('করিম'); await page.keyboard.press('Enter'); await sleep(300);
  s = await S(); check(s.speakers.some((p) => p.name === 'করিম') && s.segs.some((g) => g.manual), 'one line given to a new speaker by hand');
  // edit text, find & replace
  await page.click('#segs .seg-text >> nth=0'); await page.keyboard.press('End'); await page.keyboard.type(' বাড়তি'); await page.keyboard.press('Enter'); await sleep(100); check((await S()).segs[0].text.endsWith(' বাড়তি'), 'text edited in place');
  await page.click('#btnMore'); await page.click('#btnFind'); await page.fill('.modal .minput >> nth=0', 'নারী'); await page.fill('.modal .minput >> nth=1', 'মহিলা'); await page.check('#findAlways'); await a.shot('t1-find'); await page.click('.modal-foot .primary'); await sleep(300); check((await K(() => window.__KL.CFG.geminiVocab)) === 'নারী = মহিলা' && (await K(() => window.__KL.polish('নারীদের সভা', 'bn-BD'))) === 'মহিলাদের সভা।', '“always write it this way” is remembered, also with endings');
  s = await S(); check(s.segs.some((g) => g.text.includes('মহিলা')) && !s.segs.some((g) => g.text.includes('নারী')), 'find and replace'); await page.click('#toasts button'); await sleep(200); check((await S()).segs.some((g) => g.text.includes('নারী')), 'find and replace undone'); check((await K(() => window.__KL.CFG.geminiVocab)) === '', 'and forgotten again');
  // Word
  await page.click('#btnWord'); await sleep(1200); const dir = await K(() => window.__KL.S.dir || ''); const docx = fs.readdirSync(process.env.DATA + '/' + s.id).filter((f) => f.endsWith('.docx')); check(docx.length === 1 && docx[0] === 'পরীক্ষা এক.docx', 'Word file in the recording folder: ' + docx);
  s = await S(); const plain = await K(() => window.__KL.plainText({})), said = s.speakers.filter((p) => s.segs.some((g) => g.spk === p.id)).map((p) => p.name);
  check(said.includes('করিম') && said.every((n) => plain.includes(n + ':')) && !/KothaLipi|কথালিপি/.test(plain), 'plain text has the names, no old app name');
  // new recording: nothing asked, names can be brought along
  await page.click('#btnNew'); await sleep(500); check(await page.isVisible('#hlText') && (await S()).segs.length === 0, 'New goes straight to a clean page');
  await page.click('#toasts button:has-text("আগের নামগুলো রাখুন")'); await sleep(200); check((await S()).speakers.map((p) => p.name).join() === 'সালমা আপা,করিম', 'names of the last meeting brought along: ' + (await S()).speakers.map((p) => p.name));
  // manual speaker mode with the keyboard
  await page.click('label.switch:has(#autoSpk)'); check(!(await K(() => window.__KL.CFG.spkMode === 'auto')), 'automatic voices off');
  await page.click('#btnMain'); await page.waitForFunction(() => window.__KL.REC.state === 'recording'); await page.keyboard.press('1'); await sleep(2300); await page.keyboard.press('2'); await sleep(2600); await page.click('#chips .chip >> nth=0'); await sleep(2200); await page.click('#btnStop'); await a.idle(); await sleep(600);
  s = await S(); const who = s.segs.map((g) => (s.speakers.find((p) => p.id === g.spk) || {}).name); check(new Set(who).size === 2 && who.every(Boolean), 'manual mode: keys and clicks choose the speaker: ' + who.join(', '));
  await K(() => { window.__KL.CFG.spkMode = 'auto'; });
  // library
  await page.click('#btnHistory'); await page.waitForSelector('.hitem'); let names = await page.$$eval('.hitem b', (e) => e.map((x) => x.textContent)); check(names.includes('পরীক্ষা এক') && names.includes('শিরোনাম নেই'), 'library: ' + names.join(' | '));
  const row = '.hitem:has(b:text-is("পরীক্ষা এক"))'; await page.hover(row); await page.click(row + ' [title="নাম বদলান"]'); await page.fill('.backdrop:last-child .minput', 'পরীক্ষা (নতুন)'); await page.click('.backdrop:last-child .primary'); await sleep(500);
  const row2 = '.hitem:has(b:text-is("পরীক্ষা (নতুন)"))'; check(await page.isVisible(row2), 'renamed in the library');
  await page.hover(row2); await page.click(row2 + ' [title="ট্র্যাশে সরান"]'); await page.click('.backdrop:last-child .danger'); await sleep(600); check(!(await page.isVisible(row2)), 'moved to trash');
  await page.click('.tabs button >> nth=1'); await page.waitForSelector(row2); await page.click(row2 + ' .mbtn.sm'); await sleep(500); await page.click('.tabs button >> nth=0'); await page.waitForSelector(row2); check(true, 'restored from trash');
  await page.click(row2); await sleep(1200); s = await S(); check(s.title === 'পরীক্ষা (নতুন)' && s.segs.length > 6 && s.speakers.some((p) => p.name === 'সালমা আপা'), 'opened from the library with names');
  check(await K(() => window.__KL.PEAKS.n) > 50, 'waveform loaded');
  await page.click('#segs .seg-time >> nth=2'); await sleep(900); check(await K(() => !window.__KL.PLAYER.a.paused && window.__KL.PLAYER.a.currentTime > 0.5), 'clicking a time plays from there'); await page.click('.transcript', { position: { x: 5, y: 5 } }); await page.keyboard.press('Space'); await sleep(200); check(await K(() => window.__KL.PLAYER.a.paused), 'Space pauses');
  // deleting the open recording works (Windows keeps files in use locked, so the player lets go first)
  await page.click('#btnHistory'); await page.waitForSelector(row2); await page.hover(row2); await page.click(row2 + ' [title="ট্র্যাশে সরান"]'); await page.click('.backdrop:last-child .danger'); await sleep(900); check((await S()).segs.length === 0 && !(await page.isVisible(row2)), 'the open recording can be moved to trash');
  await done(a);
})().catch((e) => { console.error(e); process.exit(2); });
