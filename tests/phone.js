// SPDX-FileCopyrightText: 2026 Md Ismay Azam Badhon
// SPDX-License-Identifier: GPL-3.0-or-later
// End-to-end: the laptop app records a 16-voice meeting through the "phone" (a desktop stand-in that
// runs the same network code as the Android app). Covers: finding the phone, wrong code, Bangla-digit
// code, live audio, a Wi-Fi drop in the middle (nothing lost), speaker recognition, MP3, phone missing.
const { HERE, AUDIO, OUT, ROOT, CHROME } = require('./lib.js');
const { chromium } = require('playwright-core');
const fs = require('fs');
const { execSync } = require('child_process');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const conv = JSON.parse(fs.readFileSync(AUDIO + 'talk16.json', 'utf8'));
const SHOTS = AUDIO + 'shots3';
const PH = 'http://127.0.0.1:47150';
let fails = 0;
const check = (ok, msg) => { console.log((ok ? 'PASS ' : 'FAIL ') + msg); if (!ok) fails++; };
const phoneState = async () => (await fetch(PH + '/test/state')).json();
function hungarianAccuracy(got, truth) { // greedy one-to-one mapping
  const pairs = new Map();
  got.forEach((g, i) => { const k = g + '|' + truth[i]; pairs.set(k, (pairs.get(k) || 0) + 1); });
  const sorted = [...pairs].sort((a, b) => b[1] - a[1]);
  const ug = new Set(), ut = new Set(); let ok = 0;
  for (const [k, n] of sorted) { const [g, t] = k.split('|'); if (ug.has(g) || ut.has(t)) continue; ug.add(g); ut.add(t); ok += n; }
  return ok / got.length;
}

