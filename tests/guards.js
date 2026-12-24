// SPDX-FileCopyrightText: 2026 Md Ismay Azam Badhon
// SPDX-License-Identifier: GPL-3.0-or-later
// Things that must not go wrong quietly: a headset pulled out during a meeting, changing the microphone while recording,
// something still listening after the meeting, text sent to Google although "offline" was chosen.
const { sleep, check, open, done, fs, AUDIO } = require('./lib.js');
(async () => {
  const a = await open({ wav: AUDIO + 'meet_mic.wav', mock: 'mock_sr_net', cfg: { engine: 'offline', updates: false } }), { page, K } = a, out = [];
  page.on('request', (r) => { if (/translate|google/.test(r.url())) out.push(r.url()); });
  const on = () => K(() => ({ sys: window.__KL.SYSSRC.on, mic: window.__KL.LAPSRC.on, input: window.__KL.CFG.input, st: window.__KL.LAPSRC.st }));
  await page.waitForFunction(() => window.__KL.SYSTEM_OK && window.__KL.OFFLINE_OK, null, { timeout: 30000 });

  // from the meeting to the phones and out again, before any recording
  await page.click('#wMeet'); await page.waitForFunction(() => window.__KL.SYSSRC.on && window.__KL.LAPSRC.on, null, { timeout: 15000 });
  await page.click('.modal .opt >> nth=2'); await sleep(700); let s = await on(); check(!s.sys && !s.mic, 'choosing the phones lets go of the microphone and the computer sound');
  await page.click('.modal .opt >> nth=1'); await page.waitForFunction(() => window.__KL.SYSSRC.on && window.__KL.LAPSRC.on, null, { timeout: 15000 }); await page.click('.modal-foot .primary'); await sleep(400); s = await on(); check(!s.sys && !s.mic && s.input === 'meeting', 'back to the meeting; nothing listens until the recording starts');

  // while recording
  await page.click('#btnMain'); await page.waitForFunction(() => window.__KL.REC.state === 'recording', null, { timeout: 15000 }); await sleep(1500);
  await page.click('#btnPhone'); await page.click('.modal .opt >> nth=2'); await sleep(500); s = await on(); check(s.sys && s.mic && s.input === 'meeting' && (await page.textContent('#toasts')).includes('আগে শেষ করুন'), 'the microphone cannot be changed while recording'); check(await K(() => document.querySelectorAll('.modal .opt input')[1].checked), 'and the dialog still shows the meeting');
  await page.click('.modal-foot .primary'); await sleep(300);
  await K(() => { const t = window.__KL.LAPSRC.stream.getAudioTracks()[0]; t.stop(); t.dispatchEvent(new Event('ended')); }); await sleep(150); check((await on()).st === 'lost' && (await page.textContent('#banners')).includes('আপনার মাইক আর পাওয়া যাচ্ছে না'), 'headset pulled out: it says so');
  await page.waitForFunction(() => window.__KL.LAPSRC.on, null, { timeout: 6000 }); await sleep(200); check(!(await page.textContent('#banners')).includes('আপনার মাইক আর') && (await page.textContent('#toasts')).includes('মাইক বদলেছে'), 'and goes on with another microphone');
  const n0 = await K(() => window.__KL.LAPSRC.received || window.__KL.MIX.stats.get('laptop').avail); await sleep(1200); check(await K(() => window.__KL.MIX.stats.get('laptop') !== undefined && window.__KL.LAPSRC.noise > -100), 'its sound arrives (' + n0 + ')');
  // no microphone left at all, later one is plugged in
  await K(() => { window.__gum = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices); navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('none', 'NotFoundError')); const t = window.__KL.LAPSRC.stream.getAudioTracks()[0]; t.stop(); t.dispatchEvent(new Event('ended')); });
  await sleep(1500); s = await on(); check(!s.mic && s.sys && await K(() => window.__KL.REC.state === 'recording') && (await page.textContent('#banners')).includes('আপনার মাইক আর'), 'no microphone left: the meeting is still recorded, the notice stays');
  await K(() => { navigator.mediaDevices.getUserMedia = window.__gum; navigator.mediaDevices.dispatchEvent(new Event('devicechange')); }); await page.waitForFunction(() => window.__KL.LAPSRC.on, null, { timeout: 6000 }); check(true, 'plugged in again: it listens by itself');

  // offline and translation
  const lines = () => K(() => window.__KL.S.segs.filter((g) => g.src !== 'mark').length); for (let i = 0; i < 60 && await lines() < 2; i++) await sleep(500);
  await page.click('#btnMore'); await page.click('#btnTr'); await sleep(400); check((await page.textContent('.modal')).includes('কম্পিউটারের বাইরে যাবে'), 'offline: translation asks first'); await page.keyboard.press('Escape'); await sleep(400); check(await K(() => !window.__KL.CFG.translate) && !out.length, 'no: nothing is sent');
  await page.click('#btnMore'); await page.click('#btnTr'); await sleep(300); await page.click('.modal-foot .primary'); await sleep(1800); check(await K(() => window.__KL.CFG.translate && window.__KL.S.segs.some((g) => g.tr)) && out.length > 0, 'yes: it translates');
  await K(() => window.__KL.setEngine('chrome')); await sleep(500); await K(() => window.__KL.setEngine('offline')); await sleep(500); check(await K(() => !window.__KL.CFG.translate), 'choosing offline again switches translation off'); const k = out.length; const n = await lines(); for (let i = 0; i < 60 && await lines() < n + 1; i++) await sleep(500); check(out.length === k, 'and new lines stay here');

  const t0 = Date.now(); await page.click('#btnStop'); await page.waitForFunction(() => window.__KL.REC.state !== 'recording', null, { timeout: 8000 }); check(Date.now() - t0 < 1600, `stop takes ${Date.now() - t0} ms`); await a.idle(); s = await on(); check(!s.sys && !s.mic, 'nothing listens afterwards');
  await K(() => { window.__KL.CFG.translate = true; localStorage.setItem('kothalipi.settings.v1', JSON.stringify(window.__KL.CFG)); }); await page.reload(); await page.waitForFunction(() => window.__KL && window.__KL.SPK_READY); await sleep(800); check(await K(() => !window.__KL.CFG.translate), 'an old setting “translate” does not survive with offline');
  const h = await (await fetch(page.url())).headers; check(h.get('x-frame-options') === 'DENY', 'other sites cannot frame the page');
  await done(a);
})().catch((e) => { console.log('FAIL', e.message); process.exit(1); });
