// SPDX-FileCopyrightText: 2026 Md Ismay Azam Badhon
// SPDX-License-Identifier: GPL-3.0-or-later
// Full pipeline test of automatic speaker recognition with many voices:
// test meeting audio -> Chrome fake microphone -> app -> sherpa-onnx engine -> "Participant N" labels.
const { HERE, AUDIO, OUT, ROOT, CHROME } = require('./lib.js');
const { chromium } = require('playwright-core');
const fs = require('fs');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const NAME = process.argv[2] || 'talk16';
const conv = JSON.parse(fs.readFileSync(`${AUDIO}${NAME}.json`, 'utf8'));
const SHOTS = AUDIO + 'shots3';
let failures = 0;
function check(c, m) { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) failures++; }

function hungarianAccuracy(pred, truth) {
  // greedy one-to-one matching on the confusion table (good enough for a score)
  const pairs = new Map();
  pred.forEach((p, i) => { const k = p + '|' + truth[i]; pairs.set(k, (pairs.get(k) || 0) + 1); });
  const list = [...pairs].map(([k, n]) => ({ p: k.split('|')[0], t: k.split('|')[1], n })).sort((a, b) => b.n - a.n);
  const usedP = new Set(), usedT = new Set(); let ok = 0;
  for (const x of list) if (!usedP.has(x.p) && !usedT.has(x.t)) { usedP.add(x.p); usedT.add(x.t); ok += x.n; }
  return ok / pred.length;
}

