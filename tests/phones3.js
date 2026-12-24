// SPDX-FileCopyrightText: 2026 Md Ismay Azam Badhon
// SPDX-License-Identifier: GPL-3.0-or-later
// Three phones on one table at once (left / middle / right), each with a different delay.
// Checks: all three join, their timing gets lined up, the nearest phone is the one being used,
// one phone going offline for 20 s does not stop anything, speaker grouping, MP3, no errors.
const { HERE, AUDIO, OUT, ROOT, CHROME } = require('./lib.js');
const { chromium } = require('playwright-core');
const fs = require('fs');
const { execSync, spawn } = require('child_process');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const conv = JSON.parse(fs.readFileSync(AUDIO + 'table.json', 'utf8'));
const SHOTS = AUDIO + 'shots3';
const PH = [
  { key: 'A', id: 'fakeA', code: '1111', name: 'Phone A (left)', lag: 0 },
  { key: 'B', id: 'fakeB', code: '2222', name: 'Phone B (middle)', lag: 90 },
  { key: 'C', id: 'fakeC', code: '3333', name: 'Phone C (right)', lag: 170 },
];
let fails = 0;
const check = (ok, msg) => { console.log((ok ? 'PASS ' : 'FAIL ') + msg); if (!ok) fails++; };
function accuracy(got, truth) {
  const pairs = new Map();
  got.forEach((g, i) => { const k = g + '|' + truth[i]; pairs.set(k, (pairs.get(k) || 0) + 1); });
  const ug = new Set(), ut = new Set(); let ok = 0;
  for (const [k, n] of [...pairs].sort((a, b) => b[1] - a[1])) { const [g, t] = k.split('|'); if (ug.has(g) || ut.has(t)) continue; ug.add(g); ut.add(t); ok += n; }
  return ok / got.length;
}
(async () => {
  execSync('pkill -f "[F]akePhone" || true');
  for (const p of PH) {
    spawn('java', ['-cp', ROOT + 'android/build-test', 'app.kothalipi.mic.FakePhone', `${AUDIO}table${p.key}.wav`, p.code, p.name, p.id, String(p.lag)], { stdio: ['ignore', fs.openSync(`${OUT}phone${p.key}.log`, 'w'), 'inherit'], detached: true }).unref();
    await sleep(1200);
  }
  for (const p of PH) { const l = fs.readFileSync(`${OUT}phone${p.key}.log`, 'utf8'); p.port = +(l.match(/port=(\d+)/) || [])[1]; }
  console.log('phones on ports', PH.map((p) => p.key + ':' + p.port).join(' '));
  const browser = await chromium.launch({ executablePath: CHROME, headless: true, args: ['--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required'] });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 820 } });
  await ctx.addInitScript({ content: `window.__SCRIPT__ = ${JSON.stringify(conv.lines)}; window.__ON_TALK__ = () => { for (const p of ${JSON.stringify(PH.map((p) => p.port))}) fetch('http://127.0.0.1:' + p + '/test/start', { mode: 'no-cors' }); };` });
  await ctx.addInitScript({ path: HERE + 'mock_sr_script.js' });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR/.test(m.text())) errors.push('console: ' + m.text()); });
  await page.goto('http://127.0.0.1:47123/');
  await page.waitForFunction(() => window.__KL && window.__KL.SPK_READY, null, { timeout: 30000 });
  await page.fill('#title', 'তিন ফোন পরীক্ষা — ১৬ জন');

  // connect the three phones one after another
  await page.click('#btnPhone'); await page.click('.modal .opt >> nth=2');
  for (const p of PH) {
    const row = `.ph-item:has-text("${p.name}")`;
    await page.waitForSelector(row, { timeout: 20000 });
    await page.click(`${row} .mbtn.primary`);
    await page.waitForSelector('.backdrop:last-child .minput');
    await page.fill('.backdrop:last-child .minput', p.code);
    await page.click('.backdrop:last-child .modal-foot .primary');
    await page.waitForFunction((id) => { const l = window.__KL.PHONES.links.get(id); return l && l.st === 'live'; }, p.id, { timeout: 20000 });
  }
  await sleep(1500);
  check((await page.evaluate(() => window.__KL.PHONES.liveCount())) === 3, 'three phones connected at the same time');
  await page.screenshot({ path: `${SHOTS}/multi-modal.png` });
  await page.click('.backdrop:last-child .modal-foot .primary');
  check((await page.textContent('#btnPhone')).includes('৩টি মাইক'), 'header shows “৩টি মাইক”');

  // record
  await page.click('#btnMain');
  await page.waitForFunction(() => window.__KL.REC.state === 'recording', null, { timeout: 15000 });
  await page.evaluate(() => window.__talk());   // now they begin to talk
  const t0 = Date.now();
  const actLog = [];
  let offlineDone = false, aligned = null, offAt = 1e9;
  while ((Date.now() - t0) / 1000 < conv.dur + 4) {
    await sleep(200);
    const sec = (Date.now() - t0) / 1000;
    actLog.push([sec, await page.evaluate(() => window.__KL.MIX.active)]);
    if (!aligned && sec > 200) { // both other phones at once; right after a correction there is too little sound to measure, so try again
      const m = await page.evaluate(() => { const M = window.__KL.MIX, out = {}; for (const id of M.stats.keys()) if (id !== M.active) { const m = M.measure(M.active, id); out[id] = m && { ms: m.lag / M.rate * 1000, peak: m.peak, second: m.second }; } return { active: M.active, residual: out, shifts: Object.fromEntries([...M.shifts].map(([k, v]) => [k, v / M.rate * 1000])), lost: [...M.stats.values()].map((s) => [s.id, s.under, s.drop]) }; });
      const v = Object.values(m.residual);
      if ((v.length === 2 && v.every((r) => r && r.peak >= 0.3)) || sec > 245) { aligned = m; console.log(`  alignment at ${sec.toFixed(0)} s:`, JSON.stringify(aligned)); }
    }
    if (!offlineDone && sec > 120) { // the middle phone loses Wi-Fi for 20 s
      offlineDone = true; offAt = sec;
      const busy = await page.evaluate(() => window.__KL.MIX.active);
      const victim = PH.find((p) => p.id === busy) || PH[1];
      console.log(`  ${victim.name} goes offline for 20 s (it was ${busy === victim.id ? 'the one being used' : 'not in use'})`);
      await fetch(`http://127.0.0.1:${victim.port}/test/offline?ms=20000`);
      await page.waitForFunction((id) => window.__KL.PHONES.links.get(id).st !== 'live', victim.id, { timeout: 10000 });
      await sleep(1500);
      const now = await page.evaluate(() => ({ act: window.__KL.MIX.active, banner: document.body.innerText.includes('বাকি মাইকে রেকর্ড চলছে') }));
      check(now.act && now.act !== victim.id, `mixer moved to another phone (${now.act}) while ${victim.key} is gone`);
      check(now.banner, 'banner says the recording goes on with the other mics');
      await page.screenshot({ path: `${SHOTS}/multi-offline.png` });
      await page.waitForFunction((id) => window.__KL.PHONES.links.get(id).st === 'live', victim.id, { timeout: 40000 });
      check(true, `${victim.key} rejoined by itself after coming back`);
    }
    if (Math.round(sec * 5) % 150 === 0) console.log(`  … ${sec.toFixed(0)} s, ${await page.evaluate(() => window.__KL.S.segs.length)} lines, using ${await page.evaluate(() => window.__KL.MIX.active)}, switches ${await page.evaluate(() => window.__KL.MIX.switches)}`);
  }
  await page.screenshot({ path: `${SHOTS}/multi-recording.png` });
  if (aligned) {
    const res = Object.values(aligned.residual).filter((r) => r && r.peak >= 0.3);
    check(res.length === 2 && res.every((r) => Math.abs(r.ms) < 12), `phones lined up in time (left-over offsets ${res.map((r) => r.ms.toFixed(1) + ' ms').join(', ')})`);
  } else check(false, 'alignment measured');

  // was the nearest phone the one being used?
  fs.writeFileSync(`${process.env.DATA}/actlog.json`, JSON.stringify({ actLog, offAt }));
  // the mixed sound runs a little behind the room; use the delay that fits best (0.2–1.0 s)
  let LAT = 0.6, bestFit = -1;
  for (let lt = 0.2; lt <= 1.0; lt += 0.05) {
    let h2 = 0, t2 = 0;
    for (const l of conv.lines) { const near = PH.find((p) => p.key === l.near).id; for (const [sec, act] of actLog) { const ct = sec - lt; if (ct > l.s + 0.3 && ct < l.e - 0.1 && !(sec > offAt - 1 && sec < offAt + 35)) { t2++; if (act === near) h2++; } } }
    if (h2 / t2 > bestFit) { bestFit = h2 / t2; LAT = lt; }
  }
  console.log(`  best-fitting delay of the mixed sound: ${LAT.toFixed(2)} s`);
  let hit = 0, tot = 0, hitAll = 0, totAll = 0;
  for (const l of conv.lines) {
    const near = PH.find((p) => p.key === l.near).id;
    for (const [sec, act] of actLog) {
      const ct = sec - LAT;
      if (!(ct > l.s + 0.3 && ct < l.e - 0.1)) continue;
      totAll++; if (act === near) hitAll++;
      if (sec > offAt - 1 && sec < offAt + 35) continue;   // nearest phone switched off (+ time to rejoin and line up)
      tot++; if (act === near) hit++;
    }
  }
  console.log(`  nearest phone in use for ${(hit / tot * 100).toFixed(0)}% of speaking time (${(hitAll / totAll * 100).toFixed(0)}% including the outage)`);
  check(hit / tot >= 0.7, 'the phone nearest to the speaker is used most of the time');

  const idx = (g) => +(g.text.match(/লাইন (\d+)/) || [])[1] - 1;
  const score = (S) => {
    const got = S.segs.filter((g) => g.src === 'mic' && idx(g) >= 0 && idx(g) < conv.lines.length);
    return { got, n: new Set(got.map((g) => g.spk)).size, acc: accuracy(got.map((g) => String(g.spk)), got.map((g) => String(conv.lines[idx(g)].spk))) };
  };
  let S = await page.evaluate(() => window.__KL.S);
  const live = score(S);
  check(live.got.length >= conv.lines.length - 2, `lines: ${live.got.length}/${conv.lines.length}`);
  check(live.got.filter((g) => g.emb).length >= live.got.length - 3, 'voice fingerprints for the lines');
  console.log(`LIVE (3 phones): ${live.n} participants for ${conv.speakers.length} voices, ${(live.acc * 100).toFixed(0)}% correct`);
  await page.click('#btnStop');
  try { await page.waitForSelector('.toast:has-text("সব কণ্ঠ মিলিয়ে")', { timeout: 25000 }); } catch { /* nothing to change */ }
  await page.waitForFunction(() => window.__KL.REC.state === 'idle', null, { timeout: 20000 });
  S = await page.evaluate(() => window.__KL.S);
  const after = score(S);
  console.log(`AFTER STOP (3 phones): ${after.n} participants, ${(after.acc * 100).toFixed(0)}% correct`);
  check(after.acc >= 0.9 && Math.abs(after.n - conv.speakers.length) <= 2, 'speaker grouping with three phones ≥ 90%');
  await sleep(1500);
  const dir = execSync(`ls -d ${process.env.DATA}/*তিন* 2>/dev/null | head -1`).toString().trim();
  const dur = dir ? +execSync(`ffprobe -v error -show_entries format=duration -of csv=p=0 "${dir}/audio.mp3"`).toString().trim() : 0;
  console.log(`  audio.mp3 ${dur.toFixed(1)} s, recording clock ${S.dur.toFixed(1)} s`);
  check(Math.abs(dur - S.dur) < 3, 'one continuous MP3 of the mixed sound');
  if (dir) execSync(`ffmpeg -v error -y -i "${dir}/audio.mp3" -ac 1 -ar 16000 ${process.env.DATA}/mixed16.wav`);
  console.log('page errors:', errors.length ? errors : 'none');
  check(errors.length === 0, 'no page errors');
  console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
  await browser.close();
  execSync('pkill -f "[F]akePhone" || true');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
