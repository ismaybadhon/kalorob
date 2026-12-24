// SPDX-FileCopyrightText: 2026 Md Ismay Azam Badhon
// SPDX-License-Identifier: GPL-3.0-or-later
// Kalorob-Browser.html: the page alone, opened from the disk without the program. It records, writes with Chrome's speech
// (stand-in) and reads audio files. A page from the disk may load less than one from a server.
const { chromium } = require('playwright-core'), cp = require('child_process'), path = require('path'); const { sleep, check, done, fs, HERE, ROOT, AUDIO, CHROME } = require('./lib.js');
(async () => {
  const dir = fs.mkdtempSync('/tmp/kalorob-page-'), file = path.join(dir, 'Kalorob-Browser.html'); fs.writeFileSync(file, fs.readFileSync(ROOT + 'desktop/web/index.html', 'utf8').replace('__KL_TOKEN__', '').replace('__KL_SERVER__', '0'));
  cp.execSync(`ffmpeg -v error -y -i ${AUDIO}bnconv16.wav -t 14 -b:a 64k ${dir}/short.mp3`);
  const browser = await chromium.launch({ executablePath: CHROME, args: ['--no-sandbox', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--use-file-for-fake-audio-capture=' + AUDIO + 'bnconv.wav%noloop'] });
  const ctx = await browser.newContext(); await ctx.grantPermissions(['microphone']); await ctx.addInitScript({ path: HERE + 'mock_sr.js' }); const page = await ctx.newPage(), errors = [], told = []; page.on('pageerror', (e) => errors.push(e.message)); page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) told.push(m.text()); });
  await page.goto('file://' + file); await page.waitForFunction(() => window.__KL); await sleep(800); check(/Kalorob\.exe/.test(await page.textContent('#banners')), 'it says what is missing without the program');
  await page.click('#btnMain'); await page.waitForFunction(() => window.__KL.REC.state === 'recording'); await sleep(9000); const live = await page.evaluate(() => ({ fmt: window.__KL.REC.mic.fmt, ring: window.__KL.RING.pos, eng: 'drained' in window.__KL.ENG.chrome })); await page.click('#btnStop'); await page.waitForFunction(() => window.__KL.REC.state === 'idle'); await sleep(500);
  check(live.fmt === 'mp3' && live.ring > 16000 * 8 && live.eng, 'the sound is recorded as MP3 and handed to the speech service'); let n = await page.evaluate(() => window.__KL.S.segs.length); check(n >= 4, `${n} lines from 9 s of talk`); check(await page.isVisible('#toasts button:has-text("অডিও ডাউনলোড")'), 'the recording can be downloaded');
  await page.setInputFiles('#filePick', dir + '/short.mp3'); await page.waitForSelector('.modal .opt'); check((await page.$$('.modal input[type=radio]')).length === 1 && await page.isVisible('#fLang'), 'a file: Chrome only, with the language'); await page.click('.modal-foot .primary'); await page.waitForFunction(() => window.__KL.FAST.on); await page.waitForFunction(() => !window.__KL.FAST.on, null, { timeout: 60000 }); n = await page.evaluate(() => window.__KL.S.segs.length); check(n >= 3, `${n} lines from the file`);
  check(told.length === 0, 'no warnings' + (told.length ? ': ' + told[0].slice(0, 150) : '')); fs.rmSync(dir, { recursive: true }); await done({ errors, browser });
})().catch((e) => { console.error(e); process.exit(2); });