(async () => {
  const browser = await chromium.launch({ executablePath: CHROME, headless: true,
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${AUDIO}${NAME}.wav%noloop`, '--autoplay-policy=no-user-gesture-required'] });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 820 } });
  await ctx.grantPermissions(['microphone'], { origin: 'http://127.0.0.1:47123' });
  await ctx.addInitScript(`window.__SCRIPT__ = ${JSON.stringify(conv.lines)};`);
  await ctx.addInitScript({ path: HERE + 'mock_sr_script.js' });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  await page.goto('http://127.0.0.1:47123/');
  await page.waitForFunction(() => window.__KL && window.__KL.SPK_READY, null, { timeout: 30000 });
  await page.fill('#title', `সভা — ${conv.speakers.length} জন`);
  await page.click('#btnMain'); await page.waitForFunction(() => window.__KL.REC.state === 'recording'); await page.evaluate(() => window.__talk());
  const t0 = Date.now();
  while (Date.now() - t0 < (conv.dur + 2.5) * 1000) {
    await sleep(15000);
    const n = await page.evaluate(() => window.__KL.S.segs.length);
    console.log(`  … ${Math.round((Date.now() - t0) / 1000)}s, ${n} lines so far`);
  }
  await sleep(2500); // last fingerprints
  await page.screenshot({ path: `${SHOTS}/v2-spk-live.png` });
  const idx = (g) => +(g.text.match(/লাইন (\d+)/) || [])[1] - 1;
  const score = (S) => {
    const got = S.segs.filter((g) => g.src === 'mic' && idx(g) >= 0 && idx(g) < conv.lines.length);
    return { got, n: new Set(got.map((g) => g.spk)).size, acc: hungarianAccuracy(got.map((g) => String(g.spk)), got.map((g) => String(conv.lines[idx(g)].spk))) };
  };
  let S = await page.evaluate(() => window.__KL.S);
  const live = score(S);
  check(live.got.length >= conv.lines.length - 2, `lines received: ${live.got.length}/${conv.lines.length}`);
  const withEmb = live.got.filter((g) => g.emb).length;
  check(withEmb >= live.got.length - 2, `voice fingerprints for ${withEmb}/${live.got.length} lines`);
  console.log(`LIVE: ${live.n} participants found for ${conv.speakers.length} voices, ${(live.acc * 100).toFixed(0)}% of lines labelled correctly`);
  check(live.acc >= 0.8, 'live labelling accuracy ≥ 80%');

  // stop: the app regroups all lines by itself and offers an undo
  await page.click('#btnStop');
  const toastSel = '.toast:has-text("সব কণ্ঠ মিলিয়ে")';
  let regrouped = true;
  try { await page.waitForSelector(toastSel, { timeout: 20000 }); } catch { regrouped = false; }
  S = await page.evaluate(() => window.__KL.S);
  const after = score(S);
  console.log(`AFTER STOP (automatic regroup ${regrouped ? 'done' : 'made no change'}): ${after.n} participants, ${(after.acc * 100).toFixed(0)}% correct`);
  check(after.acc >= 0.95 && Math.abs(after.n - conv.speakers.length) <= 1, 'after-stop regroup ≥ 95% correct and right number of people (±1)');
  if (regrouped) {
    await page.click(`${toastSel} button`); await sleep(500);
    const und = score(await page.evaluate(() => window.__KL.S));
    check(Math.abs(und.acc - live.acc) < 0.001 && und.n === live.n, 'undo brings back the live labels');
  }

  // re-detect with the real number of people
  const redetect = async (k) => {
    await page.click('#btnRedetect'); await page.waitForSelector('.modal select');
    if (k) await page.selectOption('.modal select', String(k));
    await page.click('.backdrop:last-child .modal-foot .primary');
    await page.waitForSelector('.toast:has-text("জন বক্তা,")', { timeout: 20000 });
    await sleep(300);
    return score(await page.evaluate(() => window.__KL.S));
  };
  const r2 = await redetect(conv.speakers.length);
  console.log(`RE-DETECT (${conv.speakers.length} people given): ${r2.n} participants, ${(r2.acc * 100).toFixed(0)}% correct`);
  check(r2.acc >= 0.95 && r2.n === conv.speakers.length, 're-detect with the known number ≥ 95% correct');
  const r3 = await redetect(0);
  console.log(`RE-DETECT (auto): ${r3.n} participants, ${(r3.acc * 100).toFixed(0)}% correct`);
  check(r3.acc >= 0.95, 're-detect (auto) ≥ 95% correct');
  S = await page.evaluate(() => window.__KL.S);

  // rename one participant: every line of that voice changes
  const first = S.speakers[0];
  const count = S.segs.filter((g) => g.spk === first.id).length;
  await page.click(`#chips .chip[data-id="${first.id}"] .more`); await sleep(200);
  await page.click('.pop .pop-item:first-child'); await sleep(150); await page.keyboard.type('রহিমা বেগম'); await page.keyboard.press('Enter'); await sleep(500);
  const shown = await page.$$eval('#segs .seg-spk', (e) => e.filter((x) => x.textContent === 'রহিমা বেগম').length);
  check(shown === count && count > 0, `renaming one participant changed all ${count} of their lines`);

  // merge two participants
  S = await page.evaluate(() => window.__KL.S);
  const a = S.speakers[1], b = S.speakers[2];
  const na = S.segs.filter((g) => g.spk === a.id).length, nb = S.segs.filter((g) => g.spk === b.id).length;
  await page.click(`#chips .chip[data-id="${a.id}"] .more`); await sleep(200);
  await page.click('.pop .pop-item:nth-child(2)'); await sleep(250);
  await page.click(`.pop .pop-item:has-text("${b.name}")`); await sleep(500);
  S = await page.evaluate(() => window.__KL.S);
  check(!S.speakers.find((p) => p.id === a.id) && S.segs.filter((g) => g.spk === b.id).length === na + nb, 'merging two participants');

  await page.click('#btnStats'); await sleep(400);
  await page.screenshot({ path: `${SHOTS}/v2-spk-stats.png` });
  await page.keyboard.press('Escape');
  await sleep(300);
  await page.screenshot({ path: `${SHOTS}/v2-spk-after.png` });
  const docx = await page.evaluate(() => Array.from(window.__KL.buildDocx({ layout: 'para', time: true, tr: false, merge: true, stats: true })));
  fs.writeFileSync(`${AUDIO}${NAME}.docx`, Buffer.from(docx));
  check(errors.length === 0, 'no page errors ' + errors.join(';'));
  await browser.close();
  console.log(failures ? `\n${failures} FAILED` : '\nALL PASSED');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
