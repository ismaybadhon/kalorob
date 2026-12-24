// SPDX-FileCopyrightText: 2026 Md Ismay Azam Badhon
// SPDX-License-Identifier: GPL-3.0-or-later
// Pictures for the README and the website (docs/img), with an invented meeting and invented names.
// Usage: node pictures.js   (program started as for the tests, with KL_FAKE_SYSTEM and three FakePhones, see run.sh "pictures")
const { sleep, check, open, done, AUDIO, HERE } = require('./lib.js'); const cp = require('child_process'), DIR = HERE + '../docs/img/';
const N = ['সঞ্চালক', 'রহিমা বেগম', 'সালমা আক্তার', 'মরিয়ম খাতুন', 'করিম মিয়া'], C = ['#0b7a62', '#b4531b', '#6a3fc0', '#0a6fae', '#b02a6b'];
const L = [[0, 'আজ আমরা কথা বলব সমিতির সভায় সবার অংশগ্রহণ নিয়ে। যার যা মনে হয় বলবেন।'], [1, 'আগে আমরা সভায় যেতাম না, এখন প্রতি মাসে যাই।'], [2, 'প্রশিক্ষণের পর থেকে আমি নিজের কথা গুছিয়ে বলতে পারি।'], [1, 'গত সভায় আমি পানির কল নিয়ে প্রস্তাব দিয়েছিলাম, সেটা পাস হয়েছে।'], [0, 'সভায় কথা বলতে গিয়ে কোনো বাধা পেয়েছেন কি?'], [3, 'প্রথম প্রথম বাড়ির লোকে রাজি ছিলেন না। এখন তাঁরাই বলেন, সভায় যাও।']];
const shot = async (what, name, width) => { await what.screenshot({ path: `/tmp/${name}.png` }); cp.execSync(`ffmpeg -v error -y -i /tmp/${name}.png -vf scale=${width}:-2:flags=lanczos -c:v libwebp -quality 88 ${DIR}${name}.webp`); };
(async () => {
  const a = await open({ wav: AUDIO + 'talk16_48k.wav', mock: 'mock_sr_net', cfg: { updates: false }, scale: 2 }), { page, K } = a; await K(() => { window.__netok = true; });
  await page.fill('#title', 'সমিতির মাসিক সভা'); await K(() => { window.__KL.CFG.spkMode = 'manual'; }); await page.click('#btnMain'); await page.waitForFunction(() => window.__KL.REC.state === 'recording');
  await K(([N, C]) => { const S = window.__KL.S; S.speakers = N.map((name, i) => ({ id: 'p' + (i + 1), name, color: C[i], auto: false })); S.spkSeq = 9; window.__KL.renderSpeakers(); }, [N, C]);
  for (const [k, t] of L) { await K(([k, t]) => { const h = window.__KL.ENG.chrome.h; window.__KL.S.cur = 'p' + (k + 1); h.onInterim(t.slice(0, 20)); }, [k, t]); await sleep(Math.max(1500, t.length * 66)); await K((t) => window.__KL.ENG.chrome.h.onFinal(t), t); await sleep(250); }
  await K(() => { window.__KL.CFG.spkMode = 'auto'; window.__KL.S.cur = 'p5'; window.__KL.renderSpeakers(); }); await sleep(500);
  await K(() => window.__KL.ENG.chrome.h.onInterim('আমার কথা হলো, সভার খবরটা আগের দিন')); await sleep(1100); await shot(page, 'recording', 1920); cp.execSync(`ffmpeg -v error -y -i /tmp/recording.png -vf scale=1440:-2:flags=lanczos ${DIR}recording.png`);
  await K(() => { window.__KL.CFG.spkMode = 'manual'; }); await page.click('#btnStop'); await a.idle(); await sleep(800); await K(() => { document.querySelector('#toasts').textContent = ''; });
  await page.click('#btnPhone'); await page.click('.modal .opt >> nth=1'); await page.waitForFunction(() => window.__KL.SYSSRC.on && window.__KL.LAPSRC.on, null, { timeout: 15000 }); await sleep(3000); await shot(page.locator('.modal'), 'meeting', 1240);
  await page.click('.modal .opt >> nth=2'); await page.waitForSelector('.ph-item >> nth=2', { timeout: 20000 });
  for (const code of ['1111', '2222', '3333']) { await page.click('.ph-item .mbtn.primary >> nth=0'); await page.waitForSelector('.backdrop:last-child .minput'); const who = await page.textContent('.backdrop:last-child'); await page.fill('.backdrop:last-child .minput', who.includes('বাঁ') ? '1111' : who.includes('মাঝ') ? '2222' : '3333'); await page.click('.backdrop:last-child .modal-foot .primary'); await sleep(2600); }
  await K(() => { document.querySelector('#toasts').textContent = ''; for (const d of document.querySelectorAll('.modal details')) d.open = false; for (const l of window.__KL.PHONES.links.values()) fetch(`http://127.0.0.1:${l.dev.port}/test/start`, { mode: 'no-cors' }); }); await sleep(5200); await shot(page.locator('.modal'), 'phones', 1240); check((await K(() => window.__KL.PHONES.liveCount())) === 3, 'three phones in the picture');
  await done(a);
})().catch((e) => { console.error(e); process.exit(2); });
