// SPDX-FileCopyrightText: 2026 Md Ismay Azam Badhon
// SPDX-License-Identifier: GPL-3.0-or-later
// "Tell me about new versions": asked once, off until yes, once a day, never with the offline engine. A small server stands in for GitHub.
// Usage: node t4_updates.js   (server started with KL_RELEASE_BASE=http://127.0.0.1:47999/ and an empty data folder)
const { sleep, check, open, done } = require('./lib.js'); const http = require('http');
const hits = {}; let V = { version: '3.2.0', bn: 'এখনকার সংস্করণ।' }, down = false;
const gh = http.createServer((q, r) => { hits[q.url] = (hits[q.url] || 0) + 1; if (down) { r.writeHead(500); return r.end(); } r.writeHead(200, { 'content-type': 'application/octet-stream' }); r.end(JSON.stringify(q.url === '/version.json' ? V : { first: true })); }).listen(47999);
const n = (f) => hits['/' + f] || 0;
(async () => {
  const a = await open({ mock: 'mock_sr' }), { page, K } = a; const cfg = () => K(() => ({ updates: window.__KL.CFG.updates, day: window.__KL.CFG.updDay, first: window.__KL.CFG.updFirst, skip: window.__KL.CFG.updSkip }));
  const again = async (wait = 5500) => { await page.reload(); await page.waitForFunction(() => window.__KL && window.__KL.SPK_READY); await sleep(wait); };
  await sleep(5500); check(!(await page.isVisible('.banner')), 'first start: nothing is asked');
  await page.click('#btnMain'); await sleep(5000); await page.click('#btnStop'); await sleep(1800); await again();
  check((await page.textContent('#banners')).includes('নতুন সংস্করণ এলে জানাব'), 'from the second start: asked once'); check(n('version.json') === 0 && n('first-run.json') === 0, 'nothing was fetched before the answer');
  await page.click('.banner button >> nth=1'); await again(); check(!(await page.isVisible('.banner')) && n('version.json') === 0, 'after “no”: not asked again, nothing fetched'); check((await cfg()).updates === false, 'the answer is kept');
  // yes, in the settings
  await page.click('#btnMore'); await page.click('#btnSettings'); await page.waitForSelector('.modal'); await sleep(400); for (const d of await page.$$('.modal details:not([open]) > summary')) await d.click(); await sleep(400); const box = page.locator('.modal label:has-text("নতুন সংস্করণ এলে জানাও") input'); check(!(await box.isChecked()), 'the switch in the settings is off'); await box.check(); await page.keyboard.press('Escape'); await sleep(300); await again();
  check(n('version.json') === 1 && n('first-run.json') === 1, `after “yes”: one look, counted once as a computer (${n('version.json')}, ${n('first-run.json')})`); check(!(await page.isVisible('.banner')), 'same version: nothing is said');
  await again(); check(n('version.json') === 1, 'only once a day');
  // the next day there is a new version
  V = { version: '3.3.0', bn: 'আরও দ্রুত লেখা।' }; await K(() => { window.__KL.CFG.updDay = '2020-01-01'; localStorage.setItem('kothalipi.settings.v1', JSON.stringify(window.__KL.CFG)); }); await again();
  const t = await page.textContent('#banners'); check(t.includes('৩.৩.০') && t.includes('আরও দ্রুত লেখা।'), 'new version: ' + t.slice(0, 60)); check(n('version.json') === 2 && n('first-run.json') === 1, 'the computer is not counted twice');
  await a.shot('u1-update'); await page.click('.banner button:has-text("পরে")'); await again(); check(!(await page.isVisible('.banner')), '“later” is kept for this version');
  // GitHub not reachable
  down = true; await K(() => { window.__KL.CFG.updDay = '2020-01-01'; localStorage.setItem('kothalipi.settings.v1', JSON.stringify(window.__KL.CFG)); }); await again(); check(!(await page.isVisible('.banner')), 'GitHub not reachable: silence'); check((await cfg()).day === '2020-01-01', 'and it is tried again at the next start'); down = false;
  // offline engine
  const h0 = n('version.json'); await K(() => { window.__KL.CFG.engine = 'offline'; localStorage.setItem('kothalipi.settings.v1', JSON.stringify(window.__KL.CFG)); }); await again(); check(n('version.json') === h0, 'offline engine chosen: nothing is fetched');
  gh.close(); await done(a);
})().catch((e) => { console.log('FAIL', e.message); process.exit(1); });