(async () => {
  const browser = await chromium.launch({ executablePath: CHROME, headless: true, args: ['--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required'] });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 820 } });
  await ctx.addInitScript({ content: `window.__SCRIPT__ = ${JSON.stringify(conv.lines)}; window.__ON_TALK__ = () => fetch('${PH}/test/start', { mode: 'no-cors' });` });
  await ctx.addInitScript({ path: HERE + 'mock_sr_script.js' });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR/.test(m.text())) errors.push('console: ' + m.text()); });
  await page.goto('http://127.0.0.1:47123/');
  await page.waitForFunction(() => window.__KL && window.__KL.SPK_READY, null, { timeout: 30000 });
  await page.fill('#title', 'ফোন মাইক পরীক্ষা — ১৬ জন');

  // 1) find the phone
  await page.click('#btnPhone'); await page.click('.modal .opt >> nth=2');
  await page.waitForSelector('.ph-item:has-text("Galaxy A15 (test)")', { timeout: 15000 });
  await page.screenshot({ path: `${SHOTS}/phone-modal-found.png` });
  check(true, 'phone found on the network');
  // 2) wrong code, then the right one typed in Bangla digits
  await page.click('.ph-item:has-text("Galaxy A15 (test)") .mbtn.primary');
  await page.waitForSelector('.backdrop:last-child .minput');
  await page.fill('.backdrop:last-child .minput', '1111');
  await page.click('.backdrop:last-child .modal-foot .primary');
  await page.waitForSelector('.backdrop:last-child p:has-text("কোড মেলেনি")', { timeout: 15000 });
  check(true, 'wrong code is refused and asked again');
  await page.fill('.backdrop:last-child .minput', '৪৮২১');
  await page.click('.backdrop:last-child .modal-foot .primary');
  await page.waitForFunction(() => [...window.__KL.PHONES.links.values()].some((l) => l.st === 'live'), null, { timeout: 15000 });
  await sleep(1200);
  check((await page.evaluate(() => window.__KL.CFG.input)) === 'phone', 'phone is now the microphone (code typed in Bangla digits accepted)');
  await page.screenshot({ path: `${SHOTS}/phone-modal-connected.png` });
  const lvl = await page.evaluate(() => [...window.__KL.PHONES.links.values()][0].level);
  check(lvl > 0, `phone audio arriving (level ${lvl.toFixed(5)})`);
  await page.click('.backdrop:last-child .modal-foot .primary');
  const hdr = await page.textContent('#btnPhone');
  check(hdr.includes('Galaxy A15'), 'the microphone button shows the phone: ' + hdr.trim());

  // 3) record the meeting through the phone
  await page.click('#btnMain');
  await page.waitForFunction(() => window.__KL.REC.state === 'recording', null, { timeout: 15000 });
  await page.evaluate(() => window.__talk());   // now they begin to talk
  const t0 = Date.now();
  let dropped = false, dropAt = 0;
  while ((Date.now() - t0) / 1000 < conv.dur + 4) {
    await sleep(5000);
    const sec = (Date.now() - t0) / 1000;
    if (!dropped && sec > 110) { // Wi-Fi hiccup in the middle of the meeting
      await fetch(PH + '/test/drop'); dropped = true; dropAt = Date.now();
      await page.waitForFunction(() => ![...window.__KL.PHONES.links.values()].some((l) => l.st === 'live'), null, { timeout: 8000 }).catch(() => {});
      await page.waitForFunction(() => [...window.__KL.PHONES.links.values()].some((l) => l.st === 'live'), null, { timeout: 15000 });
      console.log(`  … connection dropped at ${sec.toFixed(0)} s, back after ${((Date.now() - dropAt) / 1000).toFixed(1)} s`);
    }
    if (Math.round(sec) % 30 < 5) console.log(`  … ${sec.toFixed(0)} s, ${await page.evaluate(() => window.__KL.S.segs.length)} lines`);
  }
  await page.screenshot({ path: `${SHOTS}/phone-recording.png` });
  const st = await phoneState();
  const P = await page.evaluate(() => { const l = [...window.__KL.PHONES.links.values()][0], m = window.__KL.MIX.stats.get(l.id) || {}; return { received: l.received, startFrom: l.startFrom, rate: 48000, under: m.under, drop: m.drop, buf: m.buf, raw: l.raw }; });
  check(P.raw === true, 'the phone sends untouched audio (app 1.1), volume is set on the laptop');
  const expected = st.written - P.startFrom;
  console.log(`  phone produced ${(expected / P.rate).toFixed(1)} s since connect; laptop received ${(P.received / P.rate).toFixed(1)} s; underruns ${P.under}, skipped quiet ${(P.drop / P.rate).toFixed(1)} s`);
  check(Math.abs(expected - P.received) < P.rate * 1.0, 'no audio lost across the Wi-Fi drop (received ≈ produced)');

  const idx = (g) => +(g.text.match(/লাইন (\d+)/) || [])[1] - 1;
  const score = (S) => {
    const got = S.segs.filter((g) => g.src === 'mic' && idx(g) >= 0 && idx(g) < conv.lines.length);
    return { got, n: new Set(got.map((g) => g.spk)).size, acc: hungarianAccuracy(got.map((g) => String(g.spk)), got.map((g) => String(conv.lines[idx(g)].spk))) };
  };
  let S = await page.evaluate(() => window.__KL.S);
  const live = score(S);
  check(live.got.length >= conv.lines.length - 2, `lines received: ${live.got.length}/${conv.lines.length}`);
  const withEmb = live.got.filter((g) => g.emb).length;
  check(withEmb >= live.got.length - 3, `voice fingerprints from the phone audio: ${withEmb}/${live.got.length}`);
  console.log(`LIVE (phone mic): ${live.n} participants for ${conv.speakers.length} voices, ${(live.acc * 100).toFixed(0)}% correct`);
  check(live.acc >= 0.8, 'live labelling ≥ 80%');

  await page.click('#btnStop');
  try { await page.waitForSelector('.toast:has-text("সব কণ্ঠ মিলিয়ে")', { timeout: 25000 }); } catch { /* maybe nothing to change */ }
  await page.waitForFunction(() => window.__KL.REC.state === 'idle', null, { timeout: 20000 });
  S = await page.evaluate(() => window.__KL.S);
  const after = score(S);
  console.log(`AFTER STOP (phone mic): ${after.n} participants, ${(after.acc * 100).toFixed(0)}% correct`);
  check(after.acc >= 0.95 && Math.abs(after.n - conv.speakers.length) <= 1, 'after-stop grouping ≥ 95% and right number of people (±1)');
  check(S.audio.includes('audio.mp3'), 'audio.mp3 recorded from the phone');
  await sleep(1500);
  const dir = execSync(`ls -d ${process.env.DATA}/*ফোন* 2>/dev/null | head -1`).toString().trim();
  if (dir) {
    const dur = +execSync(`ffprobe -v error -show_entries format=duration -of csv=p=0 "${dir}/audio.mp3"`).toString().trim();
    console.log(`  audio.mp3: ${dur.toFixed(1)} s (recording clock ${S.dur.toFixed(1)} s)`);
    check(Math.abs(dur - S.dur) < 3, 'MP3 length matches the recording time');
  } else check(false, 'session folder found');
  await page.screenshot({ path: `${SHOTS}/phone-after.png` });

  // 4) phone switched off: recording must say so instead of silently using the laptop mic
  execSync('pkill -f "[F]akePhone" || true');
  await page.evaluate(() => window.__KL.PHONES.stopAll());
  await page.click('#btnMain');
  await page.waitForSelector('.toast:has-text("ফোন যুক্ত নেই")', { timeout: 20000 });
  check((await page.evaluate(() => window.__KL.REC.state)) === 'idle', 'with the phone off, recording does not start on the laptop mic by itself');
  await page.screenshot({ path: `${SHOTS}/phone-missing.png` });

  console.log('page errors:', errors.length ? errors : 'none');
  check(errors.length === 0, 'no page errors');
  console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
  await browser.close();
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
