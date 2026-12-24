// SPDX-FileCopyrightText: 2026 Md Ismay Azam Badhon
// SPDX-License-Identifier: GPL-3.0-or-later
const { chromium } = require('playwright-core'); const fs = require('fs'), path = require('path');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0; const check = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; return c; };
const PORT = process.env.PORT || 47123, URL0 = `http://127.0.0.1:${PORT}/`, HERE = __dirname + '/', ROOT = path.join(HERE, '../'), AUDIO = HERE + 'audio/', OUT = HERE + 'out/', CHROME = process.env.CHROME || '/usr/bin/google-chrome';
fs.mkdirSync(OUT, { recursive: true });
async function open({ wav, mock, cfg, ua, init, viewport, noStore, scale } = {}) {
  const args = ['--no-sandbox', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'];
  if (wav) args.push('--use-file-for-fake-audio-capture=' + wav);
  const browser = await chromium.launch({ executablePath: CHROME, args });
  const ctx = await browser.newContext({ viewport: viewport || { width: 1280, height: 800 }, acceptDownloads: true, userAgent: ua, deviceScaleFactor: scale || 1 });
  await ctx.grantPermissions(['microphone', 'clipboard-read', 'clipboard-write'], { origin: `http://127.0.0.1:${PORT}` });
  if (mock) await ctx.addInitScript({ path: HERE + mock + '.js' });
  if (cfg && !noStore) await ctx.addInitScript((c) => { if (!localStorage.getItem('t.init')) { localStorage.setItem('t.init', '1'); localStorage.setItem('kothalipi.settings.v1', JSON.stringify(c)); } }, cfg);
  if (init) await ctx.addInitScript(init);
  const page = await ctx.newPage(), errors = [];
  page.on('pageerror', (e) => { errors.push(e.stack || e.message); console.log('PAGE ERROR', e.stack || e.message); });
  await page.goto(URL0); await page.waitForFunction(() => window.__KL && window.__KL.SPK_READY, null, { timeout: 30000 });
  const K = (fn, a) => page.evaluate(fn, a);
  return { browser, ctx, page, errors, K, S: () => K(() => JSON.parse(JSON.stringify(window.__KL.S))), toast: () => page.textContent('#toasts'), shot: (n) => page.screenshot({ path: OUT + n + '.png' }), idle: () => page.waitForFunction(() => window.__KL.REC.state === 'idle' && !window.__KL.FAST.on, null, { timeout: 300000 }) };
}
const done = async (...xs) => { for (const x of xs) { check(x.errors.length === 0, 'no page errors'); await x.browser.close(); } console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED'); process.exit(fails ? 1 : 0); };
module.exports = { sleep, check, open, done, fs, OUT, HERE, ROOT, AUDIO, CHROME };
